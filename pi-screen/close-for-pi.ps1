# EV: undo open-for-pi.ps1. Run as administrator (use "Close EV for Pi.cmd").
netsh interface portproxy delete v4tov4 listenport=8788 listenaddress=0.0.0.0
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Start-Process powershell -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  exit
}

Remove-NetFirewallRule -DisplayName "EV Pi screen" -ErrorAction SilentlyContinue
Write-Host "Done. The Pi can not open EV now."
Read-Host "Press Enter to close"
