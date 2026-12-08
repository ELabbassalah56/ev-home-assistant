// Small safety helpers for the web server. No network use here.

// A POST must come from our own page. A browser sends the Origin header with every cross-site POST, so
// another web site open in the same browser can not chat, approve a card, or change the mode.
// Apps without a browser (curl, tests) send no Origin and are allowed: the server listens on this computer only.
export function sameOrigin(headers = {}) {
  const origin = headers.origin;
  if (!origin) return true;
  return origin === `http://${headers.host}`;
}
