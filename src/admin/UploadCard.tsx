// One upload card per input (call report / seller list). Every upload goes through a preview:
// counts of New / Backfill / Conflict / Unchanged / Excluded against the stored data, the three
// checkboxes, a cell-level CSV, then commit (meta.json first, data file last: only the data path triggers the Action).
import { useEffect, useMemo, useRef, useState } from "react";
import { Card, Tag } from "../components/ui";
import Progress, { type Pending } from "./Progress";
import { GITHUB } from "../config";
import { b64FromString, getFile, getRaw, putFile } from "../lib/github";
import { readTable, toCsv, type Row, type Table } from "../lib/ingest/table";
import { cellsCsv, previewCalls, previewSellers, type Preview } from "../lib/ingest/preview";
import { resolveMapping } from "../lib/ingest/sellers";
import { EXCL_LABEL } from "../data/metrics";
import { fmtDate, fmtDateTime, num } from "../lib/format";
import type { InputKind, Manifest, Meta, SellerMapping, Settings } from "../data/types";

interface Props { kind: InputKind; token: string; meta: Meta | null; manifest: Manifest | null; settings: Settings; who: string; onDone: () => void; onHistory: () => void }

function saveText(name: string, text: string) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" })); a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

export default function UploadCard({ kind, token, meta, manifest, settings, who, onDone, onHistory }: Props) {
  const isCalls = kind === "calls";
  const info = isCalls ? meta?.calls : meta?.sellers;
  const store = manifest?.[kind];
  const active = store?.versions.find((v) => v.id === store.activeId) ?? null;
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [table, setTable] = useState<Table | null>(null);
  const [newList, setNewList] = useState(false);
  const [stored, setStored] = useState<Record<string, Row> | null>(null);
  const [exclude, setExclude] = useState<string[]>([]);
  const [year, setYear] = useState("");
  const [mapping, setMapping] = useState<SellerMapping | null>(null);
  const [mapSource, setMapSource] = useState<string | null>(null);
  const [pv, setPv] = useState<{ preview: Preview | null; error?: string | null; extra: Record<string, unknown> } | null>(null);
  const [applyBackfill, setApplyBackfill] = useState(true);
  const [applyOverwrite, setApplyOverwrite] = useState(true);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [job, setJob] = useState<Pending | null>(null);

  function reset() { setFile(null); setTable(null); setPv(null); setErr(""); setNote(""); setYear(""); setMapping(null); setApplyBackfill(true); setApplyOverwrite(true); if (input.current) input.current.value = ""; }

  async function pick(f: File | undefined, asNewList = false) {
    if (!f) return;
    reset(); setFile(f); setNewList(asNewList); setJob(null);
    try {
      setBusy(true);
      const t = await readTable(f);
      if (!t.headers.length) throw new Error("The file is empty.");
      setTable(t);
      // stored state of the active version (private repo path, read with the token)
      let st: Record<string, Row> = {};
      if (active && token) st = (JSON.parse(await (await getRaw(active.state, token)).text()).rows ?? {}) as Record<string, Row>;
      else if (active && !token) throw new Error("Connect the GitHub token first: the preview compares the file with the stored data.");
      setStored(st);
      if (isCalls && token) { const ex = await getFile(GITHUB.excludePath, token); setExclude(ex ? (JSON.parse(ex.text).numbers ?? []) : []); }
      if (!isCalls) { const m = resolveMapping(t, settings.sellerColumns); setMapping(m.mapping); setMapSource(m.source); }
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  // recompute the preview whenever the inputs to it change
  useEffect(() => {
    let live = true;
    (async () => {
      if (!table || !file || !stored) return;
      if (isCalls) {
        const r = previewCalls(table, file.name, year.trim() || null, stored, exclude);
        if (live) setPv({ preview: r.preview, error: r.parse.error ?? (r.parse.rowsWithoutYear ? "no-year" : null), extra: { parse: r.parse } });
      } else if (mapping) {
        const r = await previewSellers(table, mapping, stored, newList);
        if (live) setPv({ preview: r.preview, extra: { shared: r.keyed.shared, invalid: r.keyed.invalid, cleaned: r.keyed.cleaned } });
      } else if (live) setPv({ preview: null, error: "No phone column was found. Choose it below.", extra: {} });
    })();
    return () => { live = false; };
  }, [table, file, stored, exclude, year, mapping, newList, isCalls]);

  const c = pv?.preview?.counts;
  const willChange = !!c && (c.new > 0 || (applyBackfill && c.backfillCells > 0) || (applyOverwrite && c.conflictCells > 0) || newList);
  const parse = pv?.extra.parse as ReturnType<typeof previewCalls>["parse"] | undefined;
  const needYear = pv?.error === "no-year";
  const blocking = pv?.error && pv.error !== "no-year" ? pv.error : null;

  async function commit() {
    if (!file || !table || !c) return;
    setBusy(true); setErr("");
    try {
      const since = Date.now();
      const m: Record<string, unknown> = { uploader: who, filename: file.name, note: note.trim(), ts: new Date().toISOString(), applyBackfill, applyOverwrite };
      if (isCalls && parse?.yearSource === "entered") m.year = year.trim();
      if (!isCalls) { m.mapping = mapping; m.mode = newList ? "new" : "merge"; }
      const paths = GITHUB.incoming[kind];
      await putFile(paths.meta, b64FromString(JSON.stringify(m, null, 2) + "\n"), `upload meta (${kind}): ${file.name}`, token);
      // seller lists are normalised to CSV in the browser so the pipeline reads one format
      const body = isCalls && /\.csv$/i.test(file.name) ? await file.text() : toCsv(table.headers, table.rows);
      await putFile(paths.data, b64FromString(body), `upload ${kind}: ${file.name} by ${who}`, token);
      setJob({ since, prevVersion: meta?.versionId ?? null, label: `${newList ? "Starting a new list from" : "Merging"} ${file.name}` });
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  const mapCols = table?.headers ?? [];
  const S = useMemo(() => [
    ["New rows", c?.new, "good"], ["Backfill", c ? `${num(c.backfill)} rows · ${num(c.backfillCells)} cells` : null, "blue"],
    ["Conflict", c ? `${num(c.conflict)} rows · ${num(c.conflictCells)} cells` : null, c?.conflict ? "warn" : undefined], ["Unchanged", c?.unchanged, undefined],
    ...(isCalls ? [["Excluded (test / internal)", c?.excluded, c?.excluded ? "warn" : undefined]] : []),
  ] as [string, number | string | null | undefined, "good" | "blue" | "warn" | undefined][], [c, isCalls]);

  return (
    <Card title={isCalls ? "Call report" : "Seller list"} sub={isCalls ? "Tata Tele call report CSV. Rows are matched by Call ID." : "Any seller list (xlsx or csv). Rows are matched by phone (last 10 digits)."}>
      <div className="stat-row">
        {info ? (
          <>
            <span>Last upload: <b>{fmtDateTime(info.ts)}</b> by {info.uploader ?? "unknown"}</span>
            <span className="muted" title={info.filename ?? ""}>{info.filename}</span>
            <span><b>{num(info.rows)}</b> {isCalls ? "calls" : "sellers"}</span>
            {isCalls && info.dateRange && <span>{fmtDate(info.dateRange[0])} – {fmtDate(info.dateRange[1])}</span>}
          </>
        ) : <span className="muted">Nothing uploaded yet.</span>}
      </div>
      <input ref={input} type="file" accept={isCalls ? ".csv" : ".xlsx,.xlsm,.xls,.csv"} hidden onChange={(e) => pick(e.target.files?.[0], newList)} />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className="btn primary" disabled={busy} onClick={() => { setNewList(false); input.current?.click(); }}>⬆ Upload</button>
        {!isCalls && <button className="btn" disabled={busy || !store?.versions.length} title="Replace the current list with another campaign's list. The current list is kept as a version." onClick={() => { setNewList(true); input.current?.click(); }}>Start new list</button>}
        <button className="btn" onClick={onHistory}>History</button>
        <button className="btn" onClick={onHistory} disabled={!store || store.versions.length < 2} title="Pick a version in History and choose Restore">↺ Restore</button>
      </div>

      {file && (
        <div style={{ marginTop: 14, borderTop: "1px solid var(--line)", paddingTop: 12 }}>
          <div><b>{file.name}</b> <span className="muted">· {(file.size / 1024).toFixed(0)} KB · {num(table?.rows.length ?? 0)} rows read</span> {newList && <Tag tone="warn">New list: replaces the current one</Tag>}</div>
          {busy && !pv && <div className="muted" style={{ marginTop: 8 }}>Reading the file and the stored data…</div>}
          {blocking && <div className="callout bad" style={{ marginTop: 10 }}>{blocking}</div>}
          {needYear && (
            <div className="callout" style={{ marginTop: 10 }}>The report has no year (no Call Flow timestamps and none in the filename). Enter the year of these calls:
              <div className="field" style={{ width: 110, marginTop: 6 }}><input className="plain" inputMode="numeric" placeholder="2026" value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, "").slice(0, 4))} /></div></div>
          )}
          {!isCalls && table && (
            <div style={{ marginTop: 10 }}>
              <div className="lbl">Column mapping {mapSource === "remembered" ? "(remembered from last upload)" : mapSource === "detected" ? "(auto-detected: confirm or change)" : ""}</div>
              <div className="form-grid" style={{ gridTemplateColumns: "minmax(200px, 320px)", marginTop: 6 }}>
                <label>Phone column<div className="field"><select className="plain" value={mapping?.phone ?? ""} onChange={(e) => setMapping(e.target.value ? { phone: e.target.value, private: Array.from(new Set([...(mapping?.private ?? []).filter((p) => p !== mapping?.phone), e.target.value])) } : null)}>
                  <option value="">Choose…</option>{mapCols.map((h) => <option key={h} value={h}>{h}</option>)}</select></div></label>
              </div>
              {mapping && <div style={{ marginTop: 8, fontSize: 12.5 }}>
                <div className="muted">Private columns go to the contact file only (brands, names, emails, phones); the rest are shown and searchable as seller attributes.</div>
                <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 4 }}>{mapCols.map((h) => (
                  <label key={h} style={{ display: "flex", gap: 4, alignItems: "center" }}><input type="checkbox" disabled={h === mapping.phone} checked={mapping.private.includes(h) || h === mapping.phone} onChange={(e) => setMapping({ ...mapping, private: e.target.checked ? [...mapping.private, h] : mapping.private.filter((x) => x !== h) })} />{h} <span className="muted">{mapping.private.includes(h) || h === mapping.phone ? "private" : "public"}</span></label>
                ))}</div>
              </div>}
            </div>
          )}
          {c && (
            <>
              <table className="t compact" style={{ marginTop: 10, maxWidth: 520 }}>
                <tbody>{S.map(([l, v, tone]) => <tr key={l}><td>{l}</td><td className="r num">{tone && v ? <Tag tone={tone}>{typeof v === "number" ? num(v) : v}</Tag> : typeof v === "number" ? num(v) : v ?? "–"}</td></tr>)}</tbody>
              </table>
              {isCalls && c.excluded > 0 && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Excluded calls are stored and listed under Data quality, but kept out of every metric: {Object.entries(pv!.preview!.excludedBy).map(([k, n]) => `${EXCL_LABEL[k]} ${n}`).join(" · ")}.</div>}
              {isCalls && parse && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Year {parse.year ?? "–"} (from {parse.yearSource ?? "–"}){parse.dateRange ? ` · ${fmtDate(parse.dateRange[0])} – ${fmtDate(parse.dateRange[1])}` : ""}{parse.duplicateIds ? ` · ${parse.duplicateIds} repeated Call IDs (last one kept)` : ""}{parse.missingOptional.length ? ` · not in this file: ${parse.missingOptional.join(", ")}` : ""}</div>}
              {!isCalls && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{num(pv!.extra.shared as number)} numbers shared by several sellers (all kept, flagged) · {num(pv!.extra.invalid as number)} rows without a valid phone (kept, cannot match) · {num(pv!.extra.cleaned as number)} phones with stray characters cleaned.</div>}
              <div className="checks">
                <label><input type="checkbox" checked disabled /> Add new rows ({num(c.new)}{isCalls && c.excluded ? `, plus excluded calls stored for Data quality` : ""})</label>
                <label><input type="checkbox" checked={applyBackfill} onChange={(e) => setApplyBackfill(e.target.checked)} /> Apply backfills: fill {num(c.backfillCells)} stored blank cells</label>
                <label><input type="checkbox" checked={applyOverwrite} onChange={(e) => setApplyOverwrite(e.target.checked)} /> Apply overwrites for conflicts: replace {num(c.conflictCells)} stored values</label>
              </div>
              {(c.backfillCells > 0 || c.conflictCells > 0) && <button className="btn sm" onClick={() => saveText(`${kind}-backfills-conflicts.csv`, cellsCsv(pv!.preview!.report, isCalls ? "Call ID" : "Row key"))}>⬇ Backfills and conflicts (CSV, cell by cell)</button>}
              <p className="muted" style={{ fontSize: 12, margin: "10px 0 6px" }}>Rows missing from this file are never deleted. The committed version and its cell-level diff appear in History in about 1–2 minutes.</p>
              <div className="form-grid" style={{ gridTemplateColumns: "minmax(200px, 420px) auto auto", alignItems: "end" }}>
                <label>Note for version history (optional)<div className="field"><input className="plain" placeholder="e.g. 04 Dec calls" value={note} onChange={(e) => setNote(e.target.value)} maxLength={140} /></div></label>
                <button className="btn primary" disabled={busy || !token || !!job || !willChange || !!blocking || needYear} onClick={commit}>{busy ? "Committing…" : willChange ? "Commit" : "Nothing to commit"}</button>
                <button className="btn" onClick={reset} disabled={busy}>Cancel</button>
              </div>
            </>
          )}
          {err && <div className="callout bad" style={{ marginTop: 10 }}>{err}</div>}
          {job && <Progress token={token} job={job} onDone={() => { reset(); onDone(); }} />}
        </div>
      )}
    </Card>
  );
}
