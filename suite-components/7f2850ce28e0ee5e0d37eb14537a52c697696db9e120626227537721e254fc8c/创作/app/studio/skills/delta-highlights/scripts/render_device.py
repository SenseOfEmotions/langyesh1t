"""Choose a working H.264 encoder for the actual frame size, then retry locally on device loss."""
from contextvars import ContextVar
from functools import wraps
import hashlib
import json
import os
from pathlib import Path
import subprocess as sp
import time
import sys
from uuid import uuid4

HIDE = getattr(sp, 'CREATE_NO_WINDOW', 0)
CPU = 'libx264'
NAMES = {'h264_nvenc':'NVIDIA NVENC', 'h264_qsv':'Intel Quick Sync',
         'h264_amf':'AMD AMF', CPU:'CPU x264'}
_fallback = ContextVar('render_cpu', default=False)
_picks = {}


def notify(label):
    # Use stderr so the JSON reply and the Skill's stdout remain unchanged.
    print('LY_RENDER '+label, file=sys.stderr, flush=True)


def options(name, quality, preset, threads):
    q = str(quality)
    if name == 'h264_nvenc':
        args = ['-preset','p5','-tune','hq','-rc','vbr','-cq',q,'-b:v','0']
    elif name == 'h264_qsv':
        args = ['-preset','medium','-global_quality',q]
    elif name == 'h264_amf':
        args = ['-quality','quality','-rc','cqp','-qp_i',str(quality-1),'-qp_p',q,'-qp_b',str(quality+1)]
    else:
        name, args = CPU, ['-preset',preset,'-crf',q,'-threads',str(threads)]
    return ['-c:v',name,*args]


def cache_file(exe, params):
    home = os.environ.get('LANGYE_TEST_COPIES') or os.environ.get('LANGYE_CREATOR_DATA')
    if not home:
        return
    try:
        binary = Path(exe).resolve(strict=True)
        stamp = (str(binary), binary.stat().st_mtime_ns, params, os.cpu_count(), os.environ.get('LANGYE_NVENC'))
        key = hashlib.sha256(str(stamp).encode()).hexdigest()[:24]
        return Path(home)/'渲染缓存'/('h264-2-'+key+'.json')
    except OSError:
        return


def bench(exe, w, h, args):
    # Include adapter initialization and color conversion. Encoder listings alone
    # cannot tell whether a driver, a free session and a usable device exist.
    count = max(18, min(96, 195000000//(w*h)))
    cmd = [exe,'-nostdin','-v','error','-f','lavfi','-i',f'testsrc2=size={w}x{h}:rate=60',
           '-frames:v',str(count),'-an',*args,'-pix_fmt','yuv420p','-f','null','-']
    start = time.perf_counter()
    try:
        p = sp.run(cmd,stdin=sp.DEVNULL,stdout=sp.DEVNULL,stderr=sp.DEVNULL,
                   timeout=7,creationflags=HIDE)
        if p.returncode == 0:
            return round((time.perf_counter()-start)*1000, 2)
    except (OSError,sp.TimeoutExpired):
        pass


def pick(exe, w, h, quality, preset, threads):
    if (_fallback.get() or os.environ.get('LANGYE_RENDER_DEVICE')=='cpu' or os.name!='nt'
            or w%2 or h%2 or min(w,h)<=0 or w*h*4>2147483647):
        return CPU
    params = w,h,quality,preset,threads
    key = str(exe),params,os.environ.get('LANGYE_NVENC')
    if key in _picks:
        return _picks[key]
    names = [name for name in NAMES if not (name=='h264_nvenc' and os.environ.get('LANGYE_NVENC')=='off')]
    file = cache_file(exe,params)
    if file:
        try:
            data = json.loads(file.read_text('utf8'))
            if data['pick'] in names and 0 <= time.time()-file.stat().st_mtime < 21600:
                _picks[key] = data['pick']
                return data['pick']
        except (TypeError,KeyError,ValueError,OSError):
            pass
    notify('首次比较可用编码器 · '+str(w)+'×'+str(h))
    scores = {}
    for name in names:
        ms = bench(exe,w,h,options(name,quality,preset,threads))
        if ms is not None:
            scores[name] = ms
    best = min(scores,key=scores.get) if scores else CPU
    _picks[key] = best
    if file and scores:
        try:
            file.parent.mkdir(parents=True,exist_ok=True)
            tmp = file.with_suffix('.'+uuid4().hex+'.tmp')
            tmp.write_text(json.dumps(dict(pick=best,ms=scores)),'utf8')
            os.replace(tmp,file)
        except OSError:
            pass
    return best


def encoder(exe,w,h,quality,preset='veryfast',threads=5):
    name = pick(exe,w,h,quality,preset,threads)
    notify('视频编码 · '+NAMES[name])
    return options(name,quality,preset,threads)


class DeviceLost(RuntimeError):
    pass


def encoding_error(args, message):
    if args[1] != CPU:
        raise DeviceLost(message)
    raise ValueError(message)


def retry_cpu(fn):
    @wraps(fn)
    def run(*args,**kwargs):
        try:
            return fn(*args,**kwargs)
        except DeviceLost:
            if _fallback.get():
                raise
            notify('显卡编码中断，保留剪辑方案并改用 CPU')
            token = _fallback.set(True)
            try:
                return fn(*args,**kwargs)
            finally:
                _fallback.reset(token)
    return run
