// Minimal multipart/form-data parser. Returns { fields: {name: string}, files: {name: {filename, type, data}} }.
export function parseMultipart(body, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  if (!m) throw new Error('missing multipart boundary');
  const delim = Buffer.from('--' + (m[1] || m[2]).trim());
  const fields = {}, files = {};
  let pos = body.indexOf(delim);
  while (pos >= 0) {
    pos += delim.length;
    if (body.toString('latin1', pos, pos + 2) === '--') break; // closing boundary
    const next = body.indexOf(delim, pos);
    if (next < 0) break;
    const part = body.subarray(pos + 2, next - 2); // skip CRLF after the boundary and CRLF before the next one
    const split = part.indexOf('\r\n\r\n');
    if (split >= 0) {
      const head = part.subarray(0, split).toString('utf8');
      const data = part.subarray(split + 4);
      const name = /name="([^"]*)"/i.exec(head)?.[1];
      const filename = /filename="([^"]*)"/i.exec(head)?.[1];
      const type = /content-type:\s*([^\r\n]+)/i.exec(head)?.[1]?.trim();
      if (name && filename !== undefined) files[name] = { filename, type, data };
      else if (name) fields[name] = data.toString('utf8');
    }
    pos = next;
  }
  return { fields, files };
}
