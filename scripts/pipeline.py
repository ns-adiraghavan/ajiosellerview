"""
Seller Productivity pipeline - run by the GitHub Action (and runnable locally). Two independent inputs.

    python scripts/pipeline.py ingest calls     # data/incoming/calls/latest.csv   (+ meta.json) -> merged into the call store
    python scripts/pipeline.py ingest sellers   # data/incoming/sellers/latest.csv (+ meta.json) -> merged (or "new list")
    python scripts/pipeline.py restore          # data/incoming/restore.json {"input": "calls"|"sellers", "version": "c0003"}
    python scripts/pipeline.py rebuild          # regenerate public/data from the active versions (after settings edits)
    python scripts/pipeline.py prune            # apply the retention window

Each store keeps its merged state per version (data/versions/<input>/<id>_<stamp>.json) plus the raw upload.
A row absent from a newer upload is never deleted. Backfills / overwrites follow meta.json applyBackfill /
applyOverwrite (both default true). Outputs: public/data/{calls,sellers,pii,meta,versions}.json + diffs/.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import calls_build as CB  # noqa: E402
import sellers_build as SB  # noqa: E402
from common import SCHEMA, make_diff, merge, read_json, write_json  # noqa: E402

ROOT = Path(os.environ.get("REPO_ROOT", Path(__file__).resolve().parent.parent))
INCOMING = ROOT / "data/incoming"
VERSIONS = ROOT / "data/versions"
OUT = ROOT / "public/data"
DIFFS = OUT / "diffs"
RETENTION_DAYS = int(os.environ.get("RETENTION_DAYS", "90"))
PREFIX = {"calls": "c", "sellers": "s"}

DEFAULT_SETTINGS = {
    "quickDropSec": 15,
    "attemptsN": 3,
    "redialGapMin": 30,
    "rejectionNoteKeywords": ["not interested", "not intrested", "wrong number", "wrong no", "wrong person", "not required",
                              "no need", "don't want", "dont want", "do not want", "not want", "refused", "no requirement"],
    "sellerColumns": None,
}


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def state_sha(state: dict) -> str:
    return hashlib.sha256(json.dumps(state, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def load_manifest() -> dict:
    m = read_json(OUT / "versions.json", {})
    m.setdefault("retentionDays", RETENTION_DAYS)
    for s in PREFIX:
        m.setdefault(s, {"activeId": None, "versions": []})
    return m


def active_entry(m: dict, store: str) -> dict | None:
    st = m[store]
    return next((v for v in st["versions"] if v["id"] == st["activeId"]), None)


def load_state(entry: dict | None) -> dict:
    if not entry:
        return {}
    return read_json(ROOT / entry["state"], {}).get("rows", {})


def settings() -> dict:
    s = dict(DEFAULT_SETTINGS)
    s.update(read_json(OUT / "settings.json", {}))
    return s


def next_id(m: dict, store: str) -> str:
    n = max([int(v["id"][1:]) for v in m[store]["versions"]] or [0]) + 1
    return f"{PREFIX[store]}{n:04d}"


def prune(m: dict) -> list[str]:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=RETENTION_DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ")
    dropped = []
    for store in PREFIX:
        st = m[store]
        newest = st["versions"][0]["id"] if st["versions"] else None
        drop = [v for v in st["versions"] if v["ts"] < cutoff and v["id"] not in (st["activeId"], newest)]
        st["versions"] = [v for v in st["versions"] if v not in drop]
        live = {f for v in st["versions"] for f in (v["file"], v["state"])}
        for v in drop:
            (DIFFS / f'{v["id"]}.json').unlink(missing_ok=True)
            for f in (v["file"], v["state"]):
                if f not in live:
                    (ROOT / f).unlink(missing_ok=True)
            dropped.append(v["id"])
    return dropped


def hidden_fields(store: str, mapping: dict | None) -> set[str]:
    if store == "calls":
        return set(SCHEMA["piiColumns"])
    mp = mapping or {}
    return set(mp.get("private", [])) | {mp.get("phone")}


def differ(store: str, mapping: dict | None):
    if store == "calls":
        return CB.info_of, (lambda k, r: k)
    return SB.info_of_factory(mapping or {}), SB.ident


# --------------------------------------------------------------------------- outputs

def date_range(rows: list[dict]):
    ds = sorted(r["date"] for r in rows if r.get("date"))
    return [ds[0], ds[-1]] if ds else None


def build_outputs(m: dict) -> dict:
    cfg = settings()
    aliases = read_json(ROOT / "data/agents.json", {}).get("aliases", {})
    exclude = read_json(ROOT / "data/exclude.json", {}).get("numbers", [])
    ce, se = active_entry(m, "calls"), active_entry(m, "sellers")
    calls = CB.derive(load_state(ce), aliases, exclude, cfg)
    phones = calls["phones"]
    # the mapping travels with each seller version, so a restore never exposes columns marked private
    mapping = (se or {}).get("mapping") or cfg.get("sellerColumns") or {}
    sellers = SB.derive(load_state(se), mapping, phones) if se and mapping.get("phone") else {"rows": [], "public": [], "private": [], "pii": {}}
    OUT.mkdir(parents=True, exist_ok=True)
    write_json(OUT / "calls.json", {"rows": calls["rows"]})
    write_json(OUT / "sellers.json", {"columns": sellers["public"], "rows": sellers["rows"]})
    write_json(OUT / "pii.json", {"phones": {str(pid): p for p, pid in phones.items()}, "notes": calls["notes"],
                                   "sellerColumns": sellers["private"], "sellers": sellers["pii"]})
    dr = date_range(calls["rows"])
    gen = now_iso()

    def info(e, extra):
        if not e:
            return None
        return {"versionId": e["id"], "ts": e["ts"], "uploader": e.get("uploader"), "filename": e.get("filename"), **extra}
    meta = {
        "versionId": f'{ce["id"] if ce else "-"}.{se["id"] if se else "-"}.{gen}', "generatedAt": gen, "dataAsOf": dr[1] if dr else None, "schema": 1,
        "calls": info(ce, {"rows": len(calls["rows"]), "dateRange": dr, "excluded": sum(1 for r in calls["rows"] if r["excl"]),
                           "agentMobiles": calls["agentMobiles"]}),
        "sellers": info(se, {"rows": len(sellers["rows"]), "columns": sellers["public"], "privateColumns": sellers["private"],
                             "phoneColumn": mapping.get("phone")}),
    }
    write_json(OUT / "meta.json", meta)
    return meta


# --------------------------------------------------------------------------- commands

def commit_version(m: dict, store: str, new_state: dict, prev_state: dict | None, entry_extra: dict, raw: Path | None, mapping: dict | None) -> str:
    vid = next_id(m, store)
    ts = now_iso()
    stamp = f"{ts[:10].replace('-', '')}-{ts[11:16].replace(':', '')}"
    d = VERSIONS / store
    d.mkdir(parents=True, exist_ok=True)
    state_rel = f"data/versions/{store}/{vid}_{stamp}.json"
    write_json(ROOT / state_rel, {"input": store, "rows": new_state})
    file_rel = entry_extra.pop("file", None)
    if raw is not None:
        file_rel = f"data/versions/{store}/{vid}_{stamp}{raw.suffix}"
        shutil.copyfile(raw, ROOT / file_rel)
    active = active_entry(m, store)
    info, ident = differ(store, mapping)
    hidden = hidden_fields(store, mapping) | hidden_fields(store, (active or {}).get("mapping"))
    diff = make_diff(prev_state if active else None, new_state, vid, active["id"] if active else None,
                     hidden=hidden, info=info, ident=ident)
    write_json(DIFFS / f"{vid}.json", diff)
    entry = {"id": vid, "ts": ts, "file": file_rel or state_rel, "state": state_rel, "sha256": state_sha(new_state),
             "size": (ROOT / (file_rel or state_rel)).stat().st_size, "rows": len(new_state),
             "diff": {k: diff["summary"][k] for k in ("added", "removed", "changed", "cells")}, **entry_extra}
    m[store]["versions"].insert(0, entry)
    m[store]["activeId"] = vid
    return vid


def cmd_ingest(store: str) -> int:
    if store not in PREFIX:
        print("ingest needs 'calls' or 'sellers'")
        return 2
    inc = INCOMING / store
    raw = next((p for p in (inc / "latest.csv", inc / "latest.xlsx") if p.exists()), None)
    if not raw:
        print(f"No upload in data/incoming/{store}/ - nothing to ingest.")
        return 0
    meta_in = read_json(inc / "meta.json", {})
    m = load_manifest()
    active = active_entry(m, store)
    prev = load_state(active)
    cfg = settings()
    mapping = None
    try:
        if store == "calls":
            incoming, info = CB.parse(raw, meta_in.get("filename") or raw.name, meta_in.get("year"))
            ci = CB.CI_FIELDS
        else:
            incoming, info, mapping = SB.parse(raw, meta_in.get("mapping"), cfg.get("sellerColumns"))
            ci = set()
    except (CB.CallsError, SB.SellersError) as e:
        print(f"::error::{e}")
        return 1
    new_list = store == "sellers" and meta_in.get("mode") == "new"
    base = {} if new_list else prev
    state, rep = merge(base, incoming, ci_fields=ci, apply_backfill=meta_in.get("applyBackfill", True) is not False,
                       apply_overwrite=meta_in.get("applyOverwrite", True) is not False)
    if store == "sellers":
        SB.assign_sids(state)
        if cfg.get("sellerColumns") != mapping:
            cfg["sellerColumns"] = mapping
            write_json(OUT / "settings.json", cfg, pretty=True)
    if active and state_sha(state) == active["sha256"] and not new_list:
        print(f"No changes: {len(rep['new'])} new, {rep['rows']['backfill']} backfill, {rep['rows']['conflict']} conflict rows applied. No new version.")
        build_outputs(m)
        return 0
    extra = {"type": "newlist" if new_list else "upload", "uploader": meta_in.get("uploader"), "filename": meta_in.get("filename") or raw.name,
             "note": meta_in.get("note") or "",
             "merge": {"new": len(rep["new"]), "backfill": len(rep["backfill"]), "conflict": len(rep["conflict"]), "unchanged": rep["unchanged"],
                       "appliedBackfill": meta_in.get("applyBackfill", True) is not False, "appliedOverwrite": meta_in.get("applyOverwrite", True) is not False}}
    if store == "calls":
        extra["year"] = info.get("year")
    else:
        extra["mapping"] = mapping
    vid = commit_version(m, store, state, prev, extra, raw, mapping)
    dropped = prune(m)
    write_json(OUT / "versions.json", m)
    meta = build_outputs(m)
    if store == "calls":
        m["calls"]["versions"][0]["dateRange"] = meta["calls"]["dateRange"]
        write_json(OUT / "versions.json", m)
    print(f"Ingested {store} {vid}: {len(state)} rows | +{len(rep['new'])} new, {len(rep['backfill'])} backfill cells, "
          f"{len(rep['conflict'])} conflict cells | pruned {dropped}")
    return 0


def cmd_restore() -> int:
    rp = INCOMING / "restore.json"
    req = read_json(rp, None)
    if not req:
        print("No restore request.")
        return 0
    store = req.get("input")
    if store not in PREFIX:
        store = "calls" if str(req.get("version", "")).startswith("c") else "sellers"
    m = load_manifest()
    target = next((v for v in m[store]["versions"] if v["id"] == req.get("version")), None)
    if not target:
        print(f"::error::Version {req.get('version')} not found (it may be older than the {RETENTION_DAYS}-day retention window).")
        return 1
    active = active_entry(m, store)
    if active and active["sha256"] == target["sha256"]:
        print("That version is already current.")
        rp.unlink(missing_ok=True)
        return 0
    new_state = load_state(target)
    cfg = settings()
    mapping = target.get("mapping") or cfg.get("sellerColumns")
    extra = {"type": "restore", "restoredFrom": target["id"], "uploader": req.get("requestedBy"), "filename": target.get("filename"),
             "note": f'Restored {target["id"]}', "file": target["file"]}
    if target.get("dateRange"):
        extra["dateRange"] = target["dateRange"]
    if store == "sellers" and mapping:
        extra["mapping"] = mapping
        if cfg.get("sellerColumns") != mapping:
            cfg["sellerColumns"] = mapping
            write_json(OUT / "settings.json", cfg, pretty=True)
    vid = commit_version(m, store, new_state, load_state(active), extra, None, mapping)
    # a restore reuses the target's state file instead of a copy
    entry = m[store]["versions"][0]
    (ROOT / entry["state"]).unlink(missing_ok=True)
    entry["state"] = target["state"]
    prune(m)
    write_json(OUT / "versions.json", m)
    build_outputs(m)
    rp.unlink(missing_ok=True)
    print(f"Restored {store} {target['id']} as {vid}")
    return 0


def cmd_rebuild() -> int:
    m = load_manifest()
    meta = build_outputs(m)
    print(f"Rebuilt outputs ({meta['versionId']})")
    return 0


def cmd_prune() -> int:
    m = load_manifest()
    dropped = prune(m)
    write_json(OUT / "versions.json", m)
    print(f"Pruned {dropped}")
    return 0


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "ingest":
        sys.exit(cmd_ingest(sys.argv[2] if len(sys.argv) > 2 else ""))
    fn = {"restore": cmd_restore, "rebuild": cmd_rebuild, "prune": cmd_prune}.get(cmd)
    if not fn:
        print(__doc__)
        sys.exit(2)
    sys.exit(fn())
