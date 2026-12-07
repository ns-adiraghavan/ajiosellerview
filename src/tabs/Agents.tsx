import { useMemo, useState } from "react";
import { Card, SectionTitle } from "../components/ui";
import DataTable, { type Col } from "../components/DataTable";
import { TimeChart } from "../components/Charts";
import Funnel from "../components/Funnel";
import { useUi } from "../components/UiContext";
import { agentRows, byHour, callFunnel, dur, mins, type AgentRow } from "../data/metrics";
import type { Call } from "../data/types";
import { fmtShort, num, pct } from "../lib/format";
import type { TabProps } from "./common";

const STAGES: { key: string; label: string; test: (c: Call, q: number) => boolean }[] = [
  { key: "dialled", label: "Dialled", test: () => true },
  { key: "connected", label: "Connected", test: (c) => c.connected },
  { key: "quick", label: "Quick drop", test: (c, q) => c.connected && c.talkSec < q },
  { key: "conv", label: "Conversation", test: (c, q) => c.connected && c.talkSec >= q },
  { key: "ncSep", label: "Not conn., separate", test: (c) => !c.connected && !c.redial },
  { key: "ncRed", label: "Not conn., redial", test: (c) => !c.connected && !!c.redial },
  { key: "acc", label: "Interested", test: (c) => c.connected && c.outcome === "accepted" },
  { key: "rq", label: "Not Interested, quick drop", test: (c, q) => c.connected && c.outcome === "rejected" && c.talkSec < q },
  { key: "rc", label: "Not Interested, conversation", test: (c, q) => c.connected && c.outcome === "rejected" && c.talkSec >= q },
  { key: "cb", label: "Callback Requested", test: (c) => c.connected && c.outcome === "callback" },
  { key: "rnr", label: "Ringing Not Responding", test: (c) => c.connected && c.outcome === "rnr" },
  { key: "cpd", label: "Call Picked Disconnected", test: (c) => c.connected && c.outcome === "cpd" },
  { key: "nrso", label: "Not Reachable Switched Off", test: (c) => c.connected && c.outcome === "nrso" },
  { key: "unt", label: "No disposition", test: (c) => c.connected && c.outcome === "untagged" },
];

export default function Agents({ calls, settings }: TabProps) {
  const ui = useUi();
  const q = settings.quickDropSec;
  const rows = useMemo(() => agentRows(calls, q), [calls, q]);
  const [sel, setSel] = useState<string | null>(null);
  const cur = rows.find((r) => r.agent === sel) ?? null;
  const open = (r: AgentRow, label: string, f: (c: Call) => boolean) => ui.openCalls(`${r.agent} › ${label}`, r.list.filter(f));
  const cols: Col<AgentRow>[] = [
    { key: "agent", label: "Agent", value: (r) => r.agent, render: (r) => <b>{r.agent}</b> },
    { key: "calls", label: "Calls", align: "r", value: (r) => r.calls },
    { key: "conn", label: "Connected %", align: "r", value: (r) => r.connectedPct, render: (r) => `${pct(r.connectedPct)} (${num(r.connected)})` },
    { key: "agentT", label: "Agent time", align: "r", value: (r) => r.agentSec, render: (r) => mins(r.agentSec) },
    { key: "talk", label: "Talk time", align: "r", value: (r) => r.talkSec, render: (r) => mins(r.talkSec) },
    { key: "ring", label: "Ring / wait %", align: "r", value: (r) => r.ringPct, render: (r) => pct(r.ringPct) },
    { key: "acc", label: "Interested", align: "r", value: (r) => r.accepted },
    { key: "rq", label: `Not Interested <${q}s`, title: "Not Interested, quick drop", align: "r", value: (r) => r.rejectedQuick },
    { key: "rc", label: `Not Interested ≥${q}s`, title: "Not Interested, conversation", align: "r", value: (r) => r.rejectedConv },
    { key: "cb", label: "Callback Requested", align: "r", value: (r) => r.callbacks },
    { key: "b2b", label: "Back-to-back redials", title: `Not connected, within ${settings.redialGapMin} min of the previous call to the same number`, align: "r", value: (r) => r.list.filter((c) => !c.connected && c.redial).length },
    { key: "unt", label: "Connected, no disposition %", align: "r", value: (r) => r.untaggedPct, render: (r) => `${pct(r.untaggedPct)} (${num(r.untaggedConnected)})` },
    { key: "days", label: "First – last call per day", value: (r) => r.days.map((d) => `${d.date} ${d.first ?? ""}-${d.last ?? ""}`).join("; "),
      render: (r) => <div style={{ fontSize: 12 }}>{r.days.map((d) => <div key={d.date}>{fmtShort(d.date)}: {d.first?.slice(0, 5) ?? "–"} – {d.last?.slice(0, 5) ?? "–"}</div>)}</div> },
  ];
  const matrix = rows.map((r) => ({ r, counts: STAGES.map((s) => r.list.filter((c) => s.test(c, q)).length) }));
  return (
    <div>
      <Card title="Agents" sub="One row per agent (names grouped across extension and mobile formats; alias map in Admin › Settings). Click a row for the agent's stage funnel and calls by hour.">
        <DataTable cols={cols} rows={rows} rowKey={(r) => r.agent} onRowClick={(r) => setSel(r.agent === sel ? null : r.agent)} rowClass={(r) => (r.agent === sel ? "sel" : undefined)} exportName="agents" defaultSort={{ key: "calls", dir: -1 }} pageSize={50} />
      </Card>
      {cur && (
        <>
          <SectionTitle title={cur.agent} sub={`${num(cur.calls)} calls · agent time ${dur(cur.agentSec)} · talk ${dur(cur.talkSec)}`} right={<button className="btn sm" onClick={() => setSel(null)}>Close</button>} />
          <div className="agent-detail">
            <Card title="Stage funnel"><Funnel root={callFunnel(cur.list, q, settings.redialGapMin)} kind="calls" empty="No calls." /></Card>
            <Card title="Calls by hour (IST)"><TimeChart data={byHour(cur.list)} series={[{ key: "Calls", label: "Calls" }, { key: "Connected", label: "Connected" }]} kind="bar" /></Card>
          </div>
        </>
      )}
      <SectionTitle title="Agent × stage" sub="Count and % of the agent's dialled calls. Click a number for its calls." />
      <Card>
        <div className="tbl-wrap">
          <table className="t compact matrix">
            <thead><tr><th style={{ cursor: "default" }}>Agent</th>{STAGES.map((s) => <th key={s.key} className="r" style={{ cursor: "default" }}>{s.label}</th>)}</tr></thead>
            <tbody>
              {matrix.map(({ r, counts }) => (
                <tr key={r.agent}><td><b>{r.agent}</b></td>{counts.map((n, i) => (
                  <td key={STAGES[i].key} className="r num">{n ? <button className="link" onClick={() => open(r, STAGES[i].label, (c) => STAGES[i].test(c, q))}>{num(n)}</button> : <span className="muted">0</span>}{i > 0 && n ? <span className="muted"> · {pct(n / r.calls)}</span> : null}</td>
                ))}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
