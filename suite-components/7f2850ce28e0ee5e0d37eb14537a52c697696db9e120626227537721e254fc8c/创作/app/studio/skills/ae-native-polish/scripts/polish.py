"""Render isolated AE light and material layers. Python 3.10+, ffmpeg, ffprobe, numpy, OpenCV."""
from __future__ import annotations
import tempfile, argparse, contextlib, hashlib, json, math, os, re, shutil, subprocess as sp, sys, time
from pathlib import Path
from fractions import Fraction
import cv2
import numpy as np
cv2.setNumThreads(2)
HERE=Path(__file__).resolve().parent
if not (HERE/'ae_pass.py').is_file() and (HERE.parents[2]/'ae_pass.py').is_file():
    sys.path.insert(0,str(HERE.parents[2]))  # development tree
import ae_pass

def need(ok, message):
    if not ok: raise ValueError(message)
def read(file): return Path(file).read_text('utf-8-sig').strip()
def get(file): return json.loads(read(file))
def put(file, value): Path(file).write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n','utf-8')
def sha(file):
    h=hashlib.sha256()
    with Path(file).open('rb') as f:
        for b in iter(lambda:f.read(1<<20),b''):h.update(b)
    return h.hexdigest()
def newdir(path):
    d=Path(path).resolve()
    d.mkdir(parents=True,exist_ok=False)
    return d
def tools(ffmpeg=None):
    f=ffmpeg or os.getenv('AE_POLISH_FFMPEG') or os.getenv('LY_FFMPEG') or shutil.which('ffmpeg')
    need(f,'Set --ffmpeg to an FFmpeg executable. ffprobe is required too.')
    f=Path(f).resolve()
    q=f.with_name('ffprobe'+f.suffix)
    if not q.is_file() and shutil.which('ffprobe'):q=Path(shutil.which('ffprobe'))
    need(f.is_file() and q.is_file(),'ffmpeg/ffprobe missing')
    return str(f),str(q)
def ae_path(path):
    if path: exe=Path(path).resolve()
    else:
        dirs=Path(os.getenv('ProgramFiles','C:/Program Files'))/'Adobe'
        hits=sorted(dirs.glob('Adobe After Effects */Support Files/AfterFX.exe'))
        need(hits,'Use --ae with the path of AfterFX.exe.')
        exe=hits[-1]
    need(exe.is_file() and exe.name.lower() in ('afterfx.exe','afterfx.com'),'AfterFX.exe missing')
    return exe
def probe(ffprobe,src):
    cmd=[ffprobe,'-v','error','-show_streams','-show_format','-of','json',str(src)]
    try:return json.loads(sp.check_output(cmd))
    except json.JSONDecodeError:return json.loads(sp.check_output(cmd))
