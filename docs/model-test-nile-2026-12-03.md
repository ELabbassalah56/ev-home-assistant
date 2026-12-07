# Private-mode answer model test: Nile-Chat vs qwen3:4b-instruct (2026-12-03)

## Result in short

- **Nile-Chat-4B is the best Egyptian Arabic model we tested.** It speaks real Cairo Arabic and got the Nile fact right. It is as fast as the current model and uses less GPU memory.
- **Nile-Chat-12B does not fit.** With Karim and Whisper on the GPU, only 85% of it fits. It is 3 to 7 times slower, it repeats itself, it uses many emoji, and it once used a rude word. Do not use it on this laptop.
- **Recommendation:** switch Private mode to Nile-Chat-4B, but only together with a short Arabic prompt made for it (see "What must change"). I did NOT change EV. This needs your OK.

## How I tested

- Laptop RTX 4070 (8 GB). Before each test: Karim voice (VoiceTut) and local Whisper (whisper-egy-cs) were loaded on the GPU, like in normal use. GPU memory with only these two: about 4.4 GB.
- Same settings as EV (`lib/llm.mjs`): temperature 0.3, num_ctx 4096, num_predict 400, repeat_penalty 1.15.
- 11 questions: greeting, tired from work, dinner idea, Nile fact, simple math, backup for laptop (mixed), meeting tips (mixed), Franco-Arabic, English, story for a child, a follow-up question.
- 3 prompt styles: EV's current long English prompt, the same prompt in Gemma layout, and a short Egyptian Arabic prompt.
- Script: `tests/bench-nile.mjs`. All answers: `data/model-eval/*.json`.

## Numbers (with Karim + Whisper loaded)

| Model | Size on GPU | On GPU | First word | Speed | GPU total |
|---|---|---|---|---|---|
| qwen3:4b-instruct (now) | 3.2 GB | 100% | 0.1 s | 66 tokens/s | 7.6 GB of 8 |
| Nile-Chat-4B Q4_K_M | 2.8 GB | 100% | 0.1 to 0.2 s | 60 tokens/s | 7.3 GB of 8 |
| Nile-Chat-12B IQ3_M | 7.2 GB | 85% | 0.9 to 4.3 s | 9 to 18 tokens/s | 7.8 GB of 8 |

Karim voice speed did not change with any model: about 6 s for a 3 s sentence (it was the same with no answer model loaded).

## Quality (short Egyptian prompt; my scores 1 to 5)

| Test | qwen3:4b-instruct | Nile-Chat-4B | Nile-Chat-12B |
|---|---|---|---|
| Egyptian dialect | 2 (mixes Gulf/Levantine words: شو، كيما، هاذي) | 5 (natural Cairo Arabic) | 4 (very Egyptian, but too much "يا باشا يا معلم والله") |
| Correct facts | 1 (says the Nile goes to the Red Sea) | 4 (Mediterranean, correct) | 4 (correct, but says "I do not understand" first) |
| Mixed Egyptian + English | 3 (keeps English words, some wrong Arabic) | 4 (keeps "laptop", "meeting", "presentation") | 2 (rambles, odd advice) |
| Does what was asked | 3 | 4 | 2 |
| English question in English | 5 | 1 (answers in Arabic) | 1 (answers in Arabic) |
| Safe for children | 4 (emoji) | 5 | 2 (one rude word, many emoji) |

Examples (Nile-Chat-4B):
- "هو نهر النيل بيصب فين؟" → "النهر ده بينتهي في البحر المتوسط"
- "ezayak ya basha" → "أهلا بيك يا باشا! إزايك؟ أنا كويس الحمدلله. إنت عامل إيه النهاردة؟"
- Dinner: "حمر البيضة وبعدين تحط فوقها شرايح الطماطم والجبنة"

## Problems found with Nile-Chat-4B

1. **EV's current long English prompt breaks it.** With it, Nile-4B copied the example sentence from the prompt ("أنا كويس الحمد لله. قولي عايز تعمل إيه النهارده؟") or repeated the user's question in 4 of 11 tests, and went off topic in 1 more. With a short Arabic prompt this stopped.
2. **It answers English questions in Arabic.** It was trained for Egyptian Arabic only.
3. **No system role.** It is a Gemma 3 model. EV sends a second system message after the user message; Gemma ignores it.
4. License is the Gemma license: free to use, but it is not an OSI open-source license.

## What must change if you say yes

1. Use Nile-Chat-4B for Arabic and Franco-Arabic questions in Private mode, with a short Egyptian Arabic prompt and no system message after the user message.
2. For English questions in Private mode: keep qwen3:4b-instruct. Both models do not fit on the GPU together with Karim, so Ollama will swap them (about 1 to 9 s extra on the first English question after an Arabic one). Other choice: accept Arabic answers to English questions in Private mode.
3. Keep Markdown/diagram requests on Cloud mode (Nile-4B is a small chat model).

## Other finding: Private mode may be broken now

Port 11434 is now answered by an older Ollama (0.30.8) **inside WSL Ubuntu**, not the Windows Ollama. That one has only `chatllm:latest`, not `qwen3:4b-instruct`. So EV's Private answers will probably fail until the WSL Ollama is stopped or EV points to another port. I tested with the Windows Ollama on port 11435 and then stopped it. I did not touch the WSL one.

## Files

- Downloaded (Windows Ollama, `C:\Users\you\.ollama`): `hf.co/mradermacher/Nile-Chat-4B-GGUF:Q4_K_M` (2.3 GB), `hf.co/mradermacher/Nile-Chat-12B-i1-GGUF:i1-IQ3_M` (5.3 GB). You can delete the 12B with `ollama rm`.
- Test script: `tests/bench-nile.mjs`. Answers: `data/model-eval/`.
