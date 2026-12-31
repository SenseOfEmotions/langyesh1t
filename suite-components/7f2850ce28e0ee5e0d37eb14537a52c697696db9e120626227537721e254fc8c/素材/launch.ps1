param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$node = Join-Path $PSScriptRoot '运行环境\node.exe'
if (-not (Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source }
if (-not $node) {
    $package = Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | Select-Object -First 1
    if ($package) { $node = Join-Path $package.InstallLocation 'dependencies\node\bin\node.exe' }
}
if (-not $node -or -not (Test-Path -LiteralPath $node)) {
    throw 'Node.js 20+ or the installed Codex runtime is required.'
}
$entry = Join-Path $PSScriptRoot 'library.mjs'
$address = 'http://127.0.0.1:39763'
$sha = [System.Security.Cryptography.SHA256]::Create()
try {
    $digest = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($PSScriptRoot))
    $expected = [BitConverter]::ToString($digest).Replace('-', '').Substring(0, 16).ToLowerInvariant()
} finally { $sha.Dispose() }
function Test-Library {
    try {
        $state = Invoke-RestMethod -Uri "$address/api/ping" -TimeoutSec 2
        return $state.libraryId -eq $expected
    } catch { return $false }
}
if (-not (Test-Library)) {
    $helper = Start-Process -FilePath $node -ArgumentList ('"' + $entry + '"') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
    for ($attempt = 0; $attempt -lt 16; $attempt++) {
        if (Test-Library) { break }
        if ($helper.HasExited) { break }
        Start-Sleep -Milliseconds 250
    }
}
if (-not (Test-Library)) { throw 'The local asset library could not start on 127.0.0.1:39763.' }
if (-not $NoBrowser) { Start-Process $address }
