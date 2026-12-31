"""Tools for the editor Agent. All generated evidence stays inside its task folder."""
import argparse
import base64
import hashlib
from io import BytesIO
import json
import math
import os
import sqlite3
from pathlib import Path
import subprocess
import sys
import tempfile

import av
import imageio_ffmpeg
from PIL import Image, ImageChops, ImageDraw, ImageOps, ImageStat

from video_metadata import metadata

PROBE_VERSION=5


def repair_timeline(key, request, result, movie):
    """Adapt a chapterless creator export to the repair engine in memory only."""
    if (request.get('shelved') or result.get('engine')!='creative-agent'
            or result.get('id')!=key or movie.name!=key+'.mp4'
            or not movie.is_file() or movie.is_symlink() or movie.resolve()!=movie.absolute()):
        raise ValueError('无法确认原作品和成片，请刷新作品列表。')
    digest=(result.get('director') or {}).get('chosenDigest')
    if digest and sha(movie)!=digest:
        raise ValueError('原成片已变化，请先核对要返修的版本。')
    try:
        with av.open(str(movie),options={'protocol_whitelist':'file,pipe'}) as video:
            stream=next(s for s in video.streams.video if not (int(s.disposition)&1024))
            seconds=float(stream.duration*stream.time_base if stream.duration else (video.duration or 0)/1e6)
            if not math.isfinite(seconds) or seconds<=0 or next(video.decode(stream),None) is None:
                raise ValueError()
    except (OSError,StopIteration,ValueError,av.FFmpegError) as error:
        raise ValueError('成片没有可解码的画面或有效时长，请恢复原文件。') from error
    # Use the same full-length span as repair_review.adopt. No DB mutation.
    kind='击杀秀' if request.get('workspace')=='highlights' else '正文动效'
    span=dict(type=kind,name='整片',seconds=seconds,shots=1,refs={},captions=[])
    return dict(result,seconds=seconds,chapters=[span])


def read(path):
    return json.loads(path.read_text('utf-8-sig'))


def save(path, obj):
    with tempfile.NamedTemporaryFile(mode='w',encoding='utf8',dir=path.parent,delete=False) as f:
        json.dump(obj,f,ensure_ascii=False,indent=2,allow_nan=False)
    os.replace(f.name,path)


