"""Choose a cover from the final edit, using its actual shots and editorial context."""
import json
import math
import os
import re
import shutil
import subprocess
import time
import wave
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

import av
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

import library
import cover_refs
import cover_art
from chat_decisions import atomic_json
from video_cover import COVER_SIZES, cover_path, frame_layout, quality, read_frame, save_jpeg


POSITIONS=('top-left','top-right','bottom-left','bottom-right')
GENERIC={'片头','片尾','正文','正文动效','击杀秀','我的击杀秀','精彩时刻','未命名作品','开场','收尾'}


def clean(text,limit=120):
    return ' '.join(str(text or '').split())[:limit]


def movie_stamp(path):
    stat=path.stat()
    return [stat.st_size,stat.st_mtime_ns]


def spread(values,count):
    if len(values)<=count:return values
    return [values[round(i*(len(values)-1)/(count-1))] for i in range(count)]


def intervals(result,duration):
    """All offsets below are on the exported movie, including chapter-local opening cues."""
    sections=[];at=0.
    def add(ch,start,end):
        if end<=start:return
        parts=ch.get('segments') or []
        if parts:
            cursor=start
            for part in parts:
                a=start+float(part['startSeconds']) if 'startSeconds' in part else cursor
                cursor=min(end,a+float(part.get('seconds',0)));add(part,a,cursor)
            return
        native=ch.get('assembly') or {}
        speech=[(start+float(c['start']),min(end,start+float(c['end'])),clean(c['text'])) for c in native.get('captions',[])
                if isinstance(c,dict) and c.get('text') and 'start' in c and 'end' in c]
        captions=[clean(w) for w in ch.get('captions',[]) if isinstance(w,str) and w.strip()]
        shot_starts=[float(s['start']) for s in ch.get('shotEffects',[]) if 'start' in s]
        shot_starts.extend(float(s['cue']) for s in native.get('shots',[]) if isinstance(s.get('cue'),(float,int)))
        edges=sorted({start,end,*[start+t for t in shot_starts if 0<t<end-start]})
        sections.append(dict(name=clean(ch.get('name')),start=start,end=end,speech=speech,captions=captions,
                             shots=list(zip(edges,edges[1:]))))
    for ch in result.get('chapters') or []:
        stop=min(duration,at+float(ch.get('seconds',0)));add(ch,at,stop);at=stop
    if not sections:add({},0,duration)
    return sections


def add_spoken_context(movie,sections,work):
    """Read the soundtrack when there is no script. Cache timed speech against this export."""
    import audio_plan
    missing=[s for s in sections if not s['speech']]
    if not missing:return
    speech_dir=audio_plan.BASE/'speech'
    if not all((speech_dir/k).is_file() for k in ('whisper-cli.exe','ggml-small-q5_1.bin')):return
    stamp=movie_stamp(movie);cache=work/'封面口播摘录.json'
    try:
        saved=json.loads(cache.read_text('utf8')) if cache.is_file() else {}
        rows=saved.get('rows') if saved.get('movie')==stamp else None
    except (OSError,ValueError):rows=None
    if rows is None:
        rows=[]
        # Sample several sections in long films. The source time is retained for each quote.
        windows=[(s['start'],s['end']) for s in missing]
        if sum(b-a for a,b in windows)>64:
            windows=spread([(a+(b-a)*f,min(b,a+(b-a)*f+14)) for a,b in windows for f in ((.12,.46,.76) if b-a>30 else (0,))],4)
        try:
            with TemporaryDirectory(prefix='lyf-cover-voice-') as temp:
                wav=Path(temp)/'voice.wav'
                for start,end in windows:
                    library.ff(['-ss',start,'-i',movie,'-map','0:a:0','-vn','-t',end-start,'-ac','1','-ar','16000','-c:a','pcm_s16le',wav])
                    with wave.open(str(wav),'rb') as w:pcm=np.frombuffer(w.readframes(w.getnframes()),dtype='<i2')
                    if not pcm.size or np.abs(pcm.astype('float32')).mean()<18:continue
                    words,_=audio_plan.captions(wav,wav,end-start)
                    for bit in words:
                        text=clean(bit.get('text'));confidence=bit.get('confidence',0)
                        if confidence>=.65 and len(text)>=2 and not re.fullmatch(r'[\[【(（].*[\]】)）]',text):
                            rows.append([round(start+bit['start'],3),round(min(end,start+bit['end']),3),text])
            atomic_json(cache,dict(movie=stamp,rows=rows))
        except (OSError,ValueError,subprocess.SubprocessError):pass
    for s in missing:
        s['speech']=[(max(a,s['start']),min(b,s['end']),line) for a,b,line in rows if a<s['end'] and b>s['start']]
        s['heard']=bool(s['speech'])