def inspect(ffprobe,src,allow_alpha=False):
    v=probe(ffprobe,src)
    films=[z for z in v['streams'] if z['codec_type']=='video' and not z.get('disposition',{}).get('attached_pic')]
    need(len(films)==1 and films[0]['index']==0,'Provide a single video track as the first stream.')
    x=films[0];fps=Fraction(x['avg_frame_rate'])
    n=int(x.get('nb_frames') or 0)
    need(allow_alpha or not x.get('pix_fmt','').startswith(('argb','rgba','bgra','abgr','gbrap','yuva')), 'Use AE directly to preserve source transparency.')
    need(fps>0 and n>0 and int(x['width'])%2==int(x['height'])%2==0,'Use a constant-frame-rate master with even dimensions and known frame count.')
    need(x.get('sample_aspect_ratio','1:1') in ('1:1','N/A','0:1'),'Anamorphic source: use a matching manual project.')
    need(not any(z.get('rotation') for z in x.get('side_data_list',[])),'Rotation metadata: use an upright master.')
    need(x.get('color_transfer') not in ('smpte2084','arib-std-b67') and x.get('color_space') in (None,'bt709','unknown','unspecified'),'Use the colour-managed AE route for HDR/non-709.')
    need(x.get('field_order') in ('progressive','unknown',None),'Interlaced source: use the manual route.')
    need(x.get('color_range') not in ('pc','jpeg'),'Full-range video: use the manual colour-managed route.')
    need(abs(float(x.get('start_time',0)))<.00051,'Non-zero start time. Check picture and audio timing manually.')
    # Verify presentation timestamps. An average frame rate alone can hide variable timing.
    raw=sp.check_output([ffprobe,'-v','error','-select_streams','v:0','-show_entries','packet=pts_time','-of','csv=p=0',str(src)])
    stamps=sorted(float(z.split(',')[0]) for z in raw.decode().splitlines() if z and z[0] in '0123456789-')
    need(len(stamps)==n and max(abs(z-i/float(fps)) for i,z in enumerate(stamps))<.00101,'Variable or incomplete timing: use the original NLE/AE timeline.')
    audio=[z for z in v['streams'] if z['codec_type']=='audio']
    need(len(audio)<=1 and all(int(z.get('channels',99))<=2 and abs(float(z.get('start_time',0)))<.0011 and abs(float(z.get('duration',n/float(fps)))-n/float(fps))<=max(.06,1/float(fps)) for z in audio),'Check multitrack or offset audio manually.')
    return dict(width=int(x['width']),height=int(x['height']),frames=n,fps=float(fps),rate=str(fps),
                audio=[(z['codec_name'],int(z['sample_rate']),z['channels']) for z in audio])
def vector(v,size):
    return isinstance(v,list) and len(v)==size and all(type(i) in (int,float) and 0<=i<=1 for i in v)
from catalog import LIGHT, DETAIL, EDITION, INDEX, set_defaults, build

def plan(data,n):
    need(isinstance(data,dict) and set(data)=={'events'},'Expected a JSON object containing events only.')
    ev=data['events'];need(isinstance(ev,list) and ev,'No events. First review the picture and identify the actual highlights.')
    for i,a in enumerate(ev):
        err='Invalid event '+str(i+1)+': '
        need(isinstance(a,dict) and set(a).issubset({'name','frames','from','to','radius','effects','strength','protect','tint','ink','shape','feather','angle','tilt','orbit'}),err+'keys')
        need(isinstance(a.get('frames'),list) and len(a['frames'])==3 and all(type(j)==int for j in a['frames']) and 0<=a['frames'][0]<a['frames'][1]<a['frames'][2]-1<n,err+'[start,peak,end-exclusive]')
        set_defaults(a)
        need(isinstance(a.get('name'),str) and 0<len(a['name'].strip())<=54 and all(ord(j)>=32 for j in a['name']),err+'name')
        f=a.get('frames')
        need(isinstance(f,list) and len(f)==3 and all(type(j)==int for j in f) and 0<=f[0]<f[1]<f[2]-1<n,err+'[start, peak, end-exclusive]')
        a.setdefault('to',a.get('from'));a.setdefault('strength',.82);a.setdefault('protect',[]);a.setdefault('tint',[.73,.66,1.])
        need(vector(a['tint'],3) and max(a['tint'])>.0,err+'RGB tint')
        need(vector(a.get('from'),2) and vector(a.get('to'),2) and vector(a.get('radius'),2) and min(a['radius'])>0,err+'normalized center or radius')
        need(type(a['strength']) in (int,float) and 0<a['strength']<=1.5,err+'strength')
        need(isinstance(a['protect'],list) and all(vector(x,4) and x[0]<x[2] and x[1]<x[3] for x in a['protect']),err+'protect')
        fx=a.get('effects')
        need(isinstance(fx,list) and fx and all(isinstance(k,str) and k in LIGHT|DETAIL for k in fx) and len(fx)==len(set(fx)),err+'effects')
        need(all(k in LIGHT for k in fx) or len(fx)==1,err+'use a separate event for each material treatment')
        a.setdefault('ink',[.036,.022,.088])
        a.setdefault('shape','outside' if fx[0]=='focus' else 'oval')
        a.setdefault('feather',.11 if a['shape']=='band' else .83)
        a.setdefault('angle',(-31 if fx[0] in ('foil','print','hatch') else 0));a.setdefault('tilt',0.)
        need(vector(a['ink'],3) and a['shape'] in ('oval','outside','band','frame'),err+'shape or ink colour')
        for key,lo,hi in [('angle',-360,360),('tilt',-360,360),('feather',0.,1.5)]:
            need(type(a[key]) in (float,int) and lo<=a[key]<=hi,err+key)
    ev.sort(key=lambda z:z['frames'][0])
    def windows(styles):
        chunks=[]
        for a in ev:
            if a['effects'][0] not in styles:continue
            lo,pk,hi=a['frames']
            if chunks and lo<=chunks[-1][1]:chunks[-1][1]=max(chunks[-1][1],hi)
            else:chunks.append([lo,hi])
        return chunks
    return ev,windows(LIGHT),windows(DETAIL)
