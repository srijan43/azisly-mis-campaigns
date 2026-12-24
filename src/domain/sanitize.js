/* HTML sanitiser for the email body. Pure string code: no DOM, so it runs the same in the
   browser and in Node tests.

   Safe by construction: the output is REBUILT from scratch. It contains only the allowed tags
   below, the only attribute is a checked href on <a>, and all text is escaped. Anything else,
   including event handlers, styles, scripts and unknown tags, never reaches the output.
   Tags whose content is dangerous or meaningless in an email (script, style, iframe, svg…)
   are removed together with their content. */

const ALLOWED = new Set(['p', 'br', 'b', 'strong', 'i', 'em', 'u', 'ul', 'ol', 'li', 'a']);
const AS_PARAGRAPH = new Set(['div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'section', 'article', 'header', 'footer']);
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'textarea',
  'select', 'title', 'head', 'svg', 'math', 'xmp', 'noembed', 'noframes', 'frameset', 'frame', 'applet', 'plaintext', 'canvas', 'audio', 'video']);
const VOID = new Set(['br']);
const ENTITY = /&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});/i;
const SAFE_URL = /^(https?:\/\/|mailto:)/i;

export const escapeHtml = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Text from the source: keep valid entities as they are, escape everything that could start markup.
const escapeText = s => s.replace(/&(?!(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', colon: ':', tab: '\t', newline: '\n', sol: '/', period: '.', lpar: '(', rpar: ')', num: '#', quest: '?', equals: '=' };
export function decodeEntities(s) {
  return String(s ?? '').replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});?/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }
    const v = NAMED[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

/** A link target that is safe to keep, or null. Only http(s) and mailto. */
export function safeHref(raw) {
  const v = decodeEntities(raw).replace(/[\u0000- \u007f-\u009f]/g, '');
  return SAFE_URL.test(v) && !/[<>"'`]/.test(v) ? v : null;
}

// Finds the '>' that ends a tag starting at i, skipping quoted attribute values. -1 if none.
function tagEnd(html, i) {
  let q = null;
  for (; i < html.length; i++) {
    const ch = html[i];
    if (q) { if (ch === q) q = null; }
    else if (ch === '"' || ch === "'") q = ch;
    else if (ch === '>') return i;
  }
  return -1;
}

function attrsOf(s) {
  const out = {};
  const rx = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = rx.exec(s))) {
    const k = m[1].toLowerCase();
    if (!(k in out)) out[k] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return out;
}

/** Returns safe HTML that keeps only basic email formatting. */
export function sanitizeHtml(input) {
  const html = String(input ?? '');
  const out = [], stack = [];
  const open = t => { stack.push(t); };
  const closeTo = t => {                     // close everything down to and including t
    const k = stack.lastIndexOf(t);
    if (k < 0) return;
    while (stack.length > k) out.push(`</${stack.pop()}>`);
  };
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { out.push(escapeText(html.slice(i))); break; }
    if (lt > i) out.push(escapeText(html.slice(i, lt)));
    i = lt;
    const rest = html.slice(i, i + 4);
    if (rest.startsWith('<!--')) {                                       // comment
      const e = html.indexOf('-->', i + 4);
      i = e < 0 ? html.length : e + 3;
      continue;
    }
    if (rest[1] === '!' || rest[1] === '?') {                             // doctype, CDATA, processing instruction
      const e = html.indexOf('>', i);
      i = e < 0 ? html.length : e + 1;
      continue;
    }
    if (rest[1] === '/') {                                                // end tag
      const m = /^<\/([a-zA-Z][a-zA-Z0-9-]*)/.exec(html.slice(i, i + 40));
      const e = html.indexOf('>', i);
      i = e < 0 ? html.length : e + 1;
      if (!m) continue;
      let t = m[1].toLowerCase();
      if (AS_PARAGRAPH.has(t)) t = 'p';
      if (ALLOWED.has(t) && !VOID.has(t)) closeTo(t);
      continue;
    }
    const m = /^<([a-zA-Z][a-zA-Z0-9-]*)/.exec(html.slice(i, i + 40));
    if (!m) { out.push('&lt;'); i += 1; continue; }                     // a lone "<"
    const e = tagEnd(html, i + 1 + m[1].length);
    if (e < 0) break;                                                     // unfinished tag at the end: drop it
    const name = m[1].toLowerCase();
    const attrText = html.slice(i + 1 + m[1].length, e);
    i = e + 1;
    if (DROP_WITH_CONTENT.has(name)) {                                    // skip to the matching end tag
      const close = new RegExp(`</${name}(?=[\\s/>])`, 'ig');
      close.lastIndex = i;
      const c = close.exec(html);
      if (!c) { i = html.length; break; }
      const ce = html.indexOf('>', c.index);
      i = ce < 0 ? html.length : ce + 1;
      continue;
    }
    let t = AS_PARAGRAPH.has(name) ? 'p' : name;
    if (!ALLOWED.has(t)) continue;                                        // unknown tag: drop it, keep its text
    if (t === 'p' && stack.includes('p')) { out.push('<br>'); continue; } // no paragraph inside a paragraph
    if (t === 'li' && !stack.includes('ul') && !stack.includes('ol')) { out.push('<br>'); continue; }
    if (VOID.has(t)) { out.push('<br>'); continue; }
    if (t === 'a') {
      if (stack.includes('a')) continue;                                  // no nested links
      const href = safeHref(attrsOf(attrText).href);
      out.push(href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">` : '<a>');
    } else out.push(`<${t}>`);
    open(t);
  }
  while (stack.length) out.push(`</${stack.pop()}>`);
  return out.join('');
}

/** Plain text of sanitised HTML: line breaks for paragraphs, list items and <br>; entities decoded. */
export function htmlToText(html) {
  return decodeEntities(String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|ul|ol)>/gi, '\n')
    .replace(/<[^>]*>/g, ''))
    .replace(/ /g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export { ENTITY };
