"""Studio motion direction, and approved local artwork for supplemental cast cues."""
import hashlib
import os
import re
from functools import lru_cache
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import stage_assets

STANDARD=Path(__file__).with_name('原创动画标准.md')
HERO_ROOT=Path(os.environ.get('LYF_HERO_ART_DIR') or Path(__file__).resolve().parent/'作品数据/英雄抠图/王者荣耀')
BRIEF='按本片素材和用户要求决定构图、动作与节奏。保留原声、事实和手动选择，重点让观众看懂所讲的关系。'
ROLES={'打野':('露娜','镜','澜','云缨'),'中单':('弈星','西施','王昭君','上官婉儿'),
       '对抗路':('花木兰','孙策','夏侯惇'),'发育路':('伽罗','孙尚香','虞姬'),'辅助':('桑启','瑶','大乔')}

def standard():
    return STANDARD.read_text(encoding='utf8').strip()

def apply_to_manifest(manifest):
    if manifest.get('workspace','studio')!='studio' or manifest.get('action') not in ('video','opening','arrangement','segment-effects'):
        return False
    if manifest.get('animationStandardFile'):return False
    manifest.setdefault('instructions',[]).append(BRIEF);manifest['animationStandardFile']=str(STANDARD)
    manifest['localArtLibraries']=[str(HERO_ROOT.resolve())] if HERO_ROOT.is_dir() else []
    manifest['motionAssets']=stage_assets.project_catalog(manifest.get('request',{}).get('bodyMap'))
    manifest['localArtLibraries']+=stage_assets.libraries(manifest['motionAssets'])
    palette=stage_assets.font_choices(manifest['request'].get('fontChoices'))
    manifest['titleFonts']={name:stage_assets.installed()[name] for name in palette['titles']}
    manifest['motionAssets']['fonts']={role:stage_assets.font_path(role,palette) for role in stage_assets.FONT_FILES}
    manifest['instructions'].append('标题从 titleFonts 选择，正文及数字使用 motionAssets.fonts 的对应字体。')
    return True

def cutout_bounds(src):
    if 'A' not in src.getbands() and 'transparency' not in src.info:return None
    alpha=src.getchannel('A') if 'A' in src.getbands() else src.convert('RGBA').getchannel('A')
    return alpha.getbbox() if alpha.getextrema()[0]<=30 else None


@lru_cache(maxsize=512)
def usable_cutout(path,size,modified):
    try:
        with Image.open(path) as src:return bool(cutout_bounds(src))
    except (OSError,ValueError,Image.DecompressionBombError):return False


def available_heroes(req):
    if not any(ch.get('type')=='正文动效' for ch in req.get('chapters',[])):return []
    found=[]
    for name,files in library_choices(req).items():
        for path in files:
            try:stat=path.stat()
            except OSError:continue
            if usable_cutout(path,stat.st_size,stat.st_mtime_ns):
                found.append(name)
                break
    return found


def prepare_image(path,display,hero,cache):
    import tempfile
    try:
        st=path.stat();key='H'+hashlib.sha256(f'{path}|{st.st_size}|{st.st_mtime_ns}'.encode('utf8')).hexdigest()[:10]
        thumb=cache/(key+'.png')
        if not thumb.is_file():
            with Image.open(path) as src:
                box=cutout_bounds(src)
                if not box:return None
                im=src.crop(box).convert('RGBA');im.thumbnail((1500,1500),Image.Resampling.LANCZOS)
            cache.mkdir(exist_ok=True,parents=True)
            with tempfile.NamedTemporaryFile(dir=cache,suffix='.png',delete=False) as handle:tmp=Path(handle.name)
            try:im.save(tmp);os.replace(tmp,thumb)
            finally:tmp.unlink(missing_ok=True)
        return key,dict(hero=hero,name=display,source=str(path),image=str(thumb))
    except (OSError,ValueError,Image.DecompressionBombError):return None

def canonical(text):
    return text.replace('奕星','弈星').replace('明世隱','明世隐')


# Common production words containing a single-character hero name.
NON_HERO_WORDS=('镜头','分镜','运镜','推镜','拉镜','转镜','出镜','入镜','上镜','对镜','镜面','镜像','镜子','眼镜','滤镜',
                '影视','电影','摄影','剪影','阴影','倒影','投影','光影','背影','身影','暗影','影子','影响','影片','影像',
                '苍白','苍穹','苍老','苍茫','苍翠','苍蝇','苍天','铠甲','波澜','瑶池')


