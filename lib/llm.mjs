// Local language model through Ollama. Nothing here leaves the local network.

export async function ollamaChat(cfg, messages, { timeoutMs = 180000 } = {}) {
  const body = {
    model: cfg.model,
    messages,
    stream: false,
    think: false,
    keep_alive: cfg.keepAlive ?? '10m',   // keep the model in GPU memory for 10 min after use (Cloud mode unloads it: see server.mjs noteMode)
    options: { temperature: 0.3, num_ctx: 4096, num_predict: 400, repeat_penalty: 1.15, ...(cfg.numGpu === 0 ? { num_gpu: 0 } : {}) },
  };
  let r = await post(cfg.url, body, timeoutMs);
  if (!r.ok) {
    const err = await r.text();
    if (/think/i.test(err)) {           // older Ollama or a model with no "think" option
      delete body.think;
      r = await post(cfg.url, body, timeoutMs);
    } else {
      throw new Error(`Ollama error ${r.status}: ${err.slice(0, 200)}`);
    }
  }
  if (!r.ok) throw new Error(`Ollama error ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return (j.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

// Streams the answer. onDelta(text) gets each new piece. Returns the full answer.
export async function ollamaChatStream(cfg, messages, onDelta, { timeoutMs = 180000 } = {}) {
  const body = {
    model: cfg.model, messages, stream: true, think: false, keep_alive: cfg.keepAlive ?? '10m',
    options: { temperature: 0.3, num_ctx: 4096, num_predict: 400, repeat_penalty: 1.15, ...(cfg.numGpu === 0 ? { num_gpu: 0 } : {}) },
  };
  // No first word after firstWordMs (default 60 s; loading a model takes about 5 to 15 s): stop and say so,
  // so the page does not wait 3 minutes.
  const first = new AbortController();
  const firstWordMs = cfg.firstWordSeconds ? cfg.firstWordSeconds * 1000 : 60000;
  const timer = setTimeout(() => first.abort(new Error(`no answer from the local model after ${firstWordMs / 1000} s`)), firstWordMs);
  let r;
  try {
    r = await post(cfg.url, body, timeoutMs, first.signal);
  } catch (err) { clearTimeout(timer); throw first.signal.aborted ? first.signal.reason : err; }
  if (!r.ok) { clearTimeout(timer); throw new Error(`Ollama error ${r.status}: ${(await r.text()).slice(0, 200)}`); }
  const decoder = new TextDecoder();
  let buf = '', full = '', inThink = false;
  try {
  for await (const chunk of r.body) {
    clearTimeout(timer);
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const j = JSON.parse(line);
      let piece = j.message?.content || '';
      // Drop any <think>...</think> block, also when it is split over pieces.
      if (piece.includes('<think>')) { inThink = true; piece = piece.split('<think>')[0]; }
      if (inThink) {
        if (!piece.includes('</think>') && !(j.message?.content || '').includes('</think>')) continue;
        piece = (j.message?.content || '').split('</think>').pop();
        inThink = false;
      }
      if (piece) { full += piece; onDelta(piece); }
    }
  }
  } catch (err) { throw first.signal.aborted ? first.signal.reason : err; }
  finally { clearTimeout(timer); }
  return full.trim();
}

function post(url, body, timeoutMs, extraSignal = null) {
  const t = AbortSignal.timeout(timeoutMs);
  return fetch(`${url}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: extraSignal ? AbortSignal.any([t, extraSignal]) : t,
  });
}

export async function ollamaStatus(cfg) {
  try {
    const r = await fetch(`${cfg.url}/api/tags`, { signal: AbortSignal.timeout(2000) });
    const j = await r.json();
    const names = (j.models || []).map(m => m.name);
    const has = names.some(n => n === cfg.model || n.startsWith(cfg.model + ':') || cfg.model === n.replace(/:latest$/, ''));
    const out = { running: true, model: cfg.model, modelReady: has };
    if (cfg.arabicModel) { out.arabicModel = cfg.arabicModel; out.arabicModelReady = names.includes(cfg.arabicModel); }
    return out;
  } catch {
    return { running: false, model: cfg.model, modelReady: false };
  }
}
