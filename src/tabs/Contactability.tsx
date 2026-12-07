import { useMemo } from "react";
import { Card, Empty } from "../components/ui";
import DataTable, { type Col } from "../components/DataTable";
import { HBars } from "../components/Charts";
import { useUi } from "../components/UiContext";
import { NC_LABEL, tally } from "../data/metrics";
import type { Call } from "../data/types";
import { num, pct } from "../lib/format";
import type { TabProps } from "./common";

interface Grp { name: string; calls: Call[]; connected: number; unreachable: number; noanswer: number; declined: number }
function groups(calls: Call[], key: (c: Call) => string | null): Grp[] {
  const m = new Map<string, Call[]>();
  for (const c of calls) { const k = key(c) || "(blank)"; const l = m.get(k); if (l) l.push(c); else m.set(k, [c]); }
  return [...m.entries()].map(([name, cs]) => ({ name, calls: cs, connected: cs.filter((c) => c.connected).length, unreachable: cs.filter((c) => c.nc === "unreachable").length, noanswer: cs.filter((c) => c.nc === "noanswer").length, declined: cs.filter((c) => c.nc === "declined").length }))
    .sort((a, b) => b.calls.length - a.calls.length);
}

export default function Contactability({ calls }: TabProps) {
  const ui = useUi();
  const nc = useMemo(() => calls.filter((c) => !c.connected), [calls]);
  const pick = (label: string, f: (c: Call) => boolean) => ui.openCalls(label, nc.filter(f));
  const cols = (label: string): Col<Grp>[] => [
    { key: "name", label, value: (g) => g.name },
    { key: "calls", label: "Calls", align: "r", value: (g) => g.calls.length },
    { key: "conn", label: "Connected %", align: "r", value: (g) => g.connected / g.calls.length, render: (g) => pct(g.connected / g.calls.length) },
    { key: "u", label: "Unreachable", align: "r", value: (g) => g.unreachable },
    { key: "n", label: "No answer", align: "r", value: (g) => g.noanswer },
    { key: "d", label: "Seller declined", align: "r", value: (g) => g.declined },
  ];
  if (!calls.length) return <Card><Empty>No calls in this selection.</Empty></Card>;
  return (
    <div className="grid">
      <div className="grid g3">
        <Card title="Why calls did not connect" sub={`${num(nc.length)} not-connected calls, grouped from Reason Key / Hangup Cause`}>
          <HBars data={tally(nc, (c) => (c.nc ? NC_LABEL[c.nc] : null))} total={nc.length} onPick={(n) => pick(n, (c) => (c.nc ? NC_LABEL[c.nc] : "(blank)") === n)} />
        </Card>
        <Card title="Reason Key"><HBars data={tally(nc, (c) => c.reason)} total={nc.length} onPick={(n) => pick(`Reason: ${n}`, (c) => (c.reason || "(blank)") === n)} /></Card>
        <Card title="Hangup Cause"><HBars data={tally(nc, (c) => c.hangup)} total={nc.length} onPick={(n) => pick(`Hangup: ${n}`, (c) => (c.hangup || "(blank)") === n)} /></Card>
      </div>
      <Card title="By operator" sub="All calls in the selection"><DataTable cols={cols("Operator")} rows={groups(calls, (c) => c.operator)} rowKey={(g) => g.name} pageSize={20} onRowClick={(g) => ui.openCalls(`Operator: ${g.name}`, g.calls)} exportName="contactability-operator" /></Card>
      <Card title="By circle"><DataTable cols={cols("Circle")} rows={groups(calls, (c) => c.circle)} rowKey={(g) => g.name} pageSize={25} onRowClick={(g) => ui.openCalls(`Circle: ${g.name}`, g.calls)} exportName="contactability-circle" /></Card>
    </div>
  );
}
