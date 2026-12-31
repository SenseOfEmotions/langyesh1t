"""Render a frame-accurate landscape body stage using local Chrome/Edge, Canvas and WebGL2."""
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import json
import math
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile
import threading
import time

import imageio_ffmpeg
import numpy as np
from video_metadata import metadata

ENGINE=Path(__file__).with_name('body-stage')
FF=imageio_ffmpeg.get_ffmpeg_exe()
HIDDEN=getattr(subprocess,'CREATE_NO_WINDOW',0)

def ff(args):
    subprocess.run([FF,'-hide_banner','-loglevel','error','-nostdin','-y',*map(str,args)],check=True,creationflags=HIDDEN)

def browser():
    explicit=os.environ.get('LANGYE_BROWSER')
    if explicit and Path(explicit).is_file():return Path(explicit)
    for var in ('ProgramFiles','ProgramFiles(x86)','LOCALAPPDATA'):
        if not os.environ.get(var):continue
        for name in ('Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe'):
            p=Path(os.environ[var])/name
            if p.is_file():return p
    for candidate in ('google-chrome','chromium','chromium-browser','microsoft-edge'):
        found=shutil.which(candidate)
        if found:return Path(found)
    for path in ('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'):
        if Path(path).is_file():return Path(path)
    raise ValueError('原帧率舞台需要 Chrome、Chromium 或 Edge，可用 LANGYE_BROWSER 指定程序。')

def scan_panels(source):
    """Screen-space estimate for typical blue shop/scoreboard panels in King of Glory."""
    cmd=[FF,'-v','error','-i',str(source),'-an','-vf','fps=5,scale=96:54','-pix_fmt','rgb24','-f','rawvideo','-']
    proc=subprocess.Popen(cmd,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,creationflags=HIDDEN)
    hits=[];index=0
    try:
        while True:
            raw=proc.stdout.read(96*54*3)
            if not raw:break
            if len(raw)!=96*54*3:raise ValueError('界面预扫帧不完整。')
            r,g,b=np.frombuffer(raw,dtype=np.uint8).reshape(54,96,3)[4:44,11:87].astype(np.float32).transpose(2,0,1)
            ratio=((b>r*1.25)&(g>=r*1.07)&(g<118)).mean()
            # The river also has blue shadows. A panel covers most of the green field.
            if (g>b+4).mean()<.20 and (ratio>.67 or (ratio>.44 and np.median(b-r)>10 and np.median(g)<64)):
                a=max(0,index/5-.24);z=index/5+.36
                if hits and a<=hits[-1][1]+.05:hits[-1][1]=round(z,3)
                else:hits.append([round(a,3),round(z,3)])
            index+=1
        if proc.wait():raise ValueError('界面预扫未能解码素材。')
    finally:
        proc.stdout.close()
        if proc.poll() is None:proc.kill();proc.wait()
    return hits

def validate(plan,assets,duration):
    scenes=plan.get('scenes')
    if not isinstance(scenes,list):raise ValueError('舞台方案缺少 scenes。')
    previous=0.
    for scene in scenes:
        a,b=scene['start'],scene['end']
        if not all(type(v) in (int,float) and math.isfinite(v) for v in (a,b)) or not previous<=a<b<=duration+.025:
            raise ValueError('舞台段落应按时间排列且在原片时长内互不重叠。')
        previous=b;kind=scene['kind']
        if kind not in ('map','hero','card','timer','edge'):raise ValueError('不支持的舞台画面。')
        for field in ('title','detail','kicker','value','asset','back'):
            if not isinstance(scene.get(field,''),str):raise ValueError('舞台文字或素材编号无效。')
        if kind in ('hero','card') and (scene.get('asset') not in assets or (scene.get('back') and scene['back'] not in assets)):
            raise ValueError('舞台引用的本机图片不存在。')
        layout=scene.get('layout',{})
        if not isinstance(layout,dict):raise ValueError('构图需要提供主体、文字或小窗的位置。')
        for key,box in layout.items():
            if key not in ('subject','text','inset') or not isinstance(box,list):
                raise ValueError('无效的构图区域。')
            if not box:continue
            if len(box)!=3 or any(type(v) not in (int,float) or not math.isfinite(v) or not 0<=v<=1 for v in box) or box[2]<=0:
                raise ValueError('构图坐标应为 [x,y,宽]，取值 0 到 1，宽度大于零。')
            if key in ('text','inset') and box[0]+box[2]>1.001:
                raise ValueError('文字或小窗超出了画面右边。')
            if key=='inset' and box[1]+box[2]>1.001:raise ValueError('小窗超出了画面底边。')
        route=scene.get('route',[])
        if not isinstance(route,list) or any(not isinstance(pt,list) or len(pt)!=2 or any(type(v) not in (int,float) or not 0<=v<=1 for v in pt) for pt in route):
            raise ValueError('路线坐标须为 0 到 1 的点。')
        if kind=='map' and (plan.get('terrain') not in assets or len(route)<2):raise ValueError('沙盘需要真实地图及至少两个路线点。')
        if kind=='map' and plan.get('heightMap') and plan['heightMap'] not in assets:raise ValueError('高度图素材不存在。')
    for a,b in plan.get('protected',[]):
        if not 0<=a<b:raise ValueError('界面保护时段无效。')