def open_job(args):
    ff,fp=tools(args.ffmpeg)
    src=Path(args.source).resolve(strict=True)
    info=inspect(fp,src)
    events,spans,detail=plan(get(args.plan),info['frames'])
    need(bool(args.project)==bool(args.comp),'Provide --project and exact --comp together or omit both.')
    aep=Path(args.project).resolve(strict=True) if args.project else None
    if aep:need(aep.suffix.lower()=='.aep','Only a saved .aep is supported.')
    if args.inventory:
        available={line.split(' | ')[0] for line in read(args.inventory).splitlines()}
        absent=sorted({name for e in events for key in e['effects'] for name in INDEX[key]['plugins'] if name not in available})
        need(not absent,'Missing from local inventory: '+', '.join(absent))
    need(os.name=='nt','This launcher requires Windows. Use the manual steps on other systems.')
    exe=ae_path(args.ae)
    out=newdir(args.out)
    # Some localized AE builds mangle unicode paths in the render queue, even when AEP saves work.
    staging=out
    if not out.as_posix().isascii() or any(x in out.as_posix() for x in ' %[]#'):
        temp=Path(args.scratch or tempfile.gettempdir()).resolve()
        need(temp.as_posix().isascii() and not any(x in temp.as_posix() for x in ' %[]#') and temp.is_dir(),
             'Use --scratch with an existing short ASCII path for AE frame rendering.')
        staging=Path(tempfile.mkdtemp(prefix='ae-accents-',dir=str(temp)))
    if args.copy_source:src=Path(shutil.copy2(src,out/('Source'+src.suffix.lower())))
    peaks=sorted(set(a['frames'][1] for a in events))
    checks=peaks if len(peaks)<=9 else [peaks[round(i*(len(peaks)-1)/8)]for i in range(9)]
    cfg=dict(**info,dir=out.as_posix(),cache=staging.as_posix(),input=src.as_posix(),edition=EDITION,events=[build(e,info['width'],info['height'],info['fps']) for e in events],spans=spans,detailSpans=detail,mode=args.mode,
             aep=aep.as_posix() if aep else '',comp=args.comp or '',checks=checks,
             sourceSHA=sha(src))
    if args.mode=='render' and args.wait>0 and not args.keep_frames and ae_pass.supports(ff):
        cfg['passStorage']=ae_pass.MODE
    put(out/'plan.json',{'events':events});put(out/'session.json',cfg)
    code=read(HERE/'accents.jsx')
    job=out/'Launch.jsx'
    # The wrapper records ExtendScript syntax and startup errors as well as runtime failures.
    bootstrap="""#target aftereffects
(function(){
var dir=File($.fileName).parent;
function save(name,body){var f=File(dir.fsName+'/'+name);f.encoding='UTF-8';if(f.open('w')){f.write(body);f.close();}}
try{
var JOB=__CONFIG__;
dir=Folder(JOB.dir);
if(File(dir.fsName+'/state.txt').exists)return;
eval(__BODY__);
}catch(e){save('AE.log','ERROR '+e.toString()+' line '+e.line);save('state.txt','ERROR');}
})();"""
    # Only bundled code is evaluated. User text is serialized solely as data.
    job.write_text(bootstrap.replace('__BODY__',json.dumps(code,ensure_ascii=True),1).replace('__CONFIG__',json.dumps(cfg,ensure_ascii=True,allow_nan=False),1),'utf-8-sig')
    launch=job if staging==out else Path(shutil.copy2(job,staging/'Launch.jsx'))
    startup=sp.STARTUPINFO();startup.dwFlags |= sp.STARTF_USESHOWWINDOW;startup.wShowWindow=sp.SW_HIDE
    proc=sp.Popen([str(exe),'-m','-r',str(launch)],cwd=str(exe.parent),startupinfo=startup,stdin=sp.DEVNULL,
                  stdout=sp.DEVNULL,stderr=sp.DEVNULL,creationflags=sp.CREATE_NO_WINDOW)
    put(out/'launch.json',dict(pid=proc.pid,ae=str(exe),time=time.time()))
    print(f'Started new AE instance PID {proc.pid}. Not a success receipt. Check state.txt and AE.log in {out}',flush=True)
    if args.wait:
        stop=time.monotonic()+args.wait
        last=None;recognized=False
        while time.monotonic()<stop:
            state=read(out/'state.txt') if (out/'state.txt').exists() else 'Waiting for JSX startup'
            if args.known_note and not recognized and state=='Waiting for JSX startup':
                from startup_note import dismiss_duplicate
                recognized=dismiss_duplicate(proc)
                if recognized:print('Confirmed the previously identified duplicate Twixtor notice for this process only.',flush=True)
            if state!=last:print(state,flush=True);last=state
            if state=='DONE':break
            if state in ('BUSY','ERROR'):raise ValueError(read(out/'AE.log'))
            if proc.poll() is not None and state!='DONE':
                time.sleep(.9)
                if (out/'state.txt').exists() and read(out/'state.txt')=='DONE':break
                raise RuntimeError('AE process ended before completion. Do not retry until state.txt, AE.log and the application have been checked.')
            time.sleep(2)
        else:raise TimeoutError('No confirmed completion yet. Check only the launched process and its status before retrying.')
        ae_pass.completed(ff,cfg,out)
        if launch!=job and launch.is_file() and sha(launch)==sha(job):
            with contextlib.suppress(OSError):
                launch.unlink()
                staging.rmdir()

