# Plan: move from the laptop to the Raspberry Pi 5

The laptop loop and the Pi use the same parts: Wyoming Whisper, Wyoming Piper, Ollama, and this
router. The move changes where each part runs, not the code.

## Target layout

| Part | Runs on | Note |
| --- | --- | --- |
| Home Assistant + openWakeWord + Whisper + Piper | Pi (Docker) | Same images as `compose.voice.yaml` |
| Router (this service) | Pi (Docker, `node:22-alpine`) | No npm packages, so the image is small |
| Small model (`qwen3:1.7b` or `gemma3:1b`) | Pi (Ollama) | For short private answers |
| Large model (`qwen3:8b`) | Laptop (Ollama on the RTX 4070) | Used when the laptop is on |
| Brain | Pi, read-only copy (`rsync` or Syncthing from the laptop) | Mount read-only into the router container |

## Steps (each ends with one test)

1. **Pi base.** Install Raspberry Pi OS Lite 64-bit, Docker, cooler, SSD. Start Home Assistant.
   Test: Home Assistant opens on the LAN.
2. **Voice on the Pi.** Start openWakeWord, Whisper (`tiny-int8` or `base-int8` on the Pi CPU), Piper.
   Add them to the Home Assistant Assist pipeline. Test: wake word + "turn on the office light" answers by voice.
3. **Router on the Pi.** Copy `assistant/` to `/opt/assistant/router`. In `config.json`, set
   `host` to `0.0.0.0` and `brainDir` to the read-only mount. Test: the chat page opens from the laptop browser.
4. **Connect Home Assistant to the router.** Add an OpenAI-compatible conversation agent that points at
   `http://router:8787/v1`. Set the Assist pipeline to use it. Test: a spoken brain question gets a spoken answer.
5. **Two models.** Add a second Ollama URL for the laptop in `config.json` and fall back to the Pi model
   when the laptop does not answer. (Code change: small, in `lib/llm.mjs`.) Test: switch the laptop off; the Pi still answers.
6. **Lockdown.** Internal Docker network with no internet route. Only the gate gets the egress proxy.
   (Code change: move `lib/gate.mjs` into its own container.) Test: a container on the internal network cannot reach the internet.
7. **Firewall and remote access.** nftables drops inbound internet traffic; WireGuard for remote use.

## Open points

- Voice approval through Home Assistant: the router keeps the open action, and the next "yes" approves it.
  Check that the Home Assistant agent sends the conversation history (it should, but test it).
- Browser microphone access from another device needs HTTPS. On the Pi, use the Home Assistant voice
  satellite for speech, and the chat page for typing.
- Model choice on the Pi: test 2 or 3 small models with your own questions, as the architecture says.
