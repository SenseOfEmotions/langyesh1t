"""Windows runner for one creative workspace. The privileged side never imports project code."""
import ctypes as C
from ctypes import wintypes as W
import hashlib
import json
import msvcrt
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess as sp
import sys
import tempfile

P = C.c_void_p
SIZE = C.c_size_t
LP = C.POINTER
D = W.DWORD
kernel = C.WinDLL("kernel32", use_last_error=True)
userenv = C.WinDLL("userenv", use_last_error=True)
adv = C.WinDLL("advapi32", use_last_error=True)


def bind(lib, name, ret, *args):
    fn = getattr(lib, name)
    fn.restype = ret
    fn.argtypes = args
    return fn


def check(ok):
    if not ok:
        raise C.WinError(C.get_last_error())
    return ok


class Startup(C.Structure):
    _fields_ = [('cb', D), ('reserved', P), ('desktop', P), ('title', P),
                ('dimensions', D * 7), ('flags', D), ('show', W.WORD),
                ('cbReserved2', W.WORD), ('lpReserved2', P),
                ('stdin', P), ('stdout', P), ('stderr', P), ('attrs', P)]


class Info(C.Structure):
    _fields_ = [('process', P), ('thread', P), ('pid', D), ('tid', D)]


class Caps(C.Structure):
    _fields_ = [('sid', P), ('list', P), ('count', D), ('reserved', D)]


class Limits(C.Structure):
    _fields_ = [('processTime', C.c_int64), ('jobTime', C.c_int64), ('flags', D),
                ('minWs', SIZE), ('maxWs', SIZE), ('processes', D), ('affinity', SIZE),
                ('priority', D), ('schedule', D), ('io', C.c_uint64 * 6), ('memory', SIZE * 4)]


close = bind(kernel, 'CloseHandle', W.BOOL, P)
init = bind(kernel, 'InitializeProcThreadAttributeList', W.BOOL, P, D, D, LP(SIZE))
attribute = bind(kernel, 'UpdateProcThreadAttribute', W.BOOL, P, D, SIZE, P, SIZE, P, P)
release = bind(kernel, 'DeleteProcThreadAttributeList', None, P)
create_job = bind(kernel, 'CreateJobObjectW', P, P, P)
job_limit = bind(kernel, 'SetInformationJobObject', W.BOOL, P, D, P, D)
start = bind(kernel, 'CreateProcessW', W.BOOL, W.LPCWSTR, W.LPWSTR, P, P, W.BOOL,
             D, P, W.LPCWSTR, LP(Startup), LP(Info))
wait = bind(kernel, 'WaitForSingleObject', D, P, D)
exit_code = bind(kernel, 'GetExitCodeProcess', W.BOOL, P, LP(D))


def profile_name(path):
    return "Langye.Editor." + hashlib.sha256(str(path).lower().encode()).hexdigest()[:36]


def identity(path):
    name = profile_name(path)
    sid, text = P(), W.LPWSTR()
    derive = bind(userenv, 'DeriveAppContainerSidFromAppContainerName', C.c_long, W.LPCWSTR, LP(P))
    new = bind(userenv,'CreateAppContainerProfile',C.c_long,W.LPCWSTR,W.LPCWSTR,W.LPCWSTR,P,D,LP(P))
    rc = new(name,name,name,None,0,C.byref(sid))
    if rc!=0 and (rc&0xffff!=183 or derive(name,C.byref(sid))!=0):
        raise RuntimeError("本机未能创建任务身份 "+hex(rc&0xffffffff))
    check(bind(adv, 'ConvertSidToStringSidW', W.BOOL, P, LP(W.LPWSTR))(sid, C.byref(text)))
    try:
        return sid, text.value
    finally:
        bind(kernel, 'LocalFree', P, P)(text)


def grant(folder, who, mode):
    # Only new application-owned directories, never a user's project or the installed runtime.
    tool = Path(os.environ['SystemRoot'])/'System32/icacls.exe'
    opts = ['/grant:r', '*' + who + ':(OI)(CI)' + mode]
    sp.run([tool, folder, *opts], check=True, creationflags=sp.CREATE_NO_WINDOW,
           stdin=sp.DEVNULL, stdout=sp.DEVNULL, stderr=sp.PIPE)


