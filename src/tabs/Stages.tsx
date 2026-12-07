import { useMemo } from "react";
import { Card, Empty, SectionTitle } from "../components/ui";
import Funnel from "../components/Funnel";
import { HBars } from "../components/Charts";
import { useUi } from "../components/UiContext";
import { callFunnel, dur, flatten, sellerFunnel, sum, type Node, type SellerView } from "../data/metrics";
import type { Call } from "../data/types";
import { num, pct } from "../lib/format";
import type { TabProps } from "./common";

function StageTable<T>({ root, kind }: { root: Node<T>; kind: "calls" | "sellers" }) {
  const ui = useUi();
  const rows = flatten(root);
  return (
    <div className="tbl-wrap">
      <table className="t compact">
        <thead><tr>{["Stage", "Count", "% of parent", "Total talk time", "Avg agent time (n calls)"].map((h, i) => <th key={h} className={i ? "r" : ""} style={{ cursor: "default" }}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map(({ node, parent, depth }) => {
            const n = node.items.length;
            const open = () => (kind === "calls" ? ui.openCalls(node.label, node.items as unknown as Call[]) : ui.openSellers(node.label, node.items as unknown as SellerView[]));
            return (
              <tr key={node.key} className="click" onClick={open}>
                <td style={{ paddingLeft: 10 + depth * 18 }}>{node.label}</td>
                <td className="r num">{num(n)}</td>
                <td className="r num">{parent ? pct(n / parent.items.length) : ""}</td>
                <td className="r num">{dur(sum(node.calls, (c) => c.talkSec))}</td>
                <td className="r num">{node.calls.length ? `${dur(sum(node.calls, (c) => c.agentSec) / node.calls.length)} (${num(node.calls.length)})` : "–"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function Stages({ calls, views, hasList, settings }: TabProps) {
  const ui = useUi();
  const cf = useMemo(() => callFunnel(calls, settings.quickDropSec, settings.redialGapMin), [calls, settings.quickDropSec, settings.redialGapMin]);
  const sf = useMemo(() => (hasList ? sellerFunnel(views, settings.attemptsN) : null), [views, hasList, settings.attemptsN]);
  const attempts = useMemo(() => {
    const m = new Map<number, SellerView[]>();
    for (const v of views) if (v.attempts) { const l = m.get(v.attempts); if (l) l.push(v); else m.set(v.attempts, [v]); }
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  }, [views]);
  return (
    <div>
      <SectionTitle title="Call funnel" sub={`Each level adds up to its parent. Quick drop = connected with under ${settings.quickDropSec}s talk. Back-to-back redial = not connected and placed within ${settings.redialGapMin} min of the previous call to the same number that day. Click a block for its calls.`} />
      <Card><Funnel root={cf} kind="calls" empty="No calls in this selection." /><div style={{ marginTop: 12 }}><StageTable root={cf} kind="calls" /></div></Card>
      <SectionTitle title="Seller funnel" sub={`Needs the seller list. Best disposition per connected seller: Interested > Callback Requested > Not Interested > Call Picked Disconnected > Ringing Not Responding > Not Reachable Switched Off > no disposition. Unreachable = never connected, with ${settings.attemptsN}+ separate attempts on one day (calls within ${settings.redialGapMin} min of each other count once).`} />
      {sf ? (
        <>
          <Card><Funnel root={sf} kind="sellers" empty="No sellers in this selection." /><div style={{ marginTop: 12 }}><StageTable root={sf} kind="sellers" /></div></Card>
          <SectionTitle title="Attempts per seller" sub={`Attempted sellers by number of calls in the selection (all calls, redials included). Unreachable is in the funnel above.`} />
          <Card><HBars data={attempts.map(([n, vs]) => ({ name: `${n} attempt${n === 1 ? "" : "s"}`, value: vs.length }))} onPick={(name) => { const n = parseInt(name, 10); ui.openSellers(name, attempts.find(([k]) => k === n)?.[1] ?? []); }} /></Card>
        </>
      ) : <Card><Empty>Upload a seller list to see the seller funnel.</Empty></Card>}
    </div>
  );
}
