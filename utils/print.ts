export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const STYLE = `@page{size:A4;margin:16mm}body{font:11pt/1.45 Arial,Helvetica,sans-serif;color:#0f172a;margin:0}h1{font-size:22pt;margin:0}h2{font-size:12pt;margin:0 0 4px}p{margin:0 0 2px}
table{width:100%;border-collapse:collapse;margin-top:14px}th{text-align:left;border-bottom:1.5pt solid #075985;padding:6px 4px}td{border-bottom:.5pt solid #cbd5e1;padding:6px 4px;vertical-align:top}tr{break-inside:avoid}
.n{text-align:right;white-space:nowrap}.row{display:flex;justify-content:space-between;gap:24px;margin-bottom:18px}.sum{margin-left:auto;width:60%}.big td{font-weight:bold;font-size:13pt;border-bottom:0}.page{break-after:page}.page:last-child{break-after:auto}.pre{white-space:pre-wrap}.quiet{color:#475569}`;

/** Prints a document of its own, so the menu and buttons never end up on paper. The browser can also save it as a PDF. */
export function printPage(title: string, body: string) {
  document.getElementById('amini-print')?.remove();
  const f = document.createElement('iframe');
  f.id = 'amini-print'; f.title = title; f.setAttribute('aria-hidden', 'true');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0';
  document.body.appendChild(f);
  const d = f.contentDocument!;
  d.open(); d.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`); d.close();
  const before = document.title;
  document.title = title; // the browser suggests this as the file name
  setTimeout(() => { f.contentWindow?.focus(); f.contentWindow?.print(); setTimeout(() => { document.title = before; }, 500); }, 100);
}
