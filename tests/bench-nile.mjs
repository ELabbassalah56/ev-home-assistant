// Compares local answer models for Private mode (Egyptian Arabic + mixed Egyptian/English).
// Usage: node tests/bench-nile.mjs <ollamaUrl> <model> [label]
// Uses the same options as lib/llm.mjs. Writes data/model-eval/<label>.json.
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const [url = 'http://127.0.0.1:11435', model, label = model.replace(/[^\w.-]+/g, '_')] = process.argv.slice(2);
const src = readFileSync(new URL('../lib/assistant.mjs', import.meta.url), 'utf8');
const BASE_PROMPT = eval(src.match(/const BASE_PROMPT = (`[\s\S]*?`);/)[1]);
const AR = 'Answer in Egyptian Arabic (عامية مصرية).', EN = 'Answer in English.';

const CASES = [
  { id: 'greet', lang: AR, text: 'ازيك يا صاحبي، عامل ايه النهارده؟' },
  { id: 'tired', lang: AR, text: 'انا تعبان اوي من الشغل النهارده ومش قادر اركز، اعمل ايه؟' },
  { id: 'dinner', lang: AR, text: 'اقترح عليا عشا سهل وسريع من الحاجات اللي في التلاجة: بيض وطماطم وجبنة' },
  { id: 'fact', lang: AR, text: 'هو نهر النيل بيصب فين؟' },
  { id: 'math', lang: AR, text: 'لو عندي ٣ اطفال وكل واحد محتاج ٢ ساندوتش، يبقى محتاج كام ساندوتش؟' },
  { id: 'mix-tech', lang: AR, text: 'عايز اعمل backup للـ laptop بتاعي على external hard drive، اعملها ازاي؟' },
  { id: 'mix-meeting', lang: AR, text: 'فكرني اعمل ايه قبل الـ meeting بتاع بكرة مع الـ manager عشان الـ presentation تبقى كويسة' },
  { id: 'franco', lang: AR, text: 'ezayak ya basha, enta 3amel eih?' },
  { id: 'english', lang: EN, text: 'Give me two quick tips to sleep better tonight.' },
  { id: 'kid', lang: AR, text: 'احكيلي حكاية قصيرة لطفل عنده خمس سنين عن قطة' },
  { id: 'followup', lang: AR, history: [
      { role: 'user', content: 'عايز اروح اسكندرية الويك اند ده' },
      { role: 'assistant', content: 'حلو جداً! ناوي تروح بالعربية ولا بالقطر؟' }],
    text: 'بالقطر، احجز ازاي؟' },
];

function vram() {
  try { return Number(execSync('nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits').toString().trim()); } catch { return null; }
}

async function run(c) {
  // FORMAT=gemma: Gemma models have no system role. One system message only (Ollama puts it
  // in the first user turn) and no system message after the user turn.
  // FORMAT=short: a short system prompt (Nile-Chat was trained on short Egyptian chats).
  const SHORT = 'انت مساعد البيت، صاحب مصري طيب وبتتكلم عامية مصرية بسيطة. جاوب على سؤال المستخدم نفسه في جملتين لأربع جمل. سيب الكلمات الإنجليزي التقنية زي ما هي. لو المستخدم كتب بالإنجليزي، جاوب بالإنجليزي. متخترعش معلومات.';
  const messages = process.env.FORMAT === 'short' ? [
    { role: 'system', content: SHORT }, ...(c.history || []),
    { role: 'user', content: c.lang === EN ? `${c.text}\n\n(Answer in English.)` : c.text },
  ] : process.env.FORMAT === 'gemma' ? [
    { role: 'system', content: `${BASE_PROMPT}\n${c.lang}` }, ...(c.history || []),
    { role: 'user', content: c.text },
  ] : [
    { role: 'system', content: BASE_PROMPT }, ...(c.history || []),
    { role: 'user', content: `${c.text}\n\n(${c.lang})` },
    { role: 'system', content: `${c.lang} Reply to the user's newest message. Never repeat your previous answer.` },
  ];
  const t0 = performance.now();
  const r = await fetch(`${url}/api/chat`, { method: 'POST', body: JSON.stringify({
    model, messages, stream: true, think: false, keep_alive: '10m',
    options: { temperature: 0.3, num_ctx: 4096, num_predict: 400, repeat_penalty: 1.15 } }) });
  if (!r.ok) throw new Error(await r.text());
  const dec = new TextDecoder(); let buf = '', text = '', first = null, fin = null;
  for await (const ch of r.body) {
    buf += dec.decode(ch, { stream: true }); let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); if (!line) continue;
      const j = JSON.parse(line); const p = j.message?.content || '';
      if (p && first === null) first = performance.now() - t0;
      text += p; if (j.done) fin = j;
    }
  }
  return { id: c.id, q: c.text, answer: text.trim(), firstTokenMs: Math.round(first),
    totalMs: Math.round(performance.now() - t0), tokens: fin.eval_count,
    tokPerSec: +(fin.eval_count / (fin.eval_duration / 1e9)).toFixed(1),
    promptMs: Math.round(fin.prompt_eval_duration / 1e6), loadMs: Math.round((fin.load_duration || 0) / 1e6) };
}

const before = vram();
// Warm-up (loads the model), then measure.
const t = performance.now();
await fetch(`${url}/api/generate`, { method: 'POST', body: JSON.stringify({ model, prompt: 'hi', stream: false, keep_alive: '10m', options: { num_ctx: 4096, num_predict: 1 } }) });
const loadSec = +((performance.now() - t) / 1000).toFixed(1);
const ps = await (await fetch(`${url}/api/ps`)).json();
const m = ps.models.find(x => x.name === model || x.model === model) || ps.models[0];
const out = { model, label, loadSec, vramBeforeMB: before, vramAfterLoadMB: vram(),
  sizeGB: +(m.size / 1e9).toFixed(2), onGpuGB: +(m.size_vram / 1e9).toFixed(2),
  gpuShare: Math.round(100 * m.size_vram / m.size) + '%', results: [] };
for (const c of CASES) { const r = await run(c); out.results.push(r); console.log(`${r.id}: ${r.firstTokenMs} ms first, ${r.tokPerSec} tok/s\n  ${r.answer.replace(/\n/g, ' ')}\n`); }
const ok = out.results;
out.median = { firstTokenMs: med(ok.map(r => r.firstTokenMs)), tokPerSec: med(ok.map(r => r.tokPerSec)), totalMs: med(ok.map(r => r.totalMs)) };
out.vramPeakMB = vram();
function med(a) { a = [...a].sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; }
mkdirSync(new URL('../data/model-eval/', import.meta.url), { recursive: true });
writeFileSync(new URL(`../data/model-eval/${label}.json`, import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ ...out, results: undefined }, null, 2));
