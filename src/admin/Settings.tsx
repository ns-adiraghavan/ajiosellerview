// Admin-editable rules: thresholds and keywords (public/data/settings.json), agent alias map (data/agents.json)
// and the exclude list (data/exclude.json, private: phone numbers). Saving triggers a rebuild in the Action.
import { useEffect, useState } from "react";
import { Card } from "../components/ui";
import { GITHUB } from "../config";
import { getFile, updateJson } from "../lib/github";
import { normPhone } from "../lib/ingest/merge";
import { uniq } from "../data/metrics";
import type { Call, Settings as S } from "../data/types";

export default function Settings({ token, settings, calls, onChanged }: { token: string; settings: S; calls: Call[]; onChanged: () => void }) {
  const [quick, setQuick] = useState(String(settings.quickDropSec));
  const [n, setN] = useState(String(settings.attemptsN));
  const [gap, setGap] = useState(String(settings.redialGapMin ?? 30));
  const [kw, setKw] = useState(settings.rejectionNoteKeywords.join("\n"));
  const [aliases, setAliases] = useState<[string, string][]>([]);
  const [excl, setExcl] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [msg, setMsg] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) return;
    (async () => {
      try {
        const [a, e] = await Promise.all([getFile(GITHUB.agentsPath, token), getFile(GITHUB.excludePath, token)]);
        setAliases(Object.entries((a ? JSON.parse(a.text).aliases : {}) ?? {}) as [string, string][]);
        setExcl(((e ? JSON.parse(e.text).numbers : []) ?? []).join("\n"));
        setLoaded(true);
      } catch (x) { setErr((x as Error).message); }
    })();
  }, [token]);

  async function run(what: string, fn: () => Promise<unknown>) {
    setBusy(true); setErr(""); setMsg("");
    try { await fn(); setMsg(`${what} saved. The pipeline rebuilds the dashboard in about a minute.`); onChanged(); } catch (x) { setErr((x as Error).message); }
    setBusy(false);
  }
  const saveRules = () => run("Thresholds", () => updateJson<S>(GITHUB.settingsPath, token, (cur) => ({ ...settings, ...(cur ?? {}),
    quickDropSec: Math.max(1, parseInt(quick, 10) || 15), attemptsN: Math.max(1, parseInt(n, 10) || 3),
    redialGapMin: Math.max(1, parseInt(gap, 10) || 30),
    rejectionNoteKeywords: kw.split("\n").map((s) => s.trim()).filter(Boolean) }), "settings: thresholds"));
  const saveAliases = () => run("Agent aliases", () => updateJson(GITHUB.agentsPath, token, () => ({ aliases: Object.fromEntries(aliases.filter(([a, b]) => a.trim() && b.trim()).map(([a, b]) => [a.trim(), b.trim()])) }), "settings: agent aliases"));
  const badExcl = excl.split("\n").map((s) => s.trim()).filter((s) => s && !normPhone(s));
  const saveExcl = () => run("Exclude list", () => updateJson(GITHUB.excludePath, token, () => ({ numbers: uniq(excl.split("\n").map((s) => normPhone(s.trim()))) }), "settings: exclude list"));
  const agents = uniq(calls.map((c) => c.agent));

  if (!token) return <Card title="Settings"><div className="callout">Connect the GitHub token (Upload tab) to edit settings.</div></Card>;
  return (
    <div className="grid g2">
      <Card title="Thresholds" sub="Used across every tab.">
        <div className="form-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <label>Quick drop: talk time under (seconds)<div className="field"><input className="plain" inputMode="numeric" value={quick} onChange={(e) => setQuick(e.target.value.replace(/\D/g, ""))} /></div></label>
          <label>Unreachable: separate attempts in one day<div className="field"><input className="plain" inputMode="numeric" value={n} onChange={(e) => setN(e.target.value.replace(/\D/g, ""))} /></div></label>
          <label>Back-to-back redial: within (minutes) of the previous call to the number<div className="field"><input className="plain" inputMode="numeric" value={gap} onChange={(e) => setGap(e.target.value.replace(/\D/g, ""))} /></div></label>
        </div>
        <label style={{ display: "block", marginTop: 10 }}>Rejection / wrong-person words in Notes (one per line). An Interested or Callback Requested call whose note contains one is flagged in Data quality.
          <div className="field"><textarea className="plain" rows={7} style={{ width: "100%" }} value={kw} onChange={(e) => setKw(e.target.value)} /></div></label>
        <button className="btn primary" style={{ marginTop: 10 }} disabled={busy} onClick={saveRules}>Save thresholds</button>
      </Card>
      <Card title="Agent alias map" sub={`Merge names that refer to one person. The name is read before the first "(" or "-Extension". Current names: ${agents.join(", ") || "none"}.`}>
        {!loaded ? <div className="muted">Loading…</div> : (
          <>
            {aliases.map(([a, b], i) => (
              <div key={i} style={{ display: "flex", gap: 6, marginBottom: 6 }}>
                <div className="field" style={{ flex: 1 }}><input className="plain" placeholder="Name as it appears" value={a} onChange={(e) => setAliases(aliases.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))} /></div>
                <span style={{ alignSelf: "center" }}>→</span>
                <div className="field" style={{ flex: 1 }}><input className="plain" placeholder="Show as" value={b} onChange={(e) => setAliases(aliases.map((x, j) => (j === i ? [x[0], e.target.value] : x)))} /></div>
                <button className="btn sm" onClick={() => setAliases(aliases.filter((_, j) => j !== i))} aria-label="Remove alias">✕</button>
              </div>
            ))}
            <div style={{ display: "flex", gap: 8 }}><button className="btn sm" onClick={() => setAliases([...aliases, ["", ""]])}>+ Add alias</button><button className="btn sm primary" disabled={busy} onClick={saveAliases}>Save aliases</button></div>
          </>
        )}
      </Card>
      <Card title="Exclude list" sub="Internal or test numbers, one per line. Calls to them stay stored but are kept out of metrics and listed in Data quality. Stored privately in the repo (not served to the site).">
        {!loaded ? <div className="muted">Loading…</div> : (
          <>
            <div className="field"><textarea className="plain" rows={8} style={{ width: "100%" }} value={excl} onChange={(e) => setExcl(e.target.value)} /></div>
            {badExcl.length > 0 && <div className="callout bad" style={{ marginTop: 6 }}>{badExcl.length} line(s) are not valid 10-digit numbers and will be dropped.</div>}
            <button className="btn primary" style={{ marginTop: 10 }} disabled={busy} onClick={saveExcl}>Save exclude list</button>
          </>
        )}
      </Card>
      {(msg || err) && <div className={`callout ${err ? "bad" : "good"}`}>{err || msg}</div>}
    </div>
  );
}