def candidate_frames(movie,req,result,work,*,for_layout=False):
    with av.open(str(movie)) as film:
        st=film.streams.video[0]
        duration=float(st.duration*st.time_base) if st.duration else (film.duration or 0)/1e6
        if duration<=0:raise ValueError('成片没有可用的视频帧。')
        last=max(0.,duration-1/float(st.average_rate or 24));sections=intervals(result,duration)
        has_script=clean(req.get('script')) or any(clean(c.get('script')) or any(clean(s.get('script')) for s in c.get('segments',[])) for c in req.get('chapters',[]))
        if req.get('workspace')!='highlights' and film.streams.audio and not has_script and any(not s['speech'] for s in sections):
            add_spoken_context(movie,sections,work)
        bins=min(30,max(14,math.ceil(duration/4))) if for_layout else 14
        times=[duration*(i+.5)/bins for i in range(bins)]
        for field in ('speech','shots'):
            moments=[a+(b-a)*.53 for s in sections for a,b,*_ in s[field] if b>a]
            times+=spread(sorted(moments),max(16,bins))
        if for_layout:
            # Additional poses within real shots are useful when looking for a second subject or inset.
            alternatives=[a+(b-a)*f for s in sections for a,b in s['shots'] if b-a>.5 for f in (.24,.77)]
            times+=spread(alternatives,bins)
            times+=spread(sorted(max(0.,float(v['at'])-.21) for v in result.get('highlightEffects',[]) if 'at' in v),12)
        # Inspect just after an accent too; its brightest transition frame is usually unsuitable.
        times+=spread(sorted(float(x['at'])+.32 for x in result.get('highlightEffects',[]) if 'at' in x),8)
        times=sorted({round(max(0.,min(last,t)),4) for t in times})
        project=clean(req.get('script'),2200)
        seen=set();buckets={}
        for t in times:
            frame,actual=read_frame(film,st,t)
            pts=round(actual,5)
            if pts in seen:continue
            seen.add(pts)
            pic=frame.copy();pic.thumbnail((396,300),Image.Resampling.LANCZOS)
            section=next((s for s in sections if s['start']<=actual<s['end']),sections[-1])
            speech=next((text for a,b,text in section['speech'] if a<=actual<b),'')
            lines=section['captions']
            # Untimed text belongs to the section. Do not report it as a verbatim subtitle at this frame.
            context=speech or (lines[min(len(lines)-1,int(max(0,actual-section['start'])*len(lines)/max(.001,section['end']-section['start'])))] if lines else '')
            shot=next(((a,b) for a,b in section['shots'] if a<=actual<b),(section['start'],section['end']))
            gray=np.asarray(pic.convert('L').resize((36,24)),dtype='float32')
            score=quality(pic)+min(.8,min(actual-shot[0],shot[1]-actual)*2)
            score+=.9 if speech and speech not in GENERIC else .35 if context and context not in GENERIC else 0
            if context and context in project and context not in GENERIC:score+=.4
            if gray.std()<12 or np.mean(gray>243)>.75:score-=4
            group=min(bins-1,int(actual/duration*bins))
            if group not in buckets or buckets[group]['score']<score:
                buckets[group]=dict(at=actual,image=pic,gray=gray,score=score,section=section['name'],line=context,
                                    speech=bool(speech),heard=bool(speech and section.get('heard')))
        picks=[]
        for row in sorted(buckets.values(),key=lambda x:-x['score']):
            if any(np.abs(row['gray']-v['gray']).mean()<5 and row['line']==v['line'] for v in picks):continue
            picks.append(row)
        picks.sort(key=lambda x:x['at'])
        for i,pick in enumerate(picks):pick['id']=f'F{i+1:02}'
        return picks,sections


