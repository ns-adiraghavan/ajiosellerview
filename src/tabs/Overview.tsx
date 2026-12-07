import { useMemo } from "react";
import { Card, SectionTitle } from "../components/ui";
import { Kpi } from "../components/KpiTile";
import { TimeChart } from "../components/Charts";
import { useUi } from "../components/UiContext";
import { EXCL_LABEL, byDay, byHour, excludedCalls, mins, summary } from "../data/metrics";
import { fmtShort, num, pct } from "../lib/format";
import type { TabProps } from "./common";

export default function Overview({ calls, allCalls, filters, views, hasList }: TabProps) {
  const ui = useUi();
  const excl = useMemo(() => excludedCalls(allCalls, filters), [allCalls, filters]);
  const exclText = excl.length ? `${num(excl.length)} excluded: ${Object.keys(EXCL_LABEL).map((k) => [k, excl.filter((c) => c.excl === k).length] as const).filter(([, n]) => n).map(([k, n]) => `${n} ${k === "test" ? "test" : k === "agentMobile" ? "agent mobile" : "exclude list"}`).join(", ")}` : "No calls excluded";
  const s = useMemo(() => summary(calls), [calls]);
  const days = useMemo(() => byDay(calls).map((d) => ({ ...d, label: fmtShort(d.label) })), [calls]);
  const hours = useMemo(() => byHour(calls), [calls]);
  const contacted = views.filter((v) => v.attempts > 0);
  return (
    <div>
      <div className="kpis">
        <Kpi label="Calls dialled" value={num(s.calls)} sub={`⚑ ${exclText} (see Data quality)`} help="Calls whose Notes say test, numbers on the exclude list and calls to agents' own mobiles are stored but kept out of every metric. The reconciliation is at the top of Data quality." onClick={() => ui.openCalls("Calls dialled", calls)} />
        <Kpi label="Connected" value={pct(s.calls ? s.connected / s.calls : NaN)} sub={`${num(s.connected)} of ${num(s.calls)} calls answered`} onClick={() => ui.openCalls("Connected calls", calls.filter((c) => c.connected))} />
        <Kpi label="Agent time" value={mins(s.agentSec)} sub="Agent on-call time" help="Agent OnCallTime; blank falls back to Inbound Duration, then Call Duration." />
        <Kpi label="Talk time" value={mins(s.talkSec)} sub={`${pct(s.agentSec ? s.talkSec / s.agentSec : NaN)} of agent time`} help="Outbound Duration: time actually talking to the seller. Not-connected calls have none." />
        <Kpi label="Ring / wait share" value={pct(s.agentSec ? s.ringSec / s.agentSec : NaN)} sub={`${mins(s.ringSec)} agent time not talking`} help="Agent time minus talk time, per call, floored at 0." />
        {hasList && <Kpi label="Sellers contacted" value={`${num(contacted.length)} / ${num(views.length)}`} sub={`${pct(views.length ? contacted.length / views.length : NaN)} of the list`} onClick={() => ui.openSellers("Sellers contacted", contacted)} />}
      </div>
      <SectionTitle title="Calls by day" sub="Dialled and connected, IST" />
      <Card><TimeChart data={days} series={[{ key: "Calls", label: "Calls" }, { key: "Connected", label: "Connected" }]} kind="bar" /></Card>
      <SectionTitle title="Calls by hour of day" sub="All selected days together, IST" />
      <Card><TimeChart data={hours} series={[{ key: "Calls", label: "Calls" }, { key: "Connected", label: "Connected" }]} kind="bar" /></Card>
    </div>
  );
}
