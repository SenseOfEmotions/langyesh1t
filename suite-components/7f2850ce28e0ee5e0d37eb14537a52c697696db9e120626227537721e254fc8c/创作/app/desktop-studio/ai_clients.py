"""Run a studio decision through the selected user's local AI client."""
from pathlib import Path
import json
import os
import shutil
import subprocess
import time

NAMES = {'gemini': 'Gemini', 'antigravity': '反重力', 'claude': 'Claude Code'}
INDEPENDENT = {'dedicated', *NAMES}


def client_command(provider):
    home = Path.home()
    local = Path(os.environ.get('LOCALAPPDATA', home / 'AppData/Local'))
    name = {'claude': 'claude', 'antigravity': 'agy', 'gemini': 'gemini'}[provider]
    direct = shutil.which(name + '.exe')
    if direct:
        return [direct]
    candidates = [home/'.local/bin'/f'{name}.exe', local/'agy/bin/agy.exe'] if provider == 'antigravity' else [home/'.local/bin'/f'{name}.exe']
    for path in candidates:
        if path.is_file():
            return [str(path)]
    # Resolve npm's Windows shim without passing a prompt or filenames through cmd.exe.
    shim = shutil.which(name + '.cmd')
    bins = ([Path(shim).parent] if shim else []) + [local/'Programs/GeminiCLI', home/'AppData/Roaming/npm']
    package = {'gemini':'@google/gemini-cli', 'claude':'@anthropic-ai/claude-code'}.get(provider)
    for folder in bins if package else []:
        pkg = folder/'node_modules'/package
        if not (pkg/'package.json').is_file():
            continue
        entry = json.loads((pkg/'package.json').read_text('utf-8')).get('bin')
        script = pkg / (entry.get(name,'') if isinstance(entry,dict) else entry or '')
        nodes = [folder/'node.exe', shutil.which('node.exe'), Path(os.environ.get('ProgramFiles','C:/Program Files'))/'nodejs/node.exe',
                 home/'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe']
        for node in nodes:
            if node and Path(node).is_file() and script.is_file():
                return [str(node),str(script)]
    raise ValueError(f'找不到 {NAMES[provider]} 的命令 {name}。请安装并登录对应 CLI 后重试。')


def response_text(provider, data):
    if not isinstance(data,dict) or data.get('is_error') or data.get('error') or data.get('status') in ('ERROR','FAILED','FAILURE'):
        raise ValueError('客户端报告任务未完成。')
    structured = data.get('structured_output')
    if structured is not None:
        return json.dumps(structured,ensure_ascii=False) if not isinstance(structured,str) else structured
    value = data.get('result') if provider=='claude' else data.get('response')
    if not isinstance(value,str) or not value.strip():
        raise ValueError('客户端没有返回可读取的答复。')
    value=value.strip()
    if value.startswith('```') and value.endswith('```'):
        value=value.split('\n',1)[-1].rsplit('```',1)[0].strip()
    return value


class LocalAI:
    def __init__(self,provider,job_folder,cancelled):
        self.provider=provider
        self.name=NAMES[provider]
        self.command=client_command(provider)
        self.root=job_folder/'AI往来'/self.name
        self.root.mkdir(parents=True,exist_ok=True)
        self.cancelled=cancelled

    def turn(self,prompt,images,schema):
        # A new folder per turn keeps frames and replies inspectable even after a retry.
        from tempfile import mkdtemp
        folder=Path(mkdtemp(prefix=time.strftime('%Y%m%d-%H%M%S-'),dir=self.root))
        files=[]
        for index,image in enumerate(images,1):
            path=Path(image)
            dest=folder/f'frame-{index:02}{path.suffix.lower()}'
            shutil.copyfile(path,dest)
            files.append(dest.name)
        if files:
            prompt+='\n先用读取文件或查看图片工具逐张看这些画面，再根据画面作答：\n'+'\n'.join(files)
        if schema:
            prompt+='\n只返回满足以下结构的 JSON 对象。\n'+json.dumps(schema,ensure_ascii=False)
        (folder/'指令.txt').write_text(prompt,'utf-8')
        cmd=list(self.command)
        if self.provider=='gemini':
            cmd+=['-p','请处理标准输入的创作任务。','--output-format','json']
        elif self.provider=='claude':
            cmd+=['-p','--output-format','json','--permission-mode','dontAsk','--tools','Read','--allowedTools','Read']
        else:
            # Stream input avoids the Windows command-line length limit.
            cmd+=['--input-format','stream-json','--output-format','stream-json','--print-timeout','12m']
            prompt=json.dumps({'event':'user','message':{'content':prompt}},ensure_ascii=False)+'\n'
        (folder/'input.txt').write_text(prompt,'utf-8')
        raw=folder/'response.json'
        with (folder/'input.txt').open('rb') as inp,raw.open('wb') as out,(folder/'client.log').open('wb') as err:
            proc=subprocess.Popen(cmd,cwd=folder,stdin=inp,stdout=out,stderr=err,
                                  creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
            try:
                deadline=time.monotonic()+750
                while proc.poll() is None:
                    if self.cancelled():raise InterruptedError('任务已中止。')
                    if time.monotonic()>deadline:raise TimeoutError(f'{self.name} 等待答复超时，可在这个版本中重试。')
                    time.sleep(.35)
            finally:
                if proc.poll() is None:
                    if os.name=='nt':
                        subprocess.run(['taskkill','/PID',str(proc.pid),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                                       creationflags=subprocess.CREATE_NO_WINDOW)
                    if proc.poll() is None:proc.kill()
                    proc.wait()
        if proc.returncode:
            raise RuntimeError(f'{self.name} 客户端退出（{proc.returncode}），请检查登录、额度或网络。记录在作品任务的 AI往来 文件夹。')
        output=raw.read_text('utf-8-sig',errors='replace').strip()
        if self.provider=='antigravity':
            for line in reversed(output.splitlines()):
                try:entry=json.loads(line)
                except ValueError:continue
                if entry.get('event')=='result':
                    return response_text(self.provider,entry.get('result'))
            raise ValueError('反重力未返回本次任务的执行结果。请检查 agy 的登录和授权。')
        return response_text(self.provider,json.loads(output))

