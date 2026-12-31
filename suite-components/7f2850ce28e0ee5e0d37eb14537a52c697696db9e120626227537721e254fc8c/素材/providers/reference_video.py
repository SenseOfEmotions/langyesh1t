"""Resolve one public video and prepare only the file requested by the editor."""
import ipaddress
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import time
import threading
from html.parser import HTMLParser
from urllib.parse import parse_qs, urlencode, urlsplit, urljoin

TOOLS = Path(__file__).resolve().parents[1] / "运行环境" / "video"
FFMPEG = str(TOOLS / "ffmpeg.exe")
sys.path.insert(0, str(Path(__file__).resolve().parent))
from format_priority import marked, preference, video_rank
sys.path.insert(0, str(TOOLS / "yt_dlp-2026.12.12-py3-none-any.whl"))
from yt_dlp import YoutubeDL
from yt_dlp.downloader.http import HttpFD
from yt_dlp.downloader.hls import HlsFD

MAX_BYTES = 2 * 1024 ** 3
class UserError(Exception):
    pass

def emit(**event):
    print(json.dumps(event, ensure_ascii=True, allow_nan=False), flush=True)

def public_ip(value):
    ip = ipaddress.ip_address(value)
    if ip.version == 6:
        if ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        elif ip.sixtofour or ip.teredo or ip in ipaddress.ip_network("64:ff9b::/96"):
            return False
    return ip.is_global and not ip.is_multicast and not ip.is_reserved

_resolve = socket.getaddrinfo
_dns = threading.local()
_mapped_range = ipaddress.ip_network("198.18.0.0/15")
_catalog_hosts = ("bilibili.com","b23.tv","bilivideo.com","bilivideo.cn","douyin.com",
                  "iesdouyin.com","douyinvod.com","rgpub.io","gtimg.cn","gtimg.com","mdn.mozilla.net")

def resolve_catalog_host(host, port, *args, **kwargs):
    _dns.mapped = set()
    result = _resolve(host, port, *args, **kwargs)
    name = str(host).lower().rstrip(".")
    if str(port) == "443" and any(name == d or name.endswith("." + d) for d in _catalog_hosts):
        # Some desktop DNS proxies return benchmarking addresses for public HTTPS hosts.
        _dns.mapped = {r[4][0] for r in result if ipaddress.ip_address(r[4][0]) in _mapped_range}
    return result

def guard(event, args):
    if event == "socket.connect":
        addr = args[1]
        if not isinstance(addr, tuple) or addr[1] not in (80, 443):
            raise UserError("只能读取公开网页和媒体地址")
        if not public_ip(addr[0]) and not (addr[1] == 443 and addr[0] in getattr(_dns, "mapped", ())):
            raise UserError("只能读取公开网页和媒体地址")
    elif event == "subprocess.Popen":
        # Network access is confined to Python. FFmpeg only receives our local inputs.
        if os.path.normcase(str(args[0])) != os.path.normcase(FFMPEG) or any(
            "://" in str(arg) for arg in (args[1] if isinstance(args[1], list) else [args[1]])
        ):
            raise FileNotFoundError("External helper unavailable")

def normalize(value):
    p = urlsplit(value)
    if p.scheme not in ("http", "https") or not p.hostname or p.username or p.password or p.port not in (None, 80, 443):
        raise UserError("请粘贴公开的网页或视频链接")
    if p.hostname in ("www.douyin.com", "douyin.com", "www.iesdouyin.com"):
        m = re.search(r"/(?:video|shipin)/(\d+)", p.path)
        vid = m.group(1) if m else parse_qs(p.query).get("modal_id", [""])[0]
        if re.fullmatch(r"\d{10,23}", vid):
            return "https://www.douyin.com/video/" + vid
    return value

class Log:
    def debug(self, msg): pass
    def warning(self, msg): pass
    def error(self, msg): pass

def resolve_share(ydl, url):
    if urlsplit(url).hostname in ("v.douyin.com", "b23.tv", "bili2233.cn"):
        from yt_dlp.networking import Request
        with ydl.urlopen(Request(url)) as response:
            url = normalize(response.url)
    return url

