"""Inspect video ranges and render an authored body sequence."""
import argparse
import json
import math
import os
import sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
SKILL=HERE.parent
# The shared renderer lives in the studio source tree or alongside this file in a distributed skill.
STUDIO=SKILL.parent.parent
PACKAGED=(HERE/'stage_engine.py').is_file()
sys.path.insert(0,str(HERE if PACKAGED else STUDIO))

import av
from PIL import Image,ImageDraw,ImageOps
import stage_engine as stage
from video_metadata import metadata


def interval(args,seconds):
    start=0 if args.start is None else args.start
    end=seconds if args.end is None else args.end
    if not math.isfinite(start) or not math.isfinite(end) or not 0<=start<end<=seconds+.001:
        raise ValueError(f'请选择 0 至 {seconds:.3f} 秒之间的片段。')
    return start,min(end,seconds)


def inspect(source,dest,start,end):
    sheet=Image.new('RGB',(960,624),'#111610')
    draw=ImageDraw.Draw(sheet)
    with av.open(str(source)) as movie:
        track=movie.streams.video[0]
        offset=float((track.start_time or 0)*track.time_base)
        for i in range(9):
            target=offset+start+(end-start)*(i+.3)/9
            movie.seek(int(target/track.time_base),stream=track)
            selected=None
            for frame in movie.decode(track):
                selected=frame
                if frame.time is not None and frame.time>=target-.015:break
            if selected is None:raise ValueError('选段内无法读取画面。')
            still=ImageOps.contain(selected.to_image(),(320,180))
            x,y=(i%3)*320,(i//3)*208
            sheet.paste(still,(x+(320-still.width)//2,y+(180-still.height)//2))
            draw.text((x+8,y+185),f'{float(selected.time)-offset:.2f} s',fill='white')
    with dest.open('xb') as stream:sheet.save(stream,'JPEG',quality=90)


def resources(plan,base):
    catalog=json.loads((SKILL/'assets/catalog.json').read_text('utf8'))
    art=SKILL/'assets' if PACKAGED else STUDIO/'作品数据/舞台素材'
    assets={k:art/v for k,v in catalog.items()}
    for name,value in plan.get('assets',{}).items():
        path=(base/value).resolve(strict=True)
        if path.suffix.lower() not in ('.jpg','.jpeg','.png','.webp'):raise ValueError(f'{name} 需要图片文件。')
        assets[name]=path
    terrain=plan.setdefault('terrain','峡谷地形')
    plan.setdefault('heightMap','峡谷高度图' if terrain=='峡谷地形' else '')
    fonts=plan.get('fonts',{})
    fallback=SKILL/'assets/fonts/NotoSansSC-VF.ttf' if PACKAGED else STUDIO.parent/'fonts/NotoSansSC-VF.ttf'
    roots=[Path(os.environ.get('WINDIR','C:/Windows'))/'Fonts',Path(os.environ.get('LOCALAPPDATA',Path.home()))/'Microsoft/Windows/Fonts']
    for role,alias,candidates in [('title','Stage Head',['ReejiOlympicPinbo.ttf','锐字奥运精神拼搏.ttf','印品南征北战体(非商用).ttf']),
                                   ('body','Stage Body',['HarmonyOS_SansSC_Black.ttf']),('number','Stage Number',['Oswald-Bold.ttf'])]:
        font=(base/fonts[role]).resolve(strict=True) if fonts.get(role) else next((p/n for n in candidates for p in roots if (p/n).is_file()),fallback)
        if not font.is_file() or font.suffix.lower() not in ('.otf','.ttf'):raise ValueError(f'请为 {role} 指定可用的 TTF 或 OTF。')
        assets[alias]=font
    needed={'Stage Head','Stage Body','Stage Number'}
    for scene in plan['scenes']:
        if scene['kind']=='map':needed.update([terrain,plan['heightMap']])
        needed.update([scene.get('asset'),scene.get('back')])
    return {k:v for k,v in assets.items() if k in needed}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    modes=parser.add_subparsers(dest='mode',required=True)
    inspect_cli=modes.add_parser('inspect');render_cli=modes.add_parser('render')
    for cli in (inspect_cli,render_cli):
        cli.add_argument('source',type=Path)
        if cli is render_cli:cli.add_argument('plan',type=Path)
        cli.add_argument('output',type=Path)
        cli.add_argument('--start',type=float);cli.add_argument('--end',type=float)
    render_cli.add_argument('--height',type=int,choices=(720,1080),default=1080)
    args=parser.parse_args()
    output=args.output.resolve()
    if output.exists():parser.error('请换一个新输出文件名。')
    info=metadata(args.source);start,end=interval(args,info['seconds'])
    output.parent.mkdir(parents=True,exist_ok=True)
    if args.mode=='inspect':
        if output.suffix.lower() not in ('.jpg','.jpeg'):parser.error('联系表请使用 .jpg。')
        inspect(args.source,output,start,end);print(output);return
    if output.suffix.lower()!='.mp4':parser.error('成片请使用 .mp4。')
    if abs(info['width']/info['height']-16/9)>.012:parser.error('此舞台用于 16:9 素材，请在对应画幅的剪辑工具中制作。')
    plan=json.loads(args.plan.read_text('utf-8-sig'));assets=resources(plan,args.plan.resolve().parent)
    avoid=stage.scan_panels(args.source) if plan.get('scanGameUI') else []
    span=end-start if args.start is not None or args.end is not None else None
    result=stage.render(args.source,output,plan,assets,(args.height*16//9,args.height),avoid,start=start,length=span)
    print(json.dumps(result,ensure_ascii=False))


if __name__=='__main__':
    try:main()
    except (ValueError,KeyError,OSError) as exc:sys.exit(str(exc))