def stream(ff,src,width,height,limit=None):
    # ffmpeg opens Unicode paths consistently, even with an OpenCV build without wide paths.
    command=[ff,'-nostdin','-v','error','-threads','3','-noautorotate','-i',str(src),'-map','0:v:0',
             '-vf',f'scale={width}:{height}:flags=lanczos+accurate_rnd:in_color_matrix=bt709','-fps_mode','passthrough',
             *(['-frames:v',str(limit)] if limit else []),'-an','-pix_fmt','bgr24','-threads','2','-f','rawvideo','pipe:1']
    with sp.Popen(command,stdout=sp.PIPE) as proc:
        try:
            size=width*height*3
            while True:
                block=proc.stdout.read(size)
                if not block:break
                need(len(block)==size,'Partial decoded frame')
                yield np.frombuffer(block,'u1').reshape(height,width,3)
            need(proc.wait()==0,'Cannot decode source')
        finally:
            if proc.poll() is None:
                proc.stdout.close()
                proc.terminate()
                proc.wait()
def jpeg(path,img):
    cv2.imencode('.jpg',img,[cv2.IMWRITE_JPEG_QUALITY,96])[1].tofile(str(path))
def label(img,txt,x,y):
    cv2.putText(img,txt,(x,y),cv2.FONT_HERSHEY_DUPLEX,.51,(221,214,204),1,cv2.LINE_AA)
