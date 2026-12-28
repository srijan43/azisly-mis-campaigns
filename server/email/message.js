/* Builds one personalised email, for any sender. Uses the same rendering as the preview and Mergo, so all
   three show the same text. An Unsubscribe link is always added at the end. */
import { renderText, renderHtml } from '../../src/domain/personalise.js';
import { sanitizeHtml, htmlToText, escapeHtml } from '../../src/domain/sanitize.js';

const oneLine = v => String(v).replace(/[\r\n\0]+/g, ' ').trim();   // a value must never add a mail header

/**
 * content: { subject, bodyHtml, fallbacks }. mailbox: the sending address. key: our own id for this message;
 * it is also the unsubscribe code. attachments: [{ name, data }]. Unsubscribing sends an email to the mailbox, where the server finds it.
 * Returns { key, from, to, subject, html, text, headers, attachments }. Throws if a variable was not replaced.
 */
export function buildEmail({ content, recipient, to, fromName, mailbox, key, attachments = [] }) {
  const s = renderText(content.subject, recipient, content.fallbacks);
  const b = renderHtml(sanitizeHtml(content.bodyHtml), recipient, content.fallbacks);
  if (s.unsupported.length || b.unsupported.length) throw new Error(`Unsupported variable: ${[...s.unsupported, ...b.unsupported].join(', ')}`);
  const link = `mailto:${oneLine(mailbox)}?subject=${encodeURIComponent(`unsubscribe ${key}`)}`;
  return {
    key, from: `${oneLine(fromName).replace(/[<>]/g, '')} <${oneLine(mailbox)}>`, to: oneLine(to), subject: oneLine(s.text),
    html: `${b.html}<p style="font-size:12px;color:#666"><a href="${escapeHtml(link)}">Unsubscribe</a></p>`,
    text: `${htmlToText(b.html)}\n\nTo unsubscribe, reply with "unsubscribe".`,
    headers: { 'List-Unsubscribe': `<${link}>` }, attachments,
  };
}
