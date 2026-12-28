/* Turns a built email into an internet message (MIME): plain text and HTML, UTF-8. */
import { randomBytes } from 'node:crypto';

const ascii = v => /^[\x20-\x7e]*$/.test(v);
/** RFC 2047: a header with other characters is split into encoded words of at most 75 characters. */
export function encodeHeader(v) {
  if (ascii(v) && v.length <= 900) return v;
  const words = [];
  let part = '';
  for (const ch of v) {
    if (Buffer.byteLength(part + ch) > 42) { words.push(part); part = ''; }
    part += ch;
  }
  words.push(part);
  return words.map(w => `=?UTF-8?B?${Buffer.from(w).toString('base64')}?=`).join('\r\n ');
}
const encodeFrom = v => {
  const m = /^(.*?)\s*<([^<>]+)>$/.exec(v);
  if (!m) return v;
  return `${ascii(m[1]) ? `"${m[1].replace(/["\\]/g, '')}"` : encodeHeader(m[1])} <${m[2]}>`;
};
const body = s => Buffer.from(s.replace(/\r?\n/g, '\r\n')).toString('base64').replace(/.{76}(?=.)/g, '$&\r\n');

export function toMime(email) {
  const boundary = `az-${randomBytes(18).toString('hex')}`;
  const headers = { From: encodeFrom(email.from), To: email.to, Subject: encodeHeader(email.subject), 'MIME-Version': '1.0', ...email.headers, 'X-Azisly-Message': email.key };
  for (const [k, v] of Object.entries(headers)) if (/[\r\n\0]/.test(v.replace(/\r\n /g, ''))) throw new Error(`Invalid ${k} header`);
  const part = (type, content) => `--${boundary}\r\nContent-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${body(content)}\r\n`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a">${email.html}</body></html>`;
  return `${Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\nContent-Type: multipart/alternative; boundary="${boundary}"\r\n\r\n${part('text/plain', email.text)}${part('text/html', html)}--${boundary}--\r\n`;
}
