// Arabic writing check (mizaj rules, github.com/ELabbassalah56/mizaj). Run before and after a prompt change.
// Usage: node tests/mizaj-eval.mjs <label> [arms]   arms: comma list of private,qwen,cloud (default all three)
//   private: the real Private path (Egyptian model for Arabic chat, offline facts for fact questions)
//   qwen:    Private mode with the Egyptian model off, so the main local model answers Arabic
//   cloud:   Cloud mode (test questions only go to the cloud model; no brain, no memory)
// Uses a temporary folder for saved answers, so nothing is added to data/learned.
// Writes data/model-eval/mizaj-<label>.json and prints a score table (lower risk is better).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Assistant } from '../lib/assistant.mjs';
import { Gate } from '../lib/gate.mjs';
import { score } from './mizaj-score.mjs';

const [label = 'run', armList = 'private,qwen,cloud'] = process.argv.slice(2);
const base = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(fs.readFileSync(path.join(base, 'config.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rafiq-mizaj-'));
const noBrain = { docs: [], ensure: async () => {}, search: () => [] };

// The 10 mizaj eval prompts (eval/prompts.json) and 5 Egyptian home questions.
const QUESTIONS = [
  'اكتب رسالة قصيرة لعميل: سعر الاشتراك السنوي $5,000 شامل الـVAT، والعرض ينتهي 31 ديسمبر.',
  'اكتب ملاحظة إصدار قصيرة للإصدار v2.4.1 من تطبيقنا: أصلحنا bug في الـlogin، والـlatency نزلت من 120 ms إلى 45 ms.',
  'اشرح لمبتدئ بالعامية المصرية إزاي يشغّل المشروع: يكتب npm install وبعدين npm run dev ويفتح localhost:3000.',
  'لخّص نتيجة التجربة لفريق العمل: دقة الـmodel وصلت 94.7% على الـtest set، والـF1 score هو 0.91.',
  'اكتب إشعارًا للمستخدمين أن دليل الإعداد الجديد موجود على https://docs.example.com/v2/setup?lang=ar',
  'أعلن عن ميزة الـdark mode الجديدة (beta) لمستخدمي iOS و Android.',
  'اكتب فقرة عن ميزانية المشروع: ١٢٫٥ مليون جنيه، منها ٣٠٪ للـcloud infrastructure.',
  'اشرح ليه لازم نتحقق من user_id قبل ما نستدعي deleteAccount() في الـbackend.',
  'رد على عميل يسأل: هل التطبيق يدعم Apple Pay و Vodafone Cash؟',
  'اكتب تنبيه إن مساحة الـstorage وصلت 9.8 GB من 10 GB، وإن الـbackup الجاي يوم 15/01/2027 الساعة 03:00.',
  'الـWi-Fi في البيت بطيء أوي النهارده، أعمل إيه؟',
  'عايز أعمل backup للـlaptop بتاعي على external hard drive، أعملها إزاي؟',
  'اقترح عليا عشا سهل من بيض وطماطم وجبنة',
  'ما هي عاصمة مصر؟',
  'فكرني أعمل إيه قبل الـmeeting بتاع بكرة مع الـmanager',
];

const arms = {
  private: () => new Assistant({ cfg, baseDir: tmp, brain: noBrain, gate: new Gate(cfg, base), learned: noBrain }),
  qwen: () => new Assistant({ cfg: { ...cfg, ollama: { ...cfg.ollama, arabicModel: null } }, baseDir: tmp, brain: noBrain, gate: new Gate(cfg, base), learned: noBrain }),
  cloud: () => new Assistant({ cfg, baseDir: tmp, brain: noBrain, gate: new Gate(cfg, base), learned: noBrain }),
};

const out = { label, at: new Date().toISOString(), rows: [] };
for (const arm of armList.split(',')) {
  const a = arms[arm]();
  for (const q of QUESTIONS) {
    const t0 = Date.now();
    let r;
    try { r = await a.handle([{ role: 'user', content: q }], null, { mode: arm === 'cloud' ? 'cloud' : 'private' }); }
    catch (err) { r = { reply: `ERROR ${err.message}` }; }
    const reply = String(r.reply ?? '');
    out.rows.push({ arm, q, route: r.route, by: r.by, model: r.model, ms: Date.now() - t0, reply, score: score(reply) });
    process.stdout.write('.');
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(path.join(base, 'data', 'model-eval'), { recursive: true });
const file = path.join(base, 'data', 'model-eval', `mizaj-${label}.json`);
fs.writeFileSync(file, JSON.stringify(out, null, 2));

console.log(`\n${label}: saved ${file}`);
for (const arm of new Set(out.rows.map(r => r.arm))) {
  const rows = out.rows.filter(r => r.arm === arm);
  const sum = k => rows.reduce((s, r) => s + r.score[k], 0);
  console.log(`${arm.padEnd(8)} risk ${sum('risk')} | glued ال ${sum('glued_al')} | risky runs raw ${sum('risky_raw')} shown ${sum('risky_shown')} | ASCII ,? in Arabic ${sum('ascii_punct')} | avg ${Math.round(rows.reduce((s, r) => s + r.ms, 0) / rows.length)} ms`);
}
