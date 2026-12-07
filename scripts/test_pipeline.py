"""Pipeline tests on synthetic fixtures (fake numbers): key, merge, phone, agent, year, exclusion and quick-drop rules,
plus end-to-end ingest / re-upload / backfill / conflict / unticked backfill / restore / new list, and a PII scan of
every public output.

    python -I scripts/test_pipeline.py
    ACCEPT_CALLS=<call report csv> ACCEPT_SELLERS=<seller xlsx> python -I scripts/test_pipeline.py   # + aggregates on real files

Real files are read from wherever they are; they are never copied into the repo. Only aggregates are printed."""
from __future__ import annotations

import csv
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import calls_build as CB  # noqa: E402
import sellers_build as SB  # noqa: E402
from common import merge, norm_phone, read_table, rows_from_matrix  # noqa: E402

FX = HERE / "fixtures"
EXP = json.loads((FX / "expected.json").read_text(encoding="utf-8"))
fails = 0


def check(name, got, want):
    global fails
    ok = got == want
    fails += not ok
    print(("ok  " if ok else "FAIL"), name, "" if ok else f"-> got {got!r}, want {want!r}")


# --------------------------------------------------------------------------- unit rules

def test_phone():
    check("phone +91", norm_phone("+919000000001"), "9000000001")
    check("phone 91", norm_phone("919000000001"), "9000000001")
    check("phone doubled +9191", norm_phone("+91919000000002"), "9000000002")
    check("phone stray char", norm_phone("9000000003\\"), "9000000003")
    check("phone spaces", norm_phone("+91 98000 00001"), "9800000001")
    check("phone too short", norm_phone("12345"), None)
    check("phone float from excel", norm_phone(919000000001.0), "9000000001")


def test_agent():
    F = CB.F
    check("agent extension+desk", CB.agent_of({F["agentName"]: "Asha Rao-Extension(Desk-1234567890123)"}, {}), "Asha Rao")
    check("agent mobile", CB.agent_of({F["agentName"]: "Asha Rao(+91 9800000001)"}, {}), "Asha Rao")
    check("agent extension+mobile", CB.agent_of({F["agentName"]: "Ravi Kumar-Extension(+91 9800000002)"}, {}), "Ravi Kumar")
    check("agent fallback to call flow", CB.agent_of({F["agentName"]: "", F["callFlow"]: "Agent:Ravi Kumar(Dialed)(04-12-2026 09:30:00),Client:x"}, {}), "Ravi Kumar")
    check("agent alias", CB.agent_of({F["agentName"]: "Asha R(+91 9800000001)"}, {"asha r": "Asha Rao"}), "Asha Rao")


def test_year():
    check("year from filename", CB.year_from_filename("call_report_04Dec2026_19-03-39.csv"), "2026")
    h, rows = read_table(FX / "calls_base.csv")
    for r in rows:
        r["Call Flow"] = ""
    _, info = CB.parse_rows(h, rows, "export.csv")
    check("no year -> rows without year", info["rowsWithoutYear"], 10)
    _, info = CB.parse_rows(h, rows, "export.csv", "2025")
    check("year entered", (info["year"], info["yearSource"]), ("2025", "entered"))


def test_dispositions():
    F = CB.F
    D, C = F["dispName"], F["dispCode"]
    base = {F["status"]: "Answered", F["date"]: "04/12/2026 10:00:00", F["client"]: "+919000000001"}
    cases = {"a": ("Interested", "INT"), "b": ("Not Interested", "NINTR"), "c": ("Callback Requested", "CLBCK"), "d": ("Ringing Not Responding", "RNR"),
             "e": ("Call Picked Disconnected", "CPD"), "f": ("Not Reachable Switched Off", "NRSO"), "g": ("not reachable switched off", ""),
             "h": ("", "CPD"), "i": ("", ""), "j": ("Busy", "BSY")}
    state = {k: {**base, D: n, C: c} for k, (n, c) in cases.items()}
    out = CB.derive(state, {}, [], {})
    got = {r["id"]: r["outcome"] for r in out["rows"]}
    check("six dispositions + blank + unknown", got, {"a": "accepted", "b": "rejected", "c": "callback", "d": "rnr", "e": "cpd", "f": "nrso",
                                                      "g": "nrso", "h": "cpd", "i": "untagged", "j": "other"})
    check("unknown disposition flagged", [r["id"] for r in out["rows"] if "unknownDisposition" in r["flags"]], ["j"])