def browser_pass(settings,assets,frames,progress=None):
    active=set(settings['active']);written=set();done=threading.Event();errors=[]
    nonce=secrets.token_urlsafe(24);prefix='/'+nonce+'/'
    names=('render.js','terrain.js','metal.js','card.vert','card.frag','card-geometry.f32','studio.png')
    routes={name:ENGINE/name for name in names}
    for i,(key,path) in enumerate(assets.items()):
        route='asset-'+str(i)+path.suffix.lower();routes[route]=path
        if path.suffix.lower() in ('.otf','.ttf','.ttc','.woff2'):settings['fonts'][key]=route
        else:settings['images'][key]=route
    html=b'<!doctype html><meta charset="utf-8"><script src="terrain.js"></script><script src="metal.js"></script><script defer src="render.js"></script>'
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def send_bytes(self,body,kind):
            self.send_response(200);self.send_header('Content-Type',kind);self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
        def do_GET(self):
            if not self.path.startswith(prefix):return self.send_error(404)
            name=self.path[len(prefix):]
            if not name:return self.send_bytes(html,'text/html')
            if name=='config':return self.send_bytes(json.dumps(settings,ensure_ascii=False).encode(),'application/json')
            if name.startswith('frame/') and name[6:].isdigit() and int(name[6:]) in active:
                return self.send_bytes((frames/f'{int(name[6:]):08d}.jpg').read_bytes(),'image/jpeg')
            if name in routes:
                kind='text/javascript' if name.endswith('.js') else 'application/octet-stream'
                return self.send_bytes(routes[name].read_bytes(),kind)
            self.send_error(404)
        def do_POST(self):
            if not self.path.startswith(prefix) or self.headers.get('Origin')!=origin:return self.send_error(403)
            name=self.path[len(prefix):];size=int(self.headers.get('Content-Length',0))
            if size<0 or size>16*1024*1024:return self.send_error(413)
            body=self.rfile.read(size)
            if name=='failed':errors.append(body.decode('utf8','replace')[:650]);done.set()
            elif name=='done':done.set()
            elif name.startswith('paint/') and name[6:].isdigit() and int(name[6:]) in active and body.startswith(b'\xff\xd8'):
                i=int(name[6:]);(frames/f'{i:08d}.jpg').write_bytes(body);written.add(i)
            else:return self.send_error(400)
            self.send_bytes(b'ok','text/plain')
    srv=ThreadingHTTPServer(('127.0.0.1',0),Handler);origin=f'http://127.0.0.1:{srv.server_port}'
    thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start()
    try:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
            proc=subprocess.Popen([str(browser()),'--headless=new','--no-first-run','--no-default-browser-check',
                 '--disable-background-timer-throttling','--disable-renderer-backgrounding','--enable-gpu',*(['--use-angle=d3d11'] if os.name=='nt' else []),
                 '--enable-unsafe-swiftshader','--user-data-dir='+profile,origin+prefix],stdin=subprocess.DEVNULL,
                 stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=HIDDEN)
            try:
                last=0;stamp=time.monotonic()
                while not done.wait(1):
                    if proc.poll() is not None:raise RuntimeError('舞台浏览器提前退出。')
                    if len(written)>last:
                        last=len(written);stamp=time.monotonic()
                        if progress:progress(f'舞台合成 {last}/{len(active)} 帧')
                    if time.monotonic()-stamp>90:raise TimeoutError('舞台浏览器没有继续输出画面。')
                if errors:raise ValueError(errors[0])
                if written!=active:raise ValueError('浏览器未交付完整的舞台画面。')
            finally:
                if proc.poll() is None:
                    if os.name=='nt':subprocess.run(['taskkill','/PID',str(proc.pid),'/T','/F'],capture_output=True,creationflags=HIDDEN)
                    else:proc.terminate()
                    try:proc.wait(timeout=10)
                    except subprocess.TimeoutExpired:proc.kill();proc.wait()
    finally:srv.shutdown();srv.server_close()

