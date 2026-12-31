"""Let the active chat supply director decisions; other callers keep the existing backend."""
from contextlib import contextmanager
from contextvars import ContextVar
import hashlib
import json
import math
from pathlib import Path
import shutil
import tempfile
import os

from smart_edit import ask as background_ask
import original_animation
import packaging_skill

_provider=ContextVar('studio_decision_provider',default=None)

def has_chat_provider():
    return _provider.get() is not None

@contextmanager
def in_chat(provider):
    token=_provider.set(provider)
    try: yield
    finally:_provider.reset(token)

def ask(work,tag,prompt,schema,images):
    if tag in ('director','body-stage-plan'):
        prompt=original_animation.BRIEF+'\n'+prompt
    guide=packaging_skill.guidance(tag)
    if guide:prompt=guide+'\n'+prompt
    provider=_provider.get()
    return (provider or background_ask)(work,tag,prompt,schema,images)

def atomic_json(path,value):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent,mode='w',encoding='utf8',delete=False) as f:
        tmp=Path(f.name)
        try:json.dump(value,f,ensure_ascii=False,indent=2,allow_nan=False)
        except BaseException:tmp.unlink(missing_ok=True);raise
    try:os.replace(tmp,path)
    finally:tmp.unlink(missing_ok=True)

def check(schema,value,path='answer'):
    typ=schema.get('type')
    valid={'object':isinstance(value,dict),'array':isinstance(value,list),'string':isinstance(value,str),
           'number':type(value) in (int,float) and math.isfinite(value),'integer':type(value) is int,
           'boolean':type(value) is bool}
    if typ and not valid.get(typ,False):raise ValueError(f'{path} 需要 {typ}')
    if 'enum' in schema and value not in schema['enum']:raise ValueError(f'{path} 的取值不在可选范围')
    if typ=='object':
        fields=schema.get('properties',{})
        for k in schema.get('required',[]):
            if k not in value:raise ValueError(f'缺少 {path}.{k}')
        if schema.get('additionalProperties') is False and set(value)-set(fields):raise ValueError(f'{path} 有额外字段')
        for k,s in fields.items():
            if k in value:check(s,value[k],path+'.'+k)
    if typ=='array':
        for i,el in enumerate(value):check(schema.get('items',{}),el,f'{path}[{i}]')

class NeedDecision(Exception):
    def __init__(self,details):
        self.details=details
        super().__init__(details['instruction'])


def correct_answer(error):
    provider=_provider.get()
    if isinstance(provider,DecisionFiles) and provider.last:
        details=dict(provider.last,error=str(error),instruction='请按 error 修正已有的 answerFile，然后继续运行同一条命令。')
        raise NeedDecision(details) from error

class DecisionFiles:
    def __init__(self,folder):self.folder=Path(folder);self.last=None
    def __call__(self,work,tag,prompt,schema,images):
        digest=hashlib.sha256((prompt+json.dumps(schema,sort_keys=True)).encode('utf8'))
        for img in images:digest.update(hashlib.sha256(Path(img).read_bytes()).digest())
        dest=self.folder/(tag+'-'+digest.hexdigest()[:14]);dest.mkdir(parents=True,exist_ok=True)
        text_path=dest/'direction.txt';schema_path=dest/'schema.json';reply=dest/'answer.json'
        text_path.write_text(prompt,'utf8');atomic_json(schema_path,schema)
        sheets=[]
        for i,img in enumerate(images):
            file=dest/f'画面-{i+1:02}{Path(img).suffix}'
            if not file.exists():shutil.copyfile(img,file)
            sheets.append(str(file))
        details={'state':'需要当前对话编排','stage':tag,'promptFile':str(text_path),'schemaFile':str(schema_path),
                 'images':sheets,'answerFile':str(reply),'instruction':'请在当前对话阅读提示、核对画面，按 schema 将你的决定写为 UTF-8 JSON 到 answerFile，再运行同一条命令。'}
        self.last=details
        if reply.exists():
            try:
                answer=json.loads(reply.read_text('utf-8-sig'));check(schema,answer);return answer
            except (OSError,ValueError) as e:details['error']=str(e)
        raise NeedDecision(details)
