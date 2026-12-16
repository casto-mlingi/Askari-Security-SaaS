/** A small writer for real Excel files: one sheet, bold frozen headings, sized columns and true numbers. */
export type Cell = string | number | null | undefined;
export interface Sheet { name: string; title?: string; headers: string[]; rows: Cell[][]; fills?: (row: number, col: number) => number | undefined }

const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const xml = (s: unknown) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const letters = (n: number) => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

/** Packs the parts into a .zip without compression, which is all an Excel file needs. */
function zip(parts: Array<[string, string]>): Blob {
  const enc = new TextEncoder(), chunks: Uint8Array[] = [], central: Uint8Array[] = [];
  let at = 0;
  const head = (size: number, fill: (v: DataView) => void) => { const b = new Uint8Array(size); fill(new DataView(b.buffer)); return b; };
  for (const [name, text] of parts) {
    const n = enc.encode(name), d = enc.encode(text), c = crc(d);
    chunks.push(head(30, v => { v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x800, true); v.setUint16(12, 0x21, true); v.setUint32(14, c, true); v.setUint32(18, d.length, true); v.setUint32(22, d.length, true); v.setUint16(26, n.length, true); }), n, d);
    central.push(head(46, v => { v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint16(6, 20, true); v.setUint16(8, 0x800, true); v.setUint16(14, 0x21, true); v.setUint32(16, c, true); v.setUint32(20, d.length, true); v.setUint32(24, d.length, true); v.setUint16(28, n.length, true); v.setUint32(42, at, true); }), n);
    at += 30 + n.length + d.length;
  }
  const size = central.reduce((s, b) => s + b.length, 0);
  return new Blob([...chunks, ...central, head(22, v => { v.setUint32(0, 0x06054b50, true); v.setUint16(8, parts.length, true); v.setUint16(10, parts.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true); })] as BlobPart[], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// Cell looks: 0 plain, 1 heading, 2 title, 3 day, 4 night, 5 evening, 6 leave, 7 short, 8 bold
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.##"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="8"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${['FF0B4F82', 'FFDBEAFE', 'FFB6C6DA', 'FFFEF3C7', 'FFE2E8F0', 'FFFECACA'].map(c => `<fill><patternFill patternType="solid"><fgColor rgb="${c}"/></patternFill></fill>`).join('')}</fills>
<borders count="2"><border/><border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="10"><xf numFmtId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf fontId="2" applyFont="1"/>${[3, 4, 5, 6, 7].map(f => `<xf fillId="${f}" borderId="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>`).join('')}<xf fontId="3" borderId="1" applyFont="1" applyBorder="1"/><xf numFmtId="164" borderId="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf></cellXfs></styleSheet>`;

export function xlsxBlob({ name, title, headers, rows, fills }: Sheet): Blob {
  const top = title ? 2 : 0;
  const cell = (v: Cell, r: number, c: number, style: number) => { const ref = `${letters(c)}${r}`; return typeof v === 'number' && Number.isFinite(v) ? `<c r="${ref}" s="${style || 9}"><v>${v}</v></c>` : v === null || v === undefined || v === '' ? `<c r="${ref}" s="${style}"/>` : `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(String(v).slice(0, 32000))}</t></is></c>`; };
  const widths = headers.map((h, i) => Math.min(60, Math.max(h.length, ...rows.slice(0, 400).map(r => (typeof r[i] === 'number' ? Number(r[i]).toLocaleString('en-US').length : String(r[i] ?? '').split('\n')[0].length))) + 2));
  const last = letters(headers.length - 1), hr = top + 1;
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="${hr}" topLeftCell="B${hr + 1}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${title ? `<row r="1" ht="22" customHeight="1">${cell(title, 1, 0, 2)}</row>` : ''}<row r="${hr}">${headers.map((h, i) => cell(h, hr, i, 1)).join('')}</row>${rows.map((r, i) => `<row r="${hr + 1 + i}">${headers.map((_, c) => cell(r[c], hr + 1 + i, c, fills?.(i, c) || 0)).join('')}</row>`).join('')}</sheetData><autoFilter ref="A${hr}:${last}${hr + Math.max(rows.length, 1)}"/><pageSetup orientation="landscape" fitToHeight="0"/></worksheet>`;
  const tab = xml(name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'List'), O = 'http://schemas.openxmlformats.org';
  return zip([
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="${O}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${O}/package/2006/relationships"><Relationship Id="rId1" Type="${O}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${O}/spreadsheetml/2006/main" xmlns:r="${O}/officeDocument/2006/relationships"><sheets><sheet name="${tab}" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${tab.replace(/'/g, "''")}'!$A$${hr}:$${last}$${hr + Math.max(rows.length, 1)}</definedName></definedNames></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${O}/package/2006/relationships"><Relationship Id="rId1" Type="${O}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${O}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES], ['xl/worksheets/sheet1.xml', sheet],
  ]);
}
