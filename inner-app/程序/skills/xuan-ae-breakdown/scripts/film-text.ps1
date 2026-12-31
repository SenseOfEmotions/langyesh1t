# Receive downscaled source samples on stdin. No rendered frames are written.
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.SoftwareBitmap,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
$script:taskMethod=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.IsGenericMethod -and $_.GetGenericArguments().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'
} | Select-Object -First 1
function Read-RecognitionResult($operation,$type) {
    $task=$script:taskMethod.MakeGenericMethod($type).Invoke($null,@($operation))
    return $task.GetAwaiter().GetResult()
}
$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('zh-Hans-CN'))
if(-not $engine){$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()}
if(-not $engine){exit 2}
while($null -ne ($inputLine=[Console]::In.ReadLine())){
    $buffer=[Convert]::FromBase64String($inputLine)
    $memory=[IO.MemoryStream]::new($buffer,$false)
    $stream=[System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($memory)
    try{
        $decoder=Read-RecognitionResult ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap=Read-RecognitionResult ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        try {
            $res=Read-RecognitionResult ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
            $rows=@()
            foreach($line in $res.Lines){
                if(-not $line.Text -or $line.Words.Count -eq 0){continue}
                $x=$bitmap.PixelWidth
                $y=$bitmap.PixelHeight
                $right=0
                $bottom=0
                foreach($word in $line.Words){
                    $r=$word.BoundingRect
                    $x=[Math]::Min([double]$x,[double]$r.X)
                    $y=[Math]::Min([double]$y,[double]$r.Y)
                    $right=[Math]::Max([double]$right,[double]($r.X+$r.Width))
                    $bottom=[Math]::Max([double]$bottom,[double]($r.Y+$r.Height))
                }
                $rows+=[pscustomobject]@{text=$line.Text;x=$x;y=$y;w=($right-$x);h=($bottom-$y)}
            }
            [Console]::WriteLine((ConvertTo-Json -InputObject $rows -Compress))
        }finally{$bitmap.Dispose()}
    }finally{$stream.Dispose();$memory.Dispose()}
}
