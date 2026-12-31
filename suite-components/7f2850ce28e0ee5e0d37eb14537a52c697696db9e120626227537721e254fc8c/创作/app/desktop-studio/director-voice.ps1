param([Parameter(Mandatory=$true)][string]$TaskDir,[ValidateRange(-6,6)][int]$Rate=0)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$tts=[System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
    $voice=$tts.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'zh-CN' } | Select-Object -First 1
    if(-not $voice){$voice=$tts.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'zh' } | Select-Object -First 1}
    if(-not $voice){throw 'NO_CHINESE_VOICE'}
    $tts.SelectVoice($voice.VoiceInfo.Name)
    $tts.Rate=$Rate
    $tts.SetOutputToWaveFile((Join-Path $TaskDir 'voice.wav'))
    $tts.Speak([IO.File]::ReadAllText((Join-Path $TaskDir 'script.txt'), [Text.Encoding]::UTF8))
} finally {
    $tts.Dispose()
}

