"""Accept an externally composited picture master without changing its frame cadence."""
from pathlib import Path
from tempfile import NamedTemporaryFile
import os
import shutil

from video_metadata import metadata


def inspect(path,req,media):
    from director import output_dimensions
    if path.suffix.lower()!='.mp4' or req.get('workspace','studio')!='studio':
        raise ValueError('整帧正文入口接收 MP4 视频。')
    chapters=req.get('chapters') or []
    if not chapters or any(ch.get('type')!='正文动效' for ch in chapters):
        raise ValueError('回传完整正文时，请在制作章节里只勾选正文。')
    info=metadata(path)
    _,_,w,h=output_dimensions(req)
    if (w,h)!=(info['width'],info['height']):raise ValueError(f'回传画面应为 {w}×{h}。')
    if abs(info['seconds']-float(req['seconds']))>max(.05,1/float(info['rate'])+.005):
        raise ValueError('回传视频长度与正文时间轴不一致。')
    rates=[];needs_audio=bool(req.get('bodyAudio') or any(c.get('audioId') for c in chapters))
    for key in req.get('media',[]):
        item=media.get(key,{})
        if not item.get('seconds') or not item.get('path'):continue
        src=metadata(Path(item['path']));rates.append(src['rate']);needs_audio|=src['hasAudio']
    if rates and len(set(rates))==1 and abs(float(info['rate']-rates[0]))>.07:
        raise ValueError(f'请按原素材 {float(rates[0]):.3f} fps 导出，当前为 {float(info["rate"]):.3f} fps。')
    if needs_audio and not info['hasAudio']:raise ValueError('回传的正文缺少声轨。')
    return info


def accept(source,dest,key,req,media):
    from director import output_dimensions,spec
    info=inspect(source,req,media)
    aspect,res,w,h=output_dimensions(req)
    plan=spec(req,media,require_sources=False)
    chapters=[];elapsed=0
    for i,(ch,frames) in enumerate(zip(req['chapters'],plan)):
        end=info['seconds'] if i==len(plan)-1 else elapsed+info['seconds']*frames/sum(plan)
        chapters.append(dict(type='正文动效',name=ch.get('name') or '正文',seconds=end-elapsed,
                             captions=[],refs={},shots=0,styleSource='整帧回传',audioName='成片原声' if info['hasAudio'] else ''))
        elapsed=end
    if source.resolve()!=dest.resolve():
        with NamedTemporaryFile(dir=dest.parent,suffix='.mp4',delete=False) as f:tmp=Path(f.name)
        try:
            shutil.copyfile(source,tmp)
            if tmp.stat().st_size!=source.stat().st_size:raise ValueError('回传文件复制不完整。')
            os.replace(tmp,dest)
        finally:tmp.unlink(missing_ok=True)
    return dict(id=key,width=w,height=h,aspect=aspect,resolution=res,seconds=info['seconds'],
                fps=str(info['rate']),frames=info['frames'],chapters=chapters,engine='body-movie',
                selectedSections=['正文动效'],outputScope='body',demo=False)

