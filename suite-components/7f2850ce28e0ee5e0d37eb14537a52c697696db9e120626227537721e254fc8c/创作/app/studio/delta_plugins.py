"""User-initiated AE setup on Windows. No arbitrary URL, path, script or CLI inputs."""
import os
import hashlib
from pathlib import Path
import subprocess
import threading
from uuid import uuid4

PRODUCTS = {
    'sapphire': ('Sapphire', ('S_Shake.aex','S_BlurMoCurves.aex'),
                 'https://www.lookae.com/?s=Sapphire',
                 'https://borisfx.com/downloads/?product=sapphire&os=windows%2bmac%2blinux'),
    'rsmb': ('RSMB Pro', ('RSMBPro_64.aex',),
             'https://www.lookae.com/?s=RSMB',
             'https://revisionfx.com/products/rsmb/after-effects/'),
}
LOCK=threading.Lock()


def preference():
    import library as lib
    return lib.DATA/'击杀秀-AE位置.txt'


def powershell():
    return Path(os.environ.get('SystemRoot',r'C:\Windows'))/'System32/WindowsPowerShell/v1.0/powershell.exe'


def shell_environment(exe, **extra):
    # A desktop launched from PowerShell 7 can leak its incompatible modules
    # into Windows PowerShell 5.1. Use only the Windows system modules here.
    env={k:v for k,v in os.environ.items() if k.casefold()!='psmodulepath'}
    return dict(env,PSModulePath=str(exe.parent/'Modules'),**extra)


def selected_host(pick=False):
    # The HTML client cannot supply a program path. Check the Adobe signature
    # on both files even when reading a previously selected location from disk.
    if os.name!='nt':
        return None
    config=preference()
    if not pick and not config.is_file():
        return None
    if config.is_symlink() or (config.exists() and config.stat().st_size>8192):
        raise ValueError('AE 位置配置无效，请重新选择。')
    path='' if pick else config.read_text('utf8').strip()
    script=r"""
    $ErrorActionPreference='Stop'
    [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
    $file=$env:LANGYE_AE_PICK
    if (!$file) {
      if ($env:LANGYE_AE_DIALOG -ne 'yes'){exit 3}
      Add-Type -AssemblyName System.Windows.Forms
      $d=New-Object System.Windows.Forms.OpenFileDialog
      $d.Title='选择已安装的 Adobe After Effects'
      $d.Filter='After Effects (AfterFX.exe)|AfterFX.exe'
      $d.RestoreDirectory=$true
      if($d.ShowDialog() -ne 'OK'){exit 2}
      $file=$d.FileName
    }
    if ($file -notmatch '^[a-z]:\\[^:]+\\Support Files\\AfterFX\.exe$'){exit 3}
    foreach ($item in @($file,[IO.Path]::ChangeExtension($file,'com'))) {
      $s=Get-AuthenticodeSignature -LiteralPath $item
      if ($s.Status -ne 'Valid' -or $s.SignerCertificate.GetNameInfo('SimpleName',$false) -notmatch '^Adobe (Systems Incorporated|Inc\.?)$'){exit 3}
    }
    [Console]::WriteLine($file)
    """
    exe=powershell()
    result=subprocess.run([str(exe),'-NoLogo','-NoProfile','-STA','-Command',script],cwd=exe.parent,
                          env=shell_environment(exe,LANGYE_AE_PICK=path,LANGYE_AE_DIALOG='yes' if pick else 'no'),
                          stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                          creationflags=subprocess.CREATE_NO_WINDOW)
    if result.returncode==2 and pick:
        return None
    if result.returncode:
        raise ValueError('无法验证 Adobe 签名，请选择原版安装目录的 Support Files 中的 AfterFX.exe。')
    file=Path(result.stdout.decode('utf8').strip())
    if not file.is_absolute() or file.name.casefold()!='afterfx.exe':
        raise ValueError('未找到有效的 AE 程序。')
    if pick:
        temp=config.with_name(uuid4().hex+'.tmp')
        with temp.open('x',encoding='utf8') as f:
            f.write(str(file))
        os.replace(temp,config)
    return file.parent


def paths():
    import winreg
    custom=os.environ.get('LANGYE_AFTERFX_PATH')
    if custom:
        exe=Path(custom)
        if exe.is_absolute() and exe.name.casefold()=='afterfx.exe':
            yield exe.parent
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE,r'SOFTWARE\Adobe\After Effects',0,
                            winreg.KEY_READ|winreg.KEY_WOW64_64KEY) as key:
            names=[winreg.EnumKey(key,i) for i in range(winreg.QueryInfoKey(key)[0])]
            versions=[v for v in names if all(x.isdigit() for x in v.split('.'))]
            for name in sorted(versions,key=lambda v:tuple(map(int,v.split('.'))),reverse=True):
                try:
                    with winreg.OpenKey(key,name) as sub:
                        folder=Path(winreg.QueryValueEx(sub,'InstallPath')[0])
                        if (folder.is_absolute() and len(folder.drive)==2
                                and folder.name.casefold()=='support files'):
                            yield folder
                except OSError:
                    continue
    except OSError:
        pass
    yield from sorted((programs()/'Adobe').glob('Adobe After Effects */Support Files'),reverse=True)


def programs():
    return Path(os.environ.get('ProgramW6432') or os.environ.get('ProgramFiles') or r'C:\Program Files')


def host_folder():
    if os.name!='nt':
        return None
    return selected_host() or next((p for p in paths() if (p/'AfterFX.com').is_file() and (p/'AfterFX.exe').is_file()),None)


