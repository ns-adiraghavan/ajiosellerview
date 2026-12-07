# Build plan
Two inputs, two stores. Upload (browser preview against the stored state) -> `data/incoming/<calls|sellers>/meta.json` then `latest.csv` -> Action -> `scripts/pipeline.py ingest <input>` merges into the store (`data/versions/<input>/<id>.json` + raw upload) -> `public/data/{calls,sellers,pii,meta,versions}.json` + `diffs/` -> React recomputes every number in `src/data/metrics.ts`.

- Calls: key `Call ID`; columns per `src/lib/calls_schema.json` (only Call ID / Status / Date required). Year from Call Flow, else filename, else entered in the preview. Agent = text before the first "(" or "-Extension", then the alias map; Call Flow if blank.
- Sellers: no fixed columns. Phone column auto-detected and confirmed once; key = last 10 digits + `#n` for sellers sharing a number; public id `S0001` (`_sid`) so no phone appears outside `pii.json`. Private columns travel with each seller version.
- Merge: new rows always added; stored blank -> backfill; stored non-blank differs -> conflict (Notes compared case-insensitively); blank never erases; absent rows never deleted. Python `common.merge` and TS `lib/ingest/merge.ts` are pinned by `scripts/fixtures/expected.json`.
- Excluded (stored, flagged, kept out of metrics): Notes containing "test", numbers on the exclude list, numbers that appear in the agent-name field as agent mobiles.
- Metrics: connected = Answered; talk = Outbound Duration; agent time = Agent OnCallTime (fallback Inbound, then Call Duration); ring/wait = agent - talk floored at 0; quick drop = talk < 15 s (Settings).
- Tests: `py -I scripts/test_pipeline.py`, `npx tsx scripts/test_metrics.ts`.
