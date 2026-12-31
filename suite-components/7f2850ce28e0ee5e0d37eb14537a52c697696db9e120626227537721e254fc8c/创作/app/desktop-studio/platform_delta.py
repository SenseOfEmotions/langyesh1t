"""Trusted adapter for the packaged Delta Skill. Inputs are IDs and decisions, never commands."""
import contextlib
import csv
import json
import math
from pathlib import Path
import re
import shutil
import sys
from types import SimpleNamespace

import delta_highlights as delta

sys.path.insert(0, str(delta.SKILL / 'scripts'))
import project
from project import mont
import combat

cv = mont.cv
check = mont.require


def selection(key):
    check(isinstance(key, str) and re.fullmatch('[0-9a-f]{32}', key), '无效的击杀秀任务编号。')
    base = delta.lib.DATA.resolve()
    path = base / '三角洲击杀秀' / key / '任务.json'
    check(path.resolve() == path and path.is_file() and (base/'media').resolve() == base/'media',
          '找不到原来的三角洲任务，请在创作台重选录像。')
    task = mont.readjson(path)
    # Rebuild against the current catalogue and compare the entire content-addressed
    # selection, including role, order, stat, tool version and manual/delegate policy.
    form = dict(workspace='highlights', highlightGame=task['highlightGame'], brief=task['brief'],
                useAE=task.get('useAE', False), aePlugins=task.get('aePlugins', []), aeHost=task.get('aeHost',''),
                knifePolicy=task['knifePolicy'], media=[r['mediaId'] for r in task['recordings']],
                references=[r['mediaId'] for r in task['references']],
                highlightMusic=(task['music'] or {}).get('mediaId', ''))
    if 'editOptions' in task:
        form.update(editOptions=task['editOptions'],soundtracks=[m['mediaId'] for m in task['soundtracks']])
    check(delta.prepare(form, verify=key)['id'] == key, '录像、配乐或工具已变化，请重新提交。')
    original, root = project.load_task(path)
    check(original == task and root == base/'media', '三角洲任务已变化。')
    return task, root


def number(n, lo, hi):
    check(type(n) in (float, int) and math.isfinite(n) and lo <= n <= hi, '时间、坐标或音量超出范围。')
    return n


def point(xy):
    check(isinstance(xy, list) and len(xy) == 2, '需要画面坐标。')
    return [number(x, 0, 1) for x in xy]


def sheet(frame, dst):
    scale = min(1, 1500 / max(frame.shape[:2]))
    if scale < 1:
        frame = cv.resize(frame, None, fx=scale, fy=scale, interpolation=cv.INTER_AREA)
    for quality in (85, 70, 52, 36):
        ok, data = cv.imencode('.jpg', frame, [cv.IMWRITE_JPEG_QUALITY, quality])
        if ok and len(data) <= 510000:
            dst.write_bytes(data.tobytes())
            return
    raise ValueError('审片画面过大，请缩短选段。')


def overview(task, root, work):
    pictures, media = [], []
    for row in task['references'] + task['recordings']:
        ident = row['id']
        src = mont.local(root, row['file'])
        width, height, rate, count = mont.info(src)
        duration = count / rate
        media.append(dict(id=ident, seconds=duration, fps=rate, name=row['name'][:160]))
        sub = mont.directory(work/ident)
        game=task.get('highlightGame','delta')
        reference=ident.startswith('R')
        if reference:
            import panel
            reader=panel.ReferencePace()
        else:
            reader=combat.ResultWindows() if combat.enabled(task) and game=='delta' else None
        mont.scan(src, sub, None, 0, None, max(.36, duration/72), reader.observe if reader else None,
                  game=None if reference else game,label=ident)
        if reference:
            media[-1].update(visualPace=reader.summary(),pixels=[width,height])
        elif reader:
            media[-1].update(resultWindows=reader.candidates(),pixels=[width,height])
        for index, file in enumerate(sorted(sub.glob('*.jpg'))):
            img = cv.imdecode(mont.np.frombuffer(file.read_bytes(), dtype='uint8'), cv.IMREAD_COLOR)
            sheet(img, file)
            pictures.append(dict(file=file.relative_to(work).as_posix(), label=f'{ident} 第{index+1}页'))
    music = task.get('music')
    beats = []
    tracks=[]
    for track in task.get('soundtracks',[music] if music else []):
        folder=work if not tracks else mont.directory(work/track['id'])
        mont.music_peaks(mont.local(root, track['file']), 0, track['seconds'], folder)
        with (folder/'节奏候选.csv').open(encoding='utf-8-sig') as stream:
            points = [[float(r[0]), float(r[2])] for r in list(csv.reader(stream))[1:]]
        if not tracks:
            beats=points
        tracks.append(dict(id=track['id'],seconds=track['seconds'],beats=sorted(sorted(points,key=lambda x:-x[1])[:48])))
    return dict(policy=task['knifePolicy'], brief=task['brief'], media=media, pictures=pictures,
                game=task.get('highlightGame','delta'),editOptions=task.get('editOptions'),soundtracks=tracks,
                style=task.get('style'), useAE=task.get('useAE', False),
                reviewSources=[dict(label=r['id'],file=str(mont.local(root,r['file']))) for r in task['recordings']+task['references']],
                musicSeconds=sum(s['seconds'] for s in tracks) if tracks else None,
                beats=sorted(sorted(beats, key=lambda x:-x[1])[:200]))


