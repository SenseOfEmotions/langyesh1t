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
    from langye_portable import codex_cli
    return codex_cli()


def ask(work,tag,prompt,schema,images):
    att=work/(tag+'.schema.json');reply=work/(tag+'.reply.json');save(att,schema)
    args=[cli_path(),'exec','--ephemeral','--skip-git-repo-check','--sandbox','read-only','-C',str(work),
          '-c','model_reasoning_effort="low"','--output-schema',str(att),'-o',str(reply)]
    for img in images:args+=['--image',str(img)]
    args+=['-']
    # Image-capable models advertised by this installation. Fall back to the user's configured model.
    cache=Path.home()/'.codex/models_cache.json'
    try:known={m['slug'] for m in read_json(cache)['models'] if 'image' in m.get('input_modalities',['image'])}
    except (OSError,KeyError,ValueError):known=set()
    models=[m for m in ('gpt-6.2-sol','gpt-6.1-terra') if m in known]+[None]
    prompt_file=work/(tag+'.prompt');prompt_file.write_bytes(prompt.encode('utf-8'))
    last='连接失败'
    for index,model in enumerate(models):
        log_file=work/f'{tag}-{index}.log';reply.unlink(missing_ok=True)
        command=args[:2]+(['-m',model] if model else [])+args[2:]
        with log_file.open('wb') as log,prompt_file.open('rb') as stdin:
            proc=subprocess.Popen(command,stdin=stdin,cwd=work,stdout=log,stderr=log,creationflags=NO_WINDOW)
            deadline=time.monotonic()+185
            while proc.poll() is None:
                time.sleep(.5)
                with log_file.open('rb') as stream:
                    stream.seek(max(0,log_file.stat().st_size-1500))
                    tail=stream.read().decode('utf8',errors='ignore').lower()
                if 'sampling_error=selected model is at capacity' in tail or time.monotonic()>deadline:
                    last='模型繁忙或响应超时'
                    if os.name=='nt':
                        subprocess.run(['taskkill','/PID',str(proc.pid),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=NO_WINDOW)
                    if proc.poll() is None:proc.kill()
                    proc.wait();break
        if proc.returncode==0 and reply.is_file() and reply.stat().st_size:break
        if index+1<len(models):print('正在重试可用的看图模型…',flush=True)
    else:raise RuntimeError('Codex 看图未完成：'+last+'。请检查登录和连接后重试。')
    return read_json(reply)

def save(path, plan):
    path=Path(path)
    path.parent.mkdir(exist_ok=True,parents=True)
    with tempfile.NamedTemporaryFile('w',encoding='utf8',dir=path.parent,delete=False) as dest:
        tmp=Path(dest.name)
        try:json.dump(plan,dest,ensure_ascii=False,indent=2)
        except BaseException:tmp.unlink(missing_ok=True);raise
    try:os.replace(tmp,path)
    finally:tmp.unlink(missing_ok=True)
