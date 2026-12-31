"""Import just the public visual reference, without persisting a share URL or a soundtrack."""
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
import tempfile
import threading

import library as lib

_LOCK=threading.Lock()
_LIMIT=256*1024*1024
_ERRORS={
    'format':'请粘贴单条抖音视频的分享链接。',
    'browser':'读取公开视频需要本机 Edge 或 Chrome，也可选择本地参考视频。',
    'restricted':'该视频限制保存，请换一个有权使用的公开作品或从本地选择。',
    'size':'参考视频最长 5 分钟、最大 256 MB，长片请截取一段后从本地选择。',
    'incomplete':'参考画面读取中断，请重新读取或添加本地视频。',
    'unavailable':'没能读取公开画面。请核对网络和作品权限，或选择本地视频。'
}
_HIDE=getattr(subprocess,'CREATE_NO_WINDOW',0)


def source(url,out):
    folder=Path(__file__).resolve().parent
    runtime=folder.parents[2]/'素材'/'运行环境'/'node.exe'
    reader=folder/'highlight-reference.mjs'
    if not runtime.is_file() or not reader.is_file():
        raise ValueError('缺少素材库读取组件，请检查工作台版本。')
    env={k:v for k,v in os.environ.items() if k.upper() in {
        'SYSTEMROOT','WINDIR','PATH','LOCALAPPDATA','APPDATA','USERPROFILE','PROGRAMFILES',
        'PROGRAMFILES(X86)','PROGRAMW6432','COMSPEC','PATHEXT','SYSTEMDRIVE','HOMEDRIVE','HOMEPATH'}}
    env.update(TEMP=str(out),TMP=str(out))
    try:
        p=subprocess.run([runtime,reader],cwd=out,env=env,timeout=125,creationflags=_HIDE,
                         input=json.dumps(dict(url=url)).encode(),stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        data=json.loads(p.stdout) if len(p.stdout)<2048 else {}
    except subprocess.TimeoutExpired as exc:
        raise ValueError('读取链接超时，请稍后重试或添加本地视频。') from exc
    except (OSError,ValueError) as exc:
        raise ValueError(_ERRORS['unavailable']) from exc
    if not isinstance(data,dict):
        raise ValueError(_ERRORS['unavailable'])
    if p.returncode or data.get('reason'):
        raise ValueError(_ERRORS.get(data.get('reason'),_ERRORS['unavailable']))
    return data


def import_reference(req):
    url=req.get('url') if isinstance(req,dict) else None
    if not isinstance(url,str) or not re.fullmatch(
            r'https://(?:v\.douyin\.com/[a-zA-Z0-9_-]{3,96}/|www\.douyin\.com/video/[0-9]{10,23})',url):
        raise ValueError(_ERRORS['format'])
    if not _LOCK.acquire(blocking=False):
        raise ValueError('已有参考视频正在读取，请稍后再试。')
    try:
        with tempfile.TemporaryDirectory(prefix='reference-',dir=lib.DATA) as name:
            out=Path(name)
            data=source(url,out)
            ident,duration=data.get('id'),data.get('duration')
            clip=out/'source.mp4'
            if (not isinstance(ident,str) or not re.fullmatch('[0-9]{10,23}',ident) or
                    type(duration) not in (float,int) or not .24<=duration<=300 or
                    not clip.is_file() or clip.resolve()!=clip or not 0<clip.stat().st_size<=_LIMIT):
                raise ValueError(_ERRORS['incomplete'])
            key=lib.uid()
            movie=lib.DATA/'media'/(key+'.mp4')
            poster=lib.DATA/'covers'/(key+'.jpg')
            try:
                # Decode only this verified local MP4. No linked streams, sidecar files or audio.
                args=[lib.FF,'-nostdin','-hide_banner','-loglevel','error','-n','-protocol_whitelist','file',
                      '-f','mov','-enable_drefs','0','-i',clip,'-t','300','-map','0:v:0','-an','-sn','-dn',
                      '-map_metadata','-1','-map_chapters','-1','-vf',
                      'fps=24,scale=960:960:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1',
                      '-c:v','libx264','-threads','3','-preset','veryfast','-crf','22','-pix_fmt','yuv420p',
                      '-movflags','+faststart',movie]
                subprocess.run(args,timeout=160,check=True,cwd=out,stdout=subprocess.DEVNULL,
                               stderr=subprocess.DEVNULL,creationflags=_HIDE)
                seconds,cover,stats=lib.cover_and_stats(key,movie)
                if not math.isfinite(seconds) or seconds<.24 or abs(seconds-duration)>max(.5,duration*.01):
                    raise ValueError(_ERRORS['incomplete'])
                row=dict(id=key,workspace='highlights',kind='参考',role='击杀秀',family='自选',mode='source',
                    name='抖音参考 · '+ident[-6:],path=str(movie),seconds=seconds,poster=cover,stats=stats,mine=True)
                result=lib.public(row)
                import creator_original
                digest=hashlib.sha256()
                with clip.open('rb') as stream:
                    for chunk in iter(lambda:stream.read(1024*1024),b''):
                        digest.update(chunk)
                creator_original.record_origin(key,digest.hexdigest())
                lib.record(row)
                return result
            except Exception as exc:
                movie.unlink(missing_ok=True);poster.unlink(missing_ok=True)
                raise ValueError('参考画面校验未通过，请重试或选择其他公开作品。') from exc
    finally:
        _LOCK.release()
