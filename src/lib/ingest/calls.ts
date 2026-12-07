// Call report parse for the upload preview. Mirrors scripts/calls_build.py parse_rows() and the exclusion rules.
import SCHEMA from "../calls_schema.json";
import { normPhone } from "./merge";
import type { Row, Table } from "./table";

const F = SCHEMA.fields;
const KEY = SCHEMA.key;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const hkey = (h: string) => h.replace(/\s+/g, "").toLowerCase();
const KNOWN = new Map([KEY, ...Object.values(F), ...SCHEMA.optional].map((h) => [hkey(h), h]));
export const CALL_CI = new Set(SCHEMA.caseInsensitive);
export const CALL_PII = new Set(SCHEMA.piiColumns);

export const cleanId = (v: string) => (v ?? "").replace(/^[=\s"']+|[\s"']+$/g, "");
export function yearFromFilename(name: string): string | null {
  const m = /(\d{1,2})[-_ ]?([A-Za-z]{3})[-_ ]?(\d{4})/.exec(name);
  if (m && MONTHS.includes(m[2].toLowerCase())) return m[3];
  const y = /(20\d{2})/.exec(name);
  return y ? y[1] : null;
}
const flowYear = (flow: string) => /\b\d{2}-\d{2}-(\d{4})\b/.exec(flow ?? "")?.[1] ?? null;

export interface CallsParse {
  rows: Record<string, Row>; error: string | null; year: string | null; yearSource: "call flow" | "filename" | "entered" | null;
  rowsWithoutYear: number; duplicateIds: number; dateRange: [string, string] | null; missingOptional: string[];
}

export function parseCalls(t: Table, filename: string, yearHint: string | null): CallsParse {
  const canon = new Map(t.headers.map((h) => [h, KNOWN.get(hkey(h)) ?? h]));
  const present = new Set(canon.values());
  const missing = SCHEMA.required.filter((c) => !present.has(c));
  const empty: CallsParse = { rows: {}, error: null, year: null, yearSource: null, rowsWithoutYear: 0, duplicateIds: 0, dateRange: null, missingOptional: [] };
  if (missing.length) return { ...empty, error: `This does not look like a Tata Tele call report: missing column(s) ${missing.join(", ")}.` };
  const rows: Record<string, Row> = {};
  const years = new Map<string, number>();
  let dupes = 0;
  for (const r of t.rows) {
    const row: Row = {};
    for (const [h, v] of Object.entries(r)) row[canon.get(h) ?? h] = v;
    const k = cleanId(row[KEY] ?? "");
    if (!k) continue;
    row[KEY] = k;
    const y = flowYear(row[F.callFlow] ?? "");
    if (y) { years.set(y, (years.get(y) ?? 0) + 1); row._year = y; }
    if (rows[k]) dupes++;
    rows[k] = row;
  }
  let year: string | null = [...years.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  let src: CallsParse["yearSource"] = year ? "call flow" : null;
  if (!year) { year = yearFromFilename(filename); src = year ? "filename" : null; }
  if (!year && yearHint) { year = yearHint; src = "entered"; }
  let noYear = 0;
  const dates: string[] = [];
  for (const row of Object.values(rows)) {
    if (!row._year) { if (year) row._year = year; else noYear++; }
    const m = /^\s*(\d{1,2})[-/ ]([A-Za-z]{3})/.exec(row[F.date] ?? "");
    if (m && row._year && MONTHS.includes(m[2].toLowerCase())) dates.push(`${row._year}-${String(MONTHS.indexOf(m[2].toLowerCase()) + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`);
  }
  dates.sort();
  return { rows, error: null, year, yearSource: src, rowsWithoutYear: noYear, duplicateIds: dupes,
    dateRange: dates.length ? [dates[0], dates[dates.length - 1]] : null, missingOptional: Object.values(F).filter((c) => !present.has(c)) };
}

export function agentMobiles(rows: Iterable<Row>): Set<string> {
  const out = new Set<string>();
  for (const r of rows) for (const m of (r[F.agentName] ?? "").matchAll(/\(([+\d][\d\s-]{9,})\)/g)) { const p = normPhone(m[1]); if (p) out.add(p); }
  return out;
}

/** Why a call would be excluded from metrics (same order as calls_build.derive). */
export function exclusionOf(r: Row, exclude: Set<string>, mobiles: Set<string>): string | null {
  const note = (r[F.notes] ?? "").trim();
  if (note && new RegExp(SCHEMA.testNotePattern, "i").test(note)) return "test";
  const p = normPhone(r[F.client]);
  if (p && exclude.has(p)) return "excludeList";
  if (p && mobiles.has(p)) return "agentMobile";
  return null;
}
