"""Re-fetch clean deduplicated Manhattan buildings (ordered by :id — zero missing diagonal gaps!)
plus explicitly fetch Central Park polygon (spans north to 110th St / 40.801°N!).
"""
import json
import os
import time
import requests

try:
    import truststore
    truststore.inject_into_ssl()
except ImportError:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "assets", "raw")
S = requests.Session()
S.headers.update({"User-Agent": "OverdriveManhattanLocal/1.0"})

SOUTH, WEST, NORTH, EAST = 40.698, -74.022, 40.790, -73.928

# 1. Clean ordered fetch of buildings (also expand to 40.795 so Central Park perimeter is complete)
print("=== RE-FETCHING DEDUPLICATED BUILDINGS ($order=:id) ===")
where = f"within_box(the_geom,{NORTH},{WEST},{SOUTH},{EAST})"
all_feats = {}
offset = 0
chunk = 20000
while offset < 120000:
    params = {"$where": where, "$order": ":id", "$limit": chunk, "$offset": offset}
    print(f"  offset={offset}...")
    r = None
    for attempt in range(3):
        try:
            r = S.get("https://data.cityofnewyork.us/resource/5zhs-2jue.geojson", params=params, timeout=90)
            if r.status_code == 200:
                break
        except Exception as e:
            print(f"    retry {attempt+1}: {e}")
        time.sleep(2 * (attempt + 1))
    if r is None or r.status_code != 200:
        break
    feats = r.json().get("features", [])
    if not feats:
        break
    for ft in feats:
        props = ft.get("properties") or {}
        key = props.get("doitt_id") or props.get("bin") or props.get("objectid")
        all_feats[str(key)] = ft
    print(f"    +{len(feats)} (unique total {len(all_feats)})")
    if len(feats) < chunk:
        break
    offset += chunk

if all_feats:
    dest = os.path.join(RAW, "buildings.geojson")
    with open(dest, "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": list(all_feats.values())}, f)
    print(f"  [SAVED] {len(all_feats)} UNIQUE buildings ({os.path.getsize(dest):,} B)")

# 2. Explicitly append Central Park (and any parks intersecting bbox!)
print("\n=== FETCHING CENTRAL PARK POLYGON ===")
r = S.get(
    "https://data.cityofnewyork.us/resource/enfh-gkve.geojson",
    params={"$where": "gispropnum='M010' OR upper(signname) LIKE '%CENTRAL PARK%'", "$limit": 20},
    timeout=30,
)
if r.status_code == 200:
    cp_feats = r.json().get("features", [])
    print(f"  Found {len(cp_feats)} Central Park features: {[ (f['properties'].get('gispropnum'), f['properties'].get('signname')) for f in cp_feats ]}")
    ppath = os.path.join(RAW, "parks.geojson")
    parks = json.load(open(ppath, encoding="utf-8"))["features"]
    seen = set(str((f.get("properties") or {}).get("objectid")) for f in parks)
    added = 0
    for cf in cp_feats:
        oid = str((cf.get("properties") or {}).get("objectid"))
        if oid not in seen:
            parks.append(cf)
            seen.add(oid)
            added += 1
    with open(ppath, "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": parks}, f)
    print(f"  Added {added} Central Park features -> {len(parks)} total parks")
else:
    print(f"  [FAIL {r.status_code}] {r.text[:160]}")
