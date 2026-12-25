"""Clean accidental non-NYC landmark GLBs & download Polyfork NYC Street Props (CC BY 4.0)."""
import json
import os
import re
import requests

try:
    import truststore
    truststore.inject_into_ssl()
except ImportError:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LM_DIR = os.path.join(ROOT, "assets", "city", "landmarks")
PROP_DIR = os.path.join(ROOT, "assets", "props")
os.makedirs(PROP_DIR, exist_ok=True)
S = requests.Session()
S.headers.update({"User-Agent": "OverdriveManhattanLocal/1.0"})

# 1. Prune non-NYC landmarks from manifest & disk
BAD = {"atl-flatiron-building", "det-hudsons-detroit", "kc-liberty-memorial",
       "manama-bahrain-world-trade-center", "mexico-city-world-trade-center"}
for slug in BAD:
    p = os.path.join(LM_DIR, f"{slug}.glb")
    if os.path.exists(p):
        os.remove(p)
        print(f"  [REMOVED non-NYC] {slug}.glb")
mpath = os.path.join(LM_DIR, "nyc_landmarks_manifest.json")
if os.path.exists(mpath):
    items = [x for x in json.load(open(mpath, encoding="utf-8")) if x["slug"] not in BAD]
    with open(mpath, "w", encoding="utf-8") as f:
        json.dump(items, f, indent=2)
    print(f"  Kept {len(items)} genuine NYC landmarks in nyc_landmarks_manifest.json")

# 2. Fetch Polyfork NYC City Kit & Pathways Kit prop GLBs!
wanted_kw = [
    "street-light", "streetlight", "lamp", "traffic-light", "traffic", "hydrant",
    "hot-dog", "hotdog", "mailbox", "trash", "bench", "subway", "newsstand",
    "bollard", "cone", "barrier", "dumpster", "bus-stop", "tree", "planter", "kiosk",
]
found = {}
for kpath in ["kits/nyc-city-kit-fbca88.md", "kits/neighborhood-pathways-kit-a992cf.md"]:
    r = S.get(f"https://raw.githubusercontent.com/lucas-martinic/polyfork-catalog/main/{kpath}", timeout=20)
    if r.status_code != 200:
        continue
    for slug in re.findall(r"polyfork\.dev/asset/([a-z0-9\-]+)", r.text):
        if any(k in slug for k in wanted_kw):
            found[slug] = f"https://polyfork.dev/cdn/{slug}.glb"

print(f"\nFound {len(found)} Polyfork NYC prop slugs: {sorted(found.keys())[:24]}")
saved = {}
for slug, url in list(sorted(found.items()))[:18]:
    dest = os.path.join(PROP_DIR, f"pf_{slug}.glb")
    if os.path.exists(dest) and os.path.getsize(dest) > 512:
        saved[slug] = dest
        continue
    r = S.get(url, timeout=25)
    if r.status_code == 200 and r.content[:4] == b"glTF":
        with open(dest, "wb") as f:
            f.write(r.content)
        saved[slug] = dest
        print(f"  [OK] pf_{slug}.glb ({len(r.content):,} B)")
    else:
        # Try polyfork files path or report status
        r2 = S.get(f"https://polyfork.dev/files/{slug}.glb", timeout=20)
        if r2.status_code == 200 and r2.content[:4] == b"glTF":
            with open(dest, "wb") as f:
                f.write(r2.content)
            saved[slug] = dest
            print(f"  [OK files] pf_{slug}.glb ({len(r2.content):,} B)")
        else:
            print(f"  [MISS {r.status_code}/{r2.status_code}] {slug}")
print(f"Total Polyfork NYC GLBs saved: {len(saved)}")
