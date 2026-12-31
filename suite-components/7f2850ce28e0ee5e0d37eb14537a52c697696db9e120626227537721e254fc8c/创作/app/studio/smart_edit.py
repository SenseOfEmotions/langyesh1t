from pathlib import Path
import json
import os
import subprocess
import tempfile
import time

NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
STR = {'type': 'string'}


def read_json(path):return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def object_schema(fields):
    return {'type':'object','properties':fields,'required':list(fields),'additionalProperties':False}


def cli_path():
    raise ValueError("请从创作台发起平台任务。")


def ask(work,tag,prompt,schema,images):
    raise ValueError("请从创作台确认平台积分后再发起制作。")


def save(path, plan):
    path=Path(path)
    path.parent.mkdir(exist_ok=True,parents=True)
    with tempfile.NamedTemporaryFile('w',encoding='utf8',dir=path.parent,delete=False) as dest:
        tmp=Path(dest.name)
        try:json.dump(plan,dest,ensure_ascii=False,indent=2)
        except BaseException:tmp.unlink(missing_ok=True);raise
    try:os.replace(tmp,path)
    finally:tmp.unlink(missing_ok=True)
