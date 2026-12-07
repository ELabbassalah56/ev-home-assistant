#!/bin/bash
# EV hardware check for the Pi. Run:  bash ev-check.sh 192.168.1.20   (laptop IP)
LAPTOP_IP="$1"
ok(){ echo "  OK   $1"; }; bad(){ echo "  FAIL $1"; }
echo "== 1. Screen and touch"
grep -qi touch /proc/bus/input/devices && ok "touch device: $(grep -i -B1 -A0 touch /proc/bus/input/devices | grep Name | head -1 | cut -d'"' -f2)" || bad "no touch device. Is the screen USB (touch) cable in the Pi?"
echo "== 2. Speaker (Anker)"
pactl list short sinks | grep -qi anker && ok "Anker speaker found" || { bad "no Anker speaker. Sound devices now:"; pactl list short sinks; }
echo "== 3. Microphone (Anker)"
pactl list short sources | grep -v monitor | grep -qi anker && ok "Anker mic found" || { bad "no Anker mic. Mics now:"; pactl list short sources | grep -v monitor; }
echo "== 4. Camera (Ugreen)"
ls /dev/video* >/dev/null 2>&1 && ok "camera device(s): $(v4l2-ctl --list-devices 2>/dev/null | grep -v '^\s' | grep -vi 'pispbe\|rpi-hevc\|rp1' | head -2 | tr '\n' ' ')" || bad "no camera"
echo "== 5. Laptop EV"
if [ -n "$LAPTOP_IP" ]; then curl -s -o /dev/null --max-time 3 "http://$LAPTOP_IP:8788" && ok "EV answers at http://$LAPTOP_IP:8788" || bad "EV does not answer. EV running? 'Open EV for Pi.cmd' done with the Pi IP?"
else echo "  (give the laptop IP to test this)"; fi
echo "== 6. Sound test: say something for 4 seconds after the beep"
SINK=$(pactl list short sinks | grep -i anker | head -1 | cut -f2); SRC=$(pactl list short sources | grep -i anker | grep -v monitor | head -1 | cut -f2)
[ -n "$SINK" ] && pactl set-default-sink "$SINK"; [ -n "$SRC" ] && pactl set-default-source "$SRC"
paplay /usr/share/sounds/alsa/Front_Center.wav 2>/dev/null
timeout 4 parecord --channels=1 /tmp/ev-mic-test.wav 2>/dev/null
echo "   Now you hear your own voice:"; paplay /tmp/ev-mic-test.wav 2>/dev/null && ok "played back. Did you hear it clearly?" || bad "playback failed"