def focus(task, root, work, marks):
    sources = {r['id']:r for r in task['recordings']}
    check(0 < len(marks) <= 8, '精看时应给出一至八处时间点。')
    pictures = []
    for i, mark in enumerate(marks):
        ident = mark['file']
        check(ident in sources, '只可选本次录像中的动作。')
        src = mont.local(root, sources[ident]['file'])
        w, h, fps, count = mont.info(src)
        at = number(mark['time'], 0, count/fps)
        cap = cv.VideoCapture(str(src))
        try:
            cards = []
            for offset in (-.25, -.10, -1/fps, 0, 1/fps, .12):
                k = min(count-1, max(0, round((at+offset)*fps)))
                frame = mont.fetch(cap, k)
                # Include a legible crop of the original HUD under the whole
                # frame. It is evidence only, never a new source or overlay.
                game=task.get('highlightGame','delta')
                if game=='hok':
                    hud=frame[:round(h*.15),round(w*.62):]
                elif game=='delta':
                    hud=frame[round(h*.62):round(h*.80),round(w*.35):round(w*.65)]
                else:
                    hud=frame[:0]
                frame = cv.resize(frame, (700, round(h*700/w)), interpolation=cv.INTER_AREA)
                if hud.size and w>=h:
                    frame=mont.np.vstack([frame,cv.resize(hud,(700,round(hud.shape[0]*700/hud.shape[1])),interpolation=cv.INTER_AREA)])
                frame = cv.copyMakeBorder(frame, 32, 0, 0, 0, cv.BORDER_CONSTANT)
                cv.putText(frame, '%s   f%d    %.4fs   %.2ffps'%(ident,k,k/fps,fps),
                           (10,23), 0, .6, (220,245,255), 1, cv.LINE_AA)
                cards.append(frame)
        finally:
            cap.release()
        name = f'focus-{i}.jpg'
        sheet(mont.np.vstack([mont.np.hstack(cards[j:j+2]) for j in range(0,6,2)]), work/name)
        pictures.append(dict(file=name, label=f'{ident} · {at:.3f} 秒'))
    return dict(pictures=pictures)