def board(rows,path):
    cols=min(3,len(rows));w,h=390,247
    board=Image.new('RGB',(cols*w,math.ceil(len(rows)/cols)*h),(24,24,28));d=ImageDraw.Draw(board)
    font=ImageFont.truetype(str(Path('C:/Windows/Fonts/msyh.ttc') if Path('C:/Windows/Fonts/msyh.ttc').is_file() else Path(__file__).resolve().parents[1]/'fonts/NotoSansSC-VF.ttf'),15)
    for i,row in enumerate(rows):
        x=i%cols*w;y=i//cols*h
        im=ImageOps.contain(row['image'],(w-8,h-34))
        board.paste(im,(x+(w-im.width)//2,y+(h-31-im.height)//2))
        d.text((x+7,y+h-26),f"{row['id']}  {row['at']:.2f}s   {row['section']}",font=font,fill='#ffffff')
    board.save(path,'JPEG',quality=88,subsampling=0)


def headline_text(value):
    phrase=clean(value)
    if not phrase or phrase in GENERIC or re.search(r'未命名|素材原色|一键组片|\b\d+:\d\d\b|自动搭配',phrase):return ''
    pieces=[v.strip(' ，。！？、：；,.!?') for v in re.split(r'[。！？!?\n]|[，,](?=.{6})',phrase)]
    return next((v for v in pieces if 2<=len(v)<=26),'')


def local_covers(movie,req,result,work,keys,previous,title,at,position):
    images={};details={};rows=None
    with av.open(str(movie)) as film:
        st=film.streams.video[0];duration=float(st.duration*st.time_base) if st.duration else (film.duration or 0)/1e6
        decoded={}
        for key in keys:
            old=previous.get(key,{})
            from cover_title import director_cover
            proposed,chosen=director_cover(req,result,duration)
            when=at if at is not None else old.get('at',chosen)
            line=old.get('line','');section=old.get('section','');headline=old.get('headline','')
            if when is None:
                if rows is None:rows,_=candidate_frames(movie,req,result,work)
                row=max(rows,key=lambda r:r['score'])
                when=row['at'];line=row['line'];section=row['section']
                headline=next((t for s in [(req.get('textCopy') or {}).get('主标题'),line,req.get('script'),req.get('name')]
                               if (t:=headline_text(s))),'')
            if not 0<=when<=duration+.05:raise ValueError('封面时间点须在成片范围内。')
            if when not in decoded:
                decoded[when]=read_frame(film,st,min(when,max(0,duration-1/float(st.average_rate or 24))))
            frame,actual=decoded[when]
            if proposed and not old:headline=proposed
            if title is not None:headline=title.strip()
            placement=position or old.get('position')
            if placement not in (*POSITIONS,'embedded'):placement='bottom-left' if key=='4x3' else 'top-left'
            lettering='' if placement=='embedded' else headline
            import code_cover
            pinned=position or old.get('position')
            director=result.get('director') or {}
            inline=director.get('poster') if director.get('verification')=='technical' else None
            images[key],plan=code_cover.still(frame,lettering,key,actual,pinned,poster=inline)
            if placement!='embedded':placement=plan['position']
            width,height=images[key].size
            details[key]=dict(title=lettering,headline=headline,position=placement,at=round(actual,4),width=width,height=height,
                              method='manual' if title is not None or at is not None else 'content',source='final-film',
                              section=section,line=line,reason=plan['reason'],coverReferences=[],designPlan=plan)
    return images,details


def design(movie,req,result,work,use_ai=False,title=None,at=None,position=None,variant=None):
    """Return both layouts, or just the changed image when editing one published orientation."""
    if title is not None and (not isinstance(title,str) or len(title)>80):raise ValueError('封面标题最多 80 个字。')
    if at is not None and (type(at) not in (int,float) or not math.isfinite(at)):raise ValueError('请选择有效的成片时间。')
    if position is not None and position not in (*POSITIONS,'embedded'):raise ValueError('封面文字位置无效。')
    if variant not in (None,'both',*COVER_SIZES):raise ValueError('封面画幅无效。')
    picks=cover_refs.selection(req.get('coverReferences'))
    prior=result.get('cover') or {};previous=prior.get('variants') or {}
    same=prior.get('coverReferences',[])==picks
    complete=all(k in previous and cover_path(movie,k).is_file() for k in COVER_SIZES)
    keys=[variant] if variant in COVER_SIZES and same and complete else list(COVER_SIZES)
    manual=any(v is not None for v in (title,at,position,variant))
    plans={k:previous[k]['designPlan'] for k in keys} if manual and same and not req.get('coverFresh') and all(previous.get(k,{}).get('designPlan') for k in keys) else None
    if picks or use_ai or plans:
        import code_cover
        rows,sections=(None,None) if plans else code_cover.candidates(movie,req,result,work)
        images,changed=cover_art.design(movie,req,result,work,picks,rows=rows,sections=sections,make_board=board,
                                        existing=plans,title=title,at=at,position=position)
    else:
        images,changed=local_covers(movie,req,result,work,keys,previous if manual else {},title,at,position)
    revision=time.time_ns()//1000
    variants={**previous,**{k:dict(v,ratio=k.replace('x',':'),revision=revision) for k,v in changed.items()}}
    return images,dict(variants['4x3'],variants=variants,revision=revision,coverReferences=picks)


def image_files(movie,images,tmp,keep_original=False):
    files=[]
    for key,image in images.items():
        if image.size!=COVER_SIZES[key]:raise ValueError('封面导出尺寸不符。')
        staged=tmp/(key+'.jpg');save_jpeg(image,staged);files.append((staged,cover_path(movie,key)))
    if '4x3' in images and not keep_original:
        alias=tmp/'default.jpg'
        try:os.link(tmp/'4x3.jpg',alias)
        except OSError:shutil.copyfile(tmp/'4x3.jpg',alias)
        files.append((alias,movie.with_name(movie.stem+'-cover.jpg')))
    return files


@contextmanager
def publish(files,tmp):
    replaced=[]
    try:
        for i,(new,target) in enumerate(files):
            backup=None
            if target.exists():
                backup=tmp/f'previous-{i}';shutil.copy2(target,backup)
            os.replace(new,target);replaced.append((target,backup))
        yield
    except BaseException:
        for target,backup in reversed(replaced):
            if backup:os.replace(backup,target)
            else:target.unlink(missing_ok=True)
        raise


def attach(movie,req,result,work,use_ai=False):
    if req.get('generateCover',False):
        images,info=design(movie,req,result,work,use_ai)
        with TemporaryDirectory(dir=movie.parent) as folder:
            tmp=Path(folder)
            with publish(image_files(movie,images,tmp),tmp):result['cover']=info
    return result


def _finished(conn,key):
    if not isinstance(key,str) or not re.fullmatch(r'[0-9a-f]{32}',key):raise ValueError('作品编号无效。')
    row=conn.execute('SELECT req,result,status FROM jobs WHERE id=?',(key,)).fetchone()
    movie=library.DATA/'exports'/(key+'.mp4')
    if not row or row['status']!='已完成' or not row['result'] or not movie.is_file():raise ValueError('请先完成并保留这条成片。')
    req=json.loads(row['req'])
    if req.get('shelved'):raise ValueError('作品已移除。')
    return req,json.loads(row['result']),movie


def finished(key):
    with library.db() as c:return _finished(c,key)


def create_after_export(key,work,use_ai):
    req,result,movie=finished(key)
    if result.get('cover'):return result['cover']
    stamp=movie_stamp(movie)
    images,info=design(movie,req,result,work,use_ai)
    return commit(key,images,info,stamp,0)


def commit(key,images,info,stamp,revision):
    """The two image URLs and their layout metadata are published as a single edit."""
    detail=library.DATA/'jobs'/key/'对话结果.json'
    with TemporaryDirectory(dir=library.DATA/'exports') as folder:
        tmp=Path(folder)
        with library.db() as c:
            c.execute('BEGIN IMMEDIATE');_,result,movie=_finished(c,key);old=result.get('cover') or {}
            if movie_stamp(movie)!=stamp:raise ValueError('成片已更新，请按最新成片重新生成封面。')
            if info.get('task') and old.get('task')==info['task']:return old
            if old.get('revision',0)!=revision:raise ValueError('这条作品的封面刚刚更新，请重新打开后再修改。')
            if any(k not in images and not cover_path(movie,k).is_file() for k in COVER_SIZES):raise ValueError('双比例封面不完整，请重新生成。')
            keep=bool(old.get('legacyOriginal') or old and not old.get('variants') and movie.with_name(movie.stem+'-cover.jpg').is_file())
            if keep:info['legacyOriginal']=True
            files=image_files(movie,images,tmp,keep)
            result['cover']=info;result.pop('coverError',None);result.pop('coverPending',None)
            if detail.is_file():
                next_detail=tmp/'next.json';atomic_json(next_detail,result);files.append((next_detail,detail))
            with publish(files,tmp):
                c.execute('UPDATE jobs SET result=? WHERE id=?',(json.dumps(result,ensure_ascii=False),key))
                c.commit()
    return info
