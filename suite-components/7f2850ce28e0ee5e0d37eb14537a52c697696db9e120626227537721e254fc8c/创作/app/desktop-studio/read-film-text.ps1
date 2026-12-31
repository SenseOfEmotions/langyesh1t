# Load only the named local proof images. The caller passes a UTF-8 JSON array via stdin.
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null=[Windows.Storage.Streams.IRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.SoftwareBitmap,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
$script:taskMethod=[System.WindowsRuntimeSystemExtensions].GetMethods()|Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.IsGenericMethod -and $_.GetGenericArguments().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'
}|Select-Object -First 1
function Read-ImageTask($operation,$returnType) {
    $future=$script:taskMethod.MakeGenericMethod($returnType).Invoke($null,@($operation))
    return $future.GetAwaiter().GetResult()
}
$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('zh-Hans-CN'))
if(-not $engine){$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()}
if(-not $engine){exit 2}
$files=[Console]::In.ReadToEnd()|ConvertFrom-Json
$page=-1
foreach($p in $files){
    $page++
    $file=Read-ImageTask ([Windows.Storage.StorageFile]::GetFileFromPathAsync($p)) ([Windows.Storage.StorageFile])
    $stream=Read-ImageTask ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    try{
        $decoder=Read-ImageTask ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap=Read-ImageTask ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        try{
            $res=Read-ImageTask ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
            foreach($line in $res.Lines){
                if($line.Text){
                    $row=-1
                    foreach($word in $line.Words){
                        $ys=@($word.BoundingRect.Y)
                        if($ys.Count -and $null -ne $ys[0]){$row=[Math]::Floor(([double]$ys[0])/174.0)}
                        break
                    }
                    [Console]::WriteLine(("{0}{1}{2}{1}{3}" -f $page,[char]9,$row,$line.Text))
                }
            }
        }finally{$bitmap.Dispose()}
    }finally{$stream.Dispose()}
}
