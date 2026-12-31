"""Inspect real presentation times and render an aligned, single-audio comparison."""
import argparse
import contextlib
from dataclasses import asdict, dataclass
from fractions import Fraction
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

try:
    import av
    from PIL import Image, ImageDraw
except ImportError as exc:
    raise SystemExit(f"需要带 PyAV 和 Pillow 的 Python 环境。缺少 {exc.name}。")


@dataclass
class Clip:
    path: str
    video_index: int
    first_pts_s: float
    video_seconds: float
    duration_source: str
    container_seconds: float | None
    coded_size: tuple
    sample_aspect: str
    rotation_ccw: int
    display_aspect: float
    reported_rate: str | None
    reported_frames: int | None
    pixel_format: str | None
    transfer: int | None
    audio_index: int | None
    audio_first_pts_s: float | None
    audio_codec: str | None


def primary(streams):
    return next((s for s in streams if int(s.disposition) & 1), streams[0] if streams else None)


def packet_span(path, index, start, nominal_rate):
    # Some formats (including many MKVs) publish only a combined container duration.
    end = None
    last_step = 1 / nominal_rate if nominal_rate else 0
    with av.open(str(path)) as clip:
        for packet in clip.demux(clip.streams[index]):
            if packet.pts is None:
                continue
            point = packet.pts * packet.time_base
            step = packet.duration * packet.time_base if packet.duration else last_step
            end = max(end if end is not None else point, point + step)
    if end is None or end <= start:
        raise ValueError("读不到有效的视频时间范围。")
    return float(end - start)


def probe(path):
    path = Path(path).resolve(strict=True)
    with av.open(str(path)) as file:
        videos = [s for s in file.streams.video if not int(s.disposition) & 1024]
        v = primary(videos)
        if v is None:
            raise ValueError(f"没有可播放的视频轨道：{path}")
        first = next((f for f in file.decode(v) if f.pts is not None), None)
        if first is None:
            raise ValueError(f"没有带时间戳的画面：{path}")
        origin = first.pts * first.time_base
        rate = v.average_rate or getattr(v, 'guessed_rate', None)
        if rate is not None and rate <= 0:
            rate = None
        if v.duration is not None and v.duration > 0:
            nominal_start = v.start_time * v.time_base if v.start_time is not None else origin
            duration = float(nominal_start + v.duration * v.time_base - origin)
            source = "video stream"
        else:
            duration = 0
        if duration <= 0:
            duration = packet_span(path, v.index, origin, rate)
            source = "video packet timestamps"
        sar = v.sample_aspect_ratio or Fraction(1)
        if sar <= 0:
            sar = Fraction(1)
        rotation = int(getattr(first, 'rotation', 0)) % 360
        width, height = first.width, first.height
        dar = float(width * sar / height)
        if rotation in (90, 270):
            dar = 1 / dar
        a = primary(list(file.streams.audio))
        ctx = v.codec_context
        transfer = getattr(ctx, 'color_trc', None)
        return Clip(str(path), v.index, float(origin), duration, source,
                    file.duration / av.time_base if file.duration is not None else None,
                    (width, height), str(sar), rotation, dar, str(rate) if rate else None,
                    v.frames or None, ctx.format.name if ctx.format else None,
                    int(transfer) if transfer is not None else None,
                    a.index if a is not None else None,
                    float(a.start_time * a.time_base) if a is not None and a.start_time is not None else None,
                    a.codec_context.name if a is not None else None)


@contextlib.contextmanager
def new_output(path, allowed):
    dest = Path(path).resolve()
    if dest.suffix.lower() not in allowed:
        raise ValueError(f"可用输出格式为 {', '.join(allowed)}。")
    if dest.exists():
        raise FileExistsError(f"输出已存在，请选新文件名：{dest}")
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent, prefix=".video-replica-") as temp:
        made = Path(temp) / ("render" + dest.suffix)
        yield made
        if not made.is_file() or not made.stat().st_size:
            raise ValueError("没有生成可用的输出。")
        # Source and target are on the same volume. Publish without replacing another job's file.
        if os.name == 'nt':
            os.rename(made, dest)
        else:
            try:
                os.link(made, dest)
            except FileExistsError:
                raise
            except OSError:
                with dest.open('xb') as target:
                    try:
                        with made.open('rb') as src:
                            shutil.copyfileobj(src, target)
                    except BaseException:
                        dest.unlink(missing_ok=True)
                        raise


