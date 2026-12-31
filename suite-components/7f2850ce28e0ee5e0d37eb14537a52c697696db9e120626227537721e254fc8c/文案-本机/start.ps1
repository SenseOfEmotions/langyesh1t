param([string]$Vault = $env:LANGYE_VAULT, [int]$Port = 18764, [switch]$NoOpen)
$ErrorActionPreference = 'Stop'
$utf = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = $utf
$portable = Join-Path $PSScriptRoot 'portable'
if (Test-Path -LiteralPath $portable) {
    if (!$Vault) {
        $Vault = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'LangyeNotes'
        [IO.Directory]::CreateDirectory($Vault) | Out-Null
    }
    $env:LANGYE_STUDIO = Join-Path $portable 'studio'
    $env:LANGYE_PLAYWRIGHT = Join-Path $portable 'node\node_modules\playwright'
}
if ($Vault) { $env:LANGYE_VAULT = (Resolve-Path -LiteralPath $Vault).Path }
$pythonPath = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
if (Test-Path "$portable\python\python.exe") { $pythonPath = "$portable\python\python.exe" }
if (!(Test-Path -LiteralPath $pythonPath)) { $pythonPath = (Get-Command python.exe -ErrorAction Stop).Source }
$nodeDir = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin'
if (Test-Path "$portable\node\bin\node.exe") { $nodeDir = "$portable\node\bin" }
if (Test-Path -LiteralPath $nodeDir) { $env:Path = "$nodeDir;$env:Path" }
if (!(Get-Command codex.exe -ErrorAction SilentlyContinue)) {
    $app = Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1
    if ($app) { $env:Path = "$(Join-Path $app.InstallLocation 'app\resources');$env:Path" }
}
$url = "http://127.0.0.1:$Port"
function Get-Desk {
    try { return Invoke-RestMethod "$url/api/state" -TimeoutSec 3 } catch { return $null }
}
$desk = Get-Desk
if (!$desk) {
    $logDir = Join-Path $env:LOCALAPPDATA 'LangyeCopyDesk'
    [IO.Directory]::CreateDirectory($logDir) | Out-Null
    $serverProcess = Start-Process $pythonPath -ArgumentList @('-B', 'app.py', '--port', "$Port") -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $logDir "server-$Port.err")
    for ($i=0; $i -lt 25; $i++) {
        Start-Sleep -Milliseconds 350
        $desk = Get-Desk
        if ($desk -or $serverProcess.HasExited) { break }
    }
}
if ($desk.app -ne 'langye-copydesk-v1') { throw "Could not open the copy desk at $url. Check the vault drive or select another port." }
if ($Vault -and $desk.vault -ne $env:LANGYE_VAULT) { throw "This port is using a different vault. Select another -Port." }
if ((Test-Path -LiteralPath $portable) -and ([int]$desk.creatorWorkflowRevision -lt 3 -or !$desk.independentDraftScope)) {
    throw "旧版文案工作台仍在后台运行。请先保存稿件并等当前任务结束，重启电脑后，再从新版解压文件夹双击「打开文案工作台.cmd」。"
}
if (!$NoOpen) {
    $openUrl = $url
    if ($env:CODEX_THREAD_ID -match '^[0-9a-fA-F-]{36}$') { $openUrl = "$url/?chat=$($env:CODEX_THREAD_ID)#desk" }
    Start-Process $openUrl
}
Write-Output $url

