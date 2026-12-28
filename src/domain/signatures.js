/* Admin signatures. Choosing one writes it into the email body, so the draft, the preview, Mergo and Direct Email
   all show the same text. Pure: no DOM. */
import { sanitizeHtml } from './sanitize.js';
import { normaliseTags } from './personalise.js';

export const SIG_LIMITS = { name: 60, text: 1000, count: 50 };
/** The first list of a new browser. It can be edited on the page. */
export const DEFAULT_SIGNATURES = [
  { id: 'eshna', name: 'Eshna', text: 'Best regards,\nEshna\nAzisly' },
  { id: 'srijan', name: 'Srijan', text: 'Best regards,\nSrijan Tiwari\nAzisly' },
];

// Quotes stay as they are: the browser writes them that way too, so the signature is still recognised after typing.
const escape = v => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Plain text to body HTML: a line stays a line, and an empty line starts a new paragraph. */
export function signatureHtml(text) {
  const blocks = String(text ?? '').replace(/\r\n?/g, '\n').trim().split(/\n\s*\n/).filter(Boolean);
  return normaliseTags(sanitizeHtml(blocks.map(b => `<p>${b.split('\n').map(l => escape(l.trim())).join('<br>')}</p>`).join('')));
}

/** Returns a clean signature, or throws with the reason. */
export function checkSignature({ id, name, text }, others = []) {
  const s = { id, name: String(name ?? '').replace(/\s+/g, ' ').trim(), text: String(text ?? '').replace(/\r\n?/g, '\n').trim() };
  if (!s.name || s.name.length > SIG_LIMITS.name) throw new Error(`Enter a name of at most ${SIG_LIMITS.name} characters.`);
  if (!s.text || s.text.length > SIG_LIMITS.text) throw new Error(`Enter a signature of at most ${SIG_LIMITS.text} characters.`);
  if (others.some(o => o.id !== id && o.name.toLowerCase() === s.name.toLowerCase())) throw new Error(`There is already a signature named ${s.name}.`);
  return s;
}

const SIGN_OFF = /<p>Best regards,<br>The Azisly (?:Careers )?Team<\/p>/;    // how the templates end
const NOTE = /<p><i>You are receiving this email because[\s\S]*$/;            // their last line stays last

/**
 * Puts html where the signature belongs: over the one chosen before, over the template's own sign-off, or at the
 * end. before: { html, replaced } from the last call. html '' takes the signature out and puts back what it replaced.
 */
export function placeSignature(body, html, before = null) {
  const at = before?.html ? body.lastIndexOf(before.html) : -1;
  if (at >= 0) return { body: body.slice(0, at) + (html || before.replaced) + body.slice(at + before.html.length), replaced: before.replaced };
  if (!html) return { body, replaced: '' };
  const own = SIGN_OFF.exec(body), replaced = own?.[0] ?? '', to = own?.index ?? NOTE.exec(body)?.index ?? body.length;
  return { body: body.slice(0, to) + html + body.slice(to + replaced.length), replaced };
}