def platform_preview(ydl, url):
    p = urlsplit(url)
    if p.hostname == "www.douyin.com" and re.fullmatch(r"/video/\d+", p.path):
        from yt_dlp.networking import Request
        api = "https://open.douyin.com/api/douyin/v1/video/get_iframe_by_video?" + urlencode({"video_id":p.path.split("/")[-1]})
        with ydl.urlopen(Request(api)) as response:
            data = json.loads(response.read(128 * 1024)).get("data", {})
        if data.get("video_title"):
            return dict(title=data["video_title"], url=url)
    if p.hostname in ("bilibili.com","www.bilibili.com","m.bilibili.com"):
        m = re.search(r"/video/(BV[A-Za-z0-9]+)",p.path)
        if m:
            from yt_dlp.networking import Request
            api = "https://api.bilibili.com/x/web-interface/view?" + urlencode({"bvid":m[1]})
            with ydl.urlopen(Request(api)) as response:
                data = json.loads(response.read(2 * 1024**2)).get("data") or {}
            if data.get("title"):
                return dict(title=data["title"],author=(data.get("owner") or {}).get("name"),duration=data.get("duration"),url=url)

def get_video(ydl, url):
    info = ydl.extract_info(url, download=False)
    if not info or info.get("_type") in ("playlist", "multi_video") or info.get("is_live") or info.get("live_status") == "is_upcoming":
        raise UserError("请打开一条已经发布的视频，再复制它的分享链接")
    formats = [f for f in (info.get("formats") or [info]) if f.get("url","").startswith(("https://","http://"))
               and urlsplit(f["url"]).port in (None, 80, 443)
               and f.get("protocol") in ("http", "https", "m3u8_native") and not f.get("has_drm") and f.get("ext") not in ("mhtml","vtt")]
    if not formats:
        raise UserError("来源未提供可下载的公开音视频，可以打开原页观看并记下时间点")
    return info, formats

def has_video(f):
    return f.get("vcodec") != "none" and f.get("ext") not in ("m4a","mp3","aac","ogg","opus","wav","flac")

def has_audio(f):
    return f.get("acodec") != "none"

def remote_tracks(formats):
    videos = sorted((f for f in formats if has_video(f)), key=lambda f: (
        *preference(f), has_audio(f), f["protocol"] in ("http","https"), f.get("height") or 0,
        str(f.get("vcodec")).startswith(("avc","h264"))), reverse=True)
    audio = [f for f in reversed(formats) if not has_video(f) and has_audio(f)]
    links = []
    def add(f, label):
        if f.get("protocol") == "m3u8_native": label += " · HLS 播放列表"
        if marked(f): label += " · 来源标有水印"
        elif not preference(f)[0]: label += " · 来源预览版"
        links.append({"url": f["url"], "label":label, "watermarked":marked(f)})
    if videos:
        f=videos[0]
        add(f,("视频" if has_audio(f) else "画面轨") + (f" · {f['height']}p" if f.get("height") else ""))
    if audio and (not videos or not has_audio(videos[0])):
        add(audio[0],"音频轨")
    if not links: raise UserError("来源未提供公开媒体链接")
    return links

class MediaLinks(HTMLParser):
    def __init__(self, base):
        super().__init__()
        self.base, self.found, self.player = base, {}, None
        self.embed = None
    def handle_starttag(self, tag, attrs):
        a=dict(attrs)
        if tag == "iframe" and a.get("src") and not self.embed:
            candidate = urljoin(self.base, a["src"])
            parsed = urlsplit(candidate)
            players = {("player.bilibili.com", "/player.html"), ("open.douyin.com", "/player/video"),
                       ("v.qq.com", "/txp/iframe/player.html")}
            if parsed.scheme == "https" and (parsed.hostname, parsed.path) in players:
                self.embed = candidate
        if tag in ("video","audio"):
            self.player=None if "nodownload" in (a.get("controlslist") or "").lower() else tag
        url=None
        if tag in ("video","audio","source") and self.player:
            url=a.get("src")
        elif tag=="a" and "download" in a:
            url=a.get("href")
        elif tag=="meta" and a.get("property") in ("og:video:url","og:video:secure_url","og:audio","og:audio:url"):
            url=a.get("content")
        if not url or len(self.found)>=12:return
        full=urljoin(self.base,url)
        p=urlsplit(full)
        ext=p.path.split(".")[-1].lower()
        if p.scheme in ("https","http") and p.hostname and not p.username and not p.password and ext in {
            "mp4","webm","mov","m3u8","mp3","m4a","wav","ogg","png","jpg","jpeg","webp","zip"}:
            self.found[full]=ext.upper()
    def handle_endtag(self, tag):
        if tag in ("video","audio"): self.player=None

