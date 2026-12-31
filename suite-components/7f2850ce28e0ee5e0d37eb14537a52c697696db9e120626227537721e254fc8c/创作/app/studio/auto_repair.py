"""Bounded repair rounds on an immutable, frame-locked timeline."""
import bisect
from copy import deepcopy
import filecmp
import hashlib
import json
import math
import os
from pathlib import Path
import shutil

import av
import numpy as np

import body_review
import repair_review as review
import repair_media
from chat_decisions import ask, atomic_json, correct_answer

LIMIT=3
OPS=('还原原素材','重排文字','局部定格','重新编排','无法修复')
NUMBER={'type':'number'}
TEXT={'type':'string'}
EDIT_SCHEMA={'type':'object','additionalProperties':False,'properties':{
    'op':{'type':'string','enum':list(OPS)},'start':NUMBER,'end':NUMBER,
    'box':{'type':'array','items':NUMBER},'source':TEXT,'sourceAt':NUMBER,'text':TEXT,'reason':TEXT}}
EDIT_SCHEMA['required']=list(EDIT_SCHEMA['properties'])


def read(p):return json.loads(p.read_text('utf-8-sig'))


def link_or_copy(source,dest):
    if dest.exists():return
    tmp=dest.with_suffix('.tmp')
    tmp.unlink(missing_ok=True)
    try:
        try:os.link(source,tmp)
        except OSError:shutil.copyfile(source,tmp)
        tmp.replace(dest)
    finally:tmp.unlink(missing_ok=True)


