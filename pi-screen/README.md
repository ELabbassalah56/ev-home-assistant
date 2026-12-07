# EV on the Raspberry Pi screen (version 1)

## What you get
- The Pi 5 is the **body**: touch screen, (later) mic and speaker.
- The laptop is the **brain**: the EV server runs there as before.
- The Pi shows the EV page full screen ("kiosk"). It starts by itself after each boot.
- No change to the EV code. The laptop lets **only the Pi** in (firewall rule on port 8788).

```mermaid
flowchart LR
  Pi["Pi 5 + touch screen<br/>Chromium full screen"] -- "Wi-Fi / LAN<br/>http://LAPTOP-IP:8788" --> FW["Windows firewall<br/>(only the Pi IP)"]
  FW --> PP["Port forward 8788 → 127.0.0.1:8787"] --> EV["EV server (laptop, RTX 4070)"]
```

## Files (this folder)
| File | Where it runs | What it does |
|---|---|---|
| `Open EV for Pi.cmd` | Laptop | Opens port 8788 for the Pi IP only. Shows the laptop address. |
| `Close EV for Pi.cmd` | Laptop | Undo. |
| `setup-ev-screen.sh` | Pi | Makes EV full screen + start at boot + screen always on. |
| `stop-ev-screen.sh` | Pi | Undo. |

---

## Step 1. Prepare the Pi (one time)
1. On the laptop, open **Raspberry Pi Imager**. Choose: Raspberry Pi 5, **Raspberry Pi OS (64-bit)** with desktop, your SD card.
2. Click **Edit settings**:
   - Hostname: `ev`
   - User name and password: your choice (example user `pi`).
   - Wi-Fi: the **same Wi-Fi as the laptop**.
   - Services tab: turn on **SSH** (password).
3. Write the card. Put it in the Pi.
4. Connect the screen (Touch Display 2: flat cable to the DSI port, power wires to the GPIO 5V and GND pins, see the leaflet in the box).
5. Power on. Wait for the desktop. Touch must work.

## Step 2. Prepare the laptop
1. Start EV as usual (`Start Assistant.cmd`). Keep the window open.
2. Find the Pi IP. On the laptop open **PowerShell** and type:
   ```
   ping -4 ev.local
   ```
   The number like `192.168.1.50` is the Pi IP. (Or on the Pi: open Terminal, type `hostname -I`.)
3. Double-click **`Open EV for Pi.cmd`** in this folder. Click **Yes** for administrator.
4. Type the Pi IP. Press Enter.
5. Write down the laptop address it shows, for example `http://192.168.1.20:8788` (use the Wi-Fi line).

## Step 3. Set up the Pi screen (from the laptop, no keyboard on the Pi needed)
In PowerShell on the laptop (change `pi` to your Pi user, and `192.168.1.20` to the laptop IP):
```
scp "E:\Home Office AI assistant\pi-screen\setup-ev-screen.sh" pi@ev.local:~/
ssh pi@ev.local
bash setup-ev-screen.sh 192.168.1.20
sudo reboot
```
- First `ssh` asks "Are you sure…?" → type `yes`. Then type the Pi password.
- The setup must say **OK: the Pi can reach EV**. If it says WARNING, see "Problems".

## Step 4. Look and test
After the reboot, the Pi shows EV full screen (wait about 30 s).
1. Touch the text box. Type `hello` (on-screen keyboard or USB keyboard). EV must answer.
2. Ask EV to do an action. The Accept / Reject card must work with your finger.
3. Voice: only if a **USB mic** is on the Pi. Choose it in the mic list on the page.
4. Sound: the Pi 5 has **no headphone jack** and the Touch Display 2 has **no speaker**. Use a USB speaker, a USB sound card, or an HDMI screen with speakers. With no speaker you only see text.

To leave full screen: USB keyboard **Alt+F4**, or from the laptop `ssh pi@ev.local "pkill chromium"`.

## Problems
| You see | Do this |
|---|---|
| Pi screen stays black/desktop, no EV | EV is not running on the laptop, or the laptop sleeps. Start EV. The Pi tries again every 5 s. |
| Setup says WARNING | 1) EV running on the laptop? 2) Did you run `Open EV for Pi.cmd` and type the **Pi** IP (not the laptop IP)? 3) Pi and laptop on the same Wi-Fi? Test again on the Pi: `curl -I http://LAPTOP-IP:8788` |
| It worked yesterday, not today | The IP of the Pi or the laptop changed. Run `Open EV for Pi.cmd` again with the new Pi IP, and `bash setup-ev-screen.sh NEW-LAPTOP-IP` on the Pi. Better: in the router, give both a **fixed IP** (DHCP reservation). |
| Mic button gives an error | Plug a USB mic. Restart the Pi (the mic permission is given at start). |
| Text too small / too big | Tell Claude. The page size can change for the 7 inch screen. |

## Undo everything
- Laptop: double-click `Close EV for Pi.cmd`.
- Pi: `bash stop-ev-screen.sh` (copy it with `scp` like Step 3), then `sudo reboot`.

## Limits of version 1 (known)
- The laptop must be on, awake, with the EV window open.
- The link is plain `http` inside your home Wi-Fi (only the Pi IP may connect). The mic works because Chromium on the Pi treats this one address as safe. Later: HTTPS (Tailscale) as in ADR-001.
- No "Hey EV" on the Pi yet. No ReSpeaker mic yet.