def test_merge_rules():
    stored = {"a": {"x": "1", "Notes": "Call Later", "y": ""}, "b": {"x": "2"}}
    _, rep = merge(stored, {"a": {"x": "1", "Notes": "call later", "y": ""}}, ci_fields={"Notes"})
    check("notes case-only = unchanged", (rep["unchanged"], len(rep["conflict"])), (1, 0))
    out, rep = merge(stored, {"a": {"x": "1", "y": "filled"}})
    check("backfill", (len(rep["backfill"]), out["a"]["y"]), (1, "filled"))
    out, rep = merge(stored, {"a": {"x": "9"}}, apply_overwrite=False)
    check("conflict not applied when unticked", (len(rep["conflict"]), out["a"]["x"]), (1, "1"))
    out, rep = merge(stored, {"a": {"x": ""}})
    check("blank never blanks out", out["a"]["x"], "1")
    check("absent row never deleted", "b" in out, True)
    out, rep = merge(stored, {"c": {"x": "3"}})
    check("new row added", (rep["new"], "c" in out), (["c"], True))


def test_sellers_detect():
    h, rows = rows_from_matrix([["A", "B"], ["x", "+91 90000 00001"], ["y", "9000000002"], ["z", "919000000003"]])
    check("phone column detected from values", SB.detect_phone_column(h, rows), "B")
    h, rows = read_table(FX / "sellers_base.csv")
    m = SB.resolve_mapping(h, rows, None, None)
    check("phone column by header", m["phone"], EXP["sellers"]["phoneColumn"])
    check("private columns default", m["private"], EXP["sellers"]["private"])
    st, info = SB.parse_rows(h, rows, m)
    check("seller rows kept", len(st), EXP["sellers"]["rows"])
    check("shared numbers", info["sharedNumbers"], EXP["sellers"]["sharedNumbers"])
    check("invalid kept", info["invalid"], EXP["sellers"]["invalid"])
    check("shared phone keys", sorted(k for k in st if k.startswith("9000000002")), ["9000000002#1", "9000000002#2"])


# --------------------------------------------------------------------------- end to end

def run(root: Path, *args) -> str:
    env = dict(os.environ, REPO_ROOT=str(root))
    r = subprocess.run([sys.executable, "-I", str(HERE / "pipeline.py"), *args], env=env, capture_output=True, text=True)
    if r.returncode:
        print(r.stdout, r.stderr)
    return r.stdout + r.stderr


def put(root: Path, kind: str, src: Path, meta: dict):
    d = root / "data/incoming" / kind
    d.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, d / "latest.csv")
    (d / "meta.json").write_text(json.dumps({"uploader": "test", "filename": src.name, **meta}))


def variant(tmp: Path, name: str, edit) -> Path:
    h, rows = read_table(FX / "calls_base.csv")
    for r in rows:
        edit(r)
    p = tmp / name
    with p.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=h)
        w.writeheader()
        w.writerows(rows)
    return p


def outputs(root: Path):
    o = root / "public/data"
    return (json.loads((o / "calls.json").read_text(encoding="utf-8"))["rows"], json.loads((o / "sellers.json").read_text(encoding="utf-8")),
            json.loads((o / "versions.json").read_text(encoding="utf-8")))


