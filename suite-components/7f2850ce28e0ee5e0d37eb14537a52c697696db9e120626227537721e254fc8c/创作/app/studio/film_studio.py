"""Local rendering and delivery stage of the one-click director. Invoked only by the editor."""
from pathlib import Path
import base64
import json
import os
import sys

import cv2
import numpy as np
from PIL import Image

from creator_review import (sha,read,save,inspect_video,probe,reject_reference_copy,compare,
                            validate_review,cover_delivery,author_delivery,author_opinion)
from film_renderer import timeline,render,soundtrack,at_source,write_ae,ff


def progress(task,stage):
    save(Path('原创进度.json'),dict(id=task['id'],stage=stage))


def scaled_images(images,dest):
    result=[]
    for i,name in enumerate(images):
        with Image.open(name) as img:
            img.thumbnail((1000,990),Image.Resampling.LANCZOS)
            p=dest/f'时间轴-{i+1}.jpg'
            img.convert('RGB').save(p,quality=90)
            result.append(str(p.resolve()))
    return result


def protected(task,edit,out):
    from creator_review import comparison_frames
    logs=[]
    srcs={s['id']:s for s in task['sourceVideos']}
    for lock in task['director']['locks']['shots']:
        if not lock.get('raw'):continue
        for f in (.16,.5,.84):
            t=lock['start']+(lock['end']-lock['start'])*f
            source,at=at_source(edit,t)
            if source not in srcs:raise ValueError('原画保护范围缺少实机素材。')
            s=srcs[source]
            orig=list(comparison_frames(Path(s['path']),at,s['end']))[1][0]
            after=list(comparison_frames(out,t,edit['seconds']))[1][0]
            change=float(cv2.absdiff(np.asarray(orig),np.asarray(after)).mean())
            logs.append(dict(at=round(t,3),source=source,originalAt=at,meanDifference=round(change,3)))
            if change>14:
                raise ValueError('手动指定的原画在 %.2f 秒变化过大，请检查剪点。'%t)
    return logs


def render_candidate(task,work,version):
    plan=read(work/'导演方案.json')
    edit=timeline(task,plan)
    track,layers=soundtrack(task,edit,work)
    edit.update(audioLayers=layers,variant=version)
    if version=='A':
        match=render(task,edit,work,track)
        save(work/'对照片段.json',match)
    else:
        match=read(work/'对照片段.json')
        render(task,edit,work,track,'B')
    movie=work/f'版本{version}.mp4'
    if task['director']['locks']['audio']:
        from film_native import protect_audio
        master,note=protect_audio(task,movie,work)
        if master!=movie:master.replace(movie)
        edit['audioLock']=note
    info=inspect_video(movie,edit['target'],edit['target']['needsAudio'])
    digest=sha(movie)
    reject_reference_copy(task,movie,digest)
    doc=work/('审片'+version)
    doc.mkdir(exist_ok=True)
    other=work/('备选局部.mp4' if version=='A' else '版本A.mp4')
    alt=match['otherAt'] if version=='A' else match['at']
    comparison=compare(movie,info['seconds'],other,match['at'],alt,doc)
    proof=probe(movie,0,info['seconds'],doc)
    edit['protected']=protected(task,edit,movie)
    edit['sha256']=digest
    save(doc/'时间线.json',edit)
    answer=dict(seconds=info['seconds'],frames=info['frames'],rate=info['rate'],sha256=digest,
                comparison=comparison,pictures=scaled_images(proof['files'],doc),
                audio=proof.get('audio'),pair=str((doc/'剪法对照.jpg').resolve()),protected=edit['protected'],
                cuts=[round(s['at'],3) for s in edit['shots']])
    save(doc/'审片资料.json',answer)
    return answer


def opinion_review(task,edit,opinion):
    moments=[]
    for m in opinion['moments']:
        at=m['at']
        if not 0<=at<edit['seconds']:raise ValueError('独立复看点超出成片。')
        sid,t=at_source(edit,at)
        moments.append(dict(m,source=sid,sourceAt=t))
    return dict(references=edit['plan']['references'],moments=moments,
                sound=opinion['sound'],picture=opinion['picture'],changes=opinion['contrast'],
                accepted=opinion['verdict']=='通过' and not any(row['severity']=='必须改' for row in opinion['issues']))


