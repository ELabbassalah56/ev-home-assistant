# Private Voice AI Assistant on Raspberry Pi 5: Architecture


## Goals and constraints

The assistant answers by voice at home and in the office, and private data stays on the local network by default.

**Must do**

- Listen for a wake word and answer by voice.
- Send each request to one of three destinations: a local model, a cloud model, or a web search.
- Control home devices and read the 3D printer status.
- Record each request that leaves the network.

**Must never do**

- Send private data to a cloud service.
- Publish, post, send email, or upload without your approval.
- Accept connections from the internet.

**Design rule:** If the privacy gate is not sure, the request stays local.

## Hardware

The Pi 5 is the always-on hub, and you must add audio parts because the Pi 5 has no analog audio jack.

| Part | Purpose | Status |
| --- | --- | --- |
| Raspberry Pi 5, 8 GB | Hub: voice, router, privacy gate, small model | You have it |
| Official 27 W USB-C power supply | Stable power during inference | Check |
| Active cooler | Prevents thermal throttling | Buy |
| NVMe SSD (256 GB or more) with M.2 HAT | Faster model load and less wear than an SD card | Recommended |
| USB speakerphone (microphone array, speaker, echo cancellation) | Audio in and audio out in one device | Buy |
| LED ring and mute switch | Shows the state and cuts the microphone | Optional |
| Laptop with GPU (RTX 4070) | Optional node for heavy local requests | You have it |
| 3D printer | Enclosure | You have it |

A USB speakerphone is the simplest audio choice. Its echo cancellation stops the assistant from hearing its own voice.

## System overview

Speech goes from the microphone to the router, and the router sends each request to Home Assistant, the local model, or the privacy gate.

&#91;embedded content: system overview · 8 components, 1 exit to the internet\]

Answers from all three paths go back through text-to-speech to the speaker. The privacy gate is the only component with a route to the internet.

## Voice pipeline

All voice processing runs on the Pi, so no audio leaves the network.

1. **Wake word:** openWakeWord listens continuously. No audio is stored.
2. **Record:** The Pi records until you stop speaking (voice activity detection).
3. **Speech-to-text:** whisper.cpp or faster-whisper with a small model changes the audio to text.
4. **Intent check:** Home Assistant matches known device commands. These commands do not use a language model.
5. **Router:** All other text goes to the router.
6. **Text-to-speech:** Piper speaks the answer one sentence at a time, so speech starts before the full answer is ready.

Home Assistant connects these parts with its Assist pipeline and the Wyoming protocol.

**Latency budget (approximate, measure on your Pi)**

| Stage | Time |
| --- | --- |
| Wake word detection | Less than 0.5 s |
| Speech-to-text, 5 s sentence | 2 to 4 s |
| Device command, no model | Less than 0.5 s |
| Local model, first sentence | 2 to 5 s |
| Text-to-speech, first sentence | Less than 1 s |

A device command answers in approximately 3 s. A local model answer starts in approximately 5 to 10 s.

## Router

The router is one Python service that selects one destination for each request.

| Request class | Example | Destination | Leaves the network |
| --- | --- | --- | --- |
| Device command | "Turn off the office light" | Home Assistant intent | No |
| Private | "Summarize my notes" | Small model on the Pi | No |
| Heavy and private | Long text, private code | Laptop GPU through Ollama | No |
| Hard and not private | General reasoning, public code | Cloud model, after redaction | Yes, redacted |
| Current information | News, prices, weather | Web search, then local summary | Yes, the query only |

**How the router decides**

1. Rules first: keywords and patterns for names, addresses, phone numbers, and file references.
2. Then a small local model gives the class and a confidence value.
3. Low confidence gives the class Private.

**Voice overrides**

- "Private" at the start forces a local answer.
- "Ask the cloud" permits the cloud path, but the privacy gate still applies.

**Fallback rules**

- Laptop is off: use the Pi model and say that the answer is shorter.
- Cloud or search is not available: use the local model and say so.

The router has an OpenAI-compatible HTTP interface, so that the voice front end and a later web page use the same entry point.

## Privacy gate and network security

Only the privacy gate can send data out, and it sends only redacted or public text.

**Data tiers**

| Tier | Content | Permitted destination |
| --- | --- | --- |
| Private | Personal data, documents, home state | Pi and laptop only |
| Sanitized | Hard questions after redaction | Cloud model |
| Public | Search queries with no personal data | Web search |

**Controls**

