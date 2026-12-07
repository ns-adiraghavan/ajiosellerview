// Additive merge with backfill / conflict detection. Mirrors scripts/common.py merge() and norm_phone().
import type { Row } from "./table";

export function normPhone(raw: string | null | undefined): string | null {
  const d = String(raw ?? "").replace(/\D/g, "");
  return d.length < 10 ? null : d.slice(-10);
}
export const hasStray = (raw: string) => /[^\d+\s\-()]/.test(raw);

export interface Cell { key: string; field: string; old: string; new: string }
export interface MergeReport { new: string[]; backfill: Cell[]; conflict: Cell[]; unchanged: number; rows: { backfill: number; conflict: number } }

export function merge(stored: Record<string, Row>, incoming: Record<string, Row>, ci: Set<string> = new Set()): MergeReport {
  const rep: MergeReport = { new: [], backfill: [], conflict: [], unchanged: 0, rows: { backfill: 0, conflict: 0 } };
  for (const [k, row] of Object.entries(incoming)) {
    const cur = stored[k];
    if (!cur) { rep.new.push(k); continue; }
    let kind: "backfill" | "conflict" | null = null;
    for (const [f, v] of Object.entries(row)) {
      if (f.startsWith("_")) continue;
      const b = (v ?? "").trim();
      if (!b) continue;
      const a = (cur[f] ?? "").trim();
      if (!a) { rep.backfill.push({ key: k, field: f, old: a, new: b }); kind = kind ?? "backfill"; }
      else if (ci.has(f) ? a.toLowerCase() !== b.toLowerCase() : a !== b) { rep.conflict.push({ key: k, field: f, old: a, new: b }); kind = "conflict"; }
    }
    if (kind) rep.rows[kind]++; else rep.unchanged++;
  }
  return rep;
}
