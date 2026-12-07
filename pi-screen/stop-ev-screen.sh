#!/bin/bash
# Undo setup-ev-screen.sh: stop EV full screen and remove the autostart.
pkill -f ev-kiosk || true
rm -f "$HOME/.config/autostart/ev-kiosk.desktop" "$HOME/ev-kiosk.sh"
echo "EV screen removed. Restart the Pi to see the normal desktop."
