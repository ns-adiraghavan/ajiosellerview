"""Shared helpers: phone normalisation, table reading, the backfill/conflict merge and the version diff.

The merge rules are mirrored in src/lib/ingest/merge.ts (browser preview); scripts/fixtures/expected.json pins both."""
from __future__ import annotations

import csv
import io
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCHEMA = json.loads((ROOT / "src/lib/calls_schema.json").read_text(encoding="utf-8"))

# --------------------------------------------------------------------------- phones

def norm_phone(raw) -> str | None:
    """Strip non-digits, keep the last 10. Handles +91, 91, the doubled +9191 prefix and stray characters."""
    if raw is None:
        return None
    s = cell(raw)
    d = re.sub(r"\D", "", s)
    if len(d) < 10:
        return None
    return d[-10:]


def has_stray(raw) -> bool:
    """True when the raw value had characters other than digits, '+', spaces, dashes or brackets."""
    return bool(re.search(r"[^\d+\s\-()]", cell(raw)))


# --------------------------------------------------------------------------- cells / tables

def cell(v) -> str:
    """Excel/CSV value -> trimmed text. Whole floats lose their '.0' (phones read as numbers)."""
    if v is None:
        return ""
    if isinstance(v, bool):
        return "TRUE" if v else "FALSE"
    if isinstance(v, float):
        return str(int(v)) if v.is_integer() else repr(v)
    if isinstance(v, int):
        return str(v)
    return str(v).strip()


def hkey(h: str) -> str:
    return re.sub(r"\s+", "", str(h or "")).lower()


def read_table(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    """CSV or XLSX (first non-empty sheet) -> headers, rows of trimmed strings. Blank rows dropped."""
    if path.suffix.lower() in (".xlsx", ".xlsm"):
        import openpyxl
        wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
        data = []
        for ws in wb.worksheets:
            data = [list(r) for r in ws.iter_rows(values_only=True)]
            if any(any(c not in (None, "") for c in r) for r in data):
                break
        return rows_from_matrix(data)
    text = path.read_bytes().decode("utf-8-sig", errors="replace")
    return rows_from_matrix(list(csv.reader(io.StringIO(text))))


def rows_from_matrix(data: list[list]) -> tuple[list[str], list[dict[str, str]]]:
    data = [r for r in data if any(cell(c) for c in r)]
    if not data:
        return [], []
    headers, seen = [], {}
    for i, h in enumerate(data[0]):
        name = cell(h) or f"Column {i + 1}"
        if name in seen:
            seen[name] += 1
            name = f"{name} ({seen[name]})"
        else:
            seen[name] = 1
        headers.append(name)
    rows = []
    for r in data[1:]:
        rows.append({h: cell(r[i]) if i < len(r) else "" for i, h in enumerate(headers)})
    return headers, rows


# --------------------------------------------------------------------------- merge

def same(a: str, b: str, ci: bool) -> bool:
    return a.lower() == b.lower() if ci else a == b


def merge(stored: dict[str, dict], incoming: dict[str, dict], *, ci_fields: set[str] = frozenset(),
          apply_backfill: bool = True, apply_overwrite: bool = True) -> tuple[dict[str, dict], dict]:
    """Additive merge. New keys are always added; a stored blank that gets a value is a backfill; a stored
    non-blank that differs is a conflict. Blank incoming cells never blank out a stored value, and keys absent
    from the upload are never deleted. Fields starting with '_' are bookkeeping and not compared."""
    out = {k: dict(v) for k, v in stored.items()}
    rep = {"new": [], "backfill": [], "conflict": [], "unchanged": 0, "rows": {"backfill": 0, "conflict": 0}}
    for k, row in incoming.items():
        cur = out.get(k)
        if cur is None:
            out[k] = dict(row)
            rep["new"].append(k)
            continue
        kind = None
        for f, v in row.items():
            if f.startswith("_"):
                if v and not cur.get(f):
                    cur[f] = v
                continue
            b = (v or "").strip()
            if not b:
                continue
            a = (cur.get(f) or "").strip()
            if not a:
                rep["backfill"].append({"key": k, "field": f, "old": a, "new": b})
                if apply_backfill:
                    cur[f] = b
                kind = kind or "backfill"
            elif not same(a, b, f in ci_fields):
                rep["conflict"].append({"key": k, "field": f, "old": a, "new": b})
                if apply_overwrite:
                    cur[f] = b
                kind = "conflict"
        if kind:
            rep["rows"][kind] += 1
        else:
            rep["unchanged"] += 1
    return out, rep


# --------------------------------------------------------------------------- version diff

def make_diff(prev: dict[str, dict] | None, new: dict[str, dict], vid: str, vs: str | None, *,
              hidden: set[str], info, ident, max_rows: int = 1500) -> dict:
    """Cell-level diff between two stored states. `hidden` fields show as (hidden)/(updated).
    `ident(key, row)` gives the public id (never the internal key, which may contain a phone number)."""
    if prev is None:
        return {"id": vid, "vs": None, "summary": {"added": len(new), "removed": 0, "changed": 0, "cells": 0, "unchanged": 0, "fields": {}},
                "rows": [], "truncated": False}
    rows, fields = [], {}
    cells = changed = unchanged = 0
    for k, n in new.items():
        o = prev.get(k)
        if o is None:
            rows.append({"kind": "added", "key": ident(k, n), "id": ident(k, n), "info": info(n)})
            continue
        ch = []
        for f in sorted(set(o) | set(n)):
            if f.startswith("_"):
                continue
            a, b = (o.get(f) or ""), (n.get(f) or "")
            if a != b:
                if f in hidden:
                    ch.append({"f": f, "o": "(hidden)" if a else "", "n": "(updated)" if b else ""})
                else:
                    ch.append({"f": f, "o": a, "n": b})
                fields[f] = fields.get(f, 0) + 1
        if ch:
            changed += 1
            cells += len(ch)
            rows.append({"kind": "changed", "key": ident(k, n), "id": ident(k, n), "info": info(n), "changes": ch})
        else:
            unchanged += 1
    removed = 0
    for k, o in prev.items():
        if k not in new:
            removed += 1
            rows.append({"kind": "removed", "key": ident(k, o), "id": ident(k, o), "info": info(o)})
    order = {"changed": 0, "added": 1, "removed": 2}
    rows.sort(key=lambda r: (order[r["kind"]], r["key"]))
    added = sum(1 for r in rows if r["kind"] == "added")
    return {"id": vid, "vs": vs,
            "summary": {"added": added, "removed": removed, "changed": changed, "cells": cells, "unchanged": unchanged,
                        "fields": dict(sorted(fields.items(), key=lambda x: -x[1]))},
            "rows": rows[:max_rows], "truncated": len(rows) > max_rows}


def read_json(p: Path, default):
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default


def write_json(p: Path, obj, pretty: bool = False) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    txt = json.dumps(obj, ensure_ascii=False, indent=2) + "\n" if pretty else json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    p.write_text(txt, encoding="utf-8")
