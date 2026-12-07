# EV: let the Raspberry Pi screen open the EV page. Run as administrator (use "Open EV for Pi.cmd").
# The EV server itself is not changed. It still listens only on 127.0.0.1:8787.
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Start-Process powershell -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  exit
}

# Windows forwards port 8788 to it, and the firewall lets ONLY the Pi in.
$PiIp = Read-Host "Type the IP address of the Raspberry Pi (example 192.168.1.50)"
if ($PiIp -notmatch '^\d{1,3}(\.\d{1,3}){3}$') { Write-Host "This is not an IP address. Stop."; Read-Host "Press Enter"; exit 1 }

Set-Service iphlpsvc -StartupType Automatic
Start-Service iphlpsvc
netsh interface portproxy delete v4tov4 listenport=8788 listenaddress=0.0.0.0 2>$null | Out-Null
netsh interface portproxy add v4tov4 listenport=8788 listenaddress=0.0.0.0 connectport=8787 connectaddress=127.0.0.1
Remove-NetFirewallRule -DisplayName "EV Pi screen" -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName "EV Pi screen" -Direction Inbound -Protocol TCP -LocalPort 8788 -RemoteAddress $PiIp -Action Allow -Profile Any | Out-Null

Write-Host ""
Write-Host "Done. Only $PiIp can open EV on port 8788."
Write-Host "Use one of these laptop addresses on the Pi:"
Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
  ForEach-Object { Write-Host ("   http://{0}:8788   ({1})" -f $_.IPAddress, $_.InterfaceAlias) }
Read-Host "Press Enter to close"
