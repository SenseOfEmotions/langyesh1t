"""Run the supplied mont.py only against the current workbench selection."""
import argparse
import math
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import sys

# The portable Python installation uses an isolated _pth file.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import mont


def load_task(path):
    task = mont.readjson(path)
    if (task.get('schema') != 'langye.delta-highlights/v1' or task.get('highlightGame') not in ('delta','hok','other')
            or task.get('knifePolicy') not in ('confirm', 'delegate')):
        raise ValueError('请使用击杀秀专区生成的任务单。')
    if task['highlightGame']!='delta' and (not task.get('editOptions') or task['knifePolicy']!='delegate'):
        raise ValueError('请从游戏面板确认制作。')
    if task['highlightGame']=='other' and not task.get('references'):
        raise ValueError('其他游戏需要参考画面。')
    root = Path(task['mediaRoot']).resolve()
    rows = [(f'V{i:02d}',r) for i,r in enumerate(task['recordings'],1)]
    rows += [(f'R{i:02d}',r) for i,r in enumerate(task.get('references',[]),1)]
    tracks=task.get('soundtracks',[task['music']] if task.get('music') else [])
    if len(tracks)>3 or (tracks[0] if tracks else None)!=task.get('music'):
        raise ValueError('配乐顺序和任务不一致。')
    rows += [(f'M{i:02d}',r) for i,r in enumerate(tracks,1)]
    if set(r['file'] for r in task['recordings']).intersection(r['file'] for r in task.get('references',[])):
        raise ValueError('正片和参考文件重复。')
    for expected, row in rows:
        if row['id'] != expected:
            raise ValueError('素材顺序和任务不一致，请重新准备任务。')
        file = mont.local(root, row['file'])
        if (file.stat().st_size, file.stat().st_mtime_ns) != (row['size'], row['modifiedNs']):
            raise ValueError(row['id']+' 已变更，请重新选择素材。')
    return task, root


def scan(task, root, work, args):
    if (not math.isfinite(args.step) or args.step <= 0 or not math.isfinite(args.start)
            or args.start < 0 or args.end is not None and (not math.isfinite(args.end) or args.end <= args.start)):
        raise ValueError('请检查扫描起止秒数与采样间隔。')
    videos = [r for r in task['recordings'] if not args.clip or args.clip == r['id']]
    refs = [r for r in task.get('references',[]) if not args.clip or args.clip == r['id']]
    if not videos and not refs:
        raise ValueError('该录像或参考编号不在本次任务中。')
    out = mont.directory(work / ('审片-'+uuid4().hex[:10]))
    for row in refs+videos:
        print(row['id'], row['name'], flush=True)
        folder = mont.directory(out / row['id'])
        import panel
        pace=panel.ReferencePace() if row['id'].startswith('R') else None
        mont.scan(mont.local(root, row['file']), folder, None, args.start, args.end, args.step,
                  pace.observe if pace else None,game=None if pace else task.get('highlightGame','delta'),label=row['id'])
        if pace:
            mont.dump(folder/'参考节奏.json',pace.summary())
    music = task.get('music')
    tracks=task.get('soundtracks',[music] if music else [])
    if not args.clip:
        for i,item in enumerate(tracks):
            folder=out if i==0 else mont.directory(out/item['id'])
            mont.music_peaks(mont.local(root,item['file']),0,item['seconds'],folder)
    mont.dump(out/'编号对照.json', dict(recordings=videos, references=refs, music=music, soundtracks=tracks))
    print('审片资料', out)


def prepare_plan(task, plan):
    if not isinstance(plan, dict) or not isinstance(plan.get('shots'), list) or not plan['shots']:
        raise ValueError('计划需要非空的 shots 列表。')
    by_id = {r['id']:r['file'] for r in task['recordings']}
    for shot in plan['shots']:
        name = shot.get('file')
        if name not in by_id and name not in by_id.values():
            raise ValueError('计划使用了本次任务之外的录像。')
        shot['file'] = by_id.get(name, name)
    music = task.get('music')
    if plan.get('music'):
        if not music or plan['music'] not in ('M01', music['file']):
            raise ValueError('配乐与本次选择不符。')
        plan['music'] = music['file']
    plan.pop('musicSequence',None)
    for key in ('page', 'impact'):
        if plan.get(key):
            raise ValueError('本次没有指定额外音效文件，请使用工具内置的音效或关闭这项。')
    if task.get('style') == 'delta-combat-v2' and all('n' in row for row in plan['shots']):
        import combat
        combat.arrange(task, plan)
        if task.get('editOptions'):
            import panel
            panel.finish(task,plan)
    return plan


