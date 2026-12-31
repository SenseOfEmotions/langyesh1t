from pathlib import Path
import json
import os
import subprocess
import av
from library import ROOT, ff

def audio_seconds(path):
    with av.open(str(path)) as c:
        if not c.streams.audio: raise ValueError('这个文件没有可读取的音轨。')
        a = c.streams.audio[0]
        seconds = float(a.duration*a.time_base) if a.duration else (c.duration or 0)/1e6
        if seconds <= 0: raise ValueError('读不到这条音轨的长度。')
        return seconds


def can_hear(path):
    try: return audio_seconds(path) > 0
    except (OSError, ValueError): return False


def narration(lines, work, *, word_times=False):
    """Render new copy locally; preserve the spoken boundaries in the assembler's native SRT input."""
    work.mkdir(exist_ok=True, parents=True)
    texts = [s.strip() for s in lines if s.strip()]
    source = work/'lines.json'
    source.write_text(json.dumps(texts,ensure_ascii=False),'utf-8-sig')
    ps = Path(os.environ.get('SystemRoot','C:/Windows'))/'System32/WindowsPowerShell/v1.0/powershell.exe'
    proc = subprocess.run([str(ps),'-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
                           str(ROOT/'narrate-opening.ps1'),str(work),*(['-WordTimes'] if word_times else [])],
                          capture_output=True,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    if proc.returncode:
        raise ValueError('本机中文配音未完成，可以在「正文口播」上传录音。' if word_times else '本机中文配音未完成，可在片头卡里选择自己的录音。')
    files = [work/f'line-{i}.wav' for i in range(len(texts))]
    manifest = work/'lines.txt'
    manifest.write_text('\n'.join(f"file '{p.name}'" for p in files),'utf8')
    voice = work/'narration.wav'
    ff(['-f','concat','-safe','0','-i',manifest,'-ac','1','-ar','48000','-c:a','pcm_s16le',voice])
    def timestamp(t):
        ms=round(t*1000)
        return f'{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02},{ms%1000:03}'
    cues=[];at=0
    for i,(line,wav) in enumerate(zip(texts,files),1):
        end=at+audio_seconds(wav)
        cues.append(f'{i}\n{timestamp(at)} --> {timestamp(end)}\n{line}\n');at=end
    voice.with_suffix('.srt').write_text('\n'.join(cues),'utf-8-sig')
    for p in files: p.unlink()
    return voice
