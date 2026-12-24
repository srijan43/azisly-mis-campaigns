/* Small DOM helpers shared by the views. */
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmtN = n => Number(n).toLocaleString('en-IN');
export const plural = (n, one, many) => `${fmtN(n)} ${n === 1 ? one : (many || one + 's')}`;

let toastTimer;
export function toast(msg, kind = '') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast ' + kind;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}

/** A confirm dialog that returns a Promise<boolean>. Uses the #askDlg element in index.html. */
export function ask(title, text, okLabel = 'OK', { danger = false } = {}) {
  const dlg = $('#askDlg');
  $('#askTitle').textContent = title;
  $('#askText').textContent = text;
  const yes = $('#askYes'), no = $('#askNo');
  yes.textContent = okLabel;
  yes.className = `btn ${danger ? 'red' : 'primary'}`;
  return new Promise(resolve => {
    const done = v => { yes.onclick = no.onclick = dlg.oncancel = null; if (dlg.open) dlg.close(); resolve(v); };
    yes.onclick = () => done(true);
    no.onclick = () => done(false);
    dlg.oncancel = e => { e.preventDefault(); done(false); };
    dlg.showModal();
    yes.focus();
  });
}

export const fmtTime = iso => {
  if (!iso) return '–';
  const d = new Date(iso);
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};
