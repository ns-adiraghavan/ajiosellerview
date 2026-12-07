// ------------------------------------------------------------------
// Every number on the dashboard is computed here from calls.json + sellers.json.
// Definitions (scope section 4):
//   Connected = Status Answered; Not connected = Missed.
//   Outcome from Agent Disposition Name (pipeline): Interested=accepted, Not Interested=rejected,
//   Callback Requested=callback, Ringing Not Responding=rnr, blank=untagged.
//   Quick drop = connected and talk time < settings.quickDropSec (default 15 s); else Conversation.
//   Agent time = Agent OnCallTime; talk time = Outbound Duration; ring/wait = max(0, agent - talk) per call.
//   Excluded calls (test notes, exclude list, agent mobiles) never enter metrics; they are listed in Data quality.
// ------------------------------------------------------------------
import type { Call, NcBucket, Outcome, SellerRow } from "./types";

export interface Filters { from: string | null; to: string | null; agents: string[]; attrCol: string | null; attrValues: string[] }
export const NO_FILTERS: Filters = { from: null, to: null, agents: [], attrCol: null, attrValues: [] };
export interface Tally { name: string; value: number }

export const OUTCOME_LABEL: Record<Outcome, string> = {
  accepted: "Accepted", rejected: "Rejected", callback: "Callback", rnr: "RNR", untagged: "Untagged", other: "Other tag",
};
export const NC_LABEL: Record<NcBucket, string> = { unreachable: "Unreachable", noanswer: "No answer", declined: "Seller declined", other: "Other" };
export const EXCL_LABEL: Record<string, string> = { test: "Test call (Notes say test)", excludeList: "Number on the exclude list", agentMobile: "Agent's own mobile" };

// --------------------------------------------------------------------------- basics

export const ringSec = (c: Call) => Math.max(0, c.agentSec - c.talkSec);
export const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export function dur(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return "–";
  const s = Math.round(sec);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}
export const mins = (sec: number) => `${(sec / 60).toLocaleString("en-IN", { maximumFractionDigits: 0 })} min`;
export const isQuick = (c: Call, q: number) => c.connected && c.talkSec < q;
/** Rejected split: quick drop (< threshold) or conversation. */
export function bucketOf(c: Call, q: number): string {
  if (!c.connected) return "notConnected";
  if (c.outcome === "rejected") return c.talkSec < q ? "rejectedQuick" : "rejectedConv";
  return c.outcome;
}
export const BUCKET_LABEL: Record<string, string> = {
  accepted: "Accepted", rejectedQuick: "Rejected, quick drop", rejectedConv: "Rejected, conversation", callback: "Callback",
  rnr: "RNR", untagged: "Untagged", other: "Other tag", notConnected: "Not connected",
};
export const BUCKET_ORDER = ["accepted", "rejectedQuick", "rejectedConv", "callback", "rnr", "untagged", "other"];

export function uniq(xs: (string | null | undefined)[]): string[] {
  return [...new Set(xs.filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b));
}
export function dateBounds(calls: Call[]): [string, string] | null {
  const ds = calls.map((c) => c.date).filter((d): d is string => !!d).sort();
  return ds.length ? [ds[0], ds[ds.length - 1]] : null;
}

// --------------------------------------------------------------------------- filters

export type SellerIndex = Map<number, SellerRow[]>;
export function sellerIndex(sellers: SellerRow[]): SellerIndex {
  const m: SellerIndex = new Map();
  for (const s of sellers) if (s.pid != null) { const l = m.get(s.pid); if (l) l.push(s); else m.set(s.pid, [s]); }
  return m;
}
const attrOk = (s: SellerRow, f: Filters) => !f.attrCol || !f.attrValues.length || f.attrValues.includes(s.attrs[f.attrCol] ?? "(blank)");
export const attrActive = (f: Filters) => !!f.attrCol && f.attrValues.length > 0;

/** Calls in metrics: not excluded, inside the date window, agent and list-attribute filters applied. */
export function filterCalls(calls: Call[], f: Filters, idx: SellerIndex): Call[] {
  return calls.filter((c) => {
    if (c.excl) return false;
    if (f.from && (!c.date || c.date < f.from)) return false;
    if (f.to && (!c.date || c.date > f.to)) return false;
    if (f.agents.length && !f.agents.includes(c.agent ?? "(unknown)")) return false;
    if (attrActive(f)) { const ss = c.pid != null ? idx.get(c.pid) : undefined; if (!ss || !ss.some((s) => attrOk(s, f))) return false; }
    return true;
  });
}
export const filterSellers = (sellers: SellerRow[], f: Filters) => sellers.filter((s) => attrOk(s, f));
/** Excluded calls inside the date window (for Data quality). */
export const excludedCalls = (calls: Call[], f: Filters) => calls.filter((c) => c.excl && (!f.from || (c.date ?? "") >= f.from) && (!f.to || (c.date ?? "") <= f.to));

