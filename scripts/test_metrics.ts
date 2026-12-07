// Browser-side rules: upload preview parity with the pipeline (same fixtures and expected.json as test_pipeline.py),
// phone/key rules, quick-drop split, funnel sums and seller best outcome.   npx tsx scripts/test_metrics.ts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { fromMatrix, parseCsv, type Table } from "../src/lib/ingest/table";
import { normPhone, merge } from "../src/lib/ingest/merge";
import { previewCalls, previewSellers } from "../src/lib/ingest/preview";
import { cleanId, yearFromFilename } from "../src/lib/ingest/calls";
import { detectPhoneColumn, resolveMapping } from "../src/lib/ingest/sellers";
import { callFunnel, sellerFunnel, sellerViews, timeByOutcome, agentRows, reconcile, type Node } from "../src/data/metrics";
import type { Call, SellerRow } from "../src/data/types";

const FX = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const EXP = JSON.parse(readFileSync(join(FX, "expected.json"), "utf8"));
let fails = 0;
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function check(name: string, got: unknown, want: unknown) {
  const ok = eq(got, want); if (!ok) fails++;
  console.log(ok ? "ok  " : "FAIL", name, ok ? "" : `-> got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const table = (f: string): Table => fromMatrix(parseCsv(readFileSync(join(FX, f), "utf8")));
function edit(t: Table, fn: (r: Record<string, string>) => void): Table { return { headers: t.headers, rows: t.rows.map((r) => { const c = { ...r }; fn(c); return c; }) }; }

// ---- phone and key rules
check("phone +91", normPhone("+919000000001"), "9000000001");
check("phone 91", normPhone("919000000001"), "9000000001");
check("phone doubled +9191", normPhone("+91919000000002"), "9000000002");
check("phone stray char", normPhone("9000000003\\"), "9000000003");
check("phone short", normPhone("12345"), null);
check("call id quotes", cleanId('"abc-1.2"'), "abc-1.2");
check("year from filename", yearFromFilename("call_report_04Dec2026_19-03-39.csv"), "2026");
check("merge notes case-only", merge({ a: { Notes: "Call Later" } }, { a: { Notes: "call later" } }, new Set(["Notes"])).unchanged, 1);

// ---- preview parity with the pipeline
const base = table("calls_base.csv");
const first = previewCalls(base, "calls_base.csv", null, {}, []);
check("parse rows", Object.keys(first.parse.rows).length, EXP.calls.rows);
check("parse year", first.parse.year, EXP.calls.year);
check("excluded by reason", first.preview!.excludedBy, EXP.calls.excluded);
const stored = first.parse.rows;
const c = (p: ReturnType<typeof previewCalls>) => { const k = p.preview!.counts; return { new: k.new, backfill: k.backfill, conflict: k.conflict, unchanged: k.unchanged }; };
const re = previewCalls(base, "calls_base.csv", null, stored, []);
check("re-upload counts", { ...c(re), excluded: re.preview!.counts.excluded }, EXP.reupload);
const bf = previewCalls(edit(base, (r) => { if (r["Call ID"].startsWith("fx4-")) { r["Agent Disposition Code"] = "CLBCK"; r["Agent Disposition Name"] = "Callback Requested"; } if (r["Call ID"].includes("fx1-")) r["Notes"] = r["Notes"].toLowerCase(); }), "x.csv", null, stored, []);
check("backfill counts", { ...c(bf), backfillCells: bf.preview!.counts.backfillCells, conflictCells: bf.preview!.counts.conflictCells }, EXP.backfill);
const cf = previewCalls(edit(base, (r) => { if (r["Call ID"].includes("fx1-")) { r["Agent Disposition Code"] = "NINTR"; r["Agent Disposition Name"] = "Not Interested"; } }), "x.csv", null, stored, []);
check("conflict counts", { ...c(cf), backfillCells: cf.preview!.counts.backfillCells, conflictCells: cf.preview!.counts.conflictCells }, EXP.conflict);
const noYear = previewCalls(edit(base, (r) => { r["Call Flow"] = ""; }), "export.csv", null, {}, []);
check("no year -> asks", noYear.parse.rowsWithoutYear, 10);
check("exclude list", previewCalls(base, "x.csv", null, {}, ["9000000010"]).preview!.excludedBy, { ...EXP.calls.excluded, excludeList: 1 });

// ---- seller list
const st = table("sellers_base.csv");
const m = resolveMapping(st, null).mapping!;
check("seller phone column", m.phone, EXP.sellers.phoneColumn);
check("seller private columns", m.private, EXP.sellers.private);
check("phone detected from values", detectPhoneColumn(fromMatrix([["A", "B"], ["x", "+91 90000 00001"], ["y", "9000000002"]])), "B");
const sp = await previewSellers(st, m, {}, false);
check("seller keys", { shared: sp.keyed.shared, invalid: sp.keyed.invalid, cleaned: sp.keyed.cleaned, rows: Object.keys(sp.keyed.rows).length },
  { shared: EXP.sellers.sharedNumbers, invalid: EXP.sellers.invalid, cleaned: EXP.sellers.cleaned, rows: EXP.sellers.rows });
const sp2 = await previewSellers(st, m, sp.keyed.rows, false);
check("seller re-upload", sp2.preview.counts.new + sp2.preview.counts.backfill + sp2.preview.counts.conflict, 0);

// ---- metrics
let n = 0;
const call = (p: Partial<Call>): Call => ({ id: `t${++n}`, date: "2026-12-04", time: "10:00:00", hour: 10, agent: "A", connected: true, status: "Answered", agentSec: 30, talkSec: 20, outcome: "untagged", disp: null, nc: null, reason: null, hangup: null, circle: null, operator: null, pid: null, excl: null, flags: [], ...p });
const calls = [
  call({ outcome: "rejected", talkSec: 14, pid: 1 }), call({ outcome: "rejected", talkSec: 15, pid: 1 }), call({ outcome: "accepted", talkSec: 120, pid: 2 }),
  call({ outcome: "callback", talkSec: 40, pid: 3 }), call({ connected: false, status: "Missed", talkSec: 0, nc: "noanswer", outcome: "rnr", pid: 3 }),
  call({ connected: false, status: "Missed", talkSec: 0, nc: "unreachable", pid: 4, agent: "B" }), call({ outcome: "rnr", talkSec: 3, agent: "B" }),
];
const f = callFunnel(calls, 15);
const sums = (x: Node<unknown>): boolean => x.children.every((k) => sums(k)) && (!x.children.length || x.children.reduce((a, k) => a + k.items.length, 0) === x.items.length);
check("call funnel levels add up", sums(f as Node<unknown>), true);
const quick = f.children[0].children[0];
check("quick drop holds rejected <15s", quick.children.find((k) => k.key === "q:rejected")!.items.length, 1);
check("conversation holds rejected >=15s", f.children[0].children[1].children.find((k) => k.key === "c:rejected")!.items.length, 1);
const tbo = timeByOutcome(calls, 15);
check("time by outcome n", Object.fromEntries(tbo.map((r) => [r.key, r.n])), { accepted: 1, rejectedQuick: 1, rejectedConv: 1, callback: 1, rnr: 1 });
const ar = agentRows(calls, 15).find((r) => r.agent === "A")!;
check("agent rejected split", [ar.rejectedQuick, ar.rejectedConv], [1, 1]);
const sellers: SellerRow[] = [1, 2, 3, 4, 5].map((pid) => ({ key: `S${pid}`, pid, attrs: {}, flags: [] }));
sellers.push({ key: "S6", pid: 2, attrs: {}, flags: ["sharedPhone"] });
const views = sellerViews(sellers, calls);
check("best outcome ranking", views.map((v) => v.best), ["rejected", "accepted", "callback", null, null, "accepted"]);
const sf = sellerFunnel(views, 1);
check("seller funnel levels add up", sums(sf as Node<unknown>), true);
check("never connected after N", sf.children[0].children[1].children[0].items.map((v) => v.row.key), ["S4"]);

const withExcl = [...calls, call({ excl: "test", outcome: "callback" }), call({ excl: "agentMobile", connected: false, status: "Missed", talkSec: 0, agent: "B" })];
const rec = reconcile(withExcl, { from: null, to: null, agents: [], attrCol: null, attrValues: [] });
check("reconcile steps", rec.steps.map((s) => [s.key, s.calls.length]), [["read", 9], ["test", 1], ["excludeList", 0], ["agentMobile", 1], ["metrics", 7]]);
check("reconcile adds up", rec.steps[0].calls.length - rec.steps.slice(1, -1).reduce((a, s) => a + s.calls.length, 0), rec.steps[rec.steps.length - 1].calls.length);
check("reconcile by agent", rec.byAgent.find((a) => a.agent === "B"), { agent: "B", read: 3, excluded: { test: 0, excludeList: 0, agentMobile: 1 }, inMetrics: 2 });

console.log(fails ? `\nFAILED (${fails})` : "\nall passed");
process.exit(fails ? 1 : 0);