def build_plan(task, root, raw, grant):
    # Only numeric timing / composition data crosses the model boundary. No path, JSX or script.
    if task.get('editOptions'):
        import panel
        raw=panel.prepare(task,raw,grant)
    choices = {r['id']:r for r in task['recordings']}
    motion = grant.get('motion')
    selected = grant.get('mark')
    if task['knifePolicy'] == 'confirm':
        check(motion in ('slow','original','transition') and (motion == 'transition' or selected),
              '请确认位置和是否慢放。')
    decision = project.decision(task, SimpleNamespace(choice=grant.get('choice',''), motion=motion))
    cuts = raw['shots']
    check(isinstance(cuts,list) and len(cuts) > 0, '请给出有效镜头。')
    speed = raw.get('speed',1)
    check(type(speed) in (int,float) and math.isfinite(speed) and speed>0,'播放倍率必须为正数。')
    if motion == 'original':
        check(speed == 1, '原速镜头不能改变播放倍率。')
    elapsed_frames = 0.0
    plan = dict(speed=speed, shots=[], fade=number(raw.get('fade',0),0,math.inf),
                gamePeak=number(raw.get('gamePeak',.34),0,1))
    if 'size' in raw:
        size=raw['size']
        check(isinstance(size,list) and len(size)==2 and all(type(v) is int and v%2==0 for v in size)
              and size[0]>=320 and size[1]>=240,'请提供偶数宽高，至少 320×240。')
        if task.get('useAE'):
            check(max(size)<=30000,'AE 合成宽高不能超过 30000 像素。')
        mont.check_canvas(*size)
        plan['size']=size
    elif raw.get('vertical') is True:
        plan['size'] = [1080,1920]
    total = 0
    for cut in cuts:
        ident = cut['file']
        check(ident in choices, '参考视频和其他文件不能剪进正片。')
        start = number(cut['start'], 0, choices[ident]['seconds'])
        end = number(cut['end'], start, choices[ident]['seconds']+.001)
        rate = cut.get('speed',speed)
        check(type(rate) in (int,float) and math.isfinite(rate) and rate>0,'镜头倍率必须为正数。')
        if cut.get('pose') and motion in ('original','transition'):
            raise ValueError('用户指定原速或转场，不可加慢放。')
        if not total:
            # Validate the source and the user's motion choice before decoding.
            fps = raw.get('fps')
            if fps is None:
                fps = mont.info(mont.local(root, choices[ident]['file']))[2]
                if combat.enabled(task) and not combat.keep_rate(task):
                    fps = min(fps, 60)
            plan['fps'] = fps = mont.plan_rate(dict(fps=fps))
            if task.get('useAE'):
                check(1<=fps<=99,'AE 输出帧率须在 1 至 99 之间。高帧率录屏可以保留原素材，选择 60 帧输出。')
        ramps=cut.get('panelRamps',[]) if task.get('editOptions') else []
        span = ((end-start)/rate+sum(r[2] for r in ramps))*fps
        check(math.isfinite(span) and span >= 1-1e-5, '该镜头变速后不足一帧，请调整入出点或播放倍率。')
        # Round absolute boundaries. Flooring each shot loses nearly one
        # frame every second on a 59.94 fps timeline with one-second cuts.
        elapsed_frames += span
        frames = math.floor(elapsed_frames+.5)-total
        check(frames>0, '镜头无法在当前帧率占用完整一帧。')
        mont.check_frames(total+frames,fps)
        shot = dict(file=ident, n=frames, src=start, hits=[])
        if ramps:
            shot.update(ramps=ramps,panelEnd=end)
        if 'speed' in cut:
            shot['speed']=rate
        if 'gain' in cut:
            shot['audioGain']=number(cut['gain'],0,math.inf)
        if 'gamePeak' in cut:
            shot['gamePeak']=number(cut['gamePeak'],0,1)
        if motion == 'original' and selected and ident==selected['file'] and start<=selected['time']<end:
            check(rate==1,'请保留确认的动作原速。')
        if 'mute' in cut:
            check(type(cut['mute']) is bool,'静音应为布尔值。')
            shot['mute']=cut['mute']
        # Leave the grade and timing of an existing rough cut untouched by default.
        for effect in ('grade','sharpen','hitFx','poseFx','bars','accentSound','roundStart','precut'):
            if effect in cut:
                check(type(cut[effect]) is bool,'效果开关必须为布尔值。')
                shot[effect] = cut[effect]
        if 'blur' in cut:
            shot['blur'] = number(cut['blur'],0,2)
        if total:
            shot['in'] = cut.get('in','cut')
        elif 'opening' in raw:
            shot['opening'] = number(raw['opening'],0,frames/fps)
        if cut.get('crop') is not None:
            shot['crop'] = point(cut['crop'])
        for anchor in ('entryPoint','exitPoint'):
            if anchor in cut:
                shot[anchor] = point(cut[anchor])
        p = cut.get('pose')
        if p:
            check(motion not in ('original','transition'), '用户要求原速或直接转场，不能加慢放。')
            t = number(p['time'],start,end)
            if selected:
                check(ident == selected['file'] and abs(t-selected['time']) <= .08, '慢放点与用户选择不一致。')
            if shot.get('poseFx'):
                check(isinstance(p.get('mask'),list) and len(p['mask'])>=3,'请给出动作光效轮廓。')
            at = min(frames-1,round((t-start)*fps/rate))
            lead = p.get('lead',min(max(1,round(32*fps/60)),at))
            check(type(lead) is int and 0<lead<=at,'减速起点需在所选动作之前，且在镜头内。')
            shot['pose'] = dict(src=t, at=at, lead=lead, mask=[point(v) for v in p.get('mask',[])],
                                point=point(p.get('point',[.5,.5])), big=p.get('big') is True,
                                hold=p.get('hold',True) is not False,
                                sound=[max(start,t-.3),min(end,t+.16)])
            if combat.enabled(task):
                shot['pose']['ramp'] = True
        times = mont.path60(shot,rate,fps)
        check(isinstance(cut.get('hits',[]),list), '战果标记需为列表。')
        for hit in cut.get('hits',[]):
            sec = number(hit[0], start,end)
            k = mont.closest(times,sec)
            check(abs(times[k]-sec) <= max(.04,rate/fps) and hit[1] in ('击倒','击败','灭队','头部击倒','头部击败'), '请检查战果和标记时刻。')
            shot['hits'].append([k,hit[1],*point(hit[2:])])
        plan['shots'].append(shot)
        total += frames
    if task.get('useAE'):
        check(total>=2,'AE 至少需要两帧，请增加镜头时长。')
    if motion == 'slow':
        check(sum(bool(s.get('pose')) for s in plan['shots'])==1, '请只在用户选定的动作做一次慢放。')
    if task.get('music'):
        start=0 if len(task.get('soundtracks',[]))>1 else raw.get('musicStart',0)
        plan.update(music='M01', musicStart=number(start,0,task['music']['seconds']),
                    musicPeak=number(raw.get('musicPeak',.28),.01,1))
    plan = project.prepare_plan(task, plan)
    if task.get('music') and not plan.get('musicSequence'):
        check(total/fps+plan['musicStart'] <= task['music']['seconds']+.01, '所选乐句不够长，请缩短镜头或提前配乐入点。')
    n, rows, _ = mont.valplan(root, plan)
    if selected and motion == 'original':
        check(any(file == mont.local(root,choices[selected['file']]['file']) and
                  ts[0] <= selected['time'] <= ts[-1]+.02 for _,_,file,_,ts in rows), '原速镜头没有保留确认的动作。')
    return dict(plan,knifeDecision=decision), n