def decision(task, args):
    if task['knifePolicy'] == 'confirm' and (not args.choice.strip() or not args.motion):
        raise ValueError('尚缺切刀位置或慢放确认。请先给用户看实帧，等明确答复后再剪。')
    return dict(policy=task['knifePolicy'], choice=args.choice.strip(), motion=args.motion)


def compile_plan(task,root,raw):
    """The local agent and the platform share the exact same panel compiler."""
    if not task.get('editOptions') or task['knifePolicy']!='delegate':
        return prepare_plan(task,raw)
    # studio/skills/delta-highlights/scripts in the app, delta-highlights/scripts in source.
    owner=Path(__file__).resolve().parents[2]
    if owner.name=='skills':
        owner=owner.parent
    sys.path.insert(0,str(owner))
    import platform_delta
    named={m['file']:m['id'] for m in task['recordings']}
    if not isinstance(raw,dict) or not isinstance(raw.get('shots'),list):
        raise ValueError('请提供有效镜头。')
    fps=mont.plan_rate(raw)
    for shot in raw['shots']:
        if not isinstance(shot,dict):
            raise ValueError('请使用本次任务提供的录像编号。')
        file=shot.get('file')
        shot['file']=named.get(file,file)
        if 'n' not in shot:
            continue
        # Legacy local plans count output frames. Convert the observed marks to
        # source seconds before applying the user's duration and motion choices.
        if 'start' in shot or 'end' in shot or shot.get('ramps'):
            raise ValueError('请使用原片起止秒数或旧式帧计划，不能重复计时。')
        rate=mont.valid_speed(shot.get('speed',raw.get('speed',1)))
        mont.check_frames(shot['n'],fps)
        start=shot['src']
        shot.update(start=start,end=start+shot['n']*rate/fps)
        for hit in shot.get('hits',[]):
            if type(hit[0]) is not int or not 0<=hit[0]<shot['n']:
                raise ValueError('战果帧超出本次镜头范围。')
            hit[0]=start+hit[0]*rate/fps
        if shot.get('pose'):
            shot['pose']['time']=shot['pose']['src']
        if 'audioGain' in shot:
            shot['gain']=shot['audioGain']
    return platform_delta.build_plan(task,root,raw,{})[0]


def main():
    parser = argparse.ArgumentParser(description='朗夜帧 · 击杀秀')
    parser.add_argument('task', type=Path)
    parser.add_argument('action', choices=['scan','check','rough','finish'])
    parser.add_argument('--clip')
    parser.add_argument('--start', type=float, default=0)
    parser.add_argument('--end', type=float)
    parser.add_argument('--step', type=float, default=.5)
    parser.add_argument('--plan', default='计划.json')
    parser.add_argument('--work', type=Path, help='使用剪辑台已分配的工作目录保存本轮输出')
    parser.add_argument('--choice', default='')
    parser.add_argument('--motion', choices=['slow','original','transition','mixed'])
    parser.add_argument('--nearest', action='store_true')
    args = parser.parse_args()
    task, root = load_task(args.task)
    work = args.work.resolve() if args.work else args.task.resolve().parent
    if not work.is_dir() or work.is_relative_to(root):
        raise ValueError('请指定素材目录之外的现有工作目录。')
    if args.action == 'scan':
        return scan(task, root, work, args)
    grant = decision(task, args) if args.action != 'check' else None
    plan = compile_plan(task,root,mont.readjson(mont.local(work, args.plan)))
    if args.motion in ('original','transition') and any(row.get('pose') for row in plan['shots']):
        raise ValueError('本次选择了原速或直接转场，计划中仍含慢放动作。')
    if args.action == 'check':
        n, rows, events = mont.valplan(root, plan)
        print(f'计划有效，共 {len(rows)} 段、{n} 帧、{len(events)} 个标记。尚未渲染。')
        return
    rough = args.action == 'rough'
    label = ('初剪-' if rough else '精剪-') + uuid4().hex[:10]
    source = work / (label+'.json')
    mont.dump(source, dict(plan, knifeDecision=grant))
    opts = SimpleNamespace(rough=rough, nearest=args.nearest, stems=not rough,
                           height=540 if rough else None, frames=None, proofs=True)
    mont.render(root, source, work/label, opts)


if __name__ == '__main__':
    try:
        main()
    except (KeyError, OSError, ValueError, TypeError) as error:
        raise SystemExit(str(error))
