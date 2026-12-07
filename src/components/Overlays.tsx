import { useEffect } from "react";
import DataTable, { type Col } from "./DataTable";
import { useUi } from "./UiContext";
import { BEST_LABEL, BUCKET_LABEL, EXCL_LABEL, NC_LABEL, OUTCOME_LABEL, REACH_LABEL, bucketOf, dur, type SellerView } from "../data/metrics";
import type { Call, Pii } from "../data/types";
import { fmtDate } from "../lib/format";

function useEsc(fn: () => void) {
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === "Escape" && fn(); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, [fn]);
}

export function callCols(pii: Pii | null, q: number): Col<Call>[] {
  const cols: Col<Call>[] = [
    { key: "date", label: "Date", value: (c) => c.date ?? "", render: (c) => fmtDate(c.date) },
    { key: "time", label: "Time (IST)", value: (c) => c.time ?? "" },
    { key: "agent", label: "Agent", value: (c) => c.agent ?? "(unknown)" },
    { key: "status", label: "Status", value: (c) => (c.connected ? "Connected" : `Not connected · ${c.nc ? NC_LABEL[c.nc] : ""}${c.redial ? " · back-to-back redial" : ""}`) },
    { key: "outcome", label: "Outcome", value: (c) => (c.outcome === "other" ? `${c.disp ?? ""} (not in disposition list)` : c.connected ? BUCKET_LABEL[bucketOf(c, q)] : OUTCOME_LABEL[c.outcome]) },
    { key: "talk", label: "Talk", align: "r", value: (c) => c.talkSec, render: (c) => dur(c.talkSec) },
    { key: "agentT", label: "Agent time", align: "r", value: (c) => c.agentSec, render: (c) => dur(c.agentSec) },
  ];
  if (pii) {
    cols.splice(3, 0, { key: "phone", label: "Number", value: (c) => (c.pid != null ? pii.phones[String(c.pid)] ?? "" : "") });
    cols.push({ key: "notes", label: "Notes", value: (c) => pii.notes[c.id] ?? "", render: (c) => <span className="clamp">{pii.notes[c.id] ?? ""}</span> });
  }
  return cols;
}

export function CallsDrawer({ title, sub, calls, onClose }: { title: string; sub?: string; calls: Call[]; onClose: () => void }) {
  useEsc(onClose);
  const ui = useUi();
  const cols = callCols(ui.canViewContacts ? ui.pii : null, ui.settings.quickDropSec);
  const excl = calls.some((c) => c.excl);
  if (excl) cols.push({ key: "excl", label: "Excluded because", value: (c) => (c.excl ? EXCL_LABEL[c.excl] : "") });
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-label={title}>
        <header>
          <div><h2>{title}</h2><div className="muted" style={{ fontSize: 12 }}>{calls.length.toLocaleString("en-IN")} call{calls.length === 1 ? "" : "s"}{sub ? ` · ${sub}` : ""}</div></div>
          <button className="btn" onClick={onClose}>Close ✕</button>
        </header>
        <div className="body">
          <DataTable cols={cols} rows={calls} rowKey={(c) => c.id} pageSize={30} search exportName={title.replace(/[^\w]+/g, "-").toLowerCase()} empty="No calls behind this number." />
        </div>
      </aside>
    </div>
  );
}

export function sellerCols(ui: { pii: Pii | null; canViewContacts: boolean; sellerColumns: string[] }): Col<SellerView>[] {
  const pii = ui.canViewContacts ? ui.pii : null;
  const priv = pii?.sellerColumns ?? [];
  return [
    { key: "id", label: "Seller", value: (v) => v.row.key },
    ...priv.map((c): Col<SellerView> => ({ key: `p:${c}`, label: c, value: (v) => pii?.sellers[v.row.key]?.[c] ?? "" })),
    ...ui.sellerColumns.map((c): Col<SellerView> => ({ key: `a:${c}`, label: c, value: (v) => v.row.attrs[c] ?? "" })),
    { key: "contacted", label: "Contacted", value: (v) => (v.attempts ? "Yes" : "No") },
    { key: "attempts", label: "Attempts", align: "r", value: (v) => v.attempts },
    { key: "sepDay", label: "Separate attempts (best day)", align: "r", value: (v) => v.maxSepDay },
    { key: "outcome", label: "Outcome", value: (v) => (v.best ? BEST_LABEL[v.best] : v.reach ? `Never connected · ${REACH_LABEL[v.reach]}` : "Not attempted") },
    { key: "lastAgent", label: "Last agent", value: (v) => v.last?.agent ?? "" },
    { key: "lastDate", label: "Last call", value: (v) => (v.last ? `${v.last.date ?? ""} ${v.last.time ?? ""}`.trim() : "") },
    ...(pii ? [{ key: "lastNote", label: "Last note", value: (v: SellerView) => [...v.calls].reverse().map((c) => pii.notes[c.id]).find(Boolean) ?? "", render: (v: SellerView) => <span className="clamp">{[...v.calls].reverse().map((c) => pii.notes[c.id]).find(Boolean) ?? ""}</span> }] : []),
    { key: "talk", label: "Talk time", align: "r", value: (v) => v.talkSec, render: (v) => dur(v.talkSec) },
    { key: "flags", label: "Flags", value: (v) => v.row.flags.join(", ") },
  ];
}

export function SellersDrawer({ title, sub, sellers, onClose }: { title: string; sub?: string; sellers: SellerView[]; onClose: () => void }) {
  useEsc(onClose);
  const ui = useUi();
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-label={title}>
        <header>
          <div><h2>{title}</h2><div className="muted" style={{ fontSize: 12 }}>{sellers.length.toLocaleString("en-IN")} seller{sellers.length === 1 ? "" : "s"}{sub ? ` · ${sub}` : ""}</div></div>
          <button className="btn" onClick={onClose}>Close ✕</button>
        </header>
        <div className="body">
          <DataTable cols={sellerCols(ui)} rows={sellers} rowKey={(v) => v.row.key} pageSize={30} search exportName={title.replace(/[^\w]+/g, "-").toLowerCase()} empty="No sellers behind this number." />
        </div>
      </aside>
    </div>
  );
}
