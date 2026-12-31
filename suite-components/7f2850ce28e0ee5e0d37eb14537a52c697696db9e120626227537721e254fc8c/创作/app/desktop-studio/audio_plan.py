from pathlib import Path
from difflib import SequenceMatcher
import ctypes
import codecs
import json
import re
import subprocess
import os
import shutil
from tempfile import TemporaryDirectory
import numpy as np

BASE = Path(__file__).resolve().parents[1] / 'runtime'
HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)


def simple_chinese(text):
    if not hasattr(ctypes, 'windll') or not text:
        return text
    buffer = ctypes.create_unicode_buffer(len(text) * 2 + 1)
    done = ctypes.windll.kernel32.LCMapStringEx('zh-CN', 0x02000000, text, len(text),
                                                buffer, len(buffer), None, None, 0)
    return buffer.value if done else text


def token_centres(segment,text):
    """Recover character timing even when a Chinese character spans several Whisper tokens."""
    def text_key(value):
        return ''.join(re.findall(r'[\w\u3400-\u9fff]+',value.casefold()))
    decoder=codecs.getincrementaldecoder('utf8')('replace')
    letters=[];times=[]
    pending=None
    for token in segment.get('tokens',[]):
        if token.get('id',99999)>=50257:continue
        stamp=token.get('offsets',{})
        start=stamp.get('from',-1)/1000;end=stamp.get('to',-1)/1000
        if start<0 or end<start:continue
        if pending is None:pending=start
        chars=text_key(simple_chinese(decoder.decode(token.get('text','').encode('utf8','surrogateescape'))))
        for i,c in enumerate(chars):
            times.append(pending+(end-pending)*(i+.5)/len(chars));letters.append(c)
        if not decoder.getstate()[0]:pending=None
    target=text_key(text)
    if not times or not target:return []
    known={}
    for a,b,n in SequenceMatcher(None,''.join(letters),target,autojunk=False).get_matching_blocks():
        for k in range(n):known[b+k]=times[a+k]
    if len(known)<max(1,len(target)*.65):return []
    indices=sorted(known)
    return [round(float(t),3) for t in np.interp(range(len(target)),indices,[known[k] for k in indices])]


def sidecar_lines(original,seconds):
    srt = original.with_suffix('.srt')
    if srt.is_file():
        def stamp(value):
            h,m,s = value.replace(',', '.').split(':')
            return 3600*int(h)+60*int(m)+float(s)
        body = srt.read_text(encoding='utf-8-sig', errors='replace').replace('\r','')
        rows = []
        for a,b,line in re.findall(r'(\d{2}:\d{2}:\d{2}[.,]\d+)\s*-->\s*(\d{2}:\d{2}:\d{2}[.,]\d+)[^\n]*\n([^\n]+(?:\n(?!\s*\n|\d+\s*\n)[^\n]+)*)',body):
            if stamp(b)>stamp(a) and stamp(a)<seconds:
                rows.append(dict(start=stamp(a),end=min(seconds,stamp(b)),text=line.strip().replace('\n',''),confidence=1.0))
        return rows
    return []


def captions(wave, original, seconds):
    rows=sidecar_lines(original,seconds)
    if rows:return rows,'同名 SRT'
    runtime = BASE/'speech'
    model = runtime/'ggml-small-q5_1.bin'
    if not model.is_file() or not (runtime/'whisper-cli.exe').is_file():
        return [], '节奏分析（未安装本地辨词模型）'
    # whisper.cpp's narrow Windows path API can read ASCII names relative to its CWD.
    with TemporaryDirectory(prefix='lyf-speech-') as temp:
        folder=Path(temp)
        for source,name in [(model,'model.bin'),(wave,'audio.wav')]:
            try:os.link(source,folder/name)
            except OSError:shutil.copyfile(source,folder/name)
        cmd=[str(runtime/'whisper-cli.exe'),'-m','model.bin','-f','audio.wav','-l','auto','-t','5',
             '-ojf','-of','words','-ml','180','-ng']
        result=subprocess.run(cmd,cwd=folder,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,creationflags=HIDDEN)
        if result.returncode or not (folder/'words.json').is_file():
            raise ValueError(f'本地语音识别没有生成结果（退出码 {result.returncode}）。')
        data=json.loads((folder/'words.json').read_bytes().decode('utf-8',errors='surrogateescape'))
    rows = []
    for segment in data.get('transcription',[]):
        decoded=segment['text'].encode('utf8','surrogateescape').decode('utf8','replace')
        text = simple_chinese(decoded.strip()).replace('�','')
        for wrong,right in [('绝美航天','绝密航天'),('烂载','烂仔'),('一小伯大','以小博大'),('门工之路','猛攻之路')]:
            text=text.replace(wrong,right)
        text=re.sub(r'[在再]数[到道](?=等[我你他人]|集合|汇合|会合)','在鼠道',text)
        scores = [t['p'] for t in segment.get('tokens',[]) if t.get('id',99999)<50257]
        confidence = round(float(np.mean(scores)),3) if scores else 0
        t0,t1 = (max(0,min(seconds,segment['offsets'][k]/1000)) for k in ('from','to'))
        if (t1<=t0 or confidence<.60 or not text or re.fullmatch(r'[（(\[【].*[）)\]】]|[♪♫\s.]+',text)
                or re.search(r'字幕组|感谢观看|字幕由|请订阅|ご視聴|amara\.org|subtitles by|^(music|音乐|bgm)[.。!\s]*$',text,re.I)):
            continue
        row=dict(start=round(t0,3),end=round(t1,3),text=text,confidence=confidence)
        timing=token_centres(segment,text)
        if timing:row['letterTimes']=timing
        rows.append(row)
    return rows,'本机 Whisper Small'