def visible_frame(file, stream, origin, target):
    absolute = origin + target
    file.seek(math.floor(absolute / float(stream.time_base)), stream=stream, backward=True)
    prev = None
    for frame in file.decode(stream):
        if frame.pts is None:
            continue
        pts = float(frame.pts * frame.time_base)
        if pts > absolute + 0.0000005:
            return prev if prev is not None else frame
        prev = frame
        if abs(pts - absolute) < 0.0000005:
            break
    if prev is None:
        raise ValueError(f"无法在 {target:.6f} 秒定位画面。")
    return prev


def stamp(seconds):
    ms = max(0, round(seconds * 1000))
    h, rest = divmod(ms, 3600000)
    m, rest = divmod(rest, 60000)
    s, ms = divmod(rest, 1000)
    return f"{h:02}:{m:02}:{s:02}.{ms:03}"


def consecutive_frames(file, stream, origin, begin, end, count):
    file.seek(math.floor((origin + begin) / float(stream.time_base)), stream=stream, backward=True)
    for frame in file.decode(stream):
        if frame.pts is None:
            continue
        time = float(frame.pts * frame.time_base) - origin
        if time + 1e-9 < begin:
            continue
        if time >= end - 1e-9:
            break
        yield None, frame
        count -= 1
        if count == 0:
            break


