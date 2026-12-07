// Branching funnel, drawn like the AJIO InterestFunnel: each block shows count and % of its parent,
// children add up to the parent, empty branches are hidden, and every block opens its call or seller list.
import { useUi } from "./UiContext";
import { Empty } from "./ui";
import { dur, sum, type Node, type SellerView } from "../data/metrics";
import type { Call } from "../data/types";
import { num } from "../lib/format";

const share = (n: number, of: number) => {
  if (!of) return "";
  const p = (n / of) * 100;
  return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`;
};

function Branch<T>({ node, parent, path, kind, inherited }: { node: Node<T>; parent?: Node<T>; path: string[]; kind: "calls" | "sellers"; inherited: string }) {
  const ui = useUi();
  const tone = node.tone ?? inherited;
  const n = node.items.length;
  const pn = parent?.items.length ?? 0;
  const pct = parent ? share(n, pn) : "";
  const width = parent && pn ? (n / pn) * 100 : 100;
  const kids = node.children.filter((c) => c.items.length > 0);
  const leaves = kids.length > 0 && kids.every((k) => !k.children.some((c) => c.items.length));
  const title = [...path, node.label].join(" › ");
  const sub = parent ? `${pct} of ${parent.label}` : undefined;
  const talk = sum(node.calls, (c) => c.talkSec);
  const avgAgent = node.calls.length ? sum(node.calls, (c) => c.agentSec) / node.calls.length : null;
  const open = () => (kind === "calls" ? ui.openCalls(title, node.items as unknown as Call[], sub) : ui.openSellers(title, node.items as unknown as SellerView[], sub));
  const desc = `${node.label}: ${n} ${kind}${sub ? `, ${sub}` : ""}. Talk ${dur(talk)}, average agent time ${dur(avgAgent)} (n=${node.calls.length} calls).`;
  return (
    <div className="fn-node">
      <div className={`fn-block fn-${tone}`}>
        <button type="button" className="fn-hit" onClick={open} aria-label={`${desc} Open the list.`} title={[desc, node.help].filter(Boolean).join("\n")} />
        <span className="fn-l">{node.label}</span>
        <span className="fn-p">{pct}</span>
        <span className="fn-v">{num(n)}</span>
        <span className="fn-bar" aria-hidden="true"><i style={{ width: `${width}%` }} /></span>
        <span className="fn-m muted">talk {dur(talk)} · avg agent {dur(avgAgent)}</span>
      </div>
      {kids.length > 0 && (leaves
        ? <div className="fn-kids"><div className="fn-node"><Leaves kids={kids} parent={node} path={parent ? [...path, node.label] : []} kind={kind} inherited={tone} /></div></div>
        : (
          <div className="fn-kids">
            {kids.map((k) => <Branch key={k.key} node={k} parent={node} path={parent ? [...path, node.label] : []} kind={kind} inherited={tone} />)}
          </div>
        ))}
    </div>
  );
}

/** End-of-line branches: one compact panel of rows (label, count, % of parent, bar) instead of a block each. */
function Leaves<T>({ kids, parent, path, kind, inherited }: { kids: Node<T>[]; parent: Node<T>; path: string[]; kind: "calls" | "sellers"; inherited: string }) {
  const ui = useUi();
  const pn = parent.items.length;
  return (
    <div className="fn-list">
      {kids.map((k) => {
        const n = k.items.length, pct = share(n, pn), sub = `${pct} of ${parent.label}`;
        const talk = sum(k.calls, (c) => c.talkSec);
        const avgAgent = k.calls.length ? sum(k.calls, (c) => c.agentSec) / k.calls.length : null;
        const title = [...path, parent.label, k.label].join(" › ");
        const desc = `${k.label}: ${n} ${kind}, ${sub}. Talk ${dur(talk)}, average agent time ${dur(avgAgent)} (n=${k.calls.length} calls).`;
        const open = () => (kind === "calls" ? ui.openCalls(title, k.items as unknown as Call[], sub) : ui.openSellers(title, k.items as unknown as SellerView[], sub));
        return (
          <button key={k.key} type="button" className={`fn-li fn-${k.tone ?? inherited}`} onClick={open} aria-label={`${desc} Open the list.`} title={[desc, k.help].filter(Boolean).join("\n")}>
            <span className="fn-li-l">{k.label}</span>
            <span className="fn-li-v">{num(n)}</span>
            <span className="fn-li-p">{pct}</span>
            <span className="fn-li-bar" aria-hidden="true"><i style={{ width: `${pn ? (n / pn) * 100 : 0}%` }} /></span>
            <span className="fn-li-m">talk {dur(talk)} · avg agent {dur(avgAgent)}</span>
          </button>
        );
      })}
    </div>
  );
}

export default function Funnel<T>({ root, kind, empty }: { root: Node<T>; kind: "calls" | "sellers"; empty: string }) {
  if (!root.items.length) return <Empty>{empty}</Empty>;
  return <div className="fn"><Branch node={root} path={[]} kind={kind} inherited="root" /></div>;
}
