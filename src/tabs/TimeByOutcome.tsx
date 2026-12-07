import { useMemo } from "react";
import { Card, Empty, SectionTitle } from "../components/ui";
import { useUi } from "../components/UiContext";
import { TALK_BANDS, dur, timeByOutcome } from "../data/metrics";
import type { Call } from "../data/types";
import { BAR, BAR_SOFT } from "../lib/theme";
import { num, pct } from "../lib/format";
import type { TabProps } from "./common";

type R = ReturnType<typeof timeByOutcome>[number];
/** One labelled bar per outcome: value, with n printed on every bar. */
function Bars({ rows, value, color, onPick }: { rows: R[]; value: (r: R) => number | null; color: string; onPick: (r: { label: string; calls: Call[] }) => void }) {
  const vals = rows.map((r) => value(r) ?? 0);
  const max = Math.max(1, ...vals);
  return (
    <div>
      {rows.map((r, i) => (
        <button key={r.key} className="vbar hb" style={{ width: "100%", textAlign: "left" }} onClick={() => onPick(r)} title={`${r.label}: ${dur(vals[i])} (n=${r.n})`}>
          <span>{r.label}</span>
          <span className="track"><span className="fill" style={{ width: `${(vals[i] / max) * 100}%`, background: color }} /></span>
          <span className="val"><b>{dur(vals[i])}</b> <span className="muted">n={num(r.n)}</span></span>
        </button>
      ))}
    </div>
  );
}

export default function TimeByOutcome({ calls, settings }: TabProps) {
  const ui = useUi();
  const rows = useMemo(() => timeByOutcome(calls, settings.quickDropSec), [calls, settings.quickDropSec]);
  const con = calls.filter((c) => c.connected);
  const bands = TALK_BANDS.map((b) => ({ ...b, calls: con.filter((c) => b.test(c.talkSec)) }));
  const pick = (r: { label: string; calls: Call[] }) => ui.openCalls(r.label, r.calls);
  if (!con.length) return <Card><Empty>No connected calls in this selection.</Empty></Card>;
  return (
    <div>
      <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>Connected calls only. Every average is shown with its number of calls (n). Not Interested is split at {settings.quickDropSec}s of talk time.</p>
      <div className="grid g2">
        <Card title="Talk time per call" sub="Average (dark) and median (light)">
          <div className="lbl">Average</div><Bars rows={rows} value={(r) => r.avgTalk} color={BAR} onPick={pick} />
          <div className="lbl" style={{ marginTop: 10 }}>Median</div><Bars rows={rows} value={(r) => r.medTalk} color={BAR_SOFT} onPick={pick} />
        </Card>
        <Card title="Agent time per call" sub="Average (dark) and median (light)">
          <div className="lbl">Average</div><Bars rows={rows} value={(r) => r.avgAgent} color={BAR} onPick={pick} />
          <div className="lbl" style={{ marginTop: 10 }}>Median</div><Bars rows={rows} value={(r) => r.medAgent} color={BAR_SOFT} onPick={pick} />
        </Card>
      </div>
      <SectionTitle title="Talk-time distribution" sub={`${num(con.length)} connected calls`} />
      <Card>
        {bands.map((b) => (
          <button key={b.key} className="vbar hb" style={{ width: "100%", textAlign: "left" }} onClick={() => ui.openCalls(`Talk ${b.label}`, b.calls)}>
            <span>{b.label}</span>
            <span className="track"><span className="fill" style={{ width: `${(b.calls.length / con.length) * 100}%`, background: BAR }} /></span>
            <span className="val"><b>{num(b.calls.length)}</b> <span className="muted">{pct(b.calls.length / con.length)}</span></span>
          </button>
        ))}
      </Card>
    </div>
  );
}