def inspect(args):
    clip = probe(args.input)
    result = asdict(clip)
    if args.sheet is None:
        if args.at or args.start != 0 or args.end is not None or args.consecutive or args.crop:
            raise ValueError("抽帧或查看局部时，请提供 --sheet 路径。")
        return result
    begin, end = args.start, args.end if args.end is not None else clip.video_seconds
    if not 0 <= begin < end <= clip.video_seconds + 1e-7:
        raise ValueError("抽帧范围超出视频。")
    if args.at:
        times = args.at
        slots = len(times)
    else:
        if not 1 <= args.count <= 100:
            raise ValueError("--count 可设为 1 到 100，长片可分段查看。")
        slots = args.count
        times = []
        if not args.consecutive:
            final = max(begin, min(end, clip.video_seconds) - 0.000001)
            times = [begin + (final - begin) * j / max(1, slots - 1) for j in range(slots)]
    if any(not begin <= t < end for t in times):
        raise ValueError("抽帧时间必须位于区间内，且早于结束时间。")
    image_w = max(1, min(284, round(214 * clip.display_aspect)))
    image_h = max(1, min(214, round(image_w / clip.display_aspect)))
    box = None
    if args.crop:
        left, top, width, height = args.crop
        frame_w, frame_h = clip.coded_size
        pixel_aspect = float(Fraction(clip.sample_aspect))
        if clip.rotation_ccw in (90, 270):
            frame_w, frame_h = frame_h, frame_w
            pixel_aspect = 1 / pixel_aspect
        if min(left, top) < 0 or min(width, height) < 1 or left + width > frame_w or top + height > frame_h:
            raise ValueError(f"局部框必须在转正后的 {frame_w} × {frame_h} 像素画面内。")
        box = (left, top, left + width, top + height)
        display_width = width * pixel_aspect
        scale = min(1, 284 / display_width, 214 / height)
        image_w, image_h = max(1, round(display_width * scale)), max(1, round(height * scale))
    tile_w, tile_h = max(128, image_w) + 8, image_h + 26
    cols = min(4, slots)
    sheet = Image.new('RGB', (cols*tile_w, math.ceil(slots/cols)*tile_h), (24, 27, 31))
    draw = ImageDraw.Draw(sheet)
    seen = []
    with av.open(clip.path) as f:
        v = f.streams[clip.video_index]
        if args.consecutive:
            frames = consecutive_frames(f, v, clip.first_pts_s, begin, end, slots)
        else:
            frames = ((t, visible_frame(f, v, clip.first_pts_s, t)) for t in times)
        for j, (t, frame) in enumerate(frames):
            pt = float(frame.pts * frame.time_base) - clip.first_pts_s
            im = frame.to_image()
            if clip.rotation_ccw:
                im = im.rotate(clip.rotation_ccw, expand=True)
            if box is not None:
                im = im.crop(box)
            im = im.resize((image_w, image_h), Image.Resampling.LANCZOS)
            x, y = (j % cols)*tile_w, (j // cols)*tile_h
            sheet.paste(im, (x + (tile_w-image_w)//2, y+3))
            draw.text((x+5,y+image_h+6), stamp(pt), fill=(246,247,249))
            sample = {'picture_s': round(pt,6)}
            if t is not None:
                sample['requested_s'] = round(t,6)
            seen.append(sample)
    if not seen:
        raise ValueError("这段时间内没有新画面起始，请扩大区间。")
    if len(seen) < slots:
        sheet = sheet.crop((0, 0, min(cols, len(seen))*tile_w, math.ceil(len(seen)/cols)*tile_h))
    if box is not None:
        result['crop_xywh'] = args.crop
    with new_output(args.sheet, ('.jpg','.jpeg','.png')) as tmp:
        sheet.save(tmp, quality=93)
    result.update(sheet=str(Path(args.sheet).resolve()), samples=seen)
    return result


def ffmpeg_binary(explicit):
    if explicit:
        return str(Path(explicit).resolve(strict=True))
    local = shutil.which("ffmpeg")
    if local:
        return local
    bundled = Path(sys.prefix) / 'Library' / 'bin' / 'ffmpeg.exe'
    if bundled.is_file():
        return str(bundled)
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except (ImportError, RuntimeError):
        raise ValueError("请指定已安装的 FFmpeg 路径 --ffmpeg。")


def even(value):
    return max(2, 2*round(value/2))


def compare(args):
    binary = ffmpeg_binary(args.ffmpeg)
    ref, new = probe(args.reference), probe(args.remake)
    pair = (ref,new)
    starts = (args.ref_in,args.new_in)
    spans = [c.video_seconds-s for c,s in zip(pair,starts)]
    if min(starts) < 0 or min(spans) <= 0:
        raise ValueError("对齐起点必须在各自的视频内。")
    if args.height < 2 or args.height % 2:
        raise ValueError("单侧画面高度必须是正偶数。")
    rate = Fraction(args.fps or ref.reported_rate or 0)
    if rate <= 0:
        raise ValueError("请用 --fps 指定可用的输出帧率。")
    frame_steps = [1/float(Fraction(c.reported_rate)) for c in pair if c.reported_rate]
    tolerance = max([1/float(rate), *frame_steps])
    if args.duration is None and abs(spans[0]-spans[1]) > tolerance + 1e-6:
        raise ValueError(f"对齐后两片还分别有 {spans[0]:.3f} 和 {spans[1]:.3f} 秒，请核对起点或用 --duration 指定共同片段。")
    duration = min(spans) if args.duration is None else args.duration
    if not 0 < duration <= min(spans)+1e-6:
        raise ValueError("对比时长必须落在两条视频的共同部分内。")
    if any(c.transfer in (16,18) for c in pair):
        raise ValueError("检测到 HDR。请先为两侧制作同一色彩转换下的 SDR 审看副本，或在支持 HDR 的工程中做对比。")
    height, width = args.height, even(args.height*ref.display_aspect)
    filters = []
    span = f"{duration:.9f}"
    for i,(c,start) in enumerate(zip(pair,starts)):
        cut = c.first_pts_s + start
        w = min(width, even(height*c.display_aspect))
        h = min(height, even(width/c.display_aspect))
        filters.append(f"[{i}:{c.video_index}]setpts=PTS-({cut:.9f})/TB,"
                       f"fps=fps={rate}:start_time=0:round=near,trim=duration={span},"
                       f"scale={w}:{h}:flags=lanczos,setsar=1,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p[v{i}]")
    filters.append("[v0][v1]hstack=inputs=2:shortest=1[pair]")
    policy = args.audio
    if policy=='auto':
        policy = 'remake' if new.audio_index is not None else 'reference' if ref.audio_index is not None else 'none'
    audio_map = ['-an']
    if policy!='none':
        i = 0 if policy=='reference' else 1
        c = pair[i]
        if c.audio_index is None:
            raise ValueError(f"所选 {policy} 视频没有音轨。")
        cut = c.first_pts_s + starts[i]
        filters.append(f"[{i}:{c.audio_index}]asetpts=PTS-({cut:.9f})/TB,atrim=start=0:duration={span},"
                       f"aresample=async=1:first_pts=0,apad=whole_dur={span},atrim=duration={span}[sound]")
        audio_map = ['-map','[sound]','-c:a','aac','-b:a','192k']
    with new_output(args.output, ('.mp4',)) as tmp:
        subprocess.run([binary,'-nostdin','-v','error','-copyts','-i',ref.path,'-i',new.path,
                        '-filter_complex_threads','3','-filter_complex',';'.join(filters),
                        '-map','[pair]',*audio_map,'-c:v','libx264','-threads:v','4','-preset','fast','-crf','17',
                        '-t',span,'-pix_fmt','yuv420p','-movflags','+faststart',str(tmp)], check=True)
        check = probe(tmp)
        if (check.coded_size!=(width*2,height) or abs(check.video_seconds-duration)>1/float(rate)+1e-4
                or (check.audio_index is None)!=(policy=='none') or abs(check.first_pts_s)>0.0001):
            raise ValueError("对比片的画面或声音与选定范围不符，请检查时间戳。")
    return {'file':str(Path(args.output).resolve()),'left':ref.path,'right':new.path,
            'start_seconds':starts,'available_seconds':spans,'picture_seconds':check.video_seconds,
            'rate':str(rate),'audio':policy}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='action',required=True)
    read = sub.add_parser('inspect',help='读媒体信息，按实际画面时间抽帧')
    read.add_argument('input')
    read.add_argument('--sheet')
    read.add_argument('--count',type=int,default=12)
    selection = read.add_mutually_exclusive_group()
    selection.add_argument('--at',nargs='+',type=float)
    selection.add_argument('--consecutive',action='store_true',help='从起点开始，按实际播放顺序取最多 count 张连续画面')
    read.add_argument('--crop',nargs=4,type=int,metavar=('X','Y','W','H'),help='先裁局部再制作帧表，坐标取自转正后的画面像素')
    read.add_argument('--start',type=float,default=0)
    read.add_argument('--end',type=float)
    comp = sub.add_parser('compare',help='左原片，右新版，采用一条声音')
    comp.add_argument('reference')
    comp.add_argument('remake')
    comp.add_argument('output')
    comp.add_argument('--ref-in',type=float,default=0)
    comp.add_argument('--new-in',type=float,default=0)
    comp.add_argument('--duration',type=float)
    comp.add_argument('--height',type=int,default=540)
    comp.add_argument('--fps',help='帧率整数或分数，例如 30000/1001')
    comp.add_argument('--audio',choices=['auto','reference','remake','none'],default='auto')
    comp.add_argument('--ffmpeg')
    args=parser.parse_args()
    report = inspect(args) if args.action=='inspect' else compare(args)
    # Redirected Windows shells may use a code page that cannot print the source filename.
    encoding = (sys.stdout.encoding or '').lower().replace('-', '')
    print(json.dumps(report, ensure_ascii=encoding not in ('utf8', 'utf8sig', 'cp65001'), indent=2))


if __name__=='__main__':
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError, ZeroDivisionError) as exc:
        sys.exit(str(exc))
