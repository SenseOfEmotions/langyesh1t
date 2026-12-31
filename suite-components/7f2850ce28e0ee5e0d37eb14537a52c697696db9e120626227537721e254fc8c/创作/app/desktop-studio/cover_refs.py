"""User-supplied visual references, independent of footage and finished artwork."""
import hashlib
import io
from pathlib import Path
import re
import time
from tempfile import TemporaryDirectory

from PIL import Image, ImageCms, ImageOps, UnidentifiedImageError

import library


ASPECTS={'layout':'排版','type':'字体','color':'配色','accents':'装饰'}


def catalog():
    with library.db() as c:
        return [dict(r) for r in c.execute('SELECT id,name,width,height FROM cover_references ORDER BY created DESC')]


def image_path(key,thumb=False):
    if not isinstance(key,str) or not re.fullmatch(r'[a-f0-9]{40}',key):
        raise ValueError('无效的封面参考。')
    return library.DATA/'cover-references'/(key+('-thumb.jpg' if thumb else '.jpg'))


def receive(data,name):
    try:
        with Image.open(io.BytesIO(data)) as src:
            if src.format not in ('JPEG','PNG','WEBP','BMP','GIF','AVIF'):
                raise ValueError('请选择 JPG、PNG、WebP 等封面图片。')
            w,h=src.size
            if w*h>48_000_000:raise ValueError('参考图像素过多，请缩小后上传。')
            oriented=ImageOps.exif_transpose(src)
            alpha=oriented.convert('RGBA').getchannel('A') if 'A' in oriented.getbands() or 'transparency' in oriented.info else None
            pic=oriented.convert('RGB');profile=src.info.get('icc_profile')
            if profile:
                try:
                    source=oriented if oriented.mode in ('CMYK','RGB','LAB','L') else pic
                    pic=ImageCms.profileToProfile(source,ImageCms.ImageCmsProfile(io.BytesIO(profile)),ImageCms.createProfile('sRGB'),outputMode='RGB')
                except (OSError,ValueError,ImageCms.PyCMSError):pass
            if alpha is not None:pic=Image.composite(pic,Image.new('RGB',pic.size,'white'),alpha)
            pic.thumbnail((2200,2200),Image.Resampling.LANCZOS)
    except (UnidentifiedImageError,OSError,Image.DecompressionBombError) as exc:
        raise ValueError('图片数据无法读取，请换一份封面图片。') from exc
    key=hashlib.sha256(str(pic.size).encode()+pic.tobytes()).hexdigest()[:40]
    dest=image_path(key);thumb=image_path(key,True)
    label=Path(str(name or '封面参考')).stem.strip()[:80] or '封面参考'
    with TemporaryDirectory(dir=dest.parent) as td:
        temp=Path(td);full=temp/'image.jpg';small=temp/'thumb.jpg'
        pic.save(full,'JPEG',quality=94,subsampling=0);size=pic.size
        pic.thumbnail((360,300),Image.Resampling.LANCZOS);pic.save(small,'JPEG',quality=87)
        with library.db() as c:
            c.execute('BEGIN IMMEDIATE')
            prior=c.execute('SELECT id,name,width,height FROM cover_references WHERE id=?',(key,)).fetchone()
            if not dest.is_file():full.replace(dest)
            if not thumb.is_file():small.replace(thumb)
            if prior:return dict(prior)
            c.execute('INSERT INTO cover_references VALUES(?,?,?,?,?)',(key,label,*size,time.time()))
    return dict(id=key,name=label,width=size[0],height=size[1])


def selection(value):
    if value is None:return []
    if not isinstance(value,list):raise ValueError('封面参考选择无效。')
    if not value:return []
    available={r['id']:r for r in catalog()};chosen={}
    for row in value:
        if not isinstance(row,dict) or not isinstance(row.get('id'),str) or row['id'] not in available:
            raise ValueError('选中的封面参考不存在，请重新选择。')
        key=row['id'];aspects=row.get('aspects',[]);note=row.get('note','')
        if not isinstance(aspects,list) or any(not isinstance(a,str) or a not in ASPECTS for a in aspects):
            raise ValueError('请选择排版、字体、配色或装饰。')
        if not isinstance(note,str) or len(note)>300:raise ValueError('每张参考的备注最多 300 个字。')
        if not image_path(key).is_file():raise ValueError('参考图片已缺失，请重新上传「'+available[key]['name']+'」。')
        chosen[key]=dict(id=key,aspects=[a for a in ASPECTS if a in aspects],note=note.strip())
    return list(chosen.values())


def evidence(picks):
    names={r['id']:r['name'] for r in catalog()}
    return [dict(p,tag=f'R{i+1}',name=names[p['id']]) for i,p in enumerate(selection(picks))]
