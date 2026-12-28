/* Builds one personalised email. It knows nothing about a provider: a Gmail sender turns the result into
   its own format later. Uses the same rendering as the preview and Mergo, so all three show the same text. */
import { renderText, renderHtml } from '../../src/domain/personalise.js';
import { sanitizeHtml, htmlToText } from '../../src/domain/sanitize.js';

const oneLine = v => String(v).replace(/[\r\n\0]+/g, ' ').trim();   // a value must never add a mail header

/**
 * content: { subject, bodyHtml, fallbacks }. key: our own id for this message, used to recognise it later.
 * unsubscribeUrl: added as one-click headers once a public address exists (not in Phase 1).
 * Returns { key, from, to, subject, html, text, headers }. Throws if a variable was not replaced.
 */
export function buildEmail({ content, recipient, to, from, key, unsubscribeUrl = null }) {
  const s = renderText(content.subject, recipient, content.fallbacks);
  const b = renderHtml(sanitizeHtml(content.bodyHtml), recipient, content.fallbacks);
  if (s.unsupported.length || b.unsupported.length) throw new Error(`Unsupported variable: ${[...s.unsupported, ...b.unsupported].join(', ')}`);
  return {
    key, from: oneLine(from), to: oneLine(to), subject: oneLine(s.text), html: b.html, text: htmlToText(b.html),
    headers: unsubscribeUrl ? { 'List-Unsubscribe': `<${oneLine(unsubscribeUrl)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {},
  };
}
