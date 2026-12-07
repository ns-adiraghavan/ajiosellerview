import { useMemo } from "react";
import { Card, SectionTitle, Tag } from "../components/ui";
import { useUi } from "../components/UiContext";
import { DQ, EXCL_LABEL, SELLER_DQ, excludedCalls, mins, reconcile, sellerViews } from "../data/metrics";
import { num } from "../lib/format";
import type { TabProps } from "./common";

function Item({ title, detail, n, onOpen, tone }: { title: string; detail: string; n: number; onOpen?: () => void; tone?: "warn" | "crit" }) {
  return (
    <div style={{ display: "flex", gap: 12, alignItems: "center", padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
      <div style={{ flex: 1 }}><b>{title}</b><div className="muted" style={{ fontSize: 12 }}>{detail}</div></div>
      {n ? <button className="btn sm" onClick={onOpen} disabled={!onOpen}><Tag tone={tone}>{num(n)}</Tag> Open</button> : <Tag tone={"good" as never}>0</Tag>}
    </div>
  );
}

export default function DataQuality({ calls, allCalls, sellers, views, filters, idx, meta, hasList, settings }: TabProps) {
  const ui = useUi();
  const excl = useMemo(() => excludedCalls(allCalls, filters), [allCalls, filters]);
  const exclBy = Object.keys(EXCL_LABEL).map((k) => ({ k, cs: excl.filter((c) => c.excl === k) }));
  const unmatched = calls.filter((c) => c.pid != null && !idx.has(c.pid));
  const rec = useMemo(() => reconcile(allCalls, filters), [allCalls, filters]);
  const mob = rec.steps.find((s) => s.key === "agentMobile")!;
  const exclKeys = Object.keys(EXCL_LABEL);
  return (
    <div className="grid">
    <Card title="Reconciliation: rows read → calls in metrics" sub="Every excluded call stays stored and can be opened here. Date window applies; agent and list filters do not.">
      {mob.calls.length > 0 && (
        <div className="callout" style={{ marginBottom: 10 }}>
          <b>⚑ {mob.calls.length} call{mob.calls.length === 1 ? "" : "s"} to agents' own mobiles excluded</b> ({mob.connected} connected, {mob.notConnected} not connected, {new Set(mob.calls.map((c) => c.pid)).size} number{new Set(mob.calls.map((c) => c.pid)).size === 1 ? "" : "s"}).
          {" "}The dialled number appears in the agent-name field as an agent's mobile, so these are treated as internal calls. Agent counts, connected / not-connected totals and time below exclude them.
          {" "}<button className="link" onClick={() => ui.openCalls("Excluded: calls to agents' own mobiles", mob.calls)}>Open these calls</button>
        </div>
      )}
      <div className="tbl-wrap">
        <table className="t compact">
          <thead><tr>{["Step", "Calls", "Connected", "Not connected", "Agent time", "Talk time"].map((h, i) => <th key={h} className={i ? "r" : ""} style={{ cursor: "default" }}>{h}</th>)}</tr></thead>
          <tbody>
            {rec.steps.map((s) => (
              <tr key={s.key} className="click" onClick={() => s.calls.length && ui.openCalls(s.label.replace(/^[−=] /, ""), s.calls)} style={s.key === "metrics" || s.key === "read" ? { fontWeight: 700 } : undefined}>
                <td>{s.label}</td><td className="r num">{num(s.calls.length)}</td><td className="r num">{num(s.connected)}</td><td className="r num">{num(s.notConnected)}</td>
                <td className="r num">{mins(s.agentSec)}</td><td className="r num">{mins(s.talkSec)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="lbl" style={{ margin: "12px 0 6px" }}>By agent</div>
      <div className="tbl-wrap">
        <table className="t compact">
          <thead><tr><th style={{ cursor: "default" }}>Agent</th><th className="r" style={{ cursor: "default" }}>Rows read</th>{exclKeys.map((k) => <th key={k} className="r" style={{ cursor: "default" }}>− {EXCL_LABEL[k]}</th>)}<th className="r" style={{ cursor: "default" }}>= In metrics</th></tr></thead>
          <tbody>
            {rec.byAgent.map((a) => (
              <tr key={a.agent}><td>{a.agent}</td><td className="r num">{num(a.read)}</td>{exclKeys.map((k) => <td key={k} className="r num">{a.excluded[k] ? <Tag tone="warn">{num(a.excluded[k])}</Tag> : <span className="muted">0</span>}</td>)}<td className="r num"><b>{num(a.inMetrics)}</b></td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
    <div className="grid g2">
      <Card title="Call tagging" sub="Shown for review; never corrected automatically.">
        {DQ.map((d) => { const cs = calls.filter((c) => c.flags.includes(d.code)); return <Item key={d.code} title={d.title} detail={d.detail} n={cs.length} tone="warn" onOpen={() => ui.openCalls(d.title, cs)} />; })}
      </Card>
      <Card title="Excluded from metrics" sub={`${num(excl.length)} calls in the date window. Exclude list and agent alias map: Admin › Settings.`}>
        {exclBy.map(({ k, cs }) => <Item key={k} title={EXCL_LABEL[k]} detail={k === "agentMobile" ? "The dialled number appears in the agent-name field as an agent's own mobile." : k === "test" ? "Notes contain the word test." : "Admin-maintained list."} n={cs.length} onOpen={() => ui.openCalls(`Excluded: ${EXCL_LABEL[k]}`, cs)} />)}
      </Card>
      <Card title="Seller list" sub={hasList ? `${num(meta.sellers?.rows ?? 0)} rows · phone column: ${meta.sellers?.phoneColumn ?? "–"}` : "No seller list uploaded."}>
        {SELLER_DQ.map((d) => { const ss = sellers.filter((s) => s.flags.includes(d.code)); return <Item key={d.code} title={d.title} detail={d.detail} n={ss.length} tone="warn" onOpen={() => ui.openSellers(d.title, sellerViews(ss, calls, settings.attemptsN))} />; })}
        {hasList && (() => { const b2b = views.filter((v) => v.reach === "backToBack"); return <Item title="False Unreachable: back-to-back only" detail={`Never connected; ${settings.attemptsN}+ calls on a day, but fewer than ${settings.attemptsN} separate attempts (calls within ${settings.redialGapMin} min count once). Not counted as Unreachable.`} n={b2b.length} tone="warn" onOpen={() => ui.openSellers("False Unreachable: back-to-back only", b2b)} />; })()}
        {hasList && <Item title="Called numbers not in the list" detail="Listed under Sellers › Not in list." n={new Set(unmatched.map((c) => c.pid)).size} onOpen={() => ui.openCalls("Calls to numbers not in the list", unmatched)} />}
      </Card>
      <Card title="Ingest">
        <SectionTitle title="Call report" />
        <div className="muted" style={{ fontSize: 12.5 }}>{meta.calls ? `${num(meta.calls.rows)} calls stored · ${num(meta.calls.excluded ?? 0)} excluded · ${num(meta.calls.agentMobiles ?? 0)} agent mobiles recognised · version ${meta.calls.versionId}` : "No call report uploaded."}</div>
        <SectionTitle title="Seller list" />
        <div className="muted" style={{ fontSize: 12.5 }}>{meta.sellers ? `${num(meta.sellers.rows)} sellers · public columns: ${(meta.sellers.columns ?? []).join(", ") || "none"} · private columns: ${meta.sellers.privateColumns?.length ?? 0} · version ${meta.sellers.versionId}` : "No seller list uploaded."}</div>
      </Card>
    </div>
    </div>
  );
}
