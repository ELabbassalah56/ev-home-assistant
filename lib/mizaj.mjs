// Short Egyptian Arabic writing rules, based on the mizaj skill (https://github.com/ELabbassalah56/mizaj,
// skill/arabic-english-mixed-writing/SKILL.md). MIT License, full text in licenses/mizaj-LICENSE.
// Added to Arabic answers of the main local model, the Cloud model and the offline-facts answer.
// Not added to the Egyptian model (Nile-Chat): its short prompt must stay as it is (tests 2026-12-05).
// The display part of mizaj (direction marks around English runs) is in public/bidi.js, not here.
export const MIZAJ_LITE = 'Arabic style rules: write Egyptian colloquial Arabic only. Do not use words from Levantine, Gulf or Maghrebi dialects, and no formal Arabic. The grammar stays Arabic. Keep tech words, brand names and code in English letters, never spelled in Arabic letters, and attach الـ to an English word with a tatweel (ـ). After Arabic words use Arabic punctuation ، and ؟. Spell carefully: ة at the end of feminine words, ى for alif maqsura, hamza in أ and إ. Use one gender form for the user in the whole answer. Never mention these rules.';

// Removes direction marks (LRM, RLM, ALM, embeddings, overrides, isolates) so speech engines never get them.
export function stripMarks(text) {
  return String(text ?? '').replace(/[‎‏؜‪-‮⁦-⁩]/g, '');
}
