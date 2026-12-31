"""Use only a public, separate audio rendition explicitly selected for transcription."""
from pathlib import Path
import ctypes
import math
import mmap
import os
import re
import shutil
import tempfile
from urllib import parse, request

import public_text

def permitted(url):
    u=parse.urlsplit(url)
    return (u.scheme=="https" and not u.username and not u.password and u.port in (None,443)
            and (u.hostname or "").endswith((".douyinvod.com",".zjcdn.com",".bytecdn.cn")))


class AudioRedirect(request.HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        if not permitted(newurl): raise ValueError("音轨地址不可用。")
        return super().redirect_request(req,fp,code,msg,headers,newurl)


def simplified(text):
    if os.name!="nt" or not text: return text
    convert=ctypes.windll.kernel32.LCMapStringEx
    # Let Windows size the UTF-16 buffer, including surrogate pairs.
    size=convert("zh-CN",0x02000000,text,-1,None,0,None,None,0)
    if size:
        buffer=ctypes.create_unicode_buffer(size)
        if convert("zh-CN",0x02000000,text,-1,buffer,size,None,None,0): return buffer.value
    return text


def script(uid,transcribe):
    track=public_text.browser("audio",uid)
    if track.get("id")!=uid or not track.get("urls") or not track.get("duration",0)>0:
        raise ValueError("这次未读到可单独听写的音轨，可稍后重新提取。")
    expected=track.get("size",0)
    if not isinstance(expected,int) or expected<=0:
        raise ValueError("播放器没有返回可核实的音轨长度。")
    opener=request.build_opener(AudioRedirect())
    with tempfile.TemporaryDirectory(prefix="lyz-creator-audio-") as tmp:
        path=Path(tmp)/"speech.m4a"
        if shutil.disk_usage(tmp).free<expected:raise ValueError("临时目录空间不足，无法读取独立音轨。")
        for url in track["urls"]:
            if not permitted(url): continue
            try:
                req=request.Request(url,headers={"Referer":"https://open.douyin.com/","User-Agent":"Mozilla/5.0"})
                with opener.open(req,timeout=25) as res, path.open("wb") as out:
                    while chunk:=res.read(512*1024):
                        if out.tell()+len(chunk)>expected:raise ValueError("实际音轨与播放器返回的长度不符。")
                        out.write(chunk)
                if path.stat().st_size!=track["size"]: continue
                with path.open("rb") as f,mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as data:
                    if not re.search(rb"hdlr.{8}soun",data,re.S) or re.search(rb"hdlr.{8}vide",data,re.S):
                        continue
                break
            except (OSError,ValueError): continue
        else: raise ValueError("播放器没有返回可核实的独立音轨。")
        duration=track["duration"]
        parts=[]
        for start in range(0,math.ceil(duration),900):
            try:parts.append(transcribe(path,start,min(start+900,duration)))
            except ValueError as exc:
                if "接近静音" not in str(exc) and "未识别到可用" not in str(exc):raise
        raw="\n".join(parts)
        text=re.sub(r"^\[\d+:\d+\.\d+–\d+:\d+\.\d+\]\s*","",raw,flags=re.M).strip()
        if not text: raise ValueError("音轨中没有识别出清晰口播。")
        return dict(text=simplified(text),coverage="独立音轨听写，待校对",source="https://www.douyin.com/video/"+uid,
                    evidence="抖音公开独立音轨 · 本机语音识别")

