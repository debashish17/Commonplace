"""Extract the pretty-printed phase JSON blocks from a run-integrated log
into docs/benchmarks/v2/phase3b-handoff/integrated-<phase>.json (redacted:
the verifier only records counts/statuses/ids, never transcript text
beyond the public fixture checks it prints)."""
import json
import pathlib
import sys

log = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/handoff-run.log").read_text()
out_dir = pathlib.Path("docs/benchmarks/v2/phase3b-handoff")
out_dir.mkdir(parents=True, exist_ok=True)
decoder = json.JSONDecoder()
found = []
i = 0
while i < len(log):
    j = log.find("{", i)
    if j < 0:
        break
    try:
        obj, consumed = decoder.raw_decode(log[j:])
    except Exception:
        i = j + 1
        continue
    if isinstance(obj, dict) and "phase" in obj and "checks" in obj:
        found.append(obj)
    i = j + consumed
for obj in found:
    target = out_dir / f"integrated-{obj['phase']}.json"
    target.write_text(json.dumps(obj, indent=2))
    print(f"wrote {target} checks={len(obj['checks'])} passed={sum(1 for c in obj['checks'] if c['pass'])}")
print(f"total={len(found)}")
