# Speaks lines with the voices that come with Windows: hear.ts calls it with a list of { file, voice, text }.
param([Parameter(Mandatory)][string]$List)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
$wait = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0].MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
$voices = @{}
foreach ($v in [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices) { $voices[$v.DisplayName] = $v }
$synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
foreach ($line in (Get-Content -Raw -Encoding UTF8 $List | ConvertFrom-Json)) {
  if (-not $voices.ContainsKey($line.voice)) { throw "This computer has no voice called $($line.voice)" }
  $synth.Voice = $voices[$line.voice]
  $task = $wait.Invoke($null, @($synth.SynthesizeTextToStreamAsync($line.text)))
  $sound = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($task.Result.GetInputStreamAt(0))
  $file = [IO.File]::Create($line.file)
  $sound.CopyTo($file)
  $file.Close(); $sound.Dispose()
}
