// What chat history goes to the server with a question (used by app.js; tested in tests/unit/history.test.mjs).
// Private mode: the whole chat (it stays on this computer).
// Cloud mode: ONLY turns that were asked and answered in Cloud mode. Never a Private turn (also not from this
// visit), never a message that looked personal, never an answer written from your brain notes.
function chatHistoryFor(history, mode, max = 30) {
  return history
    .filter(m => mode !== 'cloud' || (m.mode === 'cloud' && !m.personal && m.route !== 'brain'))
    .slice(-max)
    // Answers also say where they came from, and whether they were unchecked ("facts can be wrong"): the server
    // does not show an unchecked news or facts answer to the model again, and sends only a web-search answer
    // out as "already heard".
    .map(m => m.role !== 'assistant' ? { role: m.role, content: m.content }
      : { role: m.role, content: m.content, ...(m.route ? { route: m.route } : {}), ...(m.caution || m.unsure ? { unverified: true } : {}) });
}
