param([Parameter(Mandatory=$true)][string]$WorkDir,[switch]$WordTimes)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
if ($WordTimes) {
    Add-Type -ReferencedAssemblies 'System.Speech' -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Speech.Synthesis;
public static class SpokenWordClock {
    public class Mark { public int offset; public int count; public double seconds; }
    public static Mark[] Speak(SpeechSynthesizer voice, string line) {
        var marks = new List<Mark>();
        EventHandler<SpeakProgressEventArgs> record = (sender, e) => {
            lock (marks) marks.Add(new Mark { offset=e.CharacterPosition, count=e.CharacterCount, seconds=e.AudioPosition.TotalSeconds });
        };
        voice.SpeakProgress += record;
        try { voice.Speak(line); } finally { voice.SpeakProgress -= record; }
        lock (marks) return marks.ToArray();
    }
}
'@
}
$decoded = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $WorkDir 'lines.json') | ConvertFrom-Json
$lines = [string[]]@($decoded)
$speech = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $voice = $speech.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like 'zh-*' } | Select-Object -First 1
    if (-not $voice) { throw 'No local Chinese voice available.' }
    $speech.SelectVoice($voice.VoiceInfo.Name)
    for ($i=0; $i -lt $lines.Length; $i++) {
        $wavePath = Join-Path $WorkDir ("line-{0}.wav" -f $i)
        if ($WordTimes) {
            $format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
            $speech.SetOutputToWaveFile($wavePath,$format)
        } else { $speech.SetOutputToWaveFile($wavePath) }
        if ($WordTimes) {
            $marks = [SpokenWordClock]::Speak($speech,[string]$lines[$i])
            ConvertTo-Json -InputObject @($marks) -Compress | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $WorkDir ("marks-{0}.json" -f $i))
        } else { $speech.Speak([string]$lines[$i]) }
        $speech.SetOutputToNull()
    }
} finally { $speech.Dispose() }