// --------------------------------------------------------------------------- reconciliation

export interface ReconStep { key: string; label: string; calls: Call[]; connected: number; notConnected: number; agentSec: number; talkSec: number; sign: 1 | -1 | 0 }
/** Rows read -> minus each exclusion -> in metrics, inside the date window (before agent / list filters). */
export function reconcile(all: Call[], f: Filters): { steps: ReconStep[]; byAgent: { agent: string; read: number; excluded: Record<string, number>; inMetrics: number }[] } {
  const inWin = all.filter((c) => (!f.from || (c.date ?? "") >= f.from) && (!f.to || (c.date ?? "") <= f.to));
  const step = (key: string, label: string, cs: Call[], sign: ReconStep["sign"]): ReconStep => ({
    key, label, calls: cs, sign, connected: cs.filter((c) => c.connected).length, notConnected: cs.filter((c) => !c.connected).length,
    agentSec: sum(cs, (c) => c.agentSec), talkSec: sum(cs, (c) => c.talkSec),
  });
  const steps = [step("read", "Rows read (in date window)", inWin, 0)];
  for (const k of Object.keys(EXCL_LABEL)) steps.push(step(k, `− ${EXCL_LABEL[k]}`, inWin.filter((c) => c.excl === k), -1));
  steps.push(step("metrics", "= Calls in metrics", inWin.filter((c) => !c.excl), 0));
  const agents = uniq(inWin.map((c) => c.agent ?? "(unknown)"));
  const byAgent = agents.map((agent) => {
    const cs = inWin.filter((c) => (c.agent ?? "(unknown)") === agent);
    return { agent, read: cs.length, excluded: Object.fromEntries(Object.keys(EXCL_LABEL).map((k) => [k, cs.filter((c) => c.excl === k).length])), inMetrics: cs.filter((c) => !c.excl).length };
  }).sort((a, b) => b.read - a.read);
  return { steps, byAgent };
}

// --------------------------------------------------------------------------- summary

export interface Summary { calls: number; connected: number; notConnected: number; agentSec: number; talkSec: number; ringSec: number }
export function summary(calls: Call[]): Summary {
  const connected = calls.filter((c) => c.connected).length;
  return { calls: calls.length, connected, notConnected: calls.length - connected, agentSec: sum(calls, (c) => c.agentSec), talkSec: sum(calls, (c) => c.talkSec), ringSec: sum(calls, ringSec) };
}
export function byDay(calls: Call[]) {
  const m = new Map<string, { label: string; Calls: number; Connected: number }>();
  for (const c of calls) {
    if (!c.date) continue;
    const r = m.get(c.date) ?? { label: c.date, Calls: 0, Connected: 0 };
    r.Calls++; if (c.connected) r.Connected++; m.set(c.date, r);
  }
  return [...m.values()].sort((a, b) => a.label.localeCompare(b.label));
}
export function byHour(calls: Call[]) {
  const hs = calls.map((c) => c.hour).filter((h): h is number => h != null);
  if (!hs.length) return [];
  const lo = Math.min(...hs), hi = Math.max(...hs);
  const out = [];
  for (let h = lo; h <= hi; h++) {
    const cs = calls.filter((c) => c.hour === h);
    out.push({ label: `${String(h).padStart(2, "0")}:00`, hour: h, Calls: cs.length, Connected: cs.filter((c) => c.connected).length });
  }
  return out;
}
export function tally<T>(xs: T[], key: (x: T) => string | null | undefined, blank = "(blank)"): Tally[] {
  const m = new Map<string, number>();
  for (const x of xs) { const k = key(x) || blank; m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
}

// --------------------------------------------------------------------------- agents

export interface AgentRow {
  agent: string; calls: number; connected: number; connectedPct: number; agentSec: number; talkSec: number; ringPct: number;
  accepted: number; rejectedQuick: number; rejectedConv: number; callbacks: number; untaggedConnected: number; untaggedPct: number;
  days: { date: string; first: string | null; last: string | null; calls: number }[]; list: Call[];
}
export function agentRows(calls: Call[], q: number): AgentRow[] {
  const by = new Map<string, Call[]>();
  for (const c of calls) { const k = c.agent ?? "(unknown)"; const l = by.get(k); if (l) l.push(c); else by.set(k, [c]); }
  return [...by.entries()].map(([agent, list]) => {
    const con = list.filter((c) => c.connected);
    const s = summary(list);
    const dm = new Map<string, Call[]>();
    for (const c of list) if (c.date) { const l = dm.get(c.date); if (l) l.push(c); else dm.set(c.date, [c]); }
    const days = [...dm.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, cs]) => {
      const ts = cs.map((c) => c.time).filter((t): t is string => !!t).sort();
      return { date, first: ts[0] ?? null, last: ts[ts.length - 1] ?? null, calls: cs.length };
    });
    const unt = con.filter((c) => c.outcome === "untagged").length;
    return {
      agent, calls: list.length, connected: con.length, connectedPct: list.length ? con.length / list.length : 0,
      agentSec: s.agentSec, talkSec: s.talkSec, ringPct: s.agentSec ? s.ringSec / s.agentSec : 0,
      accepted: con.filter((c) => c.outcome === "accepted").length,
      rejectedQuick: con.filter((c) => c.outcome === "rejected" && c.talkSec < q).length,
      rejectedConv: con.filter((c) => c.outcome === "rejected" && c.talkSec >= q).length,
      callbacks: list.filter((c) => c.outcome === "callback").length,
      untaggedConnected: unt, untaggedPct: con.length ? unt / con.length : 0, days, list,
    };
  }).sort((a, b) => b.calls - a.calls);
}

