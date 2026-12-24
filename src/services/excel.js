/* SheetJS helpers: read an uploaded workbook, build workbooks, download files.
   SheetJS comes from cdn.sheetjs.com (the npm copy is old and has known issues), as in the MIS. */
import * as XLSX from 'xlsx';
import { COLUMNS } from '../domain/mis-rules.js';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * Reads the first useful sheet of an .xlsx file. Prefers a sheet named "Template" or "Candidates"
 * (the MIS template and the MIS "Download filtered list" export).
 * Returns { aoa, startRow } or { error }.
 */
export function readWorkbook(buffer) {
  if (!buffer || !buffer.byteLength) return { error: 'This file is empty.' };
  let wb;
  try { wb = XLSX.read(buffer, { type: 'array' }); }
  catch { return { error: 'This file could not be opened as an Excel workbook.' }; }
  const names = wb.SheetNames;
  const pick = names.find(n => ['template', 'candidates'].includes(n.trim().toLowerCase()))
    || names.find(n => wb.Sheets[n]['!ref']) || names[0];
  const ws = pick && wb.Sheets[pick];
  if (!ws || !ws['!ref']) return { aoa: [], startRow: 0 };
  return {
    aoa: XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: true }),
    startRow: XLSX.utils.decode_range(ws['!ref']).s.r,
  };
}

/** An .xlsx file (ArrayBuffer) with one sheet built from rows given as arrays. */
export function workbookBuffer(aoa, sheet = 'Template') {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), sheet);
  return XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
}

/** The MIS candidate template: the 8 columns, with Phone formatted as text. */
export function templateBuffer() {
  const ws = XLSX.utils.aoa_to_sheet([COLUMNS]);
  ws['!cols'] = COLUMNS.map(c => ({ wch: c === 'Mail ID' ? 32 : c === 'Name' || c === 'College' ? 26 : 20 }));
  for (let r = 1; r <= 500; r++) ws[XLSX.utils.encode_cell({ r, c: 1 })] = { t: 's', v: '', z: '@' };
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 500, c: COLUMNS.length - 1 } });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Template');
  return XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
}

export function saveFile(filename, buffer, type = XLSX_TYPE) {
  const url = URL.createObjectURL(new Blob([buffer], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

/**
 * The Mergo recipient sheet. Every cell is written as TEXT (type "s"), so no value can become a
 * formula or be reformatted (dates, thousands separators). rows use the given headers as keys.
 */
export function mergoBuffer(rows, headers, sheet = 'Recipients') {
  const aoa = [headers, ...rows.map(r => headers.map(h => String(r[h] ?? '')))];
  const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: false });
  for (const addr of Object.keys(ws)) if (addr[0] !== '!') { ws[addr].t = 's'; ws[addr].v = String(ws[addr].v); delete ws[addr].f; }
  ws['!cols'] = headers.map(h => ({ wch: Math.min(45, Math.max(h.length + 2, ...rows.slice(0, 300).map(r => String(r[h] ?? '').length + 2))) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheet);
  return XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
}

/**
 * Reads a Mergo result sheet as DISPLAYED text (so "Merge date" stays exactly as shown in Sheets).
 * Picks the sheet whose header row has a "Merge status" column, else the first non-empty sheet.
 * Returns { aoa, startRow } or { error }.
 */
export function readResultWorkbook(buffer) {
  if (!buffer || !buffer.byteLength) return { error: 'This file is empty.' };
  let wb;
  try { wb = XLSX.read(buffer, { type: 'array', cellDates: false }); }
  catch { return { error: 'This file could not be opened as an Excel workbook.' }; }
  const sheets = wb.SheetNames.map(n => wb.Sheets[n]).filter(ws => ws && ws['!ref']);
  const toAoa = ws => XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: true });
  const pick = sheets.find(ws => toAoa(ws).slice(0, 5).some(r => r.some(v => String(v).trim().toLowerCase() === 'merge status'))) || sheets[0];
  if (!pick) return { aoa: [], startRow: 0 };
  return { aoa: toAoa(pick), startRow: XLSX.utils.decode_range(pick['!ref']).s.r };
}
