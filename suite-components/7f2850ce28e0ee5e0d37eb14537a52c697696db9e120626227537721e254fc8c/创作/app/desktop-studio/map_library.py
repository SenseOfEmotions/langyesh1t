"""Locally stored, paired artwork for the body stage."""
import hashlib
import io
import json
import os
import tempfile
from pathlib import Path
from PIL import Image, UnidentifiedImageError

ROOT=(Path(os.environ['LANGYE_CREATOR_DATA']))/'舞台素材'/'自存地图'

def entries():
    found={}
    for path in sorted(ROOT.glob('*/map.json')):
        if len(path.parent.name)!=32:continue
        data=json.loads(path.read_text('utf8'))
        found[path.parent.name]=dict(name=data['name'],terrain=path.with_name('terrain.png'),
            height=path.with_name('height.png') if path.with_name('height.png').is_file() else None)
    return found

def add(name,picture,height=None):
    name=name.strip()
    if not name or len(name)>80:raise ValueError('地图名称请填写 1 到 80 字。')
    ROOT.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT) as staging:
        folder=Path(staging)/'files';folder.mkdir()
        digest=hashlib.sha256(name.encode('utf8'))
        for key,blob in [('terrain',picture),('height',height)]:
            if not blob:
                if key=='terrain':raise ValueError('请选择地图图片。')
                continue
            try:
                with Image.open(io.BytesIO(blob)) as im:
                    if im.format not in ('PNG','JPEG','WEBP') or im.width*im.height>24_000_000:raise ValueError('请使用 2400 万像素以内的 PNG、JPG 或 WebP。')
                    im.convert('RGBA' if key=='terrain' else 'L').save(folder/(key+'.png'))
            except (OSError,UnidentifiedImageError,Image.DecompressionBombError) as exc:raise ValueError('地图图片无法读取。') from exc
            digest.update(key.encode()+hashlib.sha256(blob).digest())
        (folder/'map.json').write_text(json.dumps(dict(name=name),ensure_ascii=False),encoding='utf8')
        key=digest.hexdigest()[:32];target=ROOT/key
        try:os.rename(folder,target)
        except OSError:
            if not (target/'map.json').is_file():raise
    return key
