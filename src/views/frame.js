/* The email preview frame, shared by the builder and campaign details. */

// The iframe is sandboxed (no scripts) and this CSP blocks every external load.
export const previewDoc = body => `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
  html,body{margin:0;background:#fff}
  body{padding:22px 26px 26px;font:15px/1.6 Arial,Helvetica,sans-serif;color:#202124;overflow-wrap:anywhere}
  p{margin:0 0 12px} ul,ol{margin:0 0 12px;padding-left:22px} li{margin:2px 0} a{color:#1a5fb4}
  mark{border-radius:3px;padding:0 2px;color:inherit}
  mark.v{background:#E3EEFB} mark.fb{background:#FFF1CC} mark.miss{background:#FDE2DE;color:#9B1C12}
  mark.bad{background:#C8372D;color:#fff}
  .empty{color:#8A97A6;font-style:italic}
</style></head><body>${body}</body></html>`;

/** Fits the frame to its content after each load, and again when the width changes (text re-wraps). */
export function autoFit(f, min = 260) {
  const fit = () => {
    try {
      const doc = f.contentDocument;
      if (!doc?.body) return;
      f.style.height = '0px';
      f.style.height = Math.max(min, doc.documentElement.scrollHeight) + 'px';
    } catch { /* not readable */ }
  };
  f.addEventListener('load', fit);
  let timer;
  window.addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(fit, 100); });
}
