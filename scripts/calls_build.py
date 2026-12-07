"""Tata Tele call report -> stored rows (parse) and dashboard rows (derive).

parse(): raw CSV -> {Call ID: {column: text, _year: "2026"}}. Every column present is kept as text; only
         Call ID / Status / Date are required. The year (the CSV has none) comes from that row's Call Flow
         timestamp, else the file's Call Flow year, else the filename (call_report_04Dec2026...), else meta.
derive(): stored rows + alias map + exclude list + settings -> calls.json rows, PII split, data-quality items.
Mirrored for the upload preview in src/lib/ingest/calls.ts."""
from __future__ import annotations

import re
from collections import Counter
from pathlib import Path

from common import SCHEMA, hkey, norm_phone, read_table

F = SCHEMA["fields"]
KEY = SCHEMA["key"]
MONTHS = {m: i + 1 for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"])}
KNOWN = {hkey(h): h for h in [KEY, *F.values(), *SCHEMA["optional"]]}
CI_FIELDS = set(SCHEMA["caseInsensitive"])


class CallsError(Exception):
    pass


def clean_id(v: str) -> str:
    return re.sub(r"^[=\s\"']+|[\s\"']+$", "", v or "")


def year_from_filename(name: str | None) -> str | None:
    m = re.search(r"(\d{1,2})[-_ ]?([A-Za-z]{3})[-_ ]?(\d{4})", name or "")
    if m and m.group(2).lower() in MONTHS:
        return m.group(3)
    m = re.search(r"(20\d{2})", name or "")
    return m.group(1) if m else None


def flow_year(flow: str) -> str | None:
    m = re.search(r"\b\d{2}-\d{2}-(\d{4})\b", flow or "")
    return m.group(1) if m else None


def parse_rows(headers: list[str], rows: list[dict[str, str]], filename: str | None, year_hint: str | None = None) -> tuple[dict, dict]:
    canon = {h: KNOWN.get(hkey(h), h) for h in headers}
    present = set(canon.values())
    missing = [c for c in SCHEMA["required"] if c not in present]
    if missing:
        raise CallsError(f"This does not look like a Tata Tele call report: missing column(s) {', '.join(missing)}.")
    out: dict[str, dict] = {}
    dupes = 0
    flow_years = Counter()
    for r in rows:
        row = {canon[h]: v for h, v in r.items()}
        k = clean_id(row.get(KEY, ""))
        if not k:
            continue
        row[KEY] = k
        y = flow_year(row.get(F["callFlow"], ""))
        if y:
            flow_years[y] += 1
            row["_year"] = y
        if k in out:
            dupes += 1
        out[k] = row
    file_year = flow_years.most_common(1)[0][0] if flow_years else None
    source = "call flow" if file_year else None
    if not file_year:
        file_year = year_from_filename(filename)
        source = "filename" if file_year else None
    if not file_year and year_hint:
        file_year, source = str(year_hint), "entered"
    no_year = 0
    for row in out.values():
        if not row.get("_year"):
            if file_year:
                row["_year"] = file_year
            else:
                no_year += 1
    info = {"rows": len(out), "duplicateIds": dupes, "year": file_year, "yearSource": source, "rowsWithoutYear": no_year,
            "columns": [canon[h] for h in headers], "missingOptional": [c for c in F.values() if c not in present]}
    return out, info


def parse(path: Path, filename: str | None = None, year_hint: str | None = None) -> tuple[dict, dict]:
    headers, rows = read_table(path)
    out, info = parse_rows(headers, rows, filename or path.name, year_hint)
    if info["rowsWithoutYear"]:
        raise CallsError("The call report has no year: no Call Flow timestamps and none in the filename. Enter the year in the upload preview.")
    return out, info


# --------------------------------------------------------------------------- derive

def to_int(v) -> int | None:
    try:
        s = str(v).strip()
        return int(float(s)) if s not in ("", "-", "--", "---") else None
    except ValueError:
        return None


def agent_of(row: dict, aliases: dict[str, str]) -> str | None:
    raw = (row.get(F["agentName"]) or "").strip()
    name = re.split(r"\(|-Extension", raw, maxsplit=1, flags=re.I)[0].strip() if raw else ""
    if not name:
        m = re.search(r"Agent\s*:\s*([^(/,]+?)\s*(?:-Extension|\(|,|$)", row.get(F["callFlow"]) or "", re.I)
        name = m.group(1).strip() if m else ""
    if not name:
        return None
    name = re.sub(r"\s+", " ", name)
    al = {k.strip().lower(): v for k, v in aliases.items()}
    return al.get(name.lower(), name)


def agent_mobiles(rows) -> set[str]:
    """Numbers written into the agent-name field ("Name(+91 98...)") are agents' own phones."""
    out = set()
    for r in rows:
        for m in re.finditer(r"\(([+\d][\d\s\-]{9,})\)", r.get(F["agentName"]) or ""):
            p = norm_phone(m.group(1))
            if p:
                out.add(p)
    return out


def iso_date(row: dict) -> tuple[str | None, str | None]:
    m = re.match(r"\s*(\d{1,2})[-/ ]([A-Za-z]{3})[A-Za-z]*[-/ ]?(\d{4})?\s+(\d{1,2}:\d{2}(?::\d{2})?)?", row.get(F["date"]) or "")
    if not m or m.group(2).lower() not in MONTHS:
        return None, None
    y = m.group(3) or row.get("_year")
    if not y:
        return None, None
    t = m.group(4)
    if t and len(t) == 5:
        t += ":00"
    return f"{y}-{MONTHS[m.group(2).lower()]:02d}-{int(m.group(1)):02d}", (t.zfill(8) if t else None)


def nc_bucket(row: dict) -> str:
    text = f'{row.get(F["reasonKey"]) or ""} | {row.get(F["hangup"]) or ""}'.lower()
    for b in SCHEMA["notConnected"]:
        if any(s in text for s in b["match"]):
            return b["bucket"]
    return SCHEMA["notConnectedOther"]["bucket"]


def derive(state: dict[str, dict], aliases: dict, exclude: list[str], settings: dict) -> dict:
    excl_set = {p for p in (norm_phone(x) for x in exclude) if p}
    mobiles = agent_mobiles(state.values())
    test_re = re.compile(SCHEMA["testNotePattern"], re.I)
    rej_words = [w.lower() for w in settings.get("rejectionNoteKeywords", []) if w.strip()]
    # Outcome = one of the six Tata dispositions, by name (case-insensitive), else by code; anything else is "other".
    outcomes = {k.lower(): v for k, v in SCHEMA["outcomes"].items()}
    codes = SCHEMA.get("outcomeCodes", {})
    phones: dict[str, int] = {}
    rows, notes = [], {}
    for k, r in state.items():
        date, time = iso_date(r)
        connected = (r.get(F["status"]) or "").strip().lower() == SCHEMA["connectedStatus"].lower()
        on_call = to_int(r.get(F["onCall"]))
        agent_sec = on_call if on_call is not None else to_int(r.get(F["inbound"]))
        if agent_sec is None:
            agent_sec = to_int(r.get(F["callDuration"])) or 0
        talk = (to_int(r.get(F["outbound"])) or 0) if connected else 0
        disp = (r.get(F["dispName"]) or "").strip()
        code = (r.get(F["dispCode"]) or "").strip().upper()
        outcome = outcomes.get(disp.lower()) or codes.get(code) or ("other" if disp or code else "untagged")
        phone = norm_phone(r.get(F["client"]))
        pid = None
        if phone:
            pid = phones.setdefault(phone, len(phones) + 1)
        note = (r.get(F["notes"]) or "").strip()
        excl = None
        if note and test_re.search(note):
            excl = "test"
        elif phone and phone in excl_set:
            excl = "excludeList"
        elif phone and phone in mobiles:
            excl = "agentMobile"
        flags = []
        if excl:
            flags.append("excluded")
        if connected and outcome == "rnr":
            flags.append("rnrConnected")
        if connected and outcome == "untagged":
            flags.append("untaggedConnected")
        if outcome == "other":
            flags.append("unknownDisposition")
        if outcome in ("accepted", "callback") and note and any(w in note.lower() for w in rej_words):
            flags.append("noteContradicts")
        if not date:
            flags.append("noDate")
        if not phone:
            flags.append("invalidPhone")
        agent = agent_of(r, aliases)
        rows.append({
            "id": k, "date": date, "time": time, "hour": int(time[:2]) if time else None,
            "agent": agent, "connected": connected, "status": (r.get(F["status"]) or "").strip(),
            "agentSec": max(0, agent_sec), "talkSec": max(0, talk),
            "outcome": outcome, "disp": disp or None,
            "nc": None if connected else nc_bucket(r),
            "reason": (r.get(F["reasonKey"]) or "").strip() or None, "hangup": (r.get(F["hangup"]) or "").strip() or None,
            "circle": (r.get(F["circle"]) or "").strip() or None, "operator": (r.get(F["operator"]) or "").strip() or None,
            "pid": pid, "excl": excl, "flags": flags,
        })
        if note:
            notes[k] = note
    rows.sort(key=lambda x: (x["date"] or "", x["time"] or "", x["id"]))
    return {"rows": rows, "phones": phones, "notes": notes, "agentMobiles": len(mobiles)}


def info_of(row: dict) -> dict:
    return {"Date": row.get(F["date"]) or None, "Status": row.get(F["status"]) or None, "Disposition": row.get(F["dispName"]) or None}