def host_id(folder):
    record=[str(folder).casefold()]
    for name in ('AfterFX.exe','AfterFX.com'):
        details=(folder/name).stat()
        record.append(f'{details.st_size}:{details.st_mtime_ns}')
    return hashlib.sha256('|'.join(record).encode('utf8')).hexdigest()


def executable(expected):
    folder=host_folder()
    if not folder or host_id(folder)!=expected:
        raise ValueError('AE 安装位置或版本有变化，请在击杀秀专区重新检测。')
    return str(folder/'AfterFX.com')


def detect():
    folder=host_folder()
    if not folder:
        return dict(installed=False,plugins=[])
    shared=programs()/'Adobe'/'Common'/'Plug-ins'/'7.0'/'MediaCore'
    names=set()
    for root in (folder/'Plug-ins',shared):
        for parent,dirs,files in os.walk(root,followlinks=False):
            dirs[:]=[d for d in dirs if not d.startswith(('(','.')) and not (Path(parent)/d).is_symlink()]
            names.update(f.casefold() for f in files if f.casefold().endswith('.aex'))
    plugins=[k for k,(_,need,*_) in PRODUCTS.items() if all(n.casefold() in names for n in need)]
    return dict(installed=True,version=folder.parent.name[:80],plugins=plugins,host=host_id(folder))


# Native chooser prevents a web request from selecting a local file. A valid
# Windows trust chain, publisher and product identity are all required.
SETUP = r"""
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$product=$env:LANGYE_DELTA_SETUP
if ($product -eq 'sapphire') {
  $vendor='^(Boris FX|BorisFX|GenArts)(,? (Inc\.?|LLC|Ltd\.?))?$'
  $matchProduct='Sapphire'
} elseif ($product -eq 'rsmb') {
  $vendor='^RE:?\s*Vision Effects(,? (Inc\.?|LLC|Ltd\.?))?$'
  $matchProduct='RSMB|ReelSmart Motion Blur'
} else {exit 3}
$dialog=New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title='选择已下载的厂商原版安装程序'
$dialog.Filter='Windows 安装程序 (*.exe)|*.exe'
$dialog.CheckFileExists=$true
$dialog.RestoreDirectory=$true
if ($dialog.ShowDialog() -ne 'OK'){exit 2}
$file=[IO.Path]::GetFullPath($dialog.FileName)
if ($file -notmatch '^[a-z]:\\[^:]+\.exe$' -or [IO.FileInfo]::new($file).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)){exit 3}
$handle=[IO.File]::Open($file,'Open','Read','Read')
try {
  $signature=Get-AuthenticodeSignature -LiteralPath $file
  if ($signature.Status -ne 'Valid'){exit 3}
  $company=$signature.SignerCertificate.GetNameInfo('SimpleName',$false)
  $version=[Diagnostics.FileVersionInfo]::GetVersionInfo($file)
  if ($company -notmatch $vendor -or ($version.ProductName+' '+$version.FileDescription) -notmatch $matchProduct){exit 3}
  $message="发布者 $company"+[Environment]::NewLine+"产品 "+$version.ProductName+" "+$version.ProductVersion+[Environment]::NewLine+$file+[Environment]::NewLine+"确认打开安装向导？收费与许可由厂商提供。"
  if ([Windows.Forms.MessageBox]::Show($message,'确认安装 AE 插件','YesNo','Question','Button2') -ne 'Yes'){exit 2}
  $proc=Start-Process -FilePath $file -WorkingDirectory ([Environment]::SystemDirectory) -PassThru
  $proc.WaitForExit()
  if ($proc.ExitCode -ne 0){exit 4}
} finally {$handle.Dispose()}
"""


def install(product):
    if not LOCK.acquire(blocking=False):
        raise ValueError('请先完成已打开的安装向导。')
    try:
        exe=powershell()
        result=subprocess.run([str(exe),'-NoLogo','-NoProfile','-STA','-Command',SETUP],
                              cwd=exe.parent,env=shell_environment(exe,LANGYE_DELTA_SETUP=product),
                              stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                              creationflags=subprocess.CREATE_NO_WINDOW)
        if result.returncode==2:
            return dict(message='已取消，未运行安装程序。')
        if result.returncode==3:
            raise ValueError('未能确认厂商签名和产品，请使用官方原版安装程序。')
        if result.returncode:
            raise ValueError('安装向导未完成，请检查许可和系统提示。')
        status=detect()
        if product not in status['plugins']:
            raise ValueError('安装向导已关闭，尚未检测到插件。请检查 AE 版本和安装目录。')
        return dict(message='已检测到插件。请保存工程后重新打开 AE，确认授权。')
    finally:
        LOCK.release()


def request(req):
    action=req.get('action')
    if action=='check':
        return detect()
    if action=='choose':
        selected_host(pick=True)
        return detect()
    product=req.get('product')
    if not isinstance(product,str) or product not in PRODUCTS or action not in ('catalog','download','install'):
        raise ValueError('仅支持本次击杀秀所需的 AE 插件。')
    if os.name!='nt':
        raise ValueError('本机暂不支持此安装向导。')
    if action=='install':
        return install(product)
    os.startfile(PRODUCTS[product][2 if action=='catalog' else 3])
    return dict(message='已打开 LookAE 的插件目录。' if action=='catalog' else
                '已打开厂商下载页。选择 Windows 版 After Effects，完成下载后可在这里校验安装。')
