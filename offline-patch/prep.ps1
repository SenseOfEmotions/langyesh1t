# Prepare the self-contained offline runtime.
# Layout (all inside this folder):
#   <dir>\独立数据\...            local appdata / roaming / temp
#   <dir>\workroot\               LANGYE_WORK_ROOT (writable)
#   <dir>\workroot\工程数据        seeded copy of <profile>\工程数据
#   <dir>\workroot\助手设置        seeded copy of <profile>\助手设置
#   <dir>\workroot\程序缓存        copied 联合工作台组件 (or junction to profile\程序缓存)
#   <dir>\workroot\Wv2D           junction -> <dir>\Wv2D-data (WebView2 profile)
#   <dir>\Wv2D-data               real, writable WebView2 data
$ErrorActionPreference = 'SilentlyContinue'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$home2 = $env:LANGYE_OFFLINE_HOME
if ([string]::IsNullOrEmpty($home2)) { $home2 = $scriptDir }
$parent  = Join-Path $home2 '独立数据'
$local   = Join-Path $parent 'Local'
$roaming = Join-Path $parent 'Roaming'
$temp    = Join-Path $parent 'Temp'
$profile = Join-Path $local '朗夜帧剪辑室-防篡改内测'
$workroot = Join-Path $scriptDir 'workroot'
$wvReal   = Join-Path $scriptDir 'Wv2D-data'
$wvPath   = Join-Path $workroot 'Wv2D'

$dirs = @(
  $parent, $local, $roaming, $temp, $profile, $workroot,
  (Join-Path $workroot '工程数据'), (Join-Path $workroot '助手设置'),
  $wvReal
)
foreach ($d in $dirs) { [IO.Directory]::CreateDirectory($d) | Out-Null }

# Seed project data / settings from the app profile on first run.
foreach ($name in @('工程数据', '助手设置')) {
  $src = Join-Path $profile $name
  $dst = Join-Path $workroot $name
  if ((Test-Path -LiteralPath $src) -and -not (Get-ChildItem -LiteralPath $dst -Force -ErrorAction SilentlyContinue)) {
    robocopy $src $dst /E /XO /R:1 /W:1 /NFL /NDL /NJH /NJS | Out-Null
  }
}
# Also seed LOCALAPPDATA\LangyeStudio (small credentials/queue dir) if present.
$lsSrc = Join-Path $local 'LangyeStudio'
$lsDst = Join-Path $home2 '独立数据\Local\LangyeStudio'
if ((Test-Path -LiteralPath $lsSrc) -and -not (Test-Path -LiteralPath $lsDst)) {
  [IO.Directory]::CreateDirectory($lsDst) | Out-Null
  robocopy $lsSrc $lsDst /E /XO /R:1 /W:1 /NFL /NDL /NJH /NJS | Out-Null
}

# 程序缓存: keep copied suite in workroot if already present; otherwise junction to profile.
$cacheDst = Join-Path $workroot '程序缓存'
if (-not (Test-Path -LiteralPath $cacheDst)) {
  $cacheSrc = Join-Path $profile '程序缓存'
  if (Test-Path -LiteralPath $cacheSrc) {
    New-Item -ItemType Junction -Path $cacheDst -Target $cacheSrc | Out-Null
  }
}

# Wv2D junction -> writable workspace folder
$need = $true
if (Test-Path -LiteralPath $wvPath) {
  $item = Get-Item -LiteralPath $wvPath -Force
  if ($item.LinkType -eq 'Junction') {
    $t = @($item.Target)[0]
    if ($t -eq $wvReal) { $need = $false }
    else { cmd.exe /c rmdir "$wvPath" | Out-Null }
  } else {
    Remove-Item -LiteralPath $wvPath -Recurse -Force -ErrorAction SilentlyContinue
  }
}
if ($need) {
  New-Item -ItemType Junction -Path $wvPath -Target $wvReal | Out-Null
  if (-not (Test-Path -LiteralPath $wvPath)) {
    [IO.Directory]::CreateDirectory($wvPath) | Out-Null
  }
}