def run_child(runtime, work, data, sid):
    """No ambient environment or interactive session. Close the whole job on cancel."""
    system = Path(os.environ['SystemRoot'])
    env = dict(SystemRoot=str(system), WINDIR=str(system), ComSpec=str(system/'System32/cmd.exe'),
               PATHEXT='.COM;.EXE;.BAT;.CMD',
               PATH=os.pathsep.join(map(str, [runtime, runtime/'python', system/'System32',
                                             system/'System32/WindowsPowerShell/v1.0', system])),
               TMP=str(work), TEMP=str(work), HOME=str(work), USERPROFILE=str(work),
               LOCALAPPDATA=str(work), APPDATA=str(work), LANGYE_INPUT=str(data/'media'),
               PYTHONUTF8="1", PYTHONIOENCODING="utf-8", NODE_PATH=str(work/'node_modules'),
               OPENBLAS_NUM_THREADS='4')
    for file in (data/'media').iterdir():
        if re.fullmatch(r'[SRKA][0-9A-Za-z_-]+',file.stem) and file.stem.upper() not in {k.upper() for k in env}:
            env[file.stem]=str(file)
    block = C.create_unicode_buffer('\0'.join(k+'='+v for k,v in sorted(env.items(),key=lambda kv:kv[0].upper()))+'\0')
    app = str(runtime/'python/python.exe')
    cmd = C.create_unicode_buffer(sp.list2cmdline([app,'-I','-B','-X','utf8',str(data/'start.py')]))
    capacity = SIZE()
    init(None, 3, 0, C.byref(capacity))
    attrs = C.create_string_buffer(capacity.value)
    check(init(attrs, 3, 0, C.byref(capacity)))
    si, pi, caps = Startup(), Info(), Caps(sid, None, 0, 0)
    si.cb, si.flags, si.attrs = C.sizeof(si), 0x100, C.addressof(attrs)
    job = P(check(create_job(None, None)))
    limits = Limits()
    limits.flags = 0x2000  # kill on job close
    try:
        check(job_limit(job, 9, C.byref(limits), C.sizeof(limits)))
        with open(os.devnull, 'rb') as inp, tempfile.TemporaryFile() as log:
            a,b = [msvcrt.get_osfhandle(h.fileno()) for h in (inp,log)]
            si.stdin,si.stdout,si.stderr = a,b,b
            handles = (P*2)(a,b)
            for key,obj in [(0x20009,caps),(0x20002,handles),(0x2000d,job)]:
                check(attribute(attrs,0,key,C.byref(obj),C.sizeof(obj),None,None))
            try:
                os.set_handle_inheritable(a,True)
                os.set_handle_inheritable(b,True)
                check(start(app,cmd,None,None,True,0x08080400,block,str(work),C.byref(si),C.byref(pi)))
            finally:
                os.set_handle_inheritable(a,False)
                os.set_handle_inheritable(b,False)
            close(pi.thread)
            if wait(pi.process,0xffffffff)!=0:
                raise C.WinError(C.get_last_error())
            result = D()
            check(exit_code(pi.process,C.byref(result)))
            close(job)
            job = None
            log.seek(max(0,log.seek(0,2)-32000))
            raw = log.read(32000)
            return dict(exitCode=result.value, output=raw.decode("utf-8","replace")[-8000:])
    finally:
        if pi.process:
            close(pi.process)
        if job:
            close(job)
        release(attrs)


def runtime_for(exe, node, ffmpeg):
    version = hashlib.sha256(repr([(str(p),p.stat().st_mtime_ns) for p in [exe,node,ffmpeg,Path(__file__)]]).encode()).hexdigest()[:16]
    parent=Path(tempfile.gettempdir())
    runtime=parent/('Langye-ProjectRuntime-'+version)
    if not runtime.exists():
        with tempfile.TemporaryDirectory(dir=parent) as build:
            stage=Path(build)/'tools'
            stage.mkdir()
            grant(stage,'S-1-15-2-1','RX')
            shutil.copyfile(node,stage/'node.exe')
            shutil.copyfile(ffmpeg,stage/'ffmpeg.exe')
            py=stage/'python'
            shutil.copytree(exe.parent,py,ignore=shutil.ignore_patterns('*.whl','__pycache__','*.pyc','tcl','sitecustomize.py'))
            conf=next(py.glob('python*._pth'))
            conf.write_text('.\nDLLs\nLib\nLib/site-packages\nimport site\n',encoding='ascii')
            # The following file only runs inside the child container.
            (py/'Lib/site-packages/sitecustomize.py').write_text(
                "import os,sys\nsys.path[:0]=[os.getcwd(),os.path.join(os.getcwd(),'.deps')]\n",encoding='ascii')
            try:
                stage.rename(runtime)
            except FileExistsError:
                pass
    return runtime


