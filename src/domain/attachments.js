/* Attachment rules shared by the page and the server. Pure: no DOM, no storage. */

/** total is for one email. The encoding adds a third, and Gmail refuses messages above 25 MB. */
export const ATTACH = { files: 5, total: 10 * 1024 * 1024, name: 100 };

const starts = (...bytes) => head => bytes.every((b, i) => head[i] === b);
const zip = starts(0x50, 0x4b, 0x03, 0x04), ole = starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
const office = head => zip(head) || ole(head);           // password-protected .docx and .xlsx files are stored the old way
const TYPES = {
  pdf: { mime: 'application/pdf', is: head => String.fromCharCode(...head.slice(0, HEAD_BYTES)).includes('%PDF-') },
  doc: { mime: 'application/msword', is: ole },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', is: office },
  xls: { mime: 'application/vnd.ms-excel', is: ole },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', is: office },
};
/** How much of a file checkFile needs. */
export const HEAD_BYTES = 1024;
export const ACCEPT = Object.keys(TYPES).map(x => `.${x}`).join(',');
const extension = name => (/\.([a-z0-9]+)$/i.exec(name)?.[1] || '').toLowerCase();
export const mimeOf = name => TYPES[extension(name)]?.mime || 'application/octet-stream';

/** A name that is safe in a mail header and on any computer. Hidden direction marks could disguise the ending. */
export function cleanName(raw) {
  const name = String(raw ?? '').normalize('NFC').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '')
    .toWellFormed().replace(/["<>:|?*;]/g, '_').replace(/\s+/g, ' ').trim();
  const dot = name.lastIndexOf('.'), ending = dot > 0 ? name.slice(dot).slice(0, 10) : '';
  return name.length <= ATTACH.name ? name : `${name.slice(0, ATTACH.name - ending.length).toWellFormed().trim()}${ending}`;
}

/** Why this file cannot be attached, or ''. head: its first HEAD_BYTES bytes; the content must match the ending. */
export function checkFile({ name, size, head }) {
  const t = Object.hasOwn(TYPES, extension(name)) ? TYPES[extension(name)] : null;
  if (!t) return `${name || 'This file'}: only PDF, Word (.doc, .docx) and Excel (.xls, .xlsx) files can be attached.`;
  if (!size) return `${name} is empty.`;
  if (size > ATTACH.total) return `${name} is ${fmtSize(size)}. All attachments together may be at most ${fmtSize(ATTACH.total)}.`;
  return t.is(head) ? '' : `${name} is not a real ${extension(name).toUpperCase()} file.`;
}

export const totalSize = files => files.reduce((n, f) => n + f.size, 0);
/** Why these files cannot go together in one email, or ''. */
export function checkList(files) {
  if (files.length > ATTACH.files) return `Attach at most ${ATTACH.files} files.`;
  if (totalSize(files) > ATTACH.total) return `The attachments are ${fmtSize(totalSize(files))} together. The limit is ${fmtSize(ATTACH.total)}.`;
  const names = files.map(f => f.name.toLowerCase());
  const twice = files.find((f, i) => names.indexOf(f.name.toLowerCase()) !== i);
  return twice ? `${twice.name} is already attached.` : '';
}

export const fmtSize = n => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`);
/** "Brochure.pdf (1.2 MB), Fees.xlsx (14 KB)" */
export const listText = files => files.map(f => `${f.name} (${fmtSize(f.size)})`).join(', ');