1. **Redaction:** The gate replaces names, addresses, and numbers with placeholders before a cloud call. It puts them back in the answer.
2. **Egress proxy:** Only the gate container can reach the proxy. The proxy permits only the cloud API host and the search hosts.
3. **Internal network:** All other containers are on a Docker network with no internet route.
4. **Host firewall:** nftables drops all inbound connections from the internet. Remote access uses WireGuard only.
5. **Audit log:** Each outbound request is written to a local file with time, tier, destination, and the redacted text.
6. **No publish tools:** The assistant has no tool that can post, send email, or upload. Home Assistant shows it only the devices that you select.
7. **Approval:** Actions with risk, such as door locks, need a spoken confirmation.
8. **Untrusted web text:** Search results are data. The model that reads them has no tools, so that injected instructions cannot cause an action.
9. **Secrets:** The cloud API key is in a file that only the gate container can read.

**Limits that you must accept**

- A cloud request leaves the network. Redaction decreases the risk but does not remove it.
- A search query is visible to the search engines, also through SearXNG.
- A Telegram front end sends each message through Telegram servers. Do not use it for private requests.

## Software stack and deployment

All services run as Docker Compose containers on Raspberry Pi OS Lite (64-bit).

| Container | Function | Network | RAM (approximate) |
| --- | --- | --- | --- |
| homeassistant | Voice pipeline, devices, printer status | internal | 0.8 GB |
| wyoming-openwakeword | Wake word | internal | 0.1 GB |
| wyoming-whisper | Speech-to-text | internal | 0.8 GB |
| wyoming-piper | Text-to-speech | internal | 0.2 GB |
| ollama | Small local model (1B to 4B, 4-bit) | internal | 1.5 to 3.5 GB |
| router | Classification and routing | internal | 0.2 GB |
| gate | Redaction, audit log, cloud and search calls | internal and egress | 0.2 GB |
| searxng | Web search | egress | 0.3 GB |
| egress-proxy | Host allowlist | egress | 0.1 GB |

The total is approximately 4.5 to 6.5 GB, which leaves a margin on 8 GB. Keep only one language model loaded at a time.

**Directory layout**

```
/opt/assistant/
  compose.yaml
  router/        # rules, classifier prompt, routing table
  gate/          # redaction patterns, allowlist, API key file
  models/        # Ollama models and Whisper and Piper voices
  ha-config/     # Home Assistant configuration
  logs/audit/    # one JSON line for each outbound request
```

**Model selection:** Test two or three small models from the Gemma and Qwen families with your own questions. Select the one with the best answer quality at an acceptable speed.

## 3D-printed enclosure

The enclosure holds the Pi, the cooler, and the SSD, and it makes the privacy state visible.

- **Mute switch:** A hardware switch cuts the microphone. Software cannot bypass it.
- **LED states:** Off is idle, blue is listening, white is thinking, and amber shows that data leaves the network.
- **Airflow:** Put vents above the cooler and below the board.
- **Acoustics:** Keep the microphone away from the fan. Put the speakerphone on top or connect it as a separate unit.
- **Material:** PETG is better than PLA near the warm board.

## Build plan

Each phase ends with one test, and you start the next phase only when the test passes.

| Phase | Work | Test |
| --- | --- | --- |
| 1. Base | Install the OS, Docker, the cooler, and the SSD. Start Home Assistant. | Home Assistant opens on the local network. |
| 2. Voice loop | Add wake word, speech-to-text, and text-to-speech. | You say the wake word and a device command, and the Pi answers by voice. |
| 3. Local model | Add Ollama and the router with the Private class only. | A spoken question gets a spoken local answer with the network cable to the internet removed. |
| 4. Lockdown | Add the internal network, the egress proxy, and the host firewall. | A test container on the internal network cannot reach any internet host. |
| 5. Gate and cloud | Add redaction, the audit log, and the cloud path. | A request with a name shows a placeholder in the audit log. |
| 6. Search | Add SearXNG and the Public class. | A news question gets a current answer, and the log shows the query only. |
| 7. Laptop node | Add the laptop as a second Ollama server. | A long request goes to the laptop when it is on, and to the Pi when it is off. |
| 8. Enclosure | Print the case. Connect the LED ring and the mute switch. | The amber LED comes on only for outbound requests. |

## Risks and open decisions

The largest risk is that a small model gives slow or weak answers. The laptop node and the cloud path decrease this risk.

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Slow local answers | Voice feels slow | Sentence streaming, device commands without a model, laptop node |
| Redaction misses a private item | Private data goes to the cloud | Default to Private at low confidence. Examine the audit log each week. |
| False wake word | Unwanted recording | Mute switch, LED, no audio storage |
| Cloud cost | The cloud API is paid for each use | Monthly limit in the gate |
| Other persons in the room | In an office, the microphone hears colleagues and visitors | Tell them, and use the mute switch |

**Open decisions**

- [ ] Voice front end: confirm which local satellite software Home Assistant supports now for a Pi with a USB microphone.
- [ ] Router connection: confirm which Home Assistant conversation integration accepts a custom OpenAI-compatible endpoint.
- [ ] Wake word: select a standard word or train a custom one.
- [ ] Languages: select the speech models for each language that you speak to the assistant.

The RAM and latency values in this document are estimates and not measurements.
