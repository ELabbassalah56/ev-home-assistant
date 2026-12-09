# Starts the assistant on this laptop. Run:  powershell -ExecutionPolicy Bypass -File start.ps1
# Everything listens on 127.0.0.1 only.
$ErrorActionPreference = 'Continue'
Set-Location $PSScriptRoot
$py = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'

function PortOpen($port) {
  $c = New-Object Net.Sockets.TcpClient
  try { $c.Connect('127.0.0.1', $port); $true } catch { $false } finally { $c.Close() }
}

# 1. Local model (Windows Ollama). Port from config.json (11435): port 11434 is used by another Ollama in WSL Ubuntu.
$ollamaUri = [Uri](Get-Content config.json -Raw | ConvertFrom-Json).ollama.url
if (-not (PortOpen $ollamaUri.Port)) {
  if (Get-Command ollama -ErrorAction SilentlyContinue) {
    $env:OLLAMA_HOST = "127.0.0.1:$($ollamaUri.Port)"
    # Only one answer model in GPU memory at a time (Arabic Nile-Chat or English qwen3), so Karim and Whisper still fit.
    $env:OLLAMA_MAX_LOADED_MODELS = '1'
    Start-Process ollama -ArgumentList 'serve' -WindowStyle Hidden
    Remove-Item Env:OLLAMA_HOST, Env:OLLAMA_MAX_LOADED_MODELS
  }
  else { Write-Warning 'Ollama is not installed. Answers will show brain pages only.' }
}

# 2. Speech to text (Whisper) and text to speech (Piper), from the project Python folder.
if (Test-Path $py) {
  New-Item -ItemType Directory -Force logs | Out-Null
  if (-not (PortOpen 10300)) {
    # Your own voice (VoxCPM2) needs almost the whole GPU, so Whisper runs on the processor then.
    $mv = (Get-Content config.json -Raw | ConvertFrom-Json).myVoice
    $dev = if ($mv.enabled -and $mv.engine -eq 'voxcpm') { @('--device', 'cpu', '--compute-type', 'int8') } else { @('--device', 'cuda', '--compute-type', 'int8_float16') }
    Start-Process $py -WindowStyle Hidden -RedirectStandardError logs\whisper.log -ArgumentList (@(
      'voice\run_wyoming.py', 'wyoming_faster_whisper', '--uri', 'tcp://127.0.0.1:10300',
      # Egyptian Arabic + English code-switching Whisper (mohammedaly22), converted for faster-whisper.
      # Relative path: Start-Process does not quote paths with spaces.
      '--model', 'models\whisper-egy-cs', '--data-dir', 'models\whisper', '--vad-filter') + $dev)
  }
  if (-not (PortOpen 10200)) {
    Start-Process $py -WindowStyle Hidden -RedirectStandardError logs\piper.log -ArgumentList @(
      'voice\run_wyoming.py', 'wyoming_piper', '--uri', 'tcp://127.0.0.1:10200',
      '--voice', 'en_US-lessac-medium', '--data-dir', 'models\piper')
  }
  # Egyptian Arabic voice (EGTTS, GPU). Optional: needs .venv-tts and models\egtts. Falls back to Piper if off.
  $ttsPy = Join-Path $PSScriptRoot '.venv-tts\Scripts\python.exe'
  $egOn = (Get-Content config.json -Raw | ConvertFrom-Json).tts.egyptianTts.enabled
  if ($egOn -and (Test-Path $ttsPy) -and (Test-Path 'models\egtts') -and -not (PortOpen 10201)) {
    $speaker = if (Test-Path 'voice\speaker.wav') { 'voice\speaker.wav' } else { 'voice\speaker-temp.wav' }
    Start-Process $ttsPy -WindowStyle Hidden -RedirectStandardError logs\egtts.log -ArgumentList @(
      'voice\egtts_server.py', '--uri', 'tcp://127.0.0.1:10201', '--model-dir', 'models\egtts',
      '--speaker-wav', $speaker, '--device', 'cuda')
  }
  # Natural Egyptian Arabic + English voice (VoiceTut-TTS "Karim", GPU, about 2.2 GB). Needs .venv-voicetut and models\voicetut.
  $vtPy = Join-Path $PSScriptRoot '.venv-voicetut\Scripts\python.exe'
  $ev = (Get-Content config.json -Raw | ConvertFrom-Json).egyptianVoice
  if ($ev.enabled -and (Test-Path $vtPy) -and (Test-Path 'models\voicetut') -and -not (PortOpen 10202)) {
    Start-Process $vtPy -WindowStyle Hidden -RedirectStandardError logs\voicetut.log -ArgumentList @(
      'voice\voicetut_server.py', '--uri', 'tcp://127.0.0.1:10202', '--speaker', $ev.speaker, '--steps', $ev.steps)
  }
} else {
  Write-Warning 'No .venv folder. Voice is off. See README.md to set it up.'
}

# 2b. Offline Wikipedia (kiwix-serve, this computer only) for fact questions in Private mode. See docs\no-guessing.md.
$kiwixExe = Join-Path $PSScriptRoot 'kiwix\kiwix-serve.exe'
$zims = @(Get-ChildItem -Path 'kiwix\zim' -Filter '*.zim' -ErrorAction SilentlyContinue | ForEach-Object { "kiwix\zim\$($_.Name)" })
if ((Test-Path $kiwixExe) -and $zims.Count -and -not (PortOpen 8090)) {
  New-Item -ItemType Directory -Force logs | Out-Null
  Start-Process $kiwixExe -WindowStyle Hidden -RedirectStandardError logs\kiwix.log -ArgumentList (@('--address=127.0.0.1', '--port=8090') + $zims)
}

# 3. The assistant.
Start-Process 'http://127.0.0.1:8787'
# If the server stops (a crash, or it was stopped to load an update), start it again. Close this window to stop Rafiq.
# The reason is in logs/server-crash.log. Another Rafiq already on port 8787: stop here, do not start a second one.
while ($true) {
  node server.mjs
  $code = $LASTEXITCODE
  Start-Sleep 3
  if (PortOpen 8787) { Write-Host 'Another Rafiq is already running on port 8787. This window can be closed.'; break }
  Add-Content -Encoding utf8 logs/server-crash.log "$(Get-Date -Format s) server stopped (exit code $code), starting it again"
  Write-Host "Rafiq stopped (exit code $code). Starting it again..."
}
