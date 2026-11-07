"""draw_vices.py - draw the 30 Buddhist vices from design/vices/pool.json.

Owner ruling (2026-11-07): the vices are the seven deadly sins plus 30 drawn at
random from Buddhist lists, none overlapping the seven -> 37. The draw uses a
fixed seed so it can be repeated and checked; changing the seed or the pool is
a design change and is written down in design/vices-37.md.

  python tools/draw_vices.py            # print the draw
  python tools/draw_vices.py --write    # also write design/vices/vices-37.json
"""
import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SEED = 20261107      # the day of the ruling
COUNT = 30


def draw():
    d = json.loads((ROOT / "design" / "vices" / "pool.json").read_text(encoding="utf-8"))
    kept = [p for p in d["pool"] if "excluded" not in p]
    if len(kept) < COUNT:
        sys.exit(f"pool has {len(kept)} kept entries, need {COUNT}")
    names = {s["name"] for s in d["seven"]}
    clash = [p["name"] for p in kept if p["name"] in names]
    if clash:
        sys.exit(f"kept entries clash with the seven: {clash}")
    picked = random.Random(SEED).sample(kept, COUNT)
    # keep the pool's order (by list) so the table reads by source
    order = {p["name"]: i for i, p in enumerate(kept)}
    picked.sort(key=lambda p: order[p["name"]])
    left = [p["name"] for p in kept if p not in picked]
    vices = [dict(id=s["id"], name=s["name"], source=d["seven_source"], latin=s["latin"]) for s in d["seven"]]
    vices += [dict(id=f"B{i + 1:02d}", name=p["name"], source=p["source"]) for i, p in enumerate(picked)]
    return dict(seed=SEED, pool_kept=len(kept), not_drawn=left, vices=vices)


if __name__ == "__main__":
    out = draw()
    sys.stdout.reconfigure(encoding="utf-8")
    for v in out["vices"]:
        print(v["id"], v["name"], v["source"])
    print("not drawn:", out["not_drawn"])
    if "--write" in sys.argv:
        (ROOT / "design" / "vices" / "vices-37.json").write_text(
            json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
