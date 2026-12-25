"""Phase 1B (fast): Clean non-NYC metadata, grab iconic Manhattan CC0 .glb landmarks + exact GPS JSONs,
check geometry column names of CSCL (inkn-q76z), Sidewalks, Shoreline, Trees, Roadbed, Curbs,
and inspect Polyfork NYC kit slugs.
"""
import glob
import json
import os
import requests

try:
    import truststore
    truststore.inject_into_ssl()
except ImportError:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LM_DIR = os.path.join(ROOT, "assets", "city", "landmarks")
os.makedirs(LM_DIR, exist_ok=True)
S = requests.Session()
S.headers.update({"User-Agent": "OverdriveManhattanLocal/1.0"})

# Clean out non-NYC metadata files from cancelled run
for f in glob.glob(os.path.join(LM_DIR, "_meta_*")):
    os.remove(f)

print("=== 1. EXACT GEOMETRY COLUMNS FOR NYC OPEN DATA ===")
for name, did in [
    ("CSCL Centerline", "inkn-q76z"),
    ("Roadbed", "i36f-5ih7"),
    ("Curbs", "5xvt-8cbk"),
    ("Sidewalks", "vfx9-tbb6"),
    ("Shoreline", "2qj2-cctx"),
    ("Trees", "uvpi-gqnh"),
]:
    r = S.get(f"https://data.cityofnewyork.us/resource/{did}.json", params={"$limit": 1}, timeout=20)
    if r.status_code == 200 and r.json():
        row = r.json()[0]
        gcols = [k for k, v in row.items() if isinstance(v, dict) and "type" in v and "coordinates" in v]
        print(f"  [OK] {name} ({did}): geom_cols={gcols}, sample_keys={list(row.keys())[:14]}")
    else:
        print(f"  [{r.status_code}] {name} ({did}): {r.text[:140]}")

print("\n=== 2. DOWNLOAD ICONIC MANHATTAN CC0 LANDMARKS + GPS METADATA ===")
tree = S.get("https://api.github.com/repos/alexwohlbruck/landmarks/git/trees/main?recursive=1", timeout=30).json()
branch = "main"
if "tree" not in tree:
    tree = S.get("https://api.github.com/repos/alexwohlbruck/landmarks/git/trees/master?recursive=1", timeout=30).json()
    branch = "master"
all_paths = set(x["path"] for x in tree.get("tree", []))

TARGETS = [
    "empire-state-building", "chrysler-building", "30-rockefeller-plaza", "56-leonard",
    "statue-of-liberty", "nyc-brooklyn-bridge", "nyc-manhattan-bridge", "nyc-williamsburg-bridge",
    "nyc-one-world-trade-center", "nyc-oculus", "nyc-new-york-stock-exchange", "nyc-trinity-church",
    "nyc-flatiron-building", "nyc-grand-central-terminal", "nyc-madison-square-garden",
    "nyc-one-vanderbilt", "nyc-one57", "nyc-steinway-tower", "nyc-metlife-building",
    "nyc-new-york-times-building", "nyc-nypl", "nyc-plaza-hotel", "nyc-met-museum",
    "nyc-united-nations", "nyc-little-island", "nyc-one-times-square",
    "nyc-two-times-square-signs", "nyc-tkts-red-steps", "nyc-tsx-broadway-screen",
    "nyc-marriott-marquis-screen", "nyc-nasdaq-marketsite",
    "nyc-1500-broadway-signs", "nyc-1515-broadway-signs", "nyc-1540-broadway-signs",
    "nyc-1600-broadway-signs", "nyc-paramount-building", "nyc-municipal-building",
    "nyc-morgan-stanley-tickers", "nyc-lyric-theatre-marquee", "nyc-new-amsterdam-theatre-sign",
    "nyc-hudson-yards-vessel", "nyc-vessel", "nyc-the-shed", "nyc-hearst-tower",
    "nyc-queensboro-bridge", "nyc-ed-koch-queensboro-bridge",
]
# Keep only slugs whose models/{slug}.glb exists
avail = [s for s in TARGETS if f"models/{s}.glb" in all_paths]
# Add any extra one-world / flatiron / grand-central / vessel slugs we didn't guess exact name for
for p in sorted(all_paths):
    if p.startswith("models/") and p.endswith(".glb") and not p.endswith(".detail.glb"):
        slug = p[7:-4]
        if any(k in slug for k in ["world-trade", "flatiron", "grand-central", "vessel", "rockefeller", "queensboro", "hearst", "hudson"]):
            if slug not in avail:
                avail.append(slug)

manifest = []
for slug in avail:
    meta_path = f"catalog/landmarks/{slug}.json"
    meta = {}
    if meta_path in all_paths:
        rm = S.get(f"https://raw.githubusercontent.com/alexwohlbruck/landmarks/{branch}/{meta_path}", timeout=20)
        if rm.status_code == 200:
            try:
                meta = rm.json()
            except Exception:
                pass
    dest = os.path.join(LM_DIR, f"{slug}.glb")
    if not (os.path.exists(dest) and os.path.getsize(dest) > 512):
        rg = S.get(f"https://raw.githubusercontent.com/alexwohlbruck/landmarks/{branch}/models/{slug}.glb", timeout=45)
        if rg.status_code == 200:
            with open(dest, "wb") as f:
                f.write(rg.content)
            print(f"  [OK] {slug}.glb ({len(rg.content):,} B) meta_keys={list(meta.keys())[:6]}")
        else:
            print(f"  [FAIL {rg.status_code}] {slug}.glb")
            continue
    else:
        print(f"  [CACHED] {slug}.glb ({os.path.getsize(dest):,} B)")
    manifest.append({"slug": slug, "file": f"./assets/city/landmarks/{slug}.glb", "meta": meta})

with open(os.path.join(LM_DIR, "nyc_landmarks_manifest.json"), "w", encoding="utf-8") as f:
    json.dump(manifest, f, indent=2)
print(f"  Saved {len(manifest)} Manhattan landmarks -> nyc_landmarks_manifest.json")

print("\n=== 3. POLYFORK NYC PROPS CATALOG CHECK ===")
for kpath in ["kits/nyc-city-kit-fbca88.md", "kits/neighborhood-pathways-kit-a992cf.md"]:
    r = S.get(f"https://raw.githubusercontent.com/lucas-martinic/polyfork-catalog/main/{kpath}", timeout=20)
    print(f"  [{r.status_code}] {kpath}")
    if r.status_code == 200:
        print(r.text[:500])