def editor_sources(task, root, work, grant=None):
    if task['knifePolicy']=='confirm':
        grant=grant or {}
        mark=grant.get('mark') or {}
        motion=grant.get('motion')
        check(bool(grant.get('choice')) and (motion=='transition' or
              (motion in ('original','slow') and any(row['id']==mark.get('file') and
               isinstance(mark.get('time'),(int,float)) and 0<=mark['time']<row['seconds']
               for row in task['recordings']))),'先按用户选择确认动作。')
    items = []
    for row in task['recordings']:
        src = mont.local(root,row['file'])
        check(src.suffix.lower() in mont.VEXT,'原片格式不支持。')
        name = row['id']+src.suffix.lower()
        shutil.copyfile(src, work/name)
        check((src.stat().st_size,src.stat().st_mtime_ns)==(row['size'],row['modifiedNs']),
              '复制期间原片发生变化，请重新选取。')
        items.append(dict(file=name,name=row['id']+' '+row['name'][:140]))
    if task.get('music'):
        # A movie used for music must never contribute its picture to the new film.
        src = mont.local(root, task['music']['file'])
        mont.call('-i',src,'-map','0:a:0','-vn','-c:a','pcm_s16le','-ar','48000',work/'M01.wav')
        items.append(dict(file='M01.wav',name='M01 用户配乐'))
    return dict(items=items,policy=task['knifePolicy'])