// --------------------------------------------------------------------------- funnels

export interface Node<T = Call> {
  key: string; label: string; items: T[]; calls: Call[]; children: Node<T>[]; help?: string; tone?: "root" | "blue" | "good" | "warn" | "crit" | "mute";
}
const mk = <T,>(key: string, label: string, items: T[], calls: Call[], children: Node<T>[] = [], tone?: Node["tone"], help?: string): Node<T> => ({ key, label, items, calls, children, tone, help });
const callNode = (key: string, label: string, calls: Call[], children: Node[] = [], tone?: Node["tone"], help?: string) => mk<Call>(key, label, calls, calls, children, tone, help);

function outcomeKids(prefix: string, calls: Call[], rejLabel: string): Node[] {
  const t = (o: Outcome): Node["tone"] => (o === "accepted" ? "good" : o === "rejected" ? "crit" : o === "untagged" || o === "other" ? "mute" : "warn");
  return (["accepted", "rejected", "callback", "rnr", "untagged", "other"] as Outcome[]).map((o) =>
    callNode(`${prefix}:${o}`, o === "rejected" ? rejLabel : OUTCOME_LABEL[o], calls.filter((c) => c.outcome === o), [], t(o)));
}

/** Dialled -> Connected / Not connected -> Quick drop / Conversation -> outcome. Each level adds up to its parent. */
export function callFunnel(calls: Call[], q: number): Node {
  const con = calls.filter((c) => c.connected), nc = calls.filter((c) => !c.connected);
  const quick = con.filter((c) => c.talkSec < q), conv = con.filter((c) => c.talkSec >= q);
  const ncKids = (["unreachable", "noanswer", "declined", "other"] as NcBucket[]).map((b) => callNode(`nc:${b}`, NC_LABEL[b], nc.filter((c) => c.nc === b), [], "mute"));
  return callNode("dialled", "Dialled", calls, [
    callNode("connected", "Connected", con, [
      callNode("quick", `Quick drop (<${q}s talk)`, quick, outcomeKids("q", quick, "Rejected, quick drop"), "warn"),
      callNode("conv", `Conversation (≥${q}s)`, conv, outcomeKids("c", conv, "Rejected, conversation"), "blue"),
    ], "blue"),
    callNode("notConnected", "Not connected", nc, ncKids, "warn"),
  ], "root");
}

export interface SellerView {
  row: SellerRow; calls: Call[]; attempts: number; connected: boolean; best: "accepted" | "callback" | "rejected" | "noTag" | null;
  last: Call | null; talkSec: number; agentSec: number;
}
const RANK = { accepted: 4, callback: 3, rejected: 2, noTag: 1 } as const;
export function sellerViews(sellers: SellerRow[], calls: Call[]): SellerView[] {
  const byPid = new Map<number, Call[]>();
  for (const c of calls) if (c.pid != null) { const l = byPid.get(c.pid); if (l) l.push(c); else byPid.set(c.pid, [c]); }
  return sellers.map((row) => {
    const cs = row.pid != null ? byPid.get(row.pid) ?? [] : [];
    const con = cs.filter((c) => c.connected);
    let best: SellerView["best"] = null;
    for (const c of con) {
      const b = c.outcome === "accepted" ? "accepted" : c.outcome === "callback" ? "callback" : c.outcome === "rejected" ? "rejected" : "noTag";
      if (!best || RANK[b] > RANK[best]) best = b;
    }
    const sorted = [...cs].sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
    return { row, calls: cs, attempts: cs.length, connected: con.length > 0, best, last: sorted[sorted.length - 1] ?? null, talkSec: sum(cs, (c) => c.talkSec), agentSec: sum(cs, (c) => c.agentSec) };
  });
}
export const BEST_LABEL = { accepted: "Accepted", callback: "Callback", rejected: "Rejected", noTag: "Connected, no tag" } as const;

