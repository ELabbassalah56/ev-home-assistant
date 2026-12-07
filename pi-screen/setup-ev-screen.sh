#!/bin/bash
# EV screen setup for Raspberry Pi OS (desktop). Run once:  bash setup-ev-screen.sh 192.168.1.20
# (192.168.1.20 = the laptop IP that "Open EV for Pi.cmd" shows.)
set -e
LAPTOP_IP="$1"
if [ -z "$LAPTOP_IP" ]; then echo "Give the laptop IP. Example: bash setup-ev-screen.sh 192.168.1.20"; exit 1; fi
EV_URL="http://$LAPTOP_IP:8788"

# 0. Chromium browser is needed (some Pi images do not have it).
if ! command -v chromium >/dev/null && ! command -v chromium-browser >/dev/null; then
  echo "Installing Chromium (takes a few minutes)..."
  sudo apt update && { sudo apt install -y chromium || sudo apt install -y chromium-browser; }
fi

# 1. Start script: wait for the laptop, then show EV full screen.
cat > "$HOME/ev-kiosk.sh" <<KIOSK
#!/bin/bash
EV_URL="$EV_URL"
B=\$(command -v chromium || command -v chromium-browser)
# Start only once (two autostart ways may both run).
exec 9>/tmp/ev-kiosk.lock; flock -n 9 || exit 0
exec >>"\$HOME/ev-kiosk.log" 2>&1; echo "== start \$(date)"
until curl -s -o /dev/null --max-time 3 "\$EV_URL"; do sleep 5; done
# Use the Anker for sound in and out (not HDMI, not the camera mic).
sleep 3
SINK=\$(pactl list short sinks 2>/dev/null | grep -i anker | head -1 | cut -f2)
SRC=\$(pactl list short sources 2>/dev/null | grep -i anker | grep -v monitor | head -1 | cut -f2)
[ -n "\$SINK" ] && pactl set-default-sink "\$SINK"
[ -n "\$SRC" ] && pactl set-default-source "\$SRC"
# Watchdog: if a link opens another site, go back to EV after 2 s.
python3 "\$HOME/ev-watch.py" "\$EV_URL" &
# Chromium runs in a loop: if it closes or crashes, EV opens again.
while true; do
  "\$B" --kiosk --noerrdialogs --disable-infobars --no-first-run \\
    --disable-session-crashed-bubble --password-store=basic \\
    --user-data-dir="\$HOME/.ev-kiosk" \\
    --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222 \\
    --unsafely-treat-insecure-origin-as-secure="\$EV_URL" \\
    --use-fake-ui-for-media-stream --autoplay-policy=no-user-gesture-required \\
    "\$EV_URL"
  echo "chromium closed \$(date), start again"; sleep 3
done
KIOSK
chmod +x "$HOME/ev-kiosk.sh"

# 1b. Watchdog: keeps the screen on EV (a link to another site is closed, EV opens again).
cat > "$HOME/ev-watch.py" <<'PY'
import json, sys, time, urllib.request
ev = sys.argv[1].rstrip('/')
api = 'http://127.0.0.1:9222/json'
def get(url, method='GET'):
    return urllib.request.urlopen(urllib.request.Request(url, method=method), timeout=3).read()
while True:
    time.sleep(2)
    try:
        pages = [p for p in json.loads(get(api)) if p.get('type') == 'page' and not p['url'].startswith('devtools')]
        good = [p for p in pages if p['url'].startswith(ev)]
        bad = [p for p in pages if not p['url'].startswith(ev)]
        if not bad:
            continue
        try:
            get(ev)   # EV must answer, else wait (laptop off)
        except Exception:
            continue
        if not good:
            get(api + '/new?' + ev, 'PUT')
        for p in bad:
            get(api + '/close/' + p['id'])
        print('watchdog: back to EV from', [p['url'][:80] for p in bad], flush=True)
    except Exception:
        pass
PY

# 2. Start it after each boot (desktop autostart).
mkdir -p "$HOME/.config/autostart"
cat > "$HOME/.config/autostart/ev-kiosk.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=EV screen
Exec=$HOME/ev-kiosk.sh
DESK

# 2b. Newer Raspberry Pi OS (labwc desktop) may skip the line above: add it to labwc autostart too.
mkdir -p "$HOME/.config/labwc"
grep -q ev-kiosk "$HOME/.config/labwc/autostart" 2>/dev/null || echo "$HOME/ev-kiosk.sh &" >> "$HOME/.config/labwc/autostart"

# 2b2. On the Pi labwc desktop the user file may be skipped: also add EV to the system start list.
if [ -f /etc/xdg/labwc/autostart ] && ! grep -q ev-kiosk /etc/xdg/labwc/autostart; then
  echo "$HOME/ev-kiosk.sh &" | sudo tee -a /etc/xdg/labwc/autostart >/dev/null
fi

# 2c. Older desktop (Wayfire): add it there too.
if [ -f "$HOME/.config/wayfire.ini" ] && ! grep -q ev-kiosk "$HOME/.config/wayfire.ini"; then
  printf '\n[autostart]\nev = %s/ev-kiosk.sh\n' "$HOME" >> "$HOME/.config/wayfire.ini"
fi
# 2d. Icons on the EV page need the emoji font.
sudo apt install -y fonts-noto-color-emoji >/dev/null 2>&1 || true
echo "Desktop: ${XDG_SESSION_DESKTOP:-?} / $(ps -e -o comm= | grep -E '^(labwc|wayfire|Xorg|lxsession)$' | sort -u | tr '\n' ' ')"

# 3. Keep the screen on (no blanking).
sudo raspi-config nonint do_blanking 1 || true

# 4. Quick check now.
if curl -s -o /dev/null --max-time 3 "$EV_URL"; then echo "OK: the Pi can reach EV at $EV_URL"
else echo "WARNING: the Pi can NOT reach $EV_URL now. Is EV running on the laptop? Did you run 'Open EV for Pi.cmd'?"; fi
echo "Setup done. Restart the Pi:  sudo reboot"