def contact(args):
    ff,fp=tools(args.ffmpeg)
    src=Path(args.source).resolve(strict=True)
    job=inspect(fp,src);n=job['frames']
    need(1<=args.count<=100,'count must be 1..100')
    key=set(int(k) for k in args.at.split(',')) if args.at else set(np.linspace(0,n-1,args.count,dtype=int))
    need(1<=len(key)<=100 and min(key)>=0 and max(key)<n,'Frame out of range or too many tiles')
    out=newdir(args.out)
    ratio=job['width']/job['height']
    w=max(8,round(min(416,450*ratio)));h=max(8,round(w/ratio))
    cols=min(len(key),max(1,min(6,1550//w)));bh=h+29
    grid=np.full((bh*math.ceil(len(key)/cols),cols*w,3),17,'u1')
    found=0
    for n0,frame in enumerate(stream(ff,src,w,h)):
        if n0 in key:
            x,y=found%cols*w,found//cols*bh
            grid[y:y+h,x:x+w]=frame
            label(grid,f'F{n0:05}    {n0/job["fps"]:.3f}s',x+6,y+h+20)
            found+=1
    need(found==len(key) and n0+1==n,'Decoded length mismatch')
    jpeg(out/'shots.jpg',grid);put(out/'source.json',job)
    print(json.dumps(job,ensure_ascii=False),out/'shots.jpg')
def png(path):
    im=cv2.imdecode(np.fromfile(str(path),dtype='u1'),cv2.IMREAD_UNCHANGED)
    need(im is not None and im.ndim==3 and im.shape[2]>=3,'Missing or incomplete image: '+str(path))
    return im[:,:,:3]
def down(im):
    return (im/257.).round().astype('u1') if im.dtype==np.uint16 else im


def frameset(job,folder,field):
    pattern="Pass_" if field=="spans" else "Detail_"
    sources={}
    for i,(a,b) in enumerate(job.get(field,[])):
        block=folder/(pattern+str(i))
        files=sorted(block.glob('*.png'))
        need(len(files)==b-a,f'Pass {i}: expected {b-a} files, got {len(files)}')
        ids=[int(re.search(r'(\d+)$',x.stem)[1]) for x in files]
        need(ids==list(range(ids[0],ids[0]+b-a)) and ids[0] in (a,0),'PNG numbering mismatch')
        for k,img in enumerate(files,a):
            sources[k]=img
    return sources

def unique(folder,stem):
    for n in range(1000):
        f=folder/(stem+('_'+str(n) if n else ''))
        try:f.mkdir();return f
        except FileExistsError:pass
    raise FileExistsError(folder)

def juxtapose(ff,job,folder,out):
    # Keep the original and the AE render aligned. Low-res crops alone can hide clipping.
    w,h=job['width'],job['height'];thumb=max(32,round(min(680,628*w/h)));tall=round(thumb*h/w)
    peaks=job['checks'];count=len(peaks)
    canvas=np.full((42+(tall+33)*count,thumb*2+6,3),16,'u1')
    label(canvas,'ORIGINAL',7,28);label(canvas,'AFTER EFFECTS',thumb+12,28)
    evidence=[]
    with contextlib.closing(stream(ff,job['input'],w,h,max(peaks)+1)) as frames:
        for i,before in enumerate(frames):
            if i not in peaks:continue
            dst=folder/'Proof'
            post=down(png(dst/f'after_{i}.png'))
            glow=down(png(dst/f'fx_{i}.png')) if job['spans'] else np.zeros_like(before)
            matte=before.astype('f4')
            if job.get('detailSpans'):
                art=cv2.imdecode(np.fromfile(dst/f'detail_{i}.png',dtype='u1'),cv2.IMREAD_UNCHANGED)
                need(art is not None and art.shape==(h,w,4) and art.dtype==np.uint16,'Missing RGBA material pass')
                alpha=art[:,:,3:]/65535.
                matte=matte*(1.-alpha)+art[:,:,:3]*(alpha/257.)
            need(before.shape==post.shape==glow.shape,'Different frame sizes')
            expected=255.-(255.-matte)*(255.-glow.astype('f4'))/255.
            mismatch=round(float(np.mean(abs(post-expected))),3)
            a=cv2.cvtColor(before,cv2.COLOR_BGR2GRAY)
            b=cv2.cvtColor(post,cv2.COLOR_BGR2GRAY)
            change0=np.maximum(np.abs(expected-before),glow)
            peak=int(change0.max())
            bright=float((b>=248).mean()-(a>=248).mean())
            change=float((np.max(change0,axis=-1)>6).mean())
            y=42+(tall+33)*len(evidence)
            label(canvas,f'F{i:05}   {i/job["fps"]:.3f} s',7,y+tall+22)
            for j,im in enumerate((before,post)):
                x=(thumb+6)*j
                canvas[y:y+tall,x:x+thumb]=cv2.resize(im,(thumb,tall),interpolation=cv2.INTER_AREA)
            evidence.append(dict(frame=i,light_max=peak,area=round(change,6),highlight_growth=round(bright,6),mean_error=mismatch))

    need(len(evidence)==count,'Missing proof frames')
    jpeg(out/'Compare.jpg',canvas);put(out/'proof.json',evidence)
    print('A/B',out/'Compare.jpg',flush=True)
    for f in evidence:
        if f['light_max']<8 or f['area']>(.84 if job.get('detailSpans') else .22) or f['highlight_growth']>.026:
            print('CHECK LIGHT:',f)
        need(f['mean_error']<7,'The rendered source or blend differs from the supplied master. Inspect the AE project/colour space.')
    need(max(z['light_max'] for z in evidence)>5,'No visible plugin pass. Recheck masks, timing and plugin status.')

def sequence(job,folder,out,field,ff=None):
    packed=ae_pass.assemble(ff,job,folder,out,field) if ff else None
    if packed:
        seq,values=packed
        return check_coverage(job,out,field=='detailSpans',seq,values)
    files=frameset(job,folder,field)
    detail=field=='detailSpans'
    if not files:return None
    w,h=job['width'],job['height']
    seq=out/('matte' if detail else 'plates');seq.mkdir()
    black=seq/'off.png'
    # The first plate fixes the channel count, bit depth and dimensions of the entire sequence.
    ref=cv2.imdecode(np.fromfile(str(next(iter(files.values()))),dtype='u1'),cv2.IMREAD_UNCHANGED)
    need(ref is not None and ref.shape[:2]==(h,w) and ref.dtype==np.uint16,'Expected 16-bit AE PNGs')
    zero=np.zeros_like(ref)
    if zero.ndim==3 and zero.shape[2]==4 and not detail:zero[:,:,3]=65535
    cv2.imencode('.png',zero)[1].tofile(str(black))
    values={}
    for n in range(job['frames']):
        f=files.get(n,black)
        if f!=black:
            v=cv2.imdecode(np.fromfile(str(f),dtype='u1'),cv2.IMREAD_UNCHANGED)
            need(v is not None and v.dtype==np.uint16 and v.shape[:2]==(h,w) and (not detail or v.shape[2]==4),f'Invalid image at {n}')
            values[n]=float((v[:,:,3] if detail else v[:,:,:3]).max())/65535.
        to=seq/f'{n:07d}.png'
        try:os.link(f,to)
        except OSError:shutil.copyfile(f,to)
    return check_coverage(job,out,detail,seq,values)

def check_coverage(job,out,detail,seq,values):
    coverage=[]
    for e in job['events']:
        if (e['effects'][0] in DETAIL)!=detail:continue
        a,k,b=e['frames'];q=max(values.get(i,0.) for i in range(a,b))
        coverage.append({'name':e['name'],'peak':round(q,4)})
    put(out.parent/('mask_coverage.json' if detail else 'light_coverage.json'),coverage)
    need(all(z['peak']>.014 for z in coverage),'One or more events are empty. Review coverage.')
    return seq


def audio_hash(ff,src):
    return sp.check_output([ff,'-v','error','-i',str(src),'-map','0:a:0','-c:a','copy','-f','hash','-hash','SHA256','-']).decode().strip()

def duration_values(job):
    n=Fraction(job['rate']).numerator
    return ['-video_track_timescale',str(n*1000 if n<1000 else n),'-movflags','+faststart']

def render_video(ff,fp,job,folder,out,seq,matte,with_layer):
    src=job['input']
    col=['-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-color_range','tv']
    work=out/'writing.mp4'
    target=out/'Polished.mp4'
    inputs=[];graph=[];extra=[];label0='base';idx=1
    depth='gbrp' if matte else 'gbrp16le'
    graph.append('[0:v:0]scale=in_color_matrix=bt709:in_range=tv:out_range=pc:flags=accurate_rnd+bilinear,format='+depth+',setpts=PTS-STARTPTS[base]')
    if matte:
        inputs+=ae_pass.input_args(matte,job['rate'])
        graph.append('[1:v]'+ae_pass.png_layout(matte)+'format=gbrap'+(',split[top][pixel]' if with_layer else '[top]'))
        graph.append('[base][top]overlay=format=gbrp:alpha=straight:shortest=1:repeatlast=0[paint]')
        if with_layer:
            graph.append('[pixel]format=argb[straight]')
            extra+=['-map','[straight]','-an','-c:v','qtrle','-threads:v','1','-pix_fmt','argb',*duration_values(job),str(out/'Material.mov')]
        label0='paint';idx+=1
    if seq:
        inputs+=ae_pass.input_args(seq,job['rate'])
        graph.append(f'[{idx}:v]'+ae_pass.png_layout(seq)+'format=gbrp16le'+(',split[fx][copy]' if with_layer else '[fx]'))
        graph.append(f'[{label0}]format=gbrp16le[linear]')
        graph.append('[linear][fx]blend=all_mode=screen:shortest=1:repeatlast=0,format=gbrp16le[lit]')
        if with_layer:
            graph.append('[copy]scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+bilinear,format=yuv444p10le[spare]')
            extra+=['-map','[spare]','-an','-c:v','prores_ks','-profile:v','4','-pix_fmt','yuv444p10le','-threads:v','3',*col,*duration_values(job),str(out/'Accents.mov')]
        label0='lit'
    graph.append(f'[{label0}]scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+lanczos,format=yuv420p[screen]')
    duration=duration_values(job)
    cmd=[ff,'-v','error','-n','-nostdin','-threads','3','-i',src,*inputs,'-filter_complex_threads','4','-filter_complex',';'.join(graph),'-map','[screen]',
         '-map','0:a:0?','-c:v','libx264','-threads:v','5','-preset','medium','-crf','14','-pix_fmt','yuv420p',
         '-g',str(round(job['fps'])),*col,*duration]
    passthrough=bool(job['audio']) and job['audio'][0][0]=='aac'
    if job['audio']:
        cmd+=['-c:a','copy'] if passthrough else ['-c:a','aac','-b:a','320k']
    cmd.append(str(work))
    cmd+=extra
    sp.run(cmd,check=True)
    test=inspect(fp,work)
    keys=['frames','rate','width','height']
    need(all(test[k]==job[k] for k in keys),'Output format mismatch')
    need(len(test['audio'])==len(job['audio']),'Missing audio')
    if job['audio']:
        need(tuple(test['audio'][0][1:])==tuple(job['audio'][0][1:]),'Audio rate or channel count changed.')
        test['audio_handling']='AAC packet copy' if passthrough else 'transcode to AAC'
        if passthrough:
            digest=audio_hash(ff,src)
            need(digest==audio_hash(ff,work),'Audio packet mismatch')
            test['unchanged_audio']=digest
    # Check every frame decodes and compare output treatment to the live master.
    errors=[];num=0
    for n,im in enumerate(stream(ff,work,job['width'],job['height'])):
        if n in job['checks']:
            reference=down(png(folder/'Proof'/f'after_{n}.png'))
            mae=float(cv2.absdiff(reference,im).mean())
            errors.append([n,round(mae,4)])
        num+=1
    need(num==job['frames'],'Output decode incomplete')
    test.update(decoded=num,peak_frame_MAE=errors)
    if with_layer:
        for file in [out/'Accents.mov',out/'Material.mov']:
            if file.is_file():
                tr=inspect(fp,file,allow_alpha=True)
                need(all(tr[k]==job[k] for k in keys),'Separate pass timing mismatch')
    put(out/'checks.json',test)
    need(max(row[1] for row in errors)<8,'Colour mismatch. Inspect source/AE blending and colour tags.')
    work.rename(target)
    print('VIDEO',target,flush=True)

def finish(args):
    import tempfile
    ff,fp=tools(args.ffmpeg)
    folder=Path(args.job).resolve(strict=True)
    job=get(folder/'session.json')
    need(folder==Path(job['dir']).resolve(),'Finish the original job directory before moving the package.')
    need(read(folder/'state.txt')=='DONE','After Effects is not done. Read state.txt and AE.log.')
    need((folder/'Finish.aep').stat().st_size>512 and 'LIVE ' in read(folder/'AE.log'),'Missing project or instantiated effects.')
    need(sha(job['input'])==job['sourceSHA'],'Source was changed after preparation.')
    out=unique(folder,'Review' if job['mode']=='preview' else 'Delivery')
    juxtapose(ff,job,folder,out)
    if job['mode']=='render':
        with tempfile.TemporaryDirectory(dir=out,prefix='processing-') as work:
            seq=sequence(job,folder,Path(work),'spans',ff)
            matte=sequence(job,folder,Path(work),'detailSpans',ff)
            render_video(ff,fp,job,folder,out,seq,matte,args.layer)
    report=read(folder/'AE.log').splitlines()
    live=[r for r in report if r.startswith(('LIVE ','UNAVAILABLE ','UNSUPPORTED ','FALLBACK '))]
    (out/'Effects.txt').write_text('\n'.join(live)+'\n','utf-8')
    print('PROJECT',folder/'Finish.aep')

def main():
    for stream0 in (sys.stdout,sys.stderr):
        if hasattr(stream0,'reconfigure'):stream0.reconfigure(encoding='utf-8',errors='backslashreplace')
    opt=argparse.ArgumentParser(description='AE local finishing, separate overlay comp and unchanged source')
    subs=opt.add_subparsers(dest='command',required=True)
    for name in ('inspect','run','finish'):
        a=subs.add_parser(name)
        a.add_argument('--ffmpeg',help='Path to ffmpeg. Uses PATH or AE_POLISH_FFMPEG by default.')
        if name in ('inspect','run'):
            a.add_argument('source')
            a.add_argument('--out',required=True,help='New output directory')
        if name=='inspect':
            a.add_argument('--at',help='Frame indices, comma-separated. Default: evenly spaced frames.')
            a.add_argument('--count',type=int,default=24)
        if name=='run':
            a.add_argument('--plan',required=True)
            a.add_argument('--ae')
            a.add_argument('--inventory',help='Optional local inventory.txt for an early missing effects check')
            a.add_argument('--scratch',help='Existing ASCII path for temporary AE images when the job path contains non-ASCII text')
            a.add_argument('--project')
            a.add_argument('--comp')
            a.add_argument('--mode',choices=('preview','render'),default='preview')
            a.add_argument('--keep-frames',action='store_true',help='Retain the classic full PNG sequence on render.')
            a.add_argument('--copy-source',action='store_true')
            a.add_argument('--known-note',action='store_true',help='With --wait only. Recognize one precisely matched informational duplicate Twixtor message on a known 25.5 setup.')
            a.add_argument('--wait',type=int,default=0)
        if name=='finish':
            a.add_argument('job')
            a.add_argument('--layer',action='store_true')
    args=opt.parse_args()
    if args.command=='run':open_job(args)
    elif args.command=='inspect':contact(args)
    else:finish(args)
if __name__=='__main__':
    try:main()
    except (ValueError,OSError,sp.CalledProcessError,RuntimeError) as e:raise SystemExit(str(e))