def published_files(ydl, url):
    from yt_dlp.networking import Request
    with ydl.urlopen(Request(url)) as response:
        mime=response.headers.get("Content-Type","").lower()
        if mime.startswith(("image/","audio/","video/")):
            return {"links":[{"url":response.url,"label":mime.split(";")[0]}]}
        if "html" not in mime:return {}
        parser=MediaLinks(response.url)
        parser.feed(response.read(2*1024*1024).decode("utf8","replace"))
        if parser.found or parser.embed:
            return {"links":[{"url":u,"label":label} for u,label in parser.found.items()], "embed":parser.embed}
        return {}

def prepare(ydl, info, formats, mode, start, end):
    videos = [f for f in formats if has_video(f)]
    audio = [f for f in formats if has_audio(f) and not has_video(f)]
    if mode == "audio":
        choices = audio or [f for f in formats if has_audio(f)]
        if not choices: raise UserError("这个视频没有可提取的音轨")
        selected = [choices[-1]]
    else:
        if mode == "720":
            videos = [f for f in videos if int(f.get("height") or 0) <= 720]
        if not videos: raise UserError("这个来源没有所选画质的视频")
        main = max(reversed(videos), key=lambda f: video_rank(f, bool(audio)))
        selected = [main]
        if not has_audio(main) and audio:
            selected.append(audio[-1])
    if sum(f.get("filesize") or 0 for f in selected) > MAX_BYTES:
        raise UserError("单次下载上限为 2 GB，可选择较低画质")
    paths = []
    counts = [0 for _ in selected]
    last = 0
    for i, fmt in enumerate(selected):
        entry = {**info, **fmt}
        entry["http_headers"] = {**info.get("http_headers",{}), **fmt.get("http_headers",{})}
        downloader = (HlsFD if fmt["protocol"] == "m3u8_native" else HttpFD)(ydl, ydl.params)
        def progress(d):
            nonlocal last
            counts[i] = d.get("downloaded_bytes", 0)
            total = sum(counts)
            if total > MAX_BYTES: raise UserError("本次文件超过 2 GB，可选择较低画质")
            if time.monotonic() - last > 0.6:
                emit(stage="正在接收媒体", received=total)
                last = time.monotonic()
        downloader.add_progress_hook(progress)
        name = "input-" + str(i) + ".media"
        success, _ = downloader.download(name, entry)
        if not success or not Path(name).is_file(): raise UserError("来源传输中断，请重新下载")
        paths.append(name)
    emit(stage="正在整理音轨" if mode == "audio" else "正在合并画面和声音")
    args = [FFMPEG, "-nostdin", "-hide_banner", "-loglevel", "error", "-y"]
    for filename in paths:
        args.extend(["-protocol_whitelist","file,pipe","-format_whitelist","mov,matroska,mpegts,mp3,ogg,wav,flac,aac,flv,mpeg,avi,asf,ac3","-i",filename])
    if start or end is not None:
        args.extend(["-ss",str(start)])
        if end is not None:
            args.extend(["-t",str(end-start)])
    if mode == "audio":
        output = "result.m4a"
        args.extend(["-map","0:a:0","-vn","-c:a","aac","-b:a","192k"])
    else:
        output = "result.mp4"
        args.extend(["-map","0:v:0","-map", "1:a:0" if len(paths)>1 else "0:a:0?", "-c:v","copy","-c:a","aac"])
        if start or end is not None:
            args[args.index("-c:v")+1] = "libx264"
            args.extend(["-preset","veryfast","-pix_fmt","yuv420p"])
    command = args + ["-movflags","+faststart",output]
    run = subprocess.run(command, executable=FFMPEG, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    if run.returncode and mode != "audio":
        args[args.index("-c:v")+1] = "libx264"
        run = subprocess.run(args + ["-preset","veryfast","-pix_fmt","yuv420p","-movflags","+faststart",output], executable=FFMPEG, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    if run.returncode or not Path(output).is_file(): raise UserError("媒体无法转换为所选格式，可打开原页或选择其他文件")
    emit(file=output)

def main():
    request = json.load(sys.stdin)
    url = normalize(request["url"])
    # No browser profile, environment proxy, account or on-disk extractor cache.
    opts = {"quiet":True, "noprogress":True, "logger":Log(), "cachedir":False,
            "noplaylist":True, "playlistend":1, "extract_flat":"in_playlist", "proxy":"",
            "socket_timeout":12, "retries":1, "fragment_retries":1, "skip_unavailable_fragments":False,
            "hls_prefer_native":True, "external_downloader":{}, "fixup":"never", "ffmpeg_location":str(TOOLS),
            "remote_components":set(), "js_runtimes":{}, "usenetrc":False, "geo_bypass":False}
    sys.addaudithook(guard)
    socket.getaddrinfo = resolve_catalog_host
    with YoutubeDL(opts) as ydl:
        url = resolve_share(ydl, url)
        if request["action"] == "resolve":
            emit(url=url)
            return
        try:
            info, formats = get_video(ydl, url)
        except Exception as failure:
            if request["action"] == "links" and not any(w in str(failure).lower() for w in ("drm","login","private","protected","captcha","cookie","403")):
                found=published_files(ydl,url)
                if found:
                    emit(**found);return
            if request["action"] == "inspect":
                try:
                    preview = platform_preview(ydl, url)
                except Exception:
                    preview = None
                if not preview and urlsplit(url).hostname == "www.douyin.com" and re.fullmatch(r"/video/\d+", urlsplit(url).path):
                    preview = dict(title="抖音视频", url=url)
                if preview:
                    emit(**preview, video=False, audio=False, heights=[], low=False)
                    return
            raise
        if request["action"] == "links":
            emit(links=remote_tracks(formats))
        elif request["action"] == "inspect":
            video = [f for f in formats if has_video(f)]
            heights = sorted({int(f["height"]) for f in video if f.get("height")})
            choice = max(reversed(video), key=lambda f: video_rank(f, any(has_audio(t) and not has_video(t) for t in formats)), default=None)
            notice = ("来源标注了水印，请预览后再决定是否保存。" if choice and marked(choice)
                      else "来源仅提供预览版本。" if choice and not preference(choice)[0] else "")
            emit(notice=notice, title=str(info.get("title") or "视频参考")[:200], author=str(info.get("uploader") or info.get("creator") or "")[:100],
                 duration=info.get("duration"), heights=heights, video=bool(video), audio=any(has_audio(f) for f in formats),
                 low=any(f.get("height") and f["height"]<=720 for f in video), url=info.get("webpage_url") or url,
                 links=None if urlsplit(url).hostname=="www.douyin.com" else remote_tracks(formats))
        else:
            prepare(ydl, info, formats, request["mode"], request.get("start") or 0, request.get("end"))

try:
    main()
except Exception as error:
    if os.environ.get("REFERENCE_DIAGNOSTICS") == "1":
        for err in [error, *getattr(error, "unexpected_errors", [])]:
            print(type(err).__name__, re.sub(r"https?://\S+", "[source]", str(err))[:350], file=sys.stderr)
            import traceback
            for frame in traceback.extract_tb(err.__traceback__)[-6:]:
                print(Path(frame.filename).name, frame.name, frame.lineno, file=sys.stderr)
    message = str(error).lower()
    if isinstance(error, UserError): note = str(error)
    elif any(k in message for k in ("cookie","login","sign in","403","412","429","blocked","verification","forbidden","captcha")):
        note = "平台要求在浏览器中访问。可打开原页，用网页取材助手选择可见的视频，或先保存时间点。"
    elif "drm" in message: note = "此视频受平台保护，可打开原页观看并保存参考笔记。"
    elif any(k in message for k in ("unavailable","404","not found","unsupported","no video","requested format")):
        note = "没有找到可下载的公开媒体，可打开原页或粘贴视频文件链接。"
    else: note = "当前未能从来源取得媒体。可重试、打开原页，或使用网页取材助手。"
    emit(error=note)
    sys.exit(1)

