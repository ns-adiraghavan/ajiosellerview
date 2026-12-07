import { useMemo } from "react";
import MultiSelect from "./MultiSelect";
import { NO_FILTERS, attrActive, uniq, type Filters } from "../data/metrics";
import type { Call, SellerRow } from "../data/types";

interface Props {
  filters: Filters; setFilters: (f: Filters) => void; calls: Call[]; sellers: SellerRow[]; sellerColumns: string[];
  shown: number; bounds: [string, string] | null;
}
export default function FilterBar({ filters: f, setFilters, calls, sellers, sellerColumns, shown, bounds }: Props) {
  const agents = useMemo(() => uniq(calls.filter((c) => !c.excl).map((c) => c.agent ?? "(unknown)")), [calls]);
  const attrVals = useMemo(() => (f.attrCol ? uniq(sellers.map((s) => s.attrs[f.attrCol!] || "(blank)")) : []), [sellers, f.attrCol]);
  const end = bounds?.[1] ?? null;
  const dirty = f.from || f.to || f.agents.length || attrActive(f);
  const total = calls.filter((c) => !c.excl).length;
  return (
    <div className="filterbar">
      <div className="row">
        <div className="field" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span className="lbl">From</span><input type="date" className="plain" style={{ width: 128 }} value={f.from ?? ""} min={bounds?.[0]} max={bounds?.[1]} onChange={(e) => setFilters({ ...f, from: e.target.value || null })} aria-label="From date" />
          <span className="lbl">To</span><input type="date" className="plain" style={{ width: 128 }} value={f.to ?? ""} min={bounds?.[0]} max={bounds?.[1]} onChange={(e) => setFilters({ ...f, to: e.target.value || null })} aria-label="To date" />
        </div>
        <div className="seg">
          <button onClick={() => setFilters({ ...f, from: null, to: null })}>All dates</button>
          <button disabled={!end} onClick={() => end && setFilters({ ...f, from: end, to: end })}>Latest day</button>
        </div>
        <div style={{ minWidth: 170 }}><MultiSelect label="Agents" options={agents} selected={f.agents} onChange={(v) => setFilters({ ...f, agents: v })} /></div>
        {sellerColumns.length > 0 && (
          <>
            <div className="field"><select className="plain" value={f.attrCol ?? ""} onChange={(e) => setFilters({ ...f, attrCol: e.target.value || null, attrValues: [] })} aria-label="Seller list attribute">
              <option value="">List attribute…</option>{sellerColumns.map((c) => <option key={c} value={c}>{c}</option>)}
            </select></div>
            {f.attrCol && <div style={{ minWidth: 170 }}><MultiSelect label={f.attrCol} options={attrVals} selected={f.attrValues} onChange={(v) => setFilters({ ...f, attrValues: v })} /></div>}
          </>
        )}
        {dirty ? <button className="btn" onClick={() => setFilters(NO_FILTERS)}>✕ Clear all</button> : null}
        <span className="muted" style={{ marginLeft: "auto", fontSize: 12 }}>{shown.toLocaleString("en-IN")} of {total.toLocaleString("en-IN")} calls in metrics{attrActive(f) ? " · list filter keeps calls to matching sellers" : ""}</span>
      </div>
    </div>
  );
}