def composition(task, plan, n):
    # No path, effect name, expression or JSX from the model enters AE.
    events, seams, cursor, light_only = [], [], 0, []
    shots=plan['shots']
    for i,shot in enumerate(shots):
        if shot.get('hitFx'):
            for j,(k,tag,x,y) in enumerate(shot.get('hits',[])):
                if 'impactIndices' in shot and j not in shot['impactIndices']:
                    if not shot.get('multiShake'):
                        continue
                    light_only.append(len(events))
                events.append([cursor+k,tag in ('头部击倒','头部击败','灭队'),x,y])
        if i and shot.get('in')=='zoom':
            before=shots[i-1]
            out=before.get('exitPoint') or before.get('pose',{}).get('point',[.5,.57])
            seams.append([cursor,*out,*shot.get('entryPoint',[.5,.57])])
        cursor+=shot['n']
    opt=task.get('editOptions',{})
    return dict(size=plan.get('size',[1920,1080]), frames=n, fps=plan['fps'],
                hits=events, cuts=seams, opening=shots[0].get('opening',0),
                multiShake=opt.get('shake',False),motionBlur=opt.get('blur',True),shakeOnly=light_only,
                plugins=task.get('aePlugins',[]), blur=max(s.get('blur',0) for s in shots))


def process(req, work):
    task, root = selection(req['id'])
    action = req['action']
    if task.get('useAE') and action in ('scan','verify','finish'):
        import delta_plugins
        executable=delta_plugins.executable(task['aeHost'])
    if action == 'sources':
        return editor_sources(task,root,work,req.get('grant'))
    if action == 'verify':
        return dict(verified=True, useAE=task.get('useAE', False), style=task.get('style'))
    if action == 'scan':
        return overview(task,root,work)
    if action == 'focus':
        return focus(task,root,work,req['marks'])
    check(action in ('check','rough','finish','audit'), '不支持的击杀秀操作。')
    plan, n = build_plan(task,root,req['plan'],req.get('grant',{}))
    fps=plan['fps']
    source = work/'计划.json'
    audit=action=='audit'
    if not audit:
        mont.dump(source,plan)
    if action == 'check':
        return dict(fps=fps,frames=n)
    rough = action=='rough'
    output = work/('初剪' if rough else '精剪')
    use_ae=not rough and task.get('useAE') is True
    movie = output/'movie.mp4'
    if audit:
        check(use_ae and movie.resolve()==movie and movie.is_file() and mont.readjson(source)==plan,
              'AE 返片与本轮剪辑任务不符。')
        w,h,r,actual=mont.info(movie)
        check([w,h]==plan.get('size',[1920,1080]) and n==actual and abs(r-fps)<.005,
              'AE 返片尺寸、帧数或帧率不符。')
        mont.call('-xerror','-i',movie,'-map','0:v:0','-map','0:a:0','-f','null','-')
        mont.verify_audio(movie,n/fps)
    else:
        options = SimpleNamespace(rough=rough,nearest=False,stems=not rough,ae_plate=use_ae,
                                  height=min(plan.get('size',[1920,1080])[1],960 if plan.get('size') else 540) if rough else None,
                                  frames=None,proofs=not use_ae)
        mont.render(root,source,output,options)
        if use_ae:
            movie.rename(output/'底片.mp4')
            return dict(fps=fps,frames=n,ae=composition(task,plan,n),aeExecutable=executable)
    cap = cv.VideoCapture(str(movie))
    pictures = []
    try:
        for i in range(min(n,8)):
            k = round(i*(n-1)/max(1,min(n,8)-1))
            frame = mont.fetch(cap,k)
            if i == min(1,n-1):
                ok, data = cv.imencode('.png',frame)
                check(ok,'预览生成失败。')
                (work/'poster.png').write_bytes(data.tobytes())
            name = f'pass-{i}.jpg'
            sheet(frame,work/name)
            pictures.append(dict(file=name,label=f'成片 {k/fps:.3f} 秒'))
    finally:
        cap.release()
    return dict(fps=fps,frames=n,pictures=pictures,game=task.get('game'),panelResult=plan.get('panelResult'))


if __name__ == '__main__':
    try:
        with contextlib.redirect_stdout(sys.stderr):
            result = process(json.loads(sys.stdin.buffer.read()), Path.cwd())
        print(json.dumps(result,ensure_ascii=True))
    except (ValueError,KeyError,IndexError,TypeError,OSError,cv.error) as error:
        print(json.dumps(dict(error=str(error)[:300]),ensure_ascii=True))