def render(source,dest,plan,assets,output_size,protected,*,start=0,length=None,progress=None):
    meta=metadata(source);rate=meta['rate'];fps=float(rate);w,h=output_size
    if w*9!=h*16:raise ValueError('本机舞台目前使用横版 16:9；其它画幅可通过 --body-movie 回传。')
    validate(plan,assets,meta['seconds'])
    if meta['frames'] and abs(meta['frames']/fps-meta['seconds'])>.06:raise ValueError('变帧率素材请用整帧成片回传。')
    first=round(start*fps);end=min(meta['frames'] or round(meta['seconds']*fps),round((start+length)*fps) if length is not None else 10**12)
    if not 0<=first<end:raise ValueError('小样时段超出素材。')
    avoid=[*protected,*plan.get('protected',[])]
    scenes=[dict(s,route=s.get('route',[])) for s in plan['scenes']]
    dst=Path(dest);dst.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='stage-',dir=dst.parent) as temp:
        tmp=Path(temp);parts=[];chunk=max(1,round(20*fps))
        # Only a short window of full-resolution source frames is held on disk at a time.
        for off in range(first,end,chunk):
            count=min(chunk,end-off);part=tmp/f'part-{len(parts)}.mp4';parts.append(part)
            indices=[i for i in range(count) if any(s['start']<=(off+i)/fps<s['end'] for s in scenes)
                     and not any(a<=(off+i)/fps<b for a,b in avoid)]
            srcargs=['-ss',f'{off/fps:.9f}','-i',source]
            scale=f'scale={w}:{h}:flags=lanczos:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1'
            encode=['-an','-frames:v',count,'-c:v','libx264','-threads','4','-preset','veryfast','-crf','16','-pix_fmt','yuv420p','-video_track_timescale',rate.numerator,part]
            if not indices:ff([*srcargs,'-vf',scale,*encode]);continue
            with tempfile.TemporaryDirectory(dir=tmp) as folder:
                frames=Path(folder)
                ff([*srcargs,'-an','-frames:v',count,'-vf',scale,'-fps_mode','passthrough',
                    '-c:v','mjpeg','-threads','3','-q:v','2','-start_number','0',frames/'%08d.jpg'])
                browser_pass(dict(width=w,height=h,fps=fps,offset=off,active=indices,scenes=scenes,images={},fonts={},
                                  terrain=plan.get('terrain'),heightMap=plan.get('heightMap')),assets,frames,progress)
                spans=[]
                for i in indices:
                    if spans and spans[-1][1]+1==i:spans[-1][1]=i
                    else:spans.append([i,i])
                enabled='+'.join(f'between(n,{a},{b})' for a,b in spans)
                graph=f"[0:v]{scale},setpts=PTS-STARTPTS[raw];[1:v]format=yuv420p,setpts=PTS-STARTPTS[stage];[raw][stage]overlay=shortest=1:enable='{enabled}'[out]"
                ff([*srcargs,'-framerate',str(rate),'-start_number','0','-i',frames/'%08d.jpg','-filter_complex_threads','3','-filter_complex',graph,'-map','[out]',*encode])
        (tmp/'parts.txt').write_text('\n'.join("file '"+p.name+"'" for p in parts),'ascii')
        output=tmp/'complete.mp4'
        audio=['-i',source] if length is None and not first else ['-ss',f'{first/fps:.9f}','-t',f'{(end-first)/fps:.9f}','-i',source]
        ff(['-f','concat','-safe','0','-i',tmp/'parts.txt',*audio,'-map','0:v','-map','1:a:0?','-c:v','copy',
            '-c:a','copy' if length is None else 'aac','-movflags','+faststart',output])
        actual=metadata(output)
        if actual['frames']!=end-first or abs(float(actual['rate'])-fps)>.07:raise ValueError('舞台输出的帧数或帧率异常。')
        os.replace(output,dst)
    return dict(frames=end-first,fps=str(rate),path=str(dst))
