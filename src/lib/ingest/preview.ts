// Upload preview: what a commit would do to the stored data. Pure functions (tested in scripts/test_metrics.ts).
import { CALL_CI, agentMobiles, exclusionOf, parseCalls, type CallsParse } from "./calls";
import { keySellers } from "./sellers";
import { merge, normPhone, type Cell, type MergeReport } from "./merge";
import { toCsv, type Row, type Table } from "./table";
import type { SellerMapping } from "../../data/types";

export interface Counts { new: number; backfill: number; conflict: number; unchanged: number; excluded: number; backfillCells: number; conflictCells: number }
export interface Preview {
  counts: Counts;
  /** Merge over every row (excluded ones too): the cells a commit would touch. */
  report: MergeReport;
  excludedBy: Record<string, number>;
  incoming: number;
}

function countsOf(stored: Record<string, Row>, incoming: Record<string, Row>, excluded: Set<string>, ci: Set<string>): Preview {
  const keep: Record<string, Row> = {};
  for (const [k, r] of Object.entries(incoming)) if (!excluded.has(k)) keep[k] = r;
  const part = merge(stored, keep, ci);
  const report = merge(stored, incoming, ci);
  return {
    counts: { new: part.new.length, backfill: part.rows.backfill, conflict: part.rows.conflict, unchanged: part.unchanged, excluded: excluded.size,
      backfillCells: report.backfill.length, conflictCells: report.conflict.length },
    report, excludedBy: {}, incoming: Object.keys(incoming).length,
  };
}

export function previewCalls(t: Table, filename: string, yearHint: string | null, stored: Record<string, Row>, excludeNumbers: string[]): { parse: CallsParse; preview: Preview | null } {
  const parse = parseCalls(t, filename, yearHint);
  if (parse.error) return { parse, preview: null };
  const excl = new Set(excludeNumbers.map(normPhone).filter((p): p is string => !!p));
  const mobiles = agentMobiles([...Object.values(stored), ...Object.values(parse.rows)]);
  const excluded = new Set<string>();
  const by: Record<string, number> = {};
  for (const [k, r] of Object.entries(parse.rows)) { const why = exclusionOf(r, excl, mobiles); if (why) { excluded.add(k); by[why] = (by[why] ?? 0) + 1; } }
  const p = countsOf(stored, parse.rows, excluded, CALL_CI);
  p.excludedBy = by;
  return { parse, preview: p };
}

export async function previewSellers(t: Table, mapping: SellerMapping, stored: Record<string, Row>, newList: boolean) {
  const keyed = await keySellers(t, mapping.phone);
  const p = countsOf(newList ? {} : stored, keyed.rows, new Set(), new Set());
  return { keyed, preview: p };
}

/** Cell-by-cell CSV of backfills and conflicts (downloaded locally by the admin; never committed). */
export function cellsCsv(rep: MergeReport, keyLabel: string): string {
  const rows = [...rep.backfill.map((c) => ({ ...c, type: "Backfill" })), ...rep.conflict.map((c) => ({ ...c, type: "Conflict" }))]
    .map((c: Cell & { type: string }) => ({ Type: c.type, [keyLabel]: c.key, Field: c.field, Stored: c.old, Uploaded: c.new }));
  return toCsv(["Type", keyLabel, "Field", "Stored", "Uploaded"], rows as Row[]);
}
