import { Cell, xlsxBlob } from './xlsx';

export type Format = 'xlsx' | 'pdf' | 'csv';
/** The format the person just chose in an Export menu. */
let chosen: Format = 'xlsx';
export const chooseFormat = (f: Format) => { chosen = f; };
let owner = 'AMINI';
/** Printed at the top of every file, so people know whose list it is. */
export const setOwner = (name?: string) => { owner = name || 'AMINI'; };

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const titleCase = (s: string) => { const t = s.replace(/[-_]+/g, ' ').trim(); return t ? t[0].toUpperCase() + t.slice(1) : 'List'; };
export function save(blob: Blob, file: string) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = file; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const csvCell = (v: Cell) => {
  let s = String(v ?? '');
  if (typeof v !== 'number' && (/^[=@\t\r]/.test(s) || /^[+-](?![\d\s]+$)/.test(s))) s = `'${s}`; // stop spreadsheets running text as a formula
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** Cell shades shared by the roster's Excel and PDF files. The numbers match the styles in xlsx.ts. */
const SHADE: Record<number, [number, number, number]> = { 3: [219, 234, 254], 4: [182, 198, 218], 5: [254, 243, 199], 6: [226, 232, 240], 7: [254, 202, 202] };
interface More { title?: string; notes?: string[]; fills?: (row: number, col: number) => number | undefined; small?: boolean }

export async function exportList(name: string, headers: string[], rows: Cell[][], more: More = {}, format: Format = chosen) {
  const title = more.title || titleCase(name), file = `${name}-${today()}`;
  if (format === 'csv') return save(new Blob(['﻿' + [headers, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), `${file}.csv`);
  if (format === 'xlsx') return save(xlsxBlob({ name: titleCase(name), title: `${owner}: ${title}`, headers, rows: more.notes?.length ? [...rows, [], ...more.notes.map(n => [n])] : rows, fills: more.fills }), `${file}.xlsx`);
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const wide = headers.length > 6, doc = new jsPDF({ orientation: wide ? 'landscape' : 'portrait', unit: 'mm', format: headers.length > 24 ? 'a3' : 'a4' });
  doc.setProperties({ title: `${owner}: ${title}` });
  doc.setFont('helvetica', 'bold').setFontSize(14).text(title, 12, 14);
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(71, 85, 105).text(`${owner}. ${rows.length} rows. Made ${new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`, 12, 19.5);
  const numeric = headers.map((_, c) => rows.length > 0 && rows.every(r => r[c] === null || r[c] === undefined || r[c] === '' || typeof r[c] === 'number') && rows.some(r => typeof r[c] === 'number'));
  const size = headers.length > 20 ? 6.5 : headers.length > 10 ? 7.5 : 8.5;
  autoTable(doc, {
    startY: 24, margin: { left: 12, right: 12, bottom: 14 }, head: [headers], body: rows.map(r => headers.map((_, c) => (typeof r[c] === 'number' ? (r[c] as number).toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(r[c] ?? '')))),
    styles: { fontSize: size, cellPadding: headers.length > 20 ? 0.9 : 1.5, overflow: 'linebreak', lineColor: [203, 213, 225], lineWidth: 0.1 }, headStyles: { fillColor: [11, 79, 130], textColor: 255 },
    didParseCell: d => { if (numeric[d.column.index]) d.cell.styles.halign = 'right'; const f = d.section === 'body' ? more.fills?.(d.row.index, d.column.index) : undefined; if (f && SHADE[f]) { d.cell.styles.fillColor = SHADE[f]; d.cell.styles.halign = 'center'; } },
  });
  let y = (doc as any).lastAutoTable.finalY + 6;
  for (const n of more.notes || []) { if (y > doc.internal.pageSize.getHeight() - 14) { doc.addPage(); y = 16; } doc.setFontSize(8.5).setTextColor(51, 65, 85).text(n, 12, y); y += 4.5; }
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFontSize(8).setTextColor(100, 116, 139).text(`Page ${i} of ${pages}`, doc.internal.pageSize.getWidth() - 12, doc.internal.pageSize.getHeight() - 7, { align: 'right' }); }
  doc.save(`${file}.pdf`);
}
