/* Personalisation with Mergo merge tags. Pure: no DOM.

   Mergo replaces {{Header}} with the value of that sheet column. Tags are case- and
   space-sensitive (help.mergo.app/article/24 and /51), so only these four exact tags are
   accepted. They are also the column headers of the Mergo export (Phase 4). */
import { escapeHtml, htmlToText } from './sanitize.js';

export const VARIABLES = [
  { tag: 'Name', field: 'name', required: true },
  { tag: 'Course', field: 'course', required: true },
  { tag: 'Passing Year', field: 'passing_year', required: true },
  { tag: 'College', field: 'college', required: false },
];
const BY_TAG = new Map(VARIABLES.map(v => [v.tag, v]));
export const token = tag => `{{${tag}}}`;
const TAG_RX = /\{\{([^{}]*)\}\}/g;
const norm = s => s.toLowerCase().replace(/[\s_\-.]+/g, '');

/** The supported tag this probably meant (case, spaces, "PassingYear", "passing_year"), or null. */
export function suggestTag(raw) {
  const k = norm(raw);
  for (const v of VARIABLES) if (norm(v.tag) === k) return v.tag;
  if (['passingoutyear', 'year', 'batch'].includes(k)) return 'Passing Year';
  if (['firstname', 'fullname', 'candidate', 'candidatename'].includes(k)) return 'Name';
  return null;
}

/** All {{…}} in a text: supported tags used, and unsupported ones with a suggestion. */
export function findTags(text) {
  const used = new Set(), unsupported = [];
  for (const m of String(text ?? '').matchAll(TAG_RX)) {
    if (BY_TAG.has(m[1])) used.add(m[1]);
    else if (!unsupported.some(u => u.raw === m[0])) unsupported.push({ raw: m[0], suggestion: suggestTag(m[1]) });
  }
  return { used, unsupported };
}

/** Broken brace syntax that Mergo would send as literal text. */
export function syntaxProblems(text) {
  const s = String(text ?? '');
  const problems = [];
  const left = s.replace(TAG_RX, '');
  if (left.includes('{{') || left.includes('}}')) problems.push('A variable has unmatched braces, for example "{{Name}" or "Name}}"');
  const single = left.match(/(?<!\{)\{\s*(Name|Course|Passing Year|College)\s*\}(?!\})/i);
  if (single) problems.push(`"${single[0]}" uses single braces. Use ${token(suggestTag(single[1]) || single[1])}`);
  return problems;
}

/**
 * The value of one tag for one recipient.
 * fallbacks: { College: 'your college' } used when an optional value is empty.
 */
export function valueFor(recipient, tag, fallbacks = {}) {
  const v = BY_TAG.get(tag);
  const raw = String(recipient?.[v.field] ?? '').trim();
  if (raw) return { value: raw, missing: false, fallback: false };
  const fb = String(fallbacks?.[tag] ?? '').trim();
  return { value: fb, missing: true, fallback: !!fb };
}

function render(text, recipient, fallbacks, wrap) {
  const missing = new Set(), unsupported = new Set();
  const out = String(text ?? '').replace(TAG_RX, (m, inner) => {
    if (!BY_TAG.has(inner)) { unsupported.add(m); return wrap.bad(m); }
    const r = valueFor(recipient, inner, fallbacks);
    if (r.missing) missing.add(inner);
    return wrap.value(r, inner);
  });
  return { out, missing: [...missing], unsupported: [...unsupported] };
}

/** Personalised plain text (the subject). Unknown tags stay as typed, like Mergo would send them. */
export function renderText(text, recipient, fallbacks = {}) {
  const r = render(text, recipient, fallbacks, { bad: m => m, value: v => v.value });
  return { text: r.out, missing: r.missing, unsupported: r.unsupported };
}

/**
 * Personalised HTML body. Values are HTML-escaped, so Candidate data can never inject markup.
 * mark: true wraps values in <mark> for the preview (class v, fb for fallback, miss for empty, bad for unknown).
 */
export function renderHtml(html, recipient, fallbacks = {}, { mark = false } = {}) {
  const r = render(html, recipient, fallbacks, {
    bad: m => (mark ? `<mark class="bad">${escapeHtml(m)}</mark>` : escapeHtml(m)),
    value: (v, tag) => {
      const e = escapeHtml(v.value);
      if (!mark) return e;
      if (v.missing && !v.fallback) return `<mark class="miss" title="${escapeHtml(tag)} is empty">${escapeHtml(token(tag))}</mark>`;
      return `<mark class="${v.fallback ? 'fb' : 'v'}" title="${escapeHtml(token(tag))}">${e}</mark>`;
    },
  });
  return { html: r.out, missing: r.missing, unsupported: r.unsupported };
}

/**
 * Tag usage across subject and body.
 * split: tags visible in the text but broken up by formatting in the HTML ({{<b>Name</b>}}),
 * which Mergo cannot merge.
 */
export function analyseContent({ subject = '', bodyHtml = '' }) {
  const bodyText = htmlToText(bodyHtml);
  const s = findTags(subject), b = findTags(bodyText);
  const used = new Set([...s.used, ...b.used]);
  const unsupported = [...s.unsupported];
  for (const u of b.unsupported) if (!unsupported.some(x => x.raw === u.raw)) unsupported.push(u);
  const split = [];
  for (const v of VARIABLES) {
    const t = token(v.tag);
    const inText = bodyText.split(t).length - 1, inHtml = String(bodyHtml).split(t).length - 1;
    if (inText > inHtml) split.push(v.tag);
  }
  const syntax = [...syntaxProblems(subject), ...syntaxProblems(bodyText)];
  return { used, unsupported, split, syntax: [...new Set(syntax)], bodyText };
}

/** Puts plain spaces back inside {{…}} where editors write &nbsp;, so "{{Passing&nbsp;Year}}" still matches. */
export const normaliseTags = html => String(html ?? '').replace(TAG_RX, (m, inner) => `{{${inner.replace(/&nbsp;| /g, ' ')}}}`);