def test_end_to_end():
    tmp = Path(tempfile.mkdtemp())
    root = tmp / "repo"
    (root / "public/data").mkdir(parents=True)
    (root / "public/data/settings.json").write_text((HERE.parent / "public/data/settings.json").read_text(encoding="utf-8"), encoding="utf-8")
    E = EXP["calls"]
    put(root, "calls", FX / "calls_base.csv", {})
    run(root, "ingest", "calls")
    calls, _, man = outputs(root)
    check("e2e rows", len(calls), E["rows"])
    check("e2e excluded", dict(Counter(c["excl"] for c in calls if c["excl"])), E["excluded"])
    m = [c for c in calls if not c["excl"]]
    check("e2e in metrics", len(m), E["inMetrics"])
    check("e2e agents", dict(Counter(c["agent"] for c in m)), E["agents"])
    con = [c for c in m if c["connected"]]
    check("e2e connected", len(con), E["connected"])
    check("e2e outcomes", dict(Counter(c["outcome"] for c in con)), E["outcomesConnected"])
    check("e2e quick drop split", (sum(1 for c in con if c["outcome"] == "rejected" and c["talkSec"] < 15), sum(1 for c in con if c["outcome"] == "rejected" and c["talkSec"] >= 15)), (E["rejectedQuick"], E["rejectedConv"]))
    check("e2e agent/talk sec", (sum(c["agentSec"] for c in m), sum(c["talkSec"] for c in m)), (E["agentSec"], E["talkSec"]))
    check("e2e flags", dict(Counter(f for c in m for f in c["flags"])), E["flags"])
    check("e2e nc buckets", dict(Counter(c["nc"] for c in m if not c["connected"])), E["ncBuckets"])
    check("e2e dates have year", sorted({c["date"] for c in calls}), ["2026-12-03", "2026-12-04"])
    check("e2e call id quotes stripped", any(c["id"] == "fx1-a1-1764750000.000001" for c in calls), True)

    # re-upload the same file: no new version
    put(root, "calls", FX / "calls_base.csv", {})
    out = run(root, "ingest", "calls")
    check("reupload: no new version", ("No changes" in out, len(outputs(root)[2]["calls"]["versions"])), (True, 1))

    # unticked backfill: nothing changes
    def fill(r):
        if r["Call ID"].endswith("fx4-a1-1764754800.000004"):
            r["Agent Disposition Code"], r["Agent Disposition Name"] = "CLBCK", "Callback Requested"
        if "fx1-" in r["Call ID"]:
            r["Notes"] = r["Notes"].lower()
    bf = variant(tmp, "calls_backfill.csv", fill)
    put(root, "calls", bf, {"applyBackfill": False})
    out = run(root, "ingest", "calls")
    check("unticked backfill commits nothing", ("No changes" in out, len(outputs(root)[2]["calls"]["versions"])), (True, 1))
    # backfill applied
    put(root, "calls", bf, {})
    run(root, "ingest", "calls")
    calls, _, man = outputs(root)
    v = man["calls"]["versions"][0]
    check("backfill version", (v["merge"]["new"], v["merge"]["backfill"], v["merge"]["conflict"], v["diff"]["changed"]), (0, 2, 0, 1))
    check("backfill applied", next(c["outcome"] for c in calls if c["id"].startswith("fx4")), "callback")

    # conflict, shown in the diff
    def conf(r):
        if "fx1-" in r["Call ID"]:
            r["Agent Disposition Code"], r["Agent Disposition Name"] = "NINTR", "Not Interested"
    put(root, "calls", variant(tmp, "calls_conflict.csv", conf), {})
    run(root, "ingest", "calls")
    calls, _, man = outputs(root)
    v = man["calls"]["versions"][0]
    diff = json.loads((root / f"public/data/diffs/{v['id']}.json").read_text(encoding="utf-8"))
    check("conflict version", (v["merge"]["conflict"], diff["summary"]["changed"]), (2, 1))
    check("conflict in diff", sorted(c["f"] for c in diff["rows"][0]["changes"]), ["Agent Disposition Code", "Agent Disposition Name"])

    # restore the first version
    (root / "data/incoming/restore.json").write_text(json.dumps({"input": "calls", "version": "c0001", "requestedBy": "test"}))
    run(root, "restore")
    calls, _, man = outputs(root)
    check("restore calls", (man["calls"]["activeId"], next(c["outcome"] for c in calls if c["id"].startswith("fx1"))), ("c0004", "accepted"))

    # sellers: ingest, match, then a new list replaces it
    put(root, "sellers", FX / "sellers_base.csv", {})
    run(root, "ingest", "sellers")
    calls, sellers, man = outputs(root)
    S = EXP["sellers"]
    check("sellers columns public", sellers["columns"], S["public"])
    pids = {c["pid"] for c in calls if not c["excl"] and c["pid"]}
    matched = [r for r in sellers["rows"] if r["pid"] in pids]
    check("sellers matched", (len(matched), len({r["pid"] for r in matched})), (S["matchedSellers"], S["matchedNumbers"]))
    check("seller flags", dict(Counter(f for r in sellers["rows"] for f in r["flags"])), {"sharedPhone": 2, "invalidPhone": 1, "cleanedPhone": 1})
    check("calls untouched by seller upload", man["calls"]["activeId"], "c0004")
    p = tmp / "sellers_other.csv"
    p.write_text("Ref,Mobile No\nN-1,9000000001\n", encoding="utf-8")
    put(root, "sellers", p, {"mode": "new", "mapping": {"phone": "Mobile No", "private": ["Mobile No"]}})
    run(root, "ingest", "sellers")
    _, sellers, man = outputs(root)
    # the one shared number stays as a changed row; the other five are not in the new list
    check("new list replaces", (len(sellers["rows"]), man["sellers"]["versions"][0]["type"], man["sellers"]["versions"][0]["diff"]["removed"]), (1, "newlist", 5))
    (root / "data/incoming/restore.json").write_text(json.dumps({"input": "sellers", "version": "s0001", "requestedBy": "test"}))
    run(root, "restore")
    _, sellers, man = outputs(root)
    check("restore sellers", len(sellers["rows"]), 6)

    # no phone numbers / emails / brands / notes in any public file except pii.json
    secrets = ["9000000001", "9000000002", "9000000003", "9800000001", "example.test", "Shop One", "send details", "Wrong person"]
    leaks = []
    for f in (root / "public/data").rglob("*.json"):
        if f.name == "pii.json":
            continue
        t = f.read_text(encoding="utf-8")
        leaks += [f"{f.name}:{s}" for s in secrets if s in t]
    check("no PII outside pii.json", leaks, [])
    pii = json.loads((root / "public/data/pii.json").read_text(encoding="utf-8"))
    check("pii holds phones and notes", ("9000000001" in pii["phones"].values(), any("send details" in n for n in pii["notes"].values())), (True, True))
    shutil.rmtree(tmp, ignore_errors=True)


