import { useMemo, useState } from "react";
import { Card, Empty, Seg, SectionTitle } from "../components/ui";
import DataTable, { type Col } from "../components/DataTable";
import { sellerCols } from "../components/Overlays";
import { useUi } from "../components/UiContext";
import { BUCKET_LABEL, bucketOf, dur, sum } from "../data/metrics";
import type { Call } from "../data/types";
import { num } from "../lib/format";
import type { TabProps } from "./common";

type Show = "all" | "contacted" | "not";
interface Outside { pid: number; calls: Call[]; connected: number; talk: number; last: Call }

export default function Sellers({ calls, views, hasList, idx, settings }: TabProps) {
  const ui = useUi();
  const [show, setShow] = useState<Show>("all");
  const rows = views.filter((v) => (show === "all" ? true : show === "contacted" ? v.attempts > 0 : v.attempts === 0));
  const outside = useMemo(() => {
    const m = new Map<number, Call[]>();
    for (const c of calls) if (c.pid != null && !idx.has(c.pid)) { const l = m.get(c.pid); if (l) l.push(c); else m.set(c.pid, [c]); }
    return [...m.entries()].map(([pid, cs]): Outside => {
      const s = [...cs].sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
      return { pid, calls: cs, connected: cs.filter((c) => c.connected).length, talk: sum(cs, (c) => c.talkSec), last: s[s.length - 1] };
    });
  }, [calls, idx]);
  const pii = ui.canViewContacts ? ui.pii : null;
  const oCols: Col<Outside>[] = [
    ...(pii ? [{ key: "num", label: "Number", value: (o: Outside) => pii.phones[String(o.pid)] ?? "" }] : [{ key: "pid", label: "Number id", value: (o: Outside) => `#${o.pid}` }]),
    { key: "calls", label: "Calls", align: "r", value: (o) => o.calls.length },
    { key: "conn", label: "Connected", align: "r", value: (o) => o.connected },
    { key: "last", label: "Last outcome", value: (o) => (o.last.connected ? BUCKET_LABEL[bucketOf(o.last, settings.quickDropSec)] : "Not connected") },
    { key: "agent", label: "Last agent", value: (o) => o.last.agent ?? "" },
    { key: "talk", label: "Talk time", align: "r", value: (o) => o.talk, render: (o) => dur(o.talk) },
  ];
  return (
    <div>
      {hasList ? (
        <Card title="Seller list vs calls" sub={`${num(views.filter((v) => v.attempts).length)} of ${num(views.length)} sellers contacted in this selection.${pii ? " Search covers phone and every list column." : " Search covers the public list columns; phone search needs contact access."}`}
          right={<Seg<Show> value={show} onChange={setShow} options={[{ value: "all", label: "All" }, { value: "contacted", label: "Contacted" }, { value: "not", label: "Not yet contacted" }]} />}>
          <DataTable cols={sellerCols(ui)} rows={rows} rowKey={(v) => v.row.key} search pageSize={25} exportName={show === "not" ? "sellers-not-yet-contacted" : "sellers"} onRowClick={(v) => v.calls.length && ui.openCalls(`Calls to ${v.row.key}`, v.calls)} />
        </Card>
      ) : <Card><Empty>No seller list uploaded yet. Calls are shown below as "Not in list".</Empty></Card>}
      <SectionTitle title="Not in list" sub="Numbers called that are not on the seller list. Not an error: shown separately." />
      <Card>
        <DataTable cols={oCols} rows={outside} rowKey={(o) => String(o.pid)} search pageSize={20} exportName="not-in-list" onRowClick={(o) => ui.openCalls("Calls to a number not in the list", o.calls)} empty="Every called number is on the list." />
      </Card>
    </div>
  );
}