def probe(path, start, end, dest, *, collect_titles=False):
    """Seek by source time. Each row shows context and nearby consecutive changes."""
    dest.mkdir(parents=True,exist_ok=True)
    samples=[]
    span=end-start
    # About four images per second for short demonstrations, with a full
    # beginning-to-end overview capped at four contact sheets for long footage.
    count=min(24,max(4,math.ceil(span)))
    rows=6
    text_samples=[];text_times=[]
    with av.open(str(path)) as video:
        stream=video.streams.video[0]
        stream.thread_count=3
        base=float((stream.start_time or 0)*stream.time_base)
        decoded=None;current=-1000
        for index in range(count):
            if index%rows==0:
                board=Image.new('RGB',(4*300, min(rows,count-index)*196),'#17191d')
                draw=ImageDraw.Draw(board)
            delta=min(.25,.24*span/count)
            anchor=start+index*max(0,span-3*delta-.05)/(count-1)
            if decoded is None or anchor-current>1.6:
                video.seek(int((anchor+base)/stream.time_base),stream=stream)
                decoded=video.decode(stream)
            frame=None
            for col in range(4):
                at=min(end-.0001,anchor+delta*col)
                for new in decoded:
                    if new.time is None:continue
                    pts=new.time-base;current=pts
                    if pts>=end:break
                    if pts>=start-.0001:frame=new
                    if pts>=at-.0001:break
                if frame is None:continue
                actual=round(frame.time-base,4)
                samples.append(actual)
                if collect_titles and col in (1,3):
                    # Reuse the current decode. Small storyboards alone obscure Chinese names.
                    thumb_w=min(1080,round(640*frame.width/frame.height))
                    thumb_h=round(thumb_w*frame.height/frame.width)
                    view=frame.reformat(width=thumb_w,height=thumb_h,format='gray').to_ndarray()
                    region=Image.fromarray(view[round(thumb_h*.74):round(thumb_h*.97),:])
                    region.thumbnail((1040,164))
                    text_samples.append(region)
                    text_times.append(actual)
                scale=min(298/frame.width,168/frame.height)
                thumb=frame.reformat(width=max(2,round(scale*frame.width)),height=max(2,round(scale*frame.height)),format='rgb24').to_image()
                x,y=col*300,index%rows*196
                board.paste(thumb,(x+(300-thumb.width)//2,y+(168-thumb.height)//2))
                draw.text((x+7,y+170),f'{actual:.03f} s',fill='white')
            if index%rows==rows-1 or index==count-1:
                board.save(dest/f'{index//rows+1:02}.jpg',quality=90)
        audio=bool(video.streams.audio)
    if text_samples:
        for i in range(0,len(text_samples),12):
            page=Image.new('L',(1060,12*174),16)
            for j,im in enumerate(text_samples[i:i+12]):page.paste(im,((1060-im.width)//2,j*174+4))
            page.save(dest/f'文字取样-{i//12}.png',compress_level=2)
    if not samples:
        raise ValueError('所选时间段没有可读取的画面。')
    if audio:
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-v','error','-y','-nostdin',
                        '-ss',str(start),'-i',str(path),'-t',str(span),'-vn','-ac','1',
                        '-ar','24000','-b:a','64k',str(dest/'原声.mp3')],
                       check=True,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    return dict(frames=samples,textTimes=text_times,files=[str(p) for p in sorted(dest.glob('[0-9][0-9].jpg'))],
                audio=str(dest/'原声.mp3') if audio else None)


def prepare(task, folder):
    sheets=[]
    for row in [*task.get('sourceVideos', []), *task['videoReferences']]:
        path=Path(row['path'])
        evidence=row.get('evidence')
        if (not evidence or not all(Path(f).is_file() for f in evidence['files'])
                or (evidence.get('audio') and not Path(evidence['audio']).is_file())):
            evidence=probe(path,row['start'],row['end'],folder/row['id'])
        sheets.append({**row,**evidence})
    save(folder/'参考索引.json',sheets)
    return dict(正片数=len(task.get('sourceVideos', [])),参考数=len(task['videoReferences']),索引=str(folder/'参考索引.json'),
                说明='S 是可剪的正片，R 只用于观察。查看连续帧、原声和原视频，再记录如何适配本片。')


def inspect_video(path, target, need_sound):
    info=metadata(path)
    if (info['width'],info['height'])!=(target['width'],target['height']):
        raise ValueError(f"要求 {target['width']}×{target['height']}，实际 {info['width']}×{info['height']}。")
    fps=float(info['rate'])
    tolerance=max(.12,2/fps)
    if target.get('durationPolicy')=='bestMoments':
        limit=target['maxSeconds']
        floor=min(target.get('minSeconds',3),limit)
        if info['seconds']<=0 or not floor-tolerance<=info['seconds']<=limit+tolerance:
            raise ValueError(f"自动精选需要完整片段，片长应为 {floor:g} 至 {limit:g} 秒，实际 {info['seconds']:.3f} 秒。")
    elif abs(info['seconds']-target['seconds'])>tolerance:
        raise ValueError(f"要求 {target['seconds']:.3f} 秒，导出 {info['seconds']:.3f} 秒。")
    if target.get('sourceRate'):
        from fractions import Fraction
        if abs(fps-float(Fraction(target['sourceRate'])))>.07:
            raise ValueError('请按任务单中的原素材帧率重新导出。')
    if need_sound and not info['hasAudio']:
        raise ValueError('原素材有声音，当前成片缺少声音。')
    return {**info,'rate':str(info['rate'])}


def in_range(value, seconds):
    return type(value) in (float, int) and 0 <= value < seconds


def author_delivery(task, record):
    # Only the OpenCode dispatch can deliver without an outside verdict.
    # Bind the original author, task and actual candidate. Never label it approved.
    check = record.get('authorCheck')
    author = record.get('productionThread')
    return bool(task.get('dispatchMode') == 'opencode' and task.get('request', {}).get('aiRecipient') == 'opencode'
                and task.get('originalFilm', {}).get('version') in (3, 4)
                and record.get('authorDelivery') is True and record.get('task') == task.get('id')
                and author and record.get('attempt') and record.get('chosenDigest')
                and not record.get('chosenReview') and not record.get('passes')
                and (not check or check.get('digest') == record['chosenDigest'])
                and any(row.get('threadId') == author and row.get('completed')
                        and row.get('role') in ('导演创作', '原创动画编排') for row in record.get('records', [])))


def author_opinion(record):
    check = record.get('authorCheck') or {}
    return dict(verdict='技术检查', picture='本机已验证画面和解码。', sound='本机已核对所需音轨。',
                summary=check.get('reason') or '本机音画检查通过。', issues=[], moments=[], contrast='')


def validate_review(task, review, comparison=None, actual_seconds=None):
    """Validate the same evidence both at approval and on receipt in the creator."""
    if not isinstance(review,dict):
        raise ValueError('需要本轮复核记录。')
    refs=review.get('references',[])
    if not isinstance(refs,list) or any(not isinstance(r,dict) for r in refs):
        raise ValueError('请提供每条参考的观察和改编记录。')
    if [r.get('id') for r in refs]!=[r['id'] for r in task['videoReferences']]:
        raise ValueError('请按参考索引顺序逐条写出借鉴与取舍。')
    for r,src in zip(refs,task['videoReferences']):
        if (type(r.get('at')) not in (int,float) or not src['start']<=r['at']<src['end']
                or any(not isinstance(r.get(k),str) or not r[k].strip() for k in ('observed','adapted'))):
            raise ValueError(src['id']+' 需要范围内的原片秒数、画面依据和本片改法。')
    for k in ('picture','sound','changes'):
        if not isinstance(review.get(k),str) or not review[k].strip():
            raise ValueError('请说明实际画面、声音复核与改动。')
    if review.get('accepted') is not True:
        raise ValueError('尚有待处理的问题，请修正后继续核对。')
    spec=task.get('originalFilm',{})
    if spec.get('version',1)<2:
        return
    seconds=actual_seconds or spec['target']['seconds']
    high=task.get('workspace')=='highlights'
    sources={x['id']:x for x in task.get('sourceVideos',[])}
    moments=review.get('moments')
    if not isinstance(moments,list) or not moments:
        raise ValueError('请标出成片中的实际秒数，说明这一刻的画面、声音与取舍。')
    zones=set()
    for m in moments:
        if (not isinstance(m,dict) or not in_range(m.get('at'),seconds)
                or not all(isinstance(m.get(k),str) and m[k].strip() for k in ('seen','decision'))):
            raise ValueError('复看点需要有效的成片秒数、画面依据和剪辑取舍。')
        zones.add(int(m['at']*3/seconds))
        if high:
            src=m.get('source')
            if not isinstance(src,str) or src not in sources or not in_range(m.get('sourceAt'),sources[src]['end']):
                raise ValueError('请为击杀秀复看点标注对应的正片编号和原片秒数。')
    if seconds>=9 and not {0,1,2} <= zones:
        raise ValueError('请在成片前、中、后三段各记录至少一处实际复看点。')
    if high and not comparison:
        raise ValueError('请先用 --against 对照一个关键切点的两种剪法，备选只需覆盖这几秒。')
    if comparison and (not isinstance(comparison,dict) or not in_range(comparison.get('at'),seconds)
                       or not comparison.get('imageSha256')):
        raise ValueError('两个版本的对照记录无效，请重新比较。')


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream,'sha256').hexdigest()


def comparison_frames(path, center, seconds, offsets=(-.28,0,.28)):
    """Three time-aligned samples around a cut, including clips with a non-zero start PTS."""
    with av.open(str(path)) as video:
        stream=video.streams.video[0]
        base=float((stream.start_time or 0)*stream.time_base)
        for delta in offsets:
            at=max(0,min(center+delta,seconds-.001))
            video.seek(int((at+base)/stream.time_base),stream=stream,backward=True)
            frame=None
            for candidate in video.decode(stream):
                if candidate.time is None:
                    continue
                frame=candidate
                if candidate.time-base>=at-.0001:
                    break
            if frame is None:
                raise ValueError('对照片段读不到画面，请核对秒数。')
            yield ImageOps.pad(frame.to_image(),(368,207),color='#0c111b'),frame.time-base


def compare(movie, seconds, against, at, other_at, dest, window=None):
    if against.is_symlink() or not against.is_file() or against.resolve().parent != dest.parent.resolve():
        raise ValueError('请把备选剪法的 MP4 放在当前任务目录里。')
    duration=metadata(against)['seconds']
    if other_at is None:
        other_at=at
    if not in_range(at,seconds) or not in_range(other_at,duration):
        raise ValueError('请用 --at 指定成片秒数，局部小样用 --other-at 指定对应秒数。')
    if movie.resolve()==against.resolve():
        raise ValueError('请选择两种不同的剪法进行对照。')
    board=Image.new('RGB',(1112,480),'#0c111b')
    pen=ImageDraw.Draw(board)
    offsets=(-.28,0,.28)
    if window:
        # Never compare a full-film frame with a different moment at the edge of a short audition.
        offsets=tuple(max(window[0]-at,min(window[1]-at,t)) for t in offsets)
    top=list(comparison_frames(movie,at,seconds,offsets))
    bottom=list(comparison_frames(against,other_at,duration,offsets))
    differences=[]
    for col,((a,ta),(b,tb)) in enumerate(zip(top,bottom)):
        differences.append(sum(ImageStat.Stat(ImageChops.difference(a,b)).mean)/3)
        for row,(image,t,label) in enumerate(((a,ta,'A'),(b,tb,'B'))):
            x,y=col*372,row*240
            board.paste(image,(x,y))
            pen.text((x+10,y+214),f'{label}   {t:.03f} s',fill='#edf5ff')
    if max(differences)<.32:
        raise ValueError('对照点画面几乎相同，请定位有实际剪法差异的地方。')
    buffer=BytesIO()
    board.save(buffer,format='JPEG',quality=83,optimize=True)
    image=buffer.getvalue()
    (dest/'剪法对照.jpg').write_bytes(image)
    return dict(at=at,otherAt=other_at,otherSha256=sha(against),imageSha256=hashlib.sha256(image).hexdigest())


def reject_reference_copy(task, movie, digest):
    size=movie.stat().st_size
    for row in task['videoReferences']:
        ref=Path(row['path'])
        if not ref.is_file() or ref.stat().st_size!=size:
            continue
        with ref.open('rb') as src:
            if hashlib.file_digest(src,'sha256').hexdigest()==digest:
                raise ValueError('成片与参考 '+row['id']+' 完全相同。请结合本片人物和素材重新创作。')


def cover_design(task,movie,dest):
    """Collect the layout decision in this same editor turn, including reference image boards."""
    req=task.get('request',{})
    original=task['originalFilm']
    if not (req.get('generateCover') and not original.get('sampleWindow') and original.get('version',1)>=2
            and (req.get('coverReferences') or original.get('coverSkill')=='design-video-cover')):
        return None,None
    import film_cover
    from chat_decisions import DecisionFiles, NeedDecision, in_chat
    provider=DecisionFiles(dest/'封面设计')
    try:
        with in_chat(provider):
            images,info=film_cover.design(movie,req,dict(chapters=[],seconds=metadata(movie)['seconds']),dest,use_ai=True)
            if original.get('coverSkill')=='design-video-cover' and req.get('productionStyle')!='direct':
                import code_cover
                code_cover.review_pair(provider,images,info)
    except NeedDecision as pending:
        return pending.details,None
    return None,read(Path(provider.last['answerFile']))


def cover_delivery(task,movie,doc,summary,proof):
    """A completed film remains deliverable if its optional cover needs a separate retry."""
    if summary.get('coverError'):
        proof['coverError']=str(summary['coverError'])[:200]
        return None
    try:
        pending,answer=cover_design(task,movie,doc)
    except (ValueError,OSError,RuntimeError,subprocess.SubprocessError,sqlite3.Error) as exc:
        proof['coverError']=str(exc)[:200] or '封面预览失败。'
        return None
    if answer:proof['coverDesign']=answer
    return pending


def audit(task, movie, report, folder, against=None, at=None, other_at=None):
    if movie.suffix.lower()!='.mp4':raise ValueError('请验收实际导出的 MP4。')
    target=task['originalFilm']['target']
    info=inspect_video(movie,target,target['needsAudio'])
    # Demux/decode to the end, including audio. Stop on a corrupt stream.
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-nostdin','-v','error','-xerror','-i',str(movie),
                    '-map','0:v:0','-map','0:a:0?','-f','null','-'],check=True,
                   creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    digest=sha(movie)
    reject_reference_copy(task,movie,digest)
    dest=folder/'成片'/digest[:16]
    proof=dest/'检查记录.json'
    record=read(proof) if proof.is_file() else {}
    if record.get('id')!=task['id'] or record.get('sha256')!=digest:
        record={}
    version=task['originalFilm'].get('version',1)
    if report is None:
        evidence=probe(movie,0,info['seconds'],dest)
        record.update(id=task['id'],sha256=digest)
        if against:
            record['comparison']=compare(movie,info['seconds'],against,at,other_at,folder)
            (dest/'对照.jpg').write_bytes((folder/'剪法对照.jpg').read_bytes())
        save(proof,record)
        pending,_=cover_design(task,movie,dest)
        return dict(技术核对=info,画面与原声=evidence,coverTask=pending,
                    对照图=str(dest/'对照.jpg') if record.get('comparison') else None,
                    下一步='原速带声审看，定位问题，另存修订后复查。对照图上排 A 是候选，下排 B 是备选。确认要保留的版本后再用 --report 验收。')
    if version>=2 and not record:
        raise ValueError('请先单独 --check 实际候选视频并复看画面与声音，再对同一个文件提交审核记录。')
    review=read(report)
    comparison=record.get('comparison')
    validate_review(task,review,comparison,info['seconds'])
    result=dict(id=task['id'],sha256=digest,technical=info,review=review)
    pending,answer=cover_design(task,movie,dest)
    if pending:
        raise ValueError('请在当前任务内完成成片的双版封面设计，再验收。'+json.dumps(pending,ensure_ascii=False))
    if answer:
        result['coverDesign']=answer
    if comparison:
        image=(dest/'对照.jpg').read_bytes()
        if hashlib.sha256(image).hexdigest()!=comparison['imageSha256']:
            raise ValueError('对照图片与本轮检查不匹配，请重新比较。')
        result.update(comparison=comparison,comparisonImage=base64.b64encode(image).decode('ascii'))
    if len(json.dumps(result,ensure_ascii=False).encode('utf8'))>512*1024:
        raise ValueError('复核记录过长，请保留具体时间点与必要依据。')
    save(folder.parent/'原创审核.json',result)
    return dict(状态='导出检查通过',成片=info,记录=str(folder.parent/'原创审核.json'))


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('manifest',type=Path)
    parser.add_argument('--check',type=Path)
    parser.add_argument('--report',type=Path)
    parser.add_argument('--against',type=Path)
    parser.add_argument('--at',type=float)
    parser.add_argument('--other-at',type=float)
    args=parser.parse_args()
    task=read(args.manifest)
    if args.manifest.name=='对话任务.json' and args.manifest.parent.name==task['id']:
        os.environ['LANGYE_CREATOR_DATA']=str(args.manifest.resolve().parents[2])
    folder=Path.cwd()/'原创审片'
    folder.mkdir(exist_ok=True)
    if args.against and (not args.check or args.report):
        raise ValueError('请先用 --check 和 --against 比较剪法，再单独提交 --report。')
    stage='reviewing' if args.report else 'comparing' if args.against else 'checking' if args.check else 'inspecting'
    progress=folder.parent/'原创进度.json'
    save(progress,dict(id=task['id'],stage=stage))
    result=audit(task,args.check,args.report,folder,args.against,args.at,args.other_at) if args.check else prepare(task,folder)
    save(progress,dict(id=task['id'],stage='approved' if args.report else 'checked' if args.check else 'editing'))
    print(json.dumps(result,ensure_ascii=False))


if __name__=='__main__':
    try:main()
    except (OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError) as e:
        print(str(e),file=sys.stderr)
        sys.exit(1)