def acceptance():
    cp, sp = os.environ.get("ACCEPT_CALLS"), os.environ.get("ACCEPT_SELLERS")
    if not cp:
        return
    tmp = Path(tempfile.mkdtemp())
    root = tmp / "repo"
    (root / "public/data").mkdir(parents=True)
    (root / "public/data/settings.json").write_text((HERE.parent / "public/data/settings.json").read_text(encoding="utf-8"), encoding="utf-8")
    d = root / "data/incoming/calls"
    d.mkdir(parents=True)
    shutil.copyfile(cp, d / "latest.csv")
    (d / "meta.json").write_text(json.dumps({"filename": Path(cp).name}))
    print(run(root, "ingest", "calls").strip())
    if sp:
        d = root / "data/incoming/sellers"
        d.mkdir(parents=True)
        shutil.copyfile(sp, d / ("latest" + Path(sp).suffix.lower()))
        (d / "meta.json").write_text(json.dumps({"filename": Path(sp).name}))
        print(run(root, "ingest", "sellers").strip())
    calls, sellers, _ = outputs(root)
    m = [c for c in calls if not c["excl"]]
    con = [c for c in m if c["connected"]]
    print("ACCEPT rows", len(calls), "excluded", dict(Counter(c["excl"] for c in calls if c["excl"])), "in metrics", len(m))
    print("RECONCILE  step                          calls  conn  notconn  agent_min  talk_min")
    steps = [("Rows read", calls)] + [(f"- {k}", [c for c in calls if c["excl"] == k]) for k in ("test", "excludeList", "agentMobile")] + [("= In metrics", m)]
    for label, cs in steps:
        print(f"RECONCILE  {label:<28}{len(cs):>6}{sum(c['connected'] for c in cs):>6}{sum(not c['connected'] for c in cs):>9}"
              f"{sum(c['agentSec'] for c in cs) / 60:>11.1f}{sum(c['talkSec'] for c in cs) / 60:>10.1f}")
    for a, n in Counter(c["agent"] for c in calls).most_common():
        ex = Counter(c["excl"] for c in calls if c["agent"] == a and c["excl"])
        print(f"RECONCILE  agent {a:<22} read {n:>4}  test {ex['test']:>2}  agentMobile {ex['agentMobile']:>2}  in metrics {n - sum(ex.values()):>4}")
    print("ACCEPT agents", Counter(c["agent"] for c in m).most_common())
    print("ACCEPT connected", len(con), "not connected", len(m) - len(con))
    print("ACCEPT agent min", round(sum(c["agentSec"] for c in m) / 60), "talk min", round(sum(c["talkSec"] for c in m) / 60))
    print("ACCEPT connected outcomes", dict(Counter(c["outcome"] for c in con)), "rejected quick/conv",
          sum(1 for c in con if c["outcome"] == "rejected" and c["talkSec"] < 15), sum(1 for c in con if c["outcome"] == "rejected" and c["talkSec"] >= 15))
    print("ACCEPT not-connected outcomes", dict(Counter(c["outcome"] for c in m if not c["connected"])))
    if sp:
        pids = {c["pid"] for c in m if c["pid"]}
        hit = [r for r in sellers["rows"] if r["pid"] in pids]
        print("ACCEPT sellers", len(sellers["rows"]), "flags", dict(Counter(f for r in sellers["rows"] for f in r["flags"])),
              "matched", len(hit), "distinct numbers", len({r["pid"] for r in hit}))
    # re-upload the same CSV
    shutil.copyfile(cp, root / "data/incoming/calls/latest.csv")
    print("ACCEPT reupload:", re.sub(r"\d{10}", "<n>", run(root, "ingest", "calls").strip()))
    shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    for t in (test_phone, test_agent, test_year, test_dispositions, test_merge_rules, test_sellers_detect, test_end_to_end):
        t()
    acceptance()
    print("\nFAILED" if fails else "\nall passed", f"({fails} failures)")
    sys.exit(1 if fails else 0)
