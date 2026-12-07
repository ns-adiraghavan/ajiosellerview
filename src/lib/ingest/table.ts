// File -> header + rows of trimmed strings. Mirrors scripts/common.py read_table / rows_from_matrix.
import * as XLSX from "xlsx";

export type Row = Record<string, string>;
export interface Table { headers: string[]; rows: Row[] }

export function cell(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") return Number.isInteger(v) ? v.toFixed(0) : String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 19).replace("T", " ");
  return String(v).trim();
}

/** RFC 4180 CSV parser (quoted fields, doubled quotes, CR/LF). */
export function parseCsv(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const out: string[][] = [];
  let row: string[] = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(f); f = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(f); out.push(row); row = []; f = ""; }
    else f += ch;
  }
  if (f !== "" || row.length) { row.push(f); out.push(row); }
  return out;
}

export function toCsv(headers: string[], rows: Row[]): string {
  const esc = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [headers.map(esc).join(","), ...rows.map((r) => headers.map((h) => esc(r[h] ?? "")).join(","))].join("\r\n") + "\r\n";
}

export function fromMatrix(data: unknown[][]): Table {
  const rowsIn = data.filter((r) => r.some((c) => cell(c)));
  if (!rowsIn.length) return { headers: [], rows: [] };
  const seen = new Map<string, number>();
  const headers = rowsIn[0].map((h, i) => {
    let name = cell(h) || `Column ${i + 1}`;
    const n = seen.get(name);
    if (n) { seen.set(name, n + 1); name = `${name} (${n + 1})`; } else seen.set(name, 1);
    return name;
  });
  const rows = rowsIn.slice(1).map((r) => Object.fromEntries(headers.map((h, i) => [h, i < r.length ? cell(r[i]) : ""])));
  return { headers, rows };
}

export async function readTable(file: File): Promise<Table> {
  if (/\.(xlsx|xlsm|xls)$/i.test(file.name)) {
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
    for (const name of wb.SheetNames) {
      const m = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true, defval: "" });
      const t = fromMatrix(m);
      if (t.headers.length) return t;
    }
    return { headers: [], rows: [] };
  }
  return fromMatrix(parseCsv(await file.text()));
}
