"""Resolve only the local editor workspace associated with a returned, visible film."""
import json
import os
from pathlib import Path
import re
import subprocess
import threading
from fractions import Fraction
from uuid import uuid4

import library as lib
import stage_assets
from creator_review import read,save
from director_brief import tools

_guard=threading.Lock()
_working=set()


def locate(key):
    if not isinstance(key,str) or not re.fullmatch('[0-9a-f]{32}',key):
        raise ValueError('作品编号无效。')
    with lib.db() as db:
        row=db.execute('''SELECT j.result,h.attempt FROM jobs j JOIN chat_handoffs h ON j.id=h.id
          WHERE j.id=? AND j.result IS NOT NULL AND coalesce(json_extract(j.req,'$.shelved'),0)=0''',(key,)).fetchone()
    if not row or not re.fullmatch('suite-[0-9a-f]{32}',row[1] or ''):
        raise ValueError('未找到这条作品的原创工程。')
    result=json.loads(row[0])
    editor=result.get('editorJob')
    if not isinstance(editor,str) or not re.fullmatch('[0-9a-f-]{36}',editor):
        raise ValueError('该作品没有新版可编辑工程。')
    receipt=read(lib.DATA/'jobs'/key/(row[1]+'.json'))
    if receipt.get('attempt')!=row[1] or receipt.get('id')!=key or receipt.get('editorJob')!=editor:
        raise ValueError('作品与回传不匹配。')
    fingerprint=(result.get('director') or {}).get('chosenDigest')
    if not fingerprint:raise ValueError('未找到新导演的制作记录。')
    root=lib.DATA.parents[1]/'我的剪辑任务'/'剪辑工程'
    candidates=[Path(receipt['project'])] if receipt.get('project') else []
    candidates.extend(root.glob('*/制作任务/'+editor))
    candidates.extend((root/'工程文件').glob('*/制作任务/'+editor))
    for folder in candidates:
        if not folder.is_absolute() or folder.name!=editor or folder.is_symlink():continue
        folder=folder.resolve()
        if folder.name!=editor:continue
        if not (folder/'工作台.json').is_file():continue
        sheet=folder/'可编辑时间线.json'
        if not sheet.is_file() or sheet.is_symlink() or sheet.stat().st_size>4000000:continue
        data=read(sheet)
        if data.get('sha256')==fingerprint:return folder,data
    raise ValueError('原工程已移动，请先在剪辑台恢复工程目录。')


def motion_source(folder,edit):
    plan=edit['plan']
    layers=[dict(start=x['start'],end=x['end'],kind=x['kind'],position=x['position'],text=x['text'],sub=x['sub'])
            for x in plan['layers'] if x['text'].strip()]
    if not layers:raise ValueError('这条成片没有动字层。剪点和声音轨可以在 AE 工程里查看。')
    target=edit['target']
    file=folder/'动字时间线.json'
    save(file,dict(w=target['width'],h=target['height'],fps=float(Fraction(edit['fps'])),frames=edit['frames'],
                   layers=layers,shots=[dict(at=s['at']) for s in edit['shots']],color=plan['accent'],
                   font=str(stage_assets.font_path('展示标题'))))
    return file


def blender(folder,edit):
    program=tools()['blender']
    if not program:raise ValueError('没有找到 Blender，请先安装后再导出三维动字。')
    with _guard:
        if folder in _working:raise ValueError('这个工程正在导出，请稍候。')
        _working.add(folder)
    try:
        source=motion_source(folder,edit)
        dest=folder/'可编辑三维动字.blend'
        if dest.exists():dest=folder/('可编辑三维动字-'+uuid4().hex[:8]+'.blend')
        job=subprocess.run([program,'--background','--factory-startup','--disable-autoexec','--python-exit-code','9',
            '--python',str(Path(__file__).with_name('film_blender.py')),'--',str(source),str(dest)],cwd=folder,
            capture_output=True,timeout=180,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        if job.returncode or not dest.is_file() or b'LY_TYPE_READY' not in job.stdout:
            raise ValueError('三维文字导出失败，请检查 Blender 安装和字体。')
        return dest
    finally:
        with _guard:_working.discard(folder)


def handle(req):
    folder,edit=locate(req.get('id'))
    action=req.get('action')
    if action=='blender':
        dest=blender(folder,edit)
        return dict(name=dest.name,created=True)
    if action=='reveal':
        os.startfile(str(folder));return dict(opened=True)
    if action=='check':
        return dict(frames=edit['frames'],ae=bool(list(folder.glob('制作*/导入AE_剪点和文字.jsx'))),
                    blender=bool(tools()['blender']),motion=any(x.get('text') for x in edit['plan']['layers']))
    raise ValueError('请选择查看或导出工程。')