def mentioned(text,names):
    names=set(names)
    if not names:return []
    words=sorted(names.union(NON_HERO_WORDS),key=lambda w:(-len(w),w))
    matches=re.finditer('|'.join(map(re.escape,words)),canonical(text))
    return list(dict.fromkeys(m[0] for m in matches if m[0] in names))


def library_choices(req):
    root=HERO_ROOT.resolve()
    if not root.is_dir() or req.get('workspace','studio')!='studio':return {}
    chapters=req.get('chapters',[])
    sections=[req,*chapters,*(s for ch in chapters for s in ch.get('segments',[]))]
    text=' '.join([str(section.get(k) or '') for section in sections for k in ('name','script','text')]+
                  [str(line) for ch in chapters for line in ch.get('_lines',[])]+
                  [str(s.get('text','')) for ch in chapters for s in ch.get('_speechEdit',[])])
    folders={}
    for folder in sorted(root.iterdir()):
        prefix,sep,name=folder.name.partition('-')
        if sep and not prefix.isdigit() and folder.is_dir():
            folders.setdefault(canonical(name),[]).append(folder)
    explicit=mentioned(text,folders)
    hok=bool(explicit) or any(k in text for k in ('王者荣耀','王者峡谷','三人并中','王者教学'))
    if not hok:return {}
    requested=list(explicit)
    benchmark=' '.join(str(row.get('subject','')) for row in req.get('_benchmarkReview',[]) if isinstance(row,dict))
    seed=str(req.get('seed',0))
    def ranking(value):return hashlib.sha256((seed+'|'+str(value)).encode('utf8')).digest()
    for role,heroes in ROLES.items():
        if role in text and not any(n in explicit for n in heroes):
            alternatives=[h for h in heroes if h in folders and h not in requested and h not in benchmark]
            requested.extend(sorted(alternatives,key=ranking)[:2])
    return {name:sorted((p for folder in folders[name] for p in folder.glob('*.png')),key=ranking)
            for name in requested[:max(8,len(explicit))]}


def cast_candidates(req,work,media=None):
    cache=Path(work)/'本地图稿';out={}
    if req.get('workspace','studio')!='studio':return out
    for k in req.get('media',[]):
        item=(media or {}).get(k,{})
        path=Path(item.get('path') or '')
        if path.suffix.lower() not in ('.png','.webp','.tif','.tiff'):continue
        label=item.get('name') or path.stem
        hit=prepare_image(path,label,label,cache)
        if hit:out[hit[0]]=hit[1]
    uploaded=list(out.values())
    for name,files in library_choices(req).items():
        if any(name in mentioned(item['name'],[name]) for item in uploaded):continue
        for path in files:
            hit=prepare_image(path,path.stem,name,cache)
            if hit:
                out[hit[0]]=hit[1];break
    return out

def hints(cast):
    if not cast:return ''
    labels='；'.join(f'{k} {a["name"]}' for k,a in cast.items())
    return ' 可选本地透明抠图（H 编号）。需要以人物演出这句时可用 cast，first 填一个 H 编号，position 填其上屏方向，layers=[]；保留现场画面更清楚时不加。候选：'+labels+'。'

def sheet(cast,path):
    path=Path(path);cols=min(4,len(cast))
    im=Image.new('RGB',(cols*246,((len(cast)+cols-1)//cols)*175),(29,37,40));d=ImageDraw.Draw(im)
    font=ImageFont.truetype(str(Path('C:/Windows/Fonts/msyh.ttc') if Path('C:/Windows/Fonts/msyh.ttc').is_file() else Path(__file__).resolve().parents[1]/'fonts/NotoSansSC-VF.ttf'),13)
    for i,(key,data) in enumerate(cast.items()):
        with Image.open(data['image']) as f:
            f.thumbnail((238,140),Image.Resampling.LANCZOS);x=i%cols*246;y=i//cols*175;im.paste(f,(x+(246-f.width)//2,y),f)
        d.text((x+3,y+144),key+' '+data['name'][:13],font=font,fill='white')
    im.save(path,quality=90);return path