/** In list -> Attempted / Not attempted -> Connected / Never connected -> best outcome. */
export function sellerFunnel(views: SellerView[], n: number): Node<SellerView> {
  const cs = (vs: SellerView[]) => vs.flatMap((v) => v.calls);
  const sn = (key: string, label: string, vs: SellerView[], kids: Node<SellerView>[] = [], tone?: Node["tone"], help?: string) => mk<SellerView>(key, label, vs, cs(vs), kids, tone, help);
  const att = views.filter((v) => v.attempts > 0), not = views.filter((v) => v.attempts === 0);
  const con = att.filter((v) => v.connected), never = att.filter((v) => !v.connected);
  const best = (["accepted", "callback", "rejected", "noTag"] as const).map((b) => sn(`best:${b}`, BEST_LABEL[b], con.filter((v) => v.best === b), [], b === "accepted" ? "good" : b === "rejected" ? "crit" : b === "noTag" ? "mute" : "warn"));
  return sn("list", "In list", views, [
    sn("attempted", "Attempted", att, [
      sn("sConnected", "Connected", con, best, "blue"),
      sn("never", "Never connected", never, [
        sn("neverN", `${n}+ attempts`, never.filter((v) => v.attempts >= n), [], "crit", `Never connected after ${n} or more attempts`),
        sn("neverLess", `Fewer than ${n} attempts`, never.filter((v) => v.attempts < n), [], "mute"),
      ], "warn"),
    ], "blue"),
    sn("notAttempted", "Not attempted", not, [], "mute"),
  ], "root");
}

/** Flatten a tree for the stage table: path, count, % of parent, talk time, average agent time. */
export function flatten<T>(root: Node<T>): { depth: number; node: Node<T>; parent: Node<T> | null }[] {
  const out: { depth: number; node: Node<T>; parent: Node<T> | null }[] = [];
  const walk = (n: Node<T>, d: number, p: Node<T> | null) => { if (!n.items.length && p) return; out.push({ depth: d, node: n, parent: p }); n.children.forEach((c) => walk(c, d + 1, n)); };
  walk(root, 0, null);
  return out;
}

// --------------------------------------------------------------------------- time by outcome

export const TALK_BANDS: { key: string; label: string; test: (s: number) => boolean }[] = [
  { key: "lt15", label: "<15s", test: (s) => s < 15 }, { key: "15-60", label: "15–60s", test: (s) => s >= 15 && s < 60 },
  { key: "1-2", label: "1–2m", test: (s) => s >= 60 && s < 120 }, { key: "2-5", label: "2–5m", test: (s) => s >= 120 && s < 300 },
  { key: "5+", label: "5m+", test: (s) => s >= 300 },
];
export function timeByOutcome(calls: Call[], q: number) {
  const con = calls.filter((c) => c.connected);
  return BUCKET_ORDER.map((b) => {
    const cs = con.filter((c) => bucketOf(c, q) === b);
    const talk = cs.map((c) => c.talkSec), ag = cs.map((c) => c.agentSec);
    return { key: b, label: BUCKET_LABEL[b], n: cs.length, calls: cs, avgTalk: avg(talk), medTalk: median(talk), avgAgent: avg(ag), medAgent: median(ag) };
  }).filter((r) => r.n > 0);
}

// --------------------------------------------------------------------------- data quality

export const DQ: { code: string; title: string; detail: string }[] = [
  { code: "rnrConnected", title: "Connected call tagged RNR", detail: "Status Answered but disposition Ringing Not Responding." },
  { code: "noteContradicts", title: "Interested / Callback with a rejection note", detail: "Notes read as a rejection or wrong person (keywords in Settings)." },
  { code: "untaggedConnected", title: "Connected call with no disposition", detail: "Answered calls with a blank Agent Disposition Name." },
  { code: "noDate", title: "Call without a usable date", detail: "Date could not be read; kept out of date-filtered views." },
  { code: "invalidPhone", title: "Call to an invalid number", detail: "Fewer than 10 digits after cleaning; cannot match a seller." },
];
export const SELLER_DQ: { code: string; title: string; detail: string }[] = [
  { code: "sharedPhone", title: "Phone shared by several sellers", detail: "All rows are kept and each is credited on a match." },
  { code: "invalidPhone", title: "Seller with an invalid phone", detail: "Kept; cannot match a call." },
  { code: "noPhone", title: "Seller with no phone", detail: "Kept; cannot match a call." },
  { code: "cleanedPhone", title: "Phone with stray characters cleaned", detail: "Non-digits removed, last 10 digits kept." },
];
