"""Studio CLI and shared rendering entry points."""
import argparse
import json
from pathlib import Path
from stage_engine import FF,browser,ff,render,scan_panels,validate
from video_metadata import metadata


def main():
    parser=argparse.ArgumentParser(description='按源帧率制作整帧正文或代表段小样')
    parser.add_argument('--source',type=Path,required=True);parser.add_argument('--plan',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True);parser.add_argument('--sample-start',type=float)
    parser.add_argument('--height',type=int,choices=[720,1080],default=1080)
    args=parser.parse_args();plan=json.loads(args.plan.read_text('utf-8-sig'))
    if args.source.resolve()==args.output.resolve():parser.error('输出应使用新的 MP4 路径。')
    from stage_assets import catalog,map_pair
    groups=catalog();assets={k:Path(v) for name in ('terrain','height','roles','equipment') for k,v in groups.get(name,{}).items()}
    for key,value in plan.get('assets',{}).items():
        asset=(args.plan.parent/Path(value)).resolve()
        if not asset.is_file():parser.error('缺少素材 '+key)
        assets[key]=asset
    from stage_assets import font_path
    for k,label in [('Stage Head','展示标题'),('Stage Body','正文'),('Stage Number','数字')]:
        assets[k]=Path(font_path(label,plan.get('fontChoices'),plan.get('titleFont')))
    terrain=plan.get('terrain') or plan.get('bodyMap')
    if terrain and terrain not in groups['terrain']:
        plan.setdefault('heightMap','')  # A plan may supply its own artwork.
    else:
        terrain,height=map_pair(terrain,groups)
        plan['terrain']=terrain;plan.setdefault('heightMap',height)
    protected=scan_panels(args.source) if plan.get('scanGameUI',True) else []
    seconds=metadata(args.source)['seconds'];span=min(18.,seconds) if args.sample_start is not None else None
    start=max(0,min(float(args.sample_start or 0),seconds-(span or 0)))
    from stage_workflow import used_assets
    result=render(args.source,args.output,plan,used_assets(plan,assets),(args.height*16//9,args.height),protected,start=start,length=span,progress=lambda s:print(s,flush=True))
    print(json.dumps(dict(result,protected=protected),ensure_ascii=False))

if __name__=='__main__':main()