def timeline(path, result):
    """Keep edit-decision boundaries and strong scene changes inside continuous source shots."""
    edges={0.};clips=[];cursor=0.
    for chapter in result.get('chapters',[]):
        for seg in chapter.get('segments') or [chapter]:
            edges.add(cursor);offset=cursor
            for shot in seg.get('reviewShots',[]):
                end=offset+shot['seconds'];edges.add(offset)
                clips.append((offset,end,shot['source'],shot['at']));offset=end
            offset=cursor
            for take in seg.get('engagements',[]):
                rate=take.get('fps') or 24
                end=offset+take['playFrames']/rate;edges.add(offset)
                clips.append((offset,end,take['source'],take['inFrame']/rate))
                offset=end+take['holdFrames']/rate
            cursor+=seg['seconds']
    with review.Movie(path) as video:
        duration=video.seconds;prev=None;hist=None
        for f in video.container.decode(video.stream):
            if f.pts is None:continue
            small=f.reformat(width=32,height=18,format='rgb24').to_ndarray().astype('int16')
            buckets=np.bincount(((small[:,:,0]//64)*16+(small[:,:,1]//64)*4+small[:,:,2]//64).ravel(),minlength=64)
            if prev is not None and np.abs(small-prev).mean()>25 and np.minimum(hist,buckets).sum()<small.shape[0]*small.shape[1]*.38:
                edges.add((f.pts-video.origin)*video.unit)
            prev=small;hist=buckets
    points=sorted(t for t in edges if 0<=t<duration-.0001)+[duration]
    return points,clips


def shot_at(edges,t):
    pos=min(len(edges)-2,max(0,bisect.bisect_right(edges,t+.000001)-1))
    return (edges[pos],edges[pos+1])


def locked_shots(edges,locks):
    out=set()
    for a,b in locks:
        out.add(shot_at(edges,a))
        if b>a:
            out.update((lo,hi) for lo,hi in zip(edges,edges[1:]) if lo<b-.000001 and hi>a+.000001)
    return out


def indexed(path,folder):
    stat=path.stat()
    key=hashlib.sha256(f'{path}|{stat.st_mtime_ns}|{stat.st_size}'.encode()).hexdigest()[:20]
    dest=folder/('索引-'+key+'.npz')
    if not dest.exists():
        with review.Movie(path) as v:ts,frames=v.index()
        tmp=dest.with_suffix('.tmp.npz')
        np.savez_compressed(tmp,times=ts,frames=frames);tmp.replace(dest)
    with np.load(dest,allow_pickle=False) as data:return data['times'],data['frames']


def carry_locks(old,new,result,ranges,edges,folder):
    if not ranges:return set(),True
    if old==new or filecmp.cmp(old,new,shallow=False):return locked_shots(edges,ranges),True
    # When an explicitly supplied version was retimed, find the old approved shots
    # in it first. Protect all plausible copies of a shot, including repeated shots.
    old_edges,_=timeline(old,result)
    times,frames=indexed(new,folder)
    locks=set()
    with review.Movie(old) as video:
        for lo,hi in locked_shots(old_edges,ranges):
            span=hi-lo
            anchors=[lo+span*k for k in (.20,.5,.80)]
            sampled=[video.sequence(t)[0][2].resize((24,16)) for t in anchors]
            scores=np.zeros(len(times))
            for t,picture in zip(anchors,sampled):
                ix=np.clip(np.searchsorted(times,times+t-anchors[1]),0,len(times)-1)
                scores+=np.abs(frames[ix]-np.asarray(picture,dtype='float32')).mean(axis=(1,2,3))/3
            hits=times[scores<=min(14.,float(scores.min())+3)]
            if not len(hits):return locks,False
            for hit in hits:
                # Lock the matched shots. Extending by the old shot length can
                # accidentally lock the *next* shot across a moved cut.
                for sample,t in zip(sampled,anchors):
                    pos=min(len(times)-1,int(np.searchsorted(times,hit+t-anchors[1])))
                    if np.abs(frames[pos]-np.asarray(sample,dtype='float32')).mean()<=18:
                        locks.add(shot_at(edges,float(times[pos])))
    return locks,True


def recipe(row):
    return dict(id=row['id'],originId=row['originId'],at=row['at'],observation=row['issue'],fix=row['fix'])


def needs_check(r):
    return r['verdict']=='返修' and r.get('matched') and r.get('at') is not None


def start(root,proof,plan,req,media,progress):
    supplied=(proof/'新版.mp4').is_file()
    source=proof/('新版.mp4' if supplied else '原版.mp4')
    base=dict((plan.get('candidateResult') if supplied else plan.get('baseResult')) or {})
    with review.Movie(source) as video:
        typ='击杀秀' if req['workspace']=='highlights' else '正文动效'
        base.setdefault('chapters',[dict(type=typ,name=typ,seconds=video.seconds,shots=1,refs={},captions=[])])
        base.update(seconds=video.seconds,width=video.stream.width,height=video.stream.height,engine='ai')
    edges,clips=timeline(source,base)
    locks,aligned=carry_locks(proof/'原版.mp4',source,plan.get('baseResult',base),plan.get('parentLocks',[]),edges,root)
    if supplied:
        first=review.verify(proof,source,plan,progress)
        rows=[dict(r) for r in first['items']]
        locks.update(locked_shots(edges,plan.get('candidateLocks',[])))
        field='highlightReview' if req['workspace']=='highlights' else 'bodyReview'
        generic=base.get(field)
        if generic is None:
            try:generic=body_review.run(source,root,req,base,media,None,progress,visual=True)
            except InterruptedError:raise
            except (OSError,ValueError,RuntimeError,av.FFmpegError) as exc:
                generic={'findings':[dict(verdict='复看',at=0,observation='新版整体审片未完成。',fix=str(exc)[:250])]}
        if generic:
            locks.update(locked_shots(edges,generic.get('approvedRanges',[])))
            for item in generic.get('findings',[]):
                if any(item.get('observation') in (r['issue'],r['after']) and abs(item['at']-(r['at'] or 0))<.1 for r in rows):continue
                rid=f'R{len(rows)+1:03}'
                rows.append(dict(id=rid,originId='new/'+rid,issue=item['observation'],oldFix=item.get('fix',''),
                                 oldAt=item['at'],at=item['at'],verdict=item['verdict'],matched=item['verdict']=='返修',
                                 before=item['observation'],after=item['observation'],observation=item['observation'],fix=item.get('fix','')))
    else:
        rows=[dict(id=r['id'],originId=r['originId'],at=r['at'],oldAt=r['at'],issue=r['observation'],
                   oldFix=r['fix'],before=r['observation'],after=r['observation'],observation=r['observation'],
                   fix=r['fix'],matched=r.get('actionable',True),verdict='返修' if r.get('actionable',True) else '复看') for r in plan['issues']]
    locks.update(shot_at(edges,r['at']) for r in rows if r['verdict']=='通过' and r.get('at') is not None)
    for k in (*review.REPORTS,'cover'):base.pop(k,None)
    return dict(movie=str(source),result=base,edges=edges,clips=clips,locks=sorted(locks),items=rows,rounds=[],
                stop='' if aligned else '所选新版中无法可靠定位旧版已通过镜头，已保留所选成片。')


def materials(row,base,req,media,folder,root):
    at=row['at'];images=[];choices={}
    with review.Movie(base['movie']) as v:
        source,pts=v.sequence(at,shot_at(base['edges'],at));duration=v.seconds
    proof=folder/(row['id']+'-当前.jpg');review.panel(proof,source,pts,'CURRENT');images.append(proof)
    sel=[media[k] for k in req.get('media',[]) if k in media]
    matched=[(str(name),src+at-lo) for lo,hi,name,src in base['clips'] if lo<=at<hi]
    def anchor(m):
        return next((v for name,v in matched if name in (m.get('path'),m.get('name'))),None)
    for m in sorted(sel,key=lambda m:anchor(m) is None):
        p=Path(m.get('path',''))
        if not p.is_file() or p.suffix.lower() not in ('.mp4','.mov','.mkv','.webm','.avi','.m4v'):continue
        k='S'+str(len(choices)+1)
        try:
            with review.Movie(p) as v:
                center=anchor(m)
                if center is None:center=review.centers(source,at,duration,v.seconds,indexed(p,root))[0]
                center=min(max(0.,center),v.seconds)
                imgs,ts=v.sequence(center)
                f=folder/(row['id']+'-'+k+'.jpg');review.panel(f,imgs,ts,k);images.append(f)
                choices[k]=dict(path=str(p),center=center,seconds=v.seconds)
        except (OSError,ValueError,av.FFmpegError):continue
        if len(choices)>=4:break
    return choices,images


def creative_source(row,base,req,media,folder,root,images,reason,edit,progress,options):
    import director
    import stylemix
    scratch=folder/(row['id']+'-编排');scratch.mkdir(exist_ok=True)
    draft=scratch/'候选.mp4'
    if not draft.exists():
        brief=dict(recipe(row),fix=row['fix']+'。本次局部编排：'+reason)
        request=dict(deepcopy(req),repairBrief=[brief],_repairImages=[images[0]])
        tmp=scratch/'渲染中.mp4'
        try:
            director.render_movie(stylemix.scoped(request),row['id'],progress,source_registry=media,
                 work=scratch,output=tmp,highlight_context=options.get('highlight'),
                 benchmark_path=options.get('reference'),body_overlay=options.get('overlay'))
            tmp.replace(draft)
        finally:tmp.unlink(missing_ok=True)
    with review.Movie(base['movie']) as current,review.Movie(draft) as new:
        at=row['at'];frames,_=current.sequence(at,shot_at(base['edges'],at))
        choices=review.centers(frames,at,current.seconds,new.seconds,indexed(draft,root))
        choices=[p for p in choices if p+edit['start']-at>=-.001 and p+edit['end']-at<=new.seconds+.001]
        if not choices:return None,'重新编排的候选不含足够长的对应画面。'
        evidence=[images[0]]
        for i,p in enumerate(choices,1):
            f=scratch/f'候选-{i}.jpg';ims,ts=new.sequence(p);review.panel(f,ims,ts,f'TAKE{i}')
            evidence.append(f)
    schema={'type':'object','additionalProperties':False,'properties':{'take':{'type':'integer'},'why':TEXT},'required':['take','why']}
    prompt='核对 CURRENT 与 TAKE 候选。选能修复指定问题、主体与动作匹配的一项，回填从 1 开始的 take。没有合适镜头填 0。说明画面依据。\n'+json.dumps(recipe(row),ensure_ascii=False)
    a=ask(scratch,'repair-patch-source',prompt,schema,evidence)
    if not 0<=a['take']<=len(choices) or not a['why'].strip():
        err=ValueError('请给出有效的候选编号及依据。');correct_answer(err);raise err
    if a['take']==0:return None,a['why']
    edit.update(file=str(draft),sourceAt=max(0.,choices[a['take']-1]+edit['start']-at))
    return edit,reason+'。'+a['why']


def propose(row,base,req,media,folder,root,iteration,progress,options):
    at=row['at'];lo,hi=shot_at(base['edges'],at)
    choices,images=materials(row,base,req,media,folder,root)
    context=dict(issue=row['issue'],at=at,fix=row['fix'],chapter=req['workspace'],shot=[lo,hi],
                 sources={k:dict(anchor=v['center'],duration=v['seconds']) for k,v in choices.items()},
                 history=[dict(edit=r['attempts'].get(row['id']),review=r.get('verdicts',{}).get(row['id']),
                               result=r.get('reason','')) for r in base['rounds']],round=iteration)
    prompt=('你是局部返修剪辑师。CURRENT 是这次要修的镜头，S 图是实际可用的原素材。选择能解决问题的最小时间区间和区域。'
            'start/end 均为本版绝对秒数，区间必须覆盖问题时刻且位于 shot 内；box 填 [左,上,右,下]，取值 0 到 1。'
            '还原原素材：从可见的 S 素材取同一物体、同一时刻的干净画面，sourceAt 填对应 start 的素材秒数。'
            '局部定格：在本镜头内取同一元素清楚的一帧，sourceAt 填本片绝对秒数。重排文字：仅重排有依据的原文和数值，text 填短标签。'
            '重新编排：可调用本作品的原剪辑引擎重新设计动画、选镜或转场，在 reason 写明具体剪法，系统只会采用所选区间。'
            '保留原音、真实战果、动作、字幕含义。素材不足且编排也不能解决，或需要改声音时选无法修复。禁止虚构被遮挡的数字和结果。'
            '说明 reason。没有用到的字段用空字符串或 0，无法修复时 box 可为空。上一轮未通过要换有依据的改法。\\n'+json.dumps(context,ensure_ascii=False))
    a=ask(folder,'repair-edit',prompt,EDIT_SCHEMA,images)
    try:
        if not a['reason'].strip():raise ValueError('请说明选择这个改法的依据。')
        if a['op']=='无法修复':return None,a['reason']
        start,end=a['start'],a['end']
        if not lo-.00001<=start<=at+.00001 or not at-.00001<=end<=hi+.00001 or end<=start:
            raise ValueError(f'修改区间须位于 {lo:.5f}–{hi:.5f} 秒且包含 {at:.5f} 秒。')
        start=max(start,lo);end=min(end,hi)
        if len(a['box'])!=4:raise ValueError('box 应为四个归一化坐标。')
        x,y,r,b=a['box']
        if not (0<=x<r<=1 and 0<=y<b<=1):raise ValueError('box 超出画面。')
        e=dict(op=a['op'],start=start,end=end,box=a['box'])
        if a['op']=='还原原素材':
            src=choices.get(a['source'])
            if not src or not 0<=a['sourceAt'] or a['sourceAt']+end-start>src['seconds']+.001:
                raise ValueError('选择有画面依据的源素材，并将取段限制在其时长内。')
            e.update(file=src['path'],sourceAt=a['sourceAt'])
        elif a['op']=='重新编排':
            return creative_source(row,base,req,media,folder,root,images,a['reason'],e,progress,options)
        elif a['op']=='局部定格':
            if not lo<=a['sourceAt']<hi:raise ValueError('定格样本必须来自当前问题镜头。')
            e['sourceAt']=a['sourceAt']
        else:
            if not a['text'].strip() or len(a['text'])>90:raise ValueError('请填写可读的短标签。')
            e['text']=a['text'].strip()
        return e,a['reason']
    except (KeyError,ValueError,TypeError) as exc:
        correct_answer(ValueError(str(exc)));raise


def one_round(base,plan,req,media,root,number,progress,options):
    folder=root/f'第{number}轮';folder.mkdir(exist_ok=True)
    locks={tuple(r) for r in base['locks']};rows=base['items']
    edits=[];targets=[];attempts={}
    for row in rows:
        if not needs_check(row):continue
        bounds=shot_at(base['edges'],row['at']);rid=row['id']
        if bounds in locks:
            attempts[rid]='同一镜头已有通过项，保留画面。';continue
        progress(f'自动续修第 {number} 轮 · {rid} · {row["at"]:.2f} 秒')
        try:edit,why=propose(row,base,req,media,folder,root,number,progress,options)
        except InterruptedError:raise
        except (OSError,ValueError,RuntimeError,av.FFmpegError) as exc:
            attempts[rid]='此处未能生成可用的局部改法：'+str(exc)[:240];continue
        attempts[rid]=dict(reason=why,edit=edit)
        if edit:
            edits.append(edit)
            targets.append(dict(recipe(row),bounds=bounds,changed=[edit['start'],edit['end']]))
    step=dict(number=number,attempts=attempts,accepted=False)
    state={**base,'rounds':[*base['rounds'],step]}
    if not edits:
        blocked=[r for r in rows if needs_check(r) and shot_at(base['edges'],r['at']) in locks]
        if blocked and len(blocked)==len(attempts):
            state['stop']='问题与已通过镜头重叠，已锁定画面：'+'、'.join(f"{r['at']:.2f} 秒" for r in blocked)
        else:state['stop']='没有可安全执行的局部改法，已保留上一版。'
        return state
    signature=hashlib.sha256(json.dumps([base['movie'],edits],sort_keys=True).encode()).hexdigest()
    if any(r.get('signature')==signature for r in base['rounds']):
        state['stop']='同一版已经试过相同改法，已保留最近通过核验的版本。';return state
    step['signature']=signature
    source=Path(base['movie']);movie=folder/'局部修订.mp4';receipt=folder/'渲染核验.json'
    if movie.is_file() and receipt.is_file() and read(receipt)['signature']==signature:
        tech=read(receipt)['checks']
    else:
        try:tech=repair_media.render(source,movie,edits,progress)
        except InterruptedError:raise
        except (OSError,ValueError,RuntimeError,av.FFmpegError) as exc:
            step['reason']='该改法未通过渲染或保护区核验：'+str(exc)[:240]
            return state
        atomic_json(receipt,dict(signature=signature,checks=tech))
    step['checks']=tech
    if not tech['changedFrames']:
        step['reason']='修改区解码后没有变化。';return state
    link_or_copy(source,folder/'原版.mp4')
    checked=review.verify(folder,movie,dict(parent=plan['parent'],issues=targets,fixedTimeline=True),progress)
    examined={r['id']:r for r in checked['items']}
    step['verdicts']={rid:dict(verdict=r['verdict'],at=r['at'],reason=r['after'] or r['fix'],fix=r['fix']) for rid,r in examined.items()}
    passed=[r for r in examined.values() if r['verdict']=='通过']
    if not passed:
        step['reason']='本轮没有新增通过项，保留上一版。';return state
    state['movie']=str(movie);step['accepted']=True
    merged=[]
    for row in rows:
        new=examined.get(row['id'])
        if new:
            row={**new,'firstAt':row.get('firstAt',row['oldAt']),'evidenceRound':number}
            if new['verdict']=='通过':locks.add(shot_at(base['edges'],new['at']))
        merged.append(row)
    state.update(items=merged,locks=sorted(locks))
    return state


def run(proof,plan,req,media,movie,job,progress,options=None):
    root=proof/'自动续修';root.mkdir(exist_ok=True)
    initial=root/'起点.json'
    if not initial.exists():atomic_json(initial,start(root,proof,plan,req,media,progress))
    state=read(initial)
    for number in range(1,LIMIT+1):
        if state['stop'] or not any(needs_check(r) for r in state['items']):break
        dest=root/f'轮次-{number}.json'
        if not dest.exists():
            try:updated=one_round(state,plan,req,media,root,number,progress,options or {})
            except InterruptedError:raise
            except (OSError,ValueError,RuntimeError,av.FFmpegError) as exc:
                updated={**state,'stop':'本轮未能安全完成，已保留上一版。'+str(exc)[:280]}
            atomic_json(dest,updated)
        state=read(dest)
        if state['rounds'] and state['rounds'][-1]['number']==number and not state['rounds'][-1]['accepted']:
            (root/f'第{number}轮'/'局部修订.mp4').unlink(missing_ok=True)
    rows=state['items']
    verdict='待返修' if any(r['verdict']=='返修' for r in rows) else '待复看' if any(r['verdict']=='复看' for r in rows) else '已完成'
    reason=state['stop'] or ('所有问题已通过。' if verdict=='已完成' else '已到本次自动续修上限。' if len(state['rounds'])>=LIMIT else '剩余问题尚无法从画面可靠定位，请复看。')
    report=dict(parent=plan['parent'],status=verdict,items=rows,findings=[r for r in rows if r['verdict']!='通过'],
                lockedRanges=state['locks'],rounds=state['rounds'],stopReason=reason)
    # Evidence from accepted rounds stays immutable. The normal report endpoint
    # serves the right old/new pair for each retained verdict.
    evidence=proof/'证据';evidence.mkdir(exist_ok=True)
    for row in rows:
        if row.get('evidenceRound'):
            src=root/f"第{row['evidenceRound']}轮"/'证据'
            for field in ('oldImage','newImage'):
                if row.get(field):shutil.copyfile(src/row[field],evidence/row[field])
    progress('正在交付已核验的版本')
    output=root/'交付记录.json';previous=read(output) if output.exists() else {}
    if not movie.exists() or previous.get('source')!=state['movie'] or previous.get('stamp')!=review.movie_stamp(movie):
        tmp=movie.with_suffix('.repair-part')
        try:
            shutil.copyfile(state['movie'],tmp);tmp.replace(movie)
        finally:tmp.unlink(missing_ok=True)
        atomic_json(output,dict(source=state['movie'],stamp=review.movie_stamp(movie)))
    atomic_json(proof/'最终复验报告.json',report)
    return dict(state['result'],id=job,repairReview=report)
