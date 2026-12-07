# EV on the Pi 5: deploy plan v2 (10 inch screen, Anker, Ugreen camera)

## 1. Target picture
```mermaid
flowchart LR
  subgraph Body["Pi 5 = EV body"]
    S["10 inch touch screen<br/>HDMI + USB touch"]
    A["Anker speaker + mic<br/>USB, has echo cancel"]
    C["Ugreen camera<br/>USB (phase 6, later)"]
    K["Chromium full screen<br/>(kiosk)"]
  end
  K -- "home Wi-Fi<br/>http://LAPTOP-IP:8788<br/>(only the Pi IP allowed)" --> B["Laptop = EV brain<br/>EV server + RTX 4070"]
```
- The Pi only shows the page, records your voice and plays EV's voice.
- All thinking (Whisper, answers, Karim voice) stays on the laptop. No EV code change.

## 2. Phases (do in order, stop at the first FAIL)
| # | Phase | Where | Done when |
|---|---|---|---|
| 0 | Connect hardware | Pi | Pi boots, screen shows picture |
| 1 | Install Raspberry Pi OS | Laptop → SD card | Desktop on the 10 inch screen, touch works |
| 2 | Open the laptop for the Pi | Laptop | `Open EV for Pi.cmd` shows the laptop address |
| 3 | Copy files + hardware check | Laptop → Pi | `ev-check.sh` shows 5× OK, you hear your voice |
| 4 | Install EV screen | Pi | After reboot EV is full screen |
| 5 | Test EV | Pi | Text, voice, Accept/Reject all work |
| 6 | Camera | later | Separate plan (privacy first) |

## Phase 0. Connect hardware
1. **Power:** use the official Pi 5 power supply (5 V / 5 A, 27 W). A weaker phone charger gives low USB power, then the Anker and camera fail.
2. **Screen:** HDMI cable to the Pi port **HDMI0** (next to the USB-C power port; micro-HDMI). The **touch** USB cable to a **blue USB 3** port. If the screen has its own power input, give it its own power (not from the Pi).
3. **Anker:** USB cable to the other **blue USB 3** port. Use the cable, not Bluetooth (Bluetooth mic = phone quality, Whisper hears badly).
4. **Ugreen camera:** a **black USB 2** port. (Not used by EV yet.)
5. Keyboard + mouse only for the first setup (optional, SSH also works).

## Phase 1. Install Raspberry Pi OS
Same as the README Step 1: Raspberry Pi Imager → Raspberry Pi 5 → **Raspberry Pi OS (64-bit) with desktop** → Edit settings: hostname `ev`, your user + password, **same Wi-Fi as the laptop**, SSH on.
- Check: desktop shows on the 10 inch screen, finger moves the pointer at the right place.
- If the picture is rotated or touch is wrong: Pi menu → Preferences → **Screen Configuration** → set the orientation. Tell me the screen model if touch stays wrong.
- Then update once: `sudo apt update && sudo apt full-upgrade -y && sudo reboot`

## Phase 2. Open the laptop for the Pi
1. Start EV (`Start Assistant.cmd`). Keep the window open.
2. PowerShell: `ping -4 ev.local` → the number is the **Pi IP**.
3. Double-click `Open EV for Pi.cmd` → **Yes** → type the Pi IP.
4. Write down the **laptop address** (Wi-Fi line), for example `192.168.1.20`.
5. Recommended: in your router give the Pi and the laptop a **fixed IP** (DHCP reservation). Then you never repeat this phase.

## Phase 3. Copy files and check hardware
In PowerShell on the laptop (change `pi` and `192.168.1.20`):
```
cd "E:\Home Office AI assistant\pi-screen"
scp setup-ev-screen.sh ev-check.sh pi@ev.local:~/
ssh pi@ev.local
bash ev-check.sh 192.168.1.20
```
You must see **OK** for touch, Anker speaker, Anker mic, camera, laptop EV, and hear your own voice back. Send me the text if any line says FAIL.

## Phase 4. Install EV screen
Still in the same `ssh` window:
```
bash setup-ev-screen.sh 192.168.1.20
sudo reboot
```
The start script now also sets the **Anker as speaker and mic** (not HDMI, not the camera mic) each boot.

## Phase 5. Test EV (on the Pi screen)
1. **Mic choice (one time):** open the mic list on the EV page and choose the **Anker**. The Pi remembers it. (The page may pick the camera mic first, because the camera also has a mic.)
2. **Text:** type `hello` → answer comes.
3. **Voice:** speak → EV answers with Karim voice from the Anker.
4. **Action:** ask for an action → Accept / Reject card works with your finger.
5. **Speed:** compare with the laptop. It should feel the same (+ ~0.1 s for Wi-Fi). If slower, tell me.

## Phase 6. Camera (later, own plan)
EV does not use a camera yet. Ideas for later: see who talks (face), read a paper you hold up. Privacy first: camera cover or switch, Private mode only, nothing saved. Plug it in now, but it stays unused.

## Undo
Laptop: `Close EV for Pi.cmd`. Pi: `bash stop-ev-screen.sh` then `sudo reboot`.

## Risks
| Risk | Effect | Fix |
|---|---|---|
| Laptop sleeps / EV window closed | Pi waits, blank | Laptop power plan: never sleep when on power |
| IP changes | Pi can not reach EV | Fixed IP in router |
| Weak power supply | USB devices drop | Official 27 W supply |
| EV's own voice heard by mic | EV answers itself | Anker has echo cancel; keep it 30+ cm from screen speaker; turn HDMI sound off |
