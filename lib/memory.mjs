// Long-term memory: short facts about the owner and the family, kept in ONE local file (data/memory.json).
// The assistant reads these facts on every turn.
// Private mode: all facts are used (nothing leaves this computer).
// Cloud mode: ONLY facts that the owner marked "Cloud OK" are sent with the question. All other facts stay here.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const MAX_FACTS = 200;
const MAX_LEN = 300;

export class Memory {
  constructor(file) {
    this.file = file;
    this.facts = null;   // [{ id, text, cloud, added }]
  }

  async load() {
    if (this.facts) return this.facts;
    try {
      const data = JSON.parse(await fs.readFile(this.file, 'utf8'));
      this.facts = Array.isArray(data.facts) ? data.facts : [];
    } catch {
      this.facts = [];
    }
    return this.facts;
  }

  async save() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    // Write a new file, then rename: a crash never leaves a half-written memory file.
    const tmp = `${this.file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ facts: this.facts }, null, 2), 'utf8');
    await fs.rename(tmp, this.file);
  }

  async list() { return [...(await this.load())]; }

  async add(text, cloud = false) {
    await this.load();
    text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);
    if (!text) throw new Error('The fact is empty.');
    const same = this.facts.find(f => f.text.toLowerCase() === text.toLowerCase());
    if (same) return same;
    if (this.facts.length >= MAX_FACTS) throw new Error(`Memory is full (${MAX_FACTS} facts). Delete some first.`);
    const fact = { id: crypto.randomUUID().slice(0, 8), text, cloud: Boolean(cloud), added: new Date().toISOString() };
    this.facts.push(fact);
    await this.save();
    return fact;
  }

  async update(id, changes = {}) {
    await this.load();
    const f = this.facts.find(x => x.id === id);
    if (!f) throw new Error('No fact with this id.');
    if ('cloud' in changes) f.cloud = Boolean(changes.cloud);
    if ('text' in changes) {
      const t = String(changes.text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);
      if (t) f.text = t;
    }
    await this.save();
    return f;
  }

  async remove(id) {
    await this.load();
    const n = this.facts.length;
    this.facts = this.facts.filter(x => x.id !== id);
    if (this.facts.length !== n) await this.save();
    return this.facts.length !== n;
  }

  // The text block for the system prompt. cloud = true: only facts marked "Cloud OK".
  // maxChars: the small local model has a short context (4096 tokens), so it gets the newest facts that fit.
  async promptBlock(cloud, maxChars = cloud ? 6000 : 1500) {
    const all = (await this.load()).filter(f => !cloud || f.cloud);
    const facts = [];
    let used = 0;
    for (const f of [...all].reverse()) {
      if (used + f.text.length + 3 > maxChars) break;
      used += f.text.length + 3;
      facts.unshift(f);
    }
    // The rule is always there, so the model never claims that it saved a fact by itself.
    if (!facts.length) return MEMORY_RULE;
    return `\n\nWHAT YOU KNOW ABOUT THE FAMILY (facts the owner asked you to remember; use them when they help, do not list them without a reason, and do not say "according to my memory"):\n${facts.map(f => `- ${f.text}`).join('\n')}`
      + MEMORY_RULE;
  }
}

// A fact is saved only when the user starts with "Remember that ..." and approves the card.
const MEMORY_RULE = `\n\nYou cannot save or delete facts by yourself. If the user wants you to remember or forget something, tell them to say "Remember that ..." (or "افتكر إن ...") or "Forget ...": they then get an approval card. Never say you saved something.`;
