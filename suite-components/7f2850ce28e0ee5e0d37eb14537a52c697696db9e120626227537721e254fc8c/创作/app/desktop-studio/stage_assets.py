"""Discover configured artwork on this workstation. Only existing paths enter a task."""
import json
import os
import struct
import map_library
from functools import lru_cache
from PIL import ImageFont
from pathlib import Path

CONFIG=Path(__file__).with_name('作品数据')/'动效素材目录.json'
GROUPS=('terrain','height','roles','equipment','fonts')

FONT_FILES={'展示标题':('ReejiOlympicPinbo.ttf','锐字奥运精神拼搏.ttf'),
            '正文':('HarmonyOS_SansSC_Black.ttf',),'数字':('Oswald-Bold.ttf',)}

def catalog():
    raw=json.loads(CONFIG.read_text('utf-8-sig')) if CONFIG.is_file() else {}
    found={}
    for group in GROUPS:
        found[group]={}
        for key,value in raw.get(group,{}).items():
            path=(CONFIG.parent/Path(value).expanduser()).resolve()
            if path.is_file():found[group][key]=str(path)
    for key,item in map_library.entries().items():
        found['terrain']['map-'+key]=str(item['terrain'])
        if item['height']:found['height']['height-'+key]=str(item['height'])
    included=Path(__file__).resolve().parents[1]/'fonts/NotoSansSC-VF.ttf'
    roots=[Path(os.environ.get('WINDIR','C:/Windows'))/'Fonts',
           Path(os.environ.get('LOCALAPPDATA',Path.home()/'AppData/Local'))/'Microsoft/Windows/Fonts']
    for role,names in FONT_FILES.items():
        path=next((root/name for root in roots for name in names if (root/name).is_file()),included)
        if path.is_file():found['fonts'].setdefault(role,str(path))
    return found

def map_options(cfg=None):
    cfg=catalog() if cfg is None else cfg
    custom=map_library.entries()
    options=[]
    for key in cfg.get('terrain',{}):
        if key.startswith('map-') and key[4:] in custom:
            label=custom[key[4:]]['name'];height='height-'+key[4:]
        else:
            label=key;height='峡谷高度图' if key=='峡谷地形' else key+'高度图'
        options.append(dict(id=key,name=label,height=height if height in cfg['height'] else ''))
    return options


def map_pair(key,cfg):
    options=map_options(cfg)
    if not key:return (options[0]['id'],options[0]['height']) if options else ('','')
    selected=next((row for row in options if row['id']==key),None)
    if selected is None:raise ValueError('所选地图已失效，请在地图素材库重新选择。')
    return selected['id'],selected['height']


def project_catalog(map_id=None):
    cfg=catalog()
    terrain,height=map_pair(map_id,cfg)
    for group,selected in (('terrain',terrain),('height',height)):
        cfg[group]={selected:cfg[group][selected]} if selected else {}
    return cfg


FONT_PREFS=CONFIG.with_name('常用字体.json')
ALIASES={'ReejiOlympicPinbo':'锐字奥运精神拼搏','锐字奥运精神拼搏':'锐字奥运精神拼搏',
         'HarmonyOS_SansSC_Black':'HarmonyOS Sans SC Black','Oswald-Bold':'Oswald Bold',
         'HYShangWeiShouShuW':'汉仪尚巍手书','SourceHanSerifSC-Heavy':'思源宋体 Heavy'}

def installed():
    roots=(Path(os.environ.get('WINDIR','C:/Windows'))/'Fonts',
           Path(os.environ.get('LOCALAPPDATA',Path.home()/'AppData/Local'))/'Microsoft/Windows/Fonts')
    stamps=tuple((root,root.stat().st_mtime_ns) for root in roots if root.is_dir())
    return _installed(stamps)

@lru_cache(maxsize=2)
def _installed(stamps):
    paths={}
    for root,_ in stamps:
        for p in sorted(root.iterdir()):
            if p.suffix.lower() in ('.ttf','.otf') and p.is_file():
                paths.setdefault(ALIASES.get(p.stem,p.stem),str(p))
    bundled=Path(__file__).resolve().parents[1]/'fonts/NotoSansSC-VF.ttf'
    if bundled.is_file():paths['思源黑体（随包）']=str(bundled)
    return paths

def font_choices(saved=None):
    options=installed()
    if saved is None and FONT_PREFS.is_file():
        saved=json.loads(FONT_PREFS.read_text('utf-8-sig'))
    roles=catalog()['fonts']
    role_names={role:ALIASES.get(Path(path).stem,Path(path).stem) for role,path in roles.items()}
    defaults=[role_names.get('展示标题'),'印品南征北战体(非商用)','优设标题黑','庞门正道标题体','汉仪尚巍手书','思源宋体 Heavy']
    fallback='思源黑体（随包）' if '思源黑体（随包）' in options else next(iter(options))
    saved=saved or {}
    titles=list(dict.fromkeys(n for n in saved.get('titles',defaults) if n in options))
    def face(key,role):
        name=saved.get(key,role_names.get(role))
        return name if name in options else fallback
    return dict(titles=titles or [fallback],body=face('body','正文'),number=face('number','数字'))

def save_fonts(selection):
    from tempfile import NamedTemporaryFile
    if not isinstance(selection,dict) or not isinstance(selection.get('titles'),list) or not selection['titles']:
        raise ValueError('请至少保留一种标题字体。')
    names=[*selection['titles'],selection.get('body'),selection.get('number')]
    if any(not isinstance(n,str) or n not in installed() for n in names):
        raise ValueError('字体库已变化，请重新选择本机字体。')
    for n in set(names):family(installed()[n])
    value=font_choices(selection)
    with NamedTemporaryFile(dir=CONFIG.parent,delete=False) as f:
        temp=Path(f.name)
        try:f.write(json.dumps(value,ensure_ascii=False,indent=2).encode('utf8'))
        except BaseException:f.close();temp.unlink(missing_ok=True);raise
    try:os.replace(temp,FONT_PREFS)
    finally:temp.unlink(missing_ok=True)
    return value

def font_path(role,choices=None,title=None):
    palette=font_choices(choices)
    name=(title if title in palette['titles'] else palette['titles'][0]) if role=='展示标题' else palette['body' if role=='正文' else 'number']
    return installed()[name]


@lru_cache(maxsize=32)
def family(path):
    # libass/DirectWrite expects the Windows family (name ID 1). Pillow can return
    # the typographic family (ID 16), which omits weights such as HarmonyOS Black.
    fallback=ImageFont.truetype(path,24).getname()[0]
    with open(path,'rb') as stream:
        header=stream.read(12)
        if header[:4] not in (b'\x00\x01\x00\x00',b'OTTO'):return fallback
        for _ in range(struct.unpack_from('>H',header,4)[0]):
            tag,_,offset,length=struct.unpack('>4sIII',stream.read(16))
            if tag!=b'name':continue
            stream.seek(offset);table=stream.read(length)
            _,count,base=struct.unpack_from('>3H',table)
            found=[]
            for i in range(count):
                platform,_,lang,kind,size,pos=struct.unpack_from('>6H',table,6+12*i)
                if platform==3 and kind==1:
                    name=table[base+pos:base+pos+size].decode('utf-16-be',errors='replace').strip()
                    if name:found.append((lang!=0x409,name))
            return min(found)[1] if found else fallback
    return fallback

def libraries(cfg=None):
    return sorted({str(Path(p).parent) for entries in (catalog() if cfg is None else cfg).values() for p in entries.values()})

