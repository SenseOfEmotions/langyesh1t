"""Rank the existing catalog and record verified deliveries only."""
from __future__ import annotations
import argparse, sys, os, math, json, hashlib, tempfile
from pathlib import Path
from collections import Counter
from catalog import LIB,INDEX,IDS

GROUPS=dict(zip(['optics','press','kinetic','lens','palette','signal'],['光与反射','轮廓与印刷','速度与时间','镜头与空间','色彩与质感','干扰与转场']))
FAMILY={k:next(i for i,f in GROUPS.items() if f==v['family']) for k,v in INDEX.items()}
SCENES={'logo':'emblem sew lock wave word','type':'speed count word call patch replay shine frames','action':'sky tape speed tunnel frames','film':'close gaze lunar visor','product':'wave sew visor tape','portrait':'visor gaze close photo timing','esports':'frames photo speed wing call tunnel word','tech':'sky tape frames visor timing'}
def history_path(explicit):
    base=Path(os.environ.get('LOCALAPPDATA',str(Path.home()/'.local/share')))
    return Path(explicit).expanduser().resolve() if explicit else base/'ae-plugin-polish'/'recent.json'
def read(path):
    return json.loads(Path(path).read_text('utf-8-sig'))
def recent(path):
    if not path.exists():return []
    record=read(path)
    if not isinstance(record,dict) or record.get('format')!='ae-polish-v1' or not isinstance(record.get('recent'),list):
        raise ValueError('Existing path is not an AE polish history. Do not overwrite.')
    return record['recent']

def rank(scene,records,avoid=(),available=None):
 score={}
 for i,v in enumerate(LIB['recipes']):
  e=v['key'];family=FAMILY[e]
  if family in avoid or e in avoid or v['id'] in avoid:continue
  if available is not None and any(x not in available for x in v['plugins']):continue
  x=1.-i*.002
  if v['sample']['src'] in SCENES[scene].split():x+=.44
  elif scene in ('portrait','film') and family in ('signal','kinetic'):continue
  if e in ('prism-wheel','prism-orbit') and scene=='logo':x+=.072
  for n,h in enumerate(records[:6]):
   x-=math.exp(-.42*n)*(.68*(family==h['family'])+.92*(e==h['effect'])+.11*(family in h.get('support',[])))
  if family not in score or score[family][0]<x:score[family]=(x,e)
 return [{k:INDEX[e][k]for k in ('id','name','key','plugins','family','purpose','fallback')}for _,(_,e)in sorted(score.items(),key=lambda a:-a[1][0])[:3]]
def remember(job,result,path,pick):
    if pick:pick=IDS.get(pick.lower(),pick)
    cfg=read(job/'session.json')
    if (job/'state.txt').read_text('utf-8-sig').strip()!='DONE' or cfg['mode']!='render':
        raise ValueError('Only successful full renders can be remembered.')
    result=result or job/'Delivery'
    if result.resolve().parent!=job.resolve():raise ValueError('Delivery must be a result of this job.')
    check=read(result/'checks.json')
    if check.get('decoded')!=cfg['frames'] or not (result/'Polished.mp4').is_file():
        raise ValueError('Missing verified movie')
    counts=Counter()
    for a in cfg['events']:
        l,_,r=a['frames']
        for e in a['effects']:counts[e]+=(r-l)*a['strength']/len(a['effects'])
    pick=pick or counts.most_common(1)[0][0]
    if pick not in counts:raise ValueError('Choose an effect included in the final plan.')

    log=(job/'AE.log').read_text('utf-8-sig')
    if any(('LIVE '+m+' ')not in log for m in INDEX[pick]['plugins']):raise ValueError('Missing effects in AE.log')
    key=hashlib.sha256(('ae-polish:'+cfg['sourceSHA']).encode()).hexdigest()[:22]
    entry=dict(id=key,family=FAMILY[pick],effect=pick,support=sorted({FAMILY[e] for e in counts if FAMILY[e]!=FAMILY[pick]}))
    previous=recent(path)
    kept=[e for e in previous if e['id']!=key]
    new=[entry]+kept[:11]
    path.parent.mkdir(exist_ok=True,parents=True)
    with tempfile.NamedTemporaryFile(mode='w',delete=False,encoding='utf8',dir=path.parent) as fp:
        json.dump({'format':'ae-polish-v1','recent':new},fp,ensure_ascii=False,indent=2)
        temp=Path(fp.name)
    os.replace(temp,path)
    return entry
def main():
    if hasattr(sys.stdout,'reconfigure'):sys.stdout.reconfigure(encoding='utf8',errors='backslashreplace')
    p=argparse.ArgumentParser()
    actions=p.add_subparsers(dest='task',required=True)
    a=actions.add_parser('ideas');a.add_argument('scene',choices=sorted(SCENES));a.add_argument('--avoid',nargs='*',default=[],choices=sorted(set(FAMILY)|set(GROUPS)|{v['id']for v in INDEX.values()}))
    a.add_argument('--inventory',type=Path)
    b=actions.add_parser('remember');b.add_argument('job',type=Path);b.add_argument('--main',choices=sorted(set(FAMILY)|{v['id']for v in INDEX.values()}));b.add_argument('--delivery',type=Path)
    for parser in (a,b):parser.add_argument('--history')
    args=p.parse_args()
    h=history_path(args.history)
    if args.task=='ideas':
        rows=recent(h)
        data={'recent':[e['effect']for e in rows[:3]],'choices':rank(args.scene,rows,args.avoid,{r.split(' | ')[0] for r in args.inventory.read_text('utf-8-sig').splitlines()} if args.inventory else None)}
    else:data=remember(args.job,args.delivery,h,args.main)
    print(json.dumps(data,ensure_ascii=False,indent=2))
if __name__=='__main__':main()