def finalize(task,work,version,summary):
    doc=work/('审片'+version)
    edit=read(doc/'时间线.json')
    answer=read(doc/'审片资料.json')
    movie=work/f'版本{version}.mp4'
    digest=sha(movie)
    if digest!=edit['sha256'] or digest!=summary['chosenDigest'] or digest!=answer['sha256']:
        raise ValueError('最终文件和独立审片版本不一致。')
    ff(['-xerror','-threads','3','-i',movie,'-map','0:v','-map','0:a?','-f','null','-'])
    author=author_delivery(task,summary)
    opinion=author_opinion(summary) if author else read(doc/'审片结论.json')
    review=opinion_review(task,edit,opinion)
    info=inspect_video(movie,edit['target'],edit['target']['needsAudio'])
    comparison=answer['comparison']
    jpg=(doc/'剪法对照.jpg').read_bytes()
    if sha(doc/'剪法对照.jpg')!=comparison['imageSha256']:raise ValueError('本轮对照图与实际输出不符。')
    if author:
        summary['verification']='opencode-technical'
        review.update(method='technical',accepted=False,changes=opinion['summary'])
    elif review['accepted']:validate_review(task,review,comparison,info['seconds'])
    else:review['changes']+=' 本版保留为候选，仍需复看。'
    summary.update(concepts=edit['plan']['concepts'],winner=edit['plan']['winner'],reason=edit['plan']['reason'],
                   topic=edit['plan']['topic'],takeaway=edit['plan']['takeaway'],genre=edit['plan']['genre'],
                   protection=edit['protected'],audioChecks=edit.get('audioChecks',[]),opinion=opinion,mode=task['director']['mode'],
                   variant=version,shots=len(edit['shots']),layerCount=len(edit['plan']['layers']))
    summary['presetUses']=edit['plan'].get('presetUses',[])
    summary['audioLock']=edit.get('audioLock')
    summary['inspirations']=[r['name'] for r in task.get('videoReferences',[])]
    summary['visualNotes']=[{k:r[k] for k in ('id','name','state')} for r in task['director'].get('visualNotes',[])]
    summary['visualGuideId']=(task['director'].get('visualGuide') or {}).get('id')
    proof=dict(id=task['id'],sha256=digest,technical=info,review=review,comparison=comparison,
               comparisonImage=base64.b64encode(jpg).decode('ascii'),director=summary)
    if author:proof['verification']='opencode-technical'
    if task['request'].get('generateCover') and (author or review['accepted']):
        pending=cover_delivery(task,movie,doc,summary,proof)
        if pending:return dict(coverTask=pending)
    if len(json.dumps(proof,ensure_ascii=False).encode('utf8'))>512*1024:
        raise ValueError('复核记录超出大小，请精简说明。')
    write_ae(edit,task,work,version)
    save(Path('可编辑时间线.json'),edit)
    save(Path('原创审核.json'),proof)
    # Keep the Windows placeholder's ACL when filling the expected file.
    with movie.open('rb') as src,Path('结果.mp4').open('wb') as dest:
        import shutil
        shutil.copyfileobj(src,dest,1024*1024)
    save(Path('创作记录.json'),summary)
    return dict(ok=True,digest=digest,approved=review['accepted'],technicalOnly=author,seconds=info['seconds'])


def main():
    manifest=Path(sys.argv[1]).resolve()
    if manifest.name!='对话任务.json':raise ValueError('需要当前作品的任务单。')
    task=read(manifest)
    if task['id']!=manifest.parent.name:
        raise ValueError('任务单和目录不匹配。')
    os.environ['LANGYE_CREATOR_DATA']=str(manifest.parents[2])
    cmd=sys.argv[2]
    if cmd in ('render-layers','deliver-layers') and task['director']['version']==4:
        task['director']['version']=3
        cmd=cmd.split('-')[0]
    if task['director']['version'] != (4 if cmd.endswith('-open') else 3):
        raise ValueError('任务与当前制作方式的版本不一致。')
    version=sys.argv[4]
    if version not in ('A','B'):raise ValueError('没有这个备选版本。')
    ix=int(sys.argv[3])
    if ix<0 or (ix>6 and task['director'].get('rounds')!=-1):raise ValueError('超过本次允许的制作次数。')
    work=Path.cwd()/('制作'+str(ix))
    if cmd in ('layout-open','inspect-open','deliver-open'):
        import film_native
        result=film_native.run(task,cmd,ix,work,version)
    elif cmd=='render':
        progress(task,'rendering')
        result=render_candidate(task,work,version)
    elif cmd=='deliver':
        progress(task,'finalizing')
        result=finalize(task,work,version,read(Path('本次执行.json')))
    else:raise ValueError('未知的制作步骤。')
    print(json.dumps(result,ensure_ascii=False))


if __name__=='__main__':
    try:main()
    except Exception as exc:
        print(str(exc),file=sys.stderr)
        sys.exit(1)
