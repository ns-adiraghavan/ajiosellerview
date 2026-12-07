"""Seller list -> stored rows (parse) and dashboard rows (derive). No hard-coded columns.

The phone column is auto-detected (header says phone/mobile/contact/number and the values look like phones,
else the column whose values are mostly 10-12 digit numbers); the admin confirms or changes it once in the
preview and it is remembered in public/data/settings.json (sellerColumns). Every other column is carried
through as a seller attribute; columns marked private (brand, names, email, ...) go to pii.json only.

Row key = normalised phone (last 10 digits) + '#n' for the n-th row sharing that number, so two sellers on
one number stay two rows. Rows with no valid phone get key 'x:<hash of the row>' and cannot match a call.
Mirrored for the upload preview in src/lib/ingest/sellers.ts."""
from __future__ import annotations

import hashlib
import re
from collections import Counter
from pathlib import Path

from common import has_stray, norm_phone, read_table

PHONE_HDR = re.compile(r"phone|mobile|contact|number|\bmob\b|whatsapp", re.I)
PRIVATE_HDR = re.compile(r"brand|name|e-?mail|mail|phone|mobile|contact|number|address|gst|pan\b|whatsapp|owner|person", re.I)


class SellersError(Exception):
    pass


def phone_share(values: list[str]) -> float:
    vals = [v for v in values if v]
    if not vals:
        return 0.0
    ok = sum(1 for v in vals if 10 <= len(re.sub(r"\D", "", v)) <= 13)
    return ok / len(vals)


def detect_phone_column(headers: list[str], rows: list[dict]) -> str | None:
    shares = {h: phone_share([r.get(h, "") for r in rows]) for h in headers}
    named = [h for h in headers if PHONE_HDR.search(h) and shares[h] >= 0.5]
    if named:
        return max(named, key=lambda h: shares[h])
    best = max(headers, key=lambda h: shares[h], default=None)
    return best if best and shares[best] >= 0.6 else None


def default_private(headers: list[str], rows: list[dict], phone_col: str | None) -> list[str]:
    out = []
    for h in headers:
        vals = [r.get(h, "") for r in rows[:200] if r.get(h)]
        if h == phone_col or PRIVATE_HDR.search(h) or any("@" in v for v in vals):
            out.append(h)
    return out


def resolve_mapping(headers: list[str], rows: list[dict], remembered: dict | None, override: dict | None) -> dict:
    """override (from the upload preview) > remembered (settings.json, if its columns still exist) > auto-detect."""
    for m in (override, remembered):
        if m and m.get("phone") in headers:
            return {"phone": m["phone"], "private": [c for c in m.get("private", []) if c in headers]}
    phone = detect_phone_column(headers, rows)
    return {"phone": phone, "private": default_private(headers, rows, phone)}


def row_hash(row: dict) -> str:
    return hashlib.sha1("\x1f".join(f"{k}={v}" for k, v in sorted(row.items()) if not k.startswith("_")).encode()).hexdigest()[:12]


def parse_rows(headers: list[str], rows: list[dict], mapping: dict) -> tuple[dict, dict]:
    pc = mapping.get("phone")
    if not pc or pc not in headers:
        raise SellersError("No phone column found in the seller list. Choose it in the upload preview.")
    out: dict[str, dict] = {}
    seen = Counter()
    for r in rows:
        p = norm_phone(r.get(pc))
        if p:
            seen[p] += 1
            k = f"{p}#{seen[p]}"
        else:
            k = f"x:{row_hash(r)}"
            while k in out:
                k += "+"
        out[k] = dict(r)
    shared = sum(1 for n in seen.values() if n > 1)
    return out, {"rows": len(out), "columns": headers, "phoneColumn": pc, "sharedNumbers": shared,
                 "invalid": sum(1 for k in out if k.startswith("x:"))}


def parse(path: Path, mapping_override: dict | None = None, remembered: dict | None = None) -> tuple[dict, dict, dict]:
    headers, rows = read_table(path)
    if not headers:
        raise SellersError("The seller list is empty.")
    mapping = resolve_mapping(headers, rows, remembered, mapping_override)
    out, info = parse_rows(headers, rows, mapping)
    return out, info, mapping


def derive(state: dict[str, dict], mapping: dict, phones: dict[str, int]) -> dict:
    pc = mapping["phone"]
    private = set(mapping.get("private", [])) | {pc}
    cols: list[str] = []
    for r in state.values():
        for c in r:
            if not c.startswith("_") and c not in cols:
                cols.append(c)
    public = [c for c in cols if c not in private]
    per_phone = Counter()
    for r in state.values():
        p = norm_phone(r.get(pc))
        if p:
            per_phone[p] += 1
    rows, pii = [], {}
    for k, r in state.items():
        raw = r.get(pc, "")
        p = norm_phone(raw)
        flags = []
        pid = None
        if p:
            pid = phones.setdefault(p, len(phones) + 1)
            if per_phone[p] > 1:
                flags.append("sharedPhone")
            if has_stray(raw):
                flags.append("cleanedPhone")
        else:
            flags.append("invalidPhone" if raw else "noPhone")
        sid = r.get("_sid") or k
        rows.append({"key": sid, "pid": pid, "attrs": {c: r.get(c, "") for c in public if r.get(c, "")}, "flags": flags})
        pii[sid] = {c: r.get(c, "") for c in cols if c in private and r.get(c, "")}
    return {"rows": rows, "public": public, "private": [c for c in cols if c in private], "pii": pii}


def assign_sids(state: dict[str, dict]) -> None:
    """Stable public seller id (S0001...), given once when a row first enters the store."""
    used = [int(r["_sid"][1:]) for r in state.values() if str(r.get("_sid", "")).startswith("S") and r["_sid"][1:].isdigit()]
    n = max(used or [0])
    for r in state.values():
        if not r.get("_sid"):
            n += 1
            r["_sid"] = f"S{n:04d}"


def ident(key: str, row: dict) -> str:
    return row.get("_sid") or "S?"


def info_of_factory(mapping: dict):
    private = set(mapping.get("private", [])) | {mapping.get("phone")}

    def info(row: dict) -> dict:
        shown = [(c, v) for c, v in row.items() if not c.startswith("_") and c not in private and v][:2]
        return dict(shown)
    return info