LAUNCH = r"""
import os,sys,json,subprocess,runpy
from pathlib import Path
root=Path(__file__).parent
spec=json.loads((root/'request.json').read_text('utf8'))
for item in spec['files']:
    p=Path(item['path'])
    p.parent.mkdir(parents=True,exist_ok=True)
    p.write_text(item['text'],encoding='utf-8')
if spec['packages']:
    import tempfile
    tempfile.tempdir=os.getcwd()
    # Private tempfile ACLs (0700 on Windows) omit the AppContainer SID.
    # Inherit the already isolated parent ACL for pip's temporary subdirectories.
    mkdir=os.mkdir
    os.mkdir=lambda name,mode=0o777,**kw: mkdir(name,0o777 if mode==0o700 else mode,**kw)
    sys.path.insert(0,str(root/'pip.whl'))
    sys.argv=['pip','install','--isolated','--disable-pip-version-check','--no-index','--no-compile',
              '--no-cache-dir','--upgrade','--target','.deps','--find-links',str(root/'wheels'),*spec['packages']]
    try:runpy.run_module('pip',run_name='__main__')
    except SystemExit as e:
        if e.code: raise
if spec['command']:
    cmd=spec['command']
    if spec.get('installed'):
        # The editor resolved the installation. Substitute media only after
        # entering AppContainer. Never interpret a command line in a host shell.
        media={'{'+p.stem+'}':str(p) for p in (root/'media').iterdir()}
        cmd=[cmd[0]]+[media.get(arg,arg) for arg in cmd[1:]]
        try:
            raise SystemExit(subprocess.call(cmd,shell=False))
        except OSError as exc:
            print('此程序在隔离工作区无法运行，请改用其他工具。系统错误号',exc.winerror)
            raise SystemExit(1)
    if isinstance(cmd,str):
        cmd='"'+os.environ['ComSpec']+'" /d /s /c "'+cmd+'"'
    raise SystemExit(subprocess.call(cmd))
"""


def wheels(req, data):
    import urllib.request
    names=req['packages']
    if not all(re.fullmatch(r'[A-Za-z0-9][\w.-]*(?:==[A-Za-z0-9][\w.+-]*)?',n,re.ASCII) for n in names):
        raise ValueError("请使用包名或包名==版本")
    wheel=data/'pip.whl'
    url='https://files.pythonhosted.org/packages/44/3c/d717024885424591d5376220b5e836c2d5293ce2011523c9de23ff7bf068/pip-25.3-py3-none-any.whl'
    with urllib.request.urlopen(url,timeout=35) as response:
        b=response.read(3000000)
    if hashlib.sha256(b).hexdigest()!='9655943313a94722b7774661c21049070f6bbb0a1516bf02f7c8d5d9201514cd':
        raise ValueError("pip 安装器校验失败")
    wheel.write_bytes(b)
    # The trusted process only downloads wheels. No source builds, no package code on the host.
    code="import runpy,sys;sys.path.insert(0,'pip.whl');runpy.run_module('pip',run_name='__main__')"
    res=sp.run([sys.executable,'-I','-B','-X','utf8','-c',code,'download','--isolated','--no-input',
                '--disable-pip-version-check','--no-cache-dir','--only-binary=:all:',
                '--index-url','https://pypi.org/simple','-d','wheels',*names],cwd=data,
               capture_output=True,creationflags=sp.CREATE_NO_WINDOW)
    if res.returncode:
        raise ValueError('下载项目依赖失败 '+res.stderr.decode('utf8','replace')[-800:])


def main():
    req=json.loads(sys.stdin.buffer.read())
    root=Path.cwd().resolve()
    work=root/'code'
    sid,text=identity(work)
    try:
        if not work.exists():
            work.mkdir()
            grant(work,text,'M')
        if not work.is_dir() or work.resolve()!=work or work.stat(follow_symlinks=False).st_file_attributes&stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("任务的编程目录已变更")
        runtime=runtime_for(Path(sys.executable),Path(req['node']),Path(req['ffmpeg']))
        with tempfile.TemporaryDirectory(dir=root,prefix="run-") as tmp:
            data=Path(tmp)
            grant(data,text,'RX')
            media=data/'media'
            media.mkdir()
            for source,name in req['inputs']:
                shutil.copyfile(source,media/name)
            spec=req['spec']
            (data/'request.json').write_text(json.dumps(spec),encoding='utf8')
            (data/'start.py').write_text(LAUNCH,encoding='utf8')
            if spec['packages']:
                wheels(spec,data)
            return run_child(runtime,work,data,sid)
    finally:
        bind(userenv,'DeleteAppContainerProfile',C.c_long,W.LPCWSTR)(profile_name(work))
        bind(adv,'FreeSid',P,P)(sid)


if __name__=='__main__':
    try:
        print(json.dumps(main()))
    except Exception as exc:
        print(json.dumps(dict(error=type(exc).__name__+': '+str(exc))))
        sys.exit(1)
