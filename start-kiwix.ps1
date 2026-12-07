# Offline Wikipedia for EV ("no guessing", 2026-12-05). Runs kiwix-serve on http://127.0.0.1:8090 (this computer only).
# Needs: kiwix\kiwix-serve.exe and one or more .zim files in kiwix\zim\  (see docs\no-guessing.md)
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$exe = Join-Path $here 'kiwix\kiwix-serve.exe'
if (-not (Test-Path $exe)) { $exe = Get-ChildItem -Path (Join-Path $here 'kiwix') -Recurse -Filter 'kiwix-serve.exe' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName }
if (-not $exe) { Write-Host 'kiwix-serve.exe not found in the kiwix folder. See docs\no-guessing.md, step 1.'; exit 1 }
$zims = Get-ChildItem -Path (Join-Path $here 'kiwix\zim') -Filter '*.zim' -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName }
if (-not $zims) { Write-Host 'No .zim files in kiwix\zim. See docs\no-guessing.md, step 2.'; exit 1 }
Write-Host "Offline Wikipedia: $($zims.Count) book(s), http://127.0.0.1:8090"
& $exe --address=127.0.0.1 --port=8090 @zims
