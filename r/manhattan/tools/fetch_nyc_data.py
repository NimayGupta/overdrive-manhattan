"""Phase 2-5 Data Fetcher (verified IDs): Downloads real Manhattan buildings, CSCL streets,
roadbed, parks, hydrography/rivers, street trees, and AWS Terrarium DEM elevation tiles.
"""
import json
import math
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
os.makedirs(RAW, exist_ok=True)
H = {"User-Agent": "OverdriveManhattanLocal/1.0 (personal open-world game)"}
S = requests.Session()
S.headers.update(H)

# Focused playable Manhattan Island core: Battery Park -> 90th St / Central Park
SOUTH, WEST, NORTH, EAST = 40.698, -74.022, 40.790, -73.928


def fetch_soda_geojson(name, dataset_id, geom_col, where_extra="", max_rows=80000, chunk=20000):
    dest = os.path.join(RAW, f"{name}.geojson")
    if os.path.exists(dest) and os.path.getsize(dest) > 5000:
        print(f"  [CACHED] {name}.geojson ({os.path.getsize(dest):,} B)")
        return True
    bbox_clause = f"within_box({geom_col},{NORTH},{WEST},{SOUTH},{EAST})"
    where = f"{bbox_clause} AND ({where_extra})" if where_extra else bbox_clause
    all_features = []
    offset = 0
    while offset < max_rows:
        params = {"$where": where, "$limit": chunk, "$offset": offset}
        url = f"https://data.cityofnewyork.us/resource/{dataset_id}.geojson"
        print(f"  Fetching {name} ({dataset_id}) offset={offset}...")
        r = None
        for attempt in range(3):
            try:
                r = S.get(url, params=params, timeout=90)
                if r.status_code == 200:
                    break
                print(f"    HTTP {r.status_code}: {r.text[:160]}")
            except Exception as e:
                print(f"    Retry {attempt+1}: {e}")
            time.sleep(2 * (attempt + 1))
        if r is None or r.status_code != 200:
            break
        feats = r.json().get("features", [])
        if not feats:
            break
        all_features.extend(feats)
        print(f"    +{len(feats)} (total {len(all_features)})")
        if len(feats) < chunk:
            break
        offset += chunk
    if all_features:
        with open(dest, "w", encoding="utf-8") as f:
            json.dump({"type": "FeatureCollection", "features": all_features}, f)
        print(f"  [SAVED] {name}.geojson -> {len(all_features)} features ({os.path.getsize(dest):,} B)")
        return True
    print(f"  [EMPTY] {name}")
    return False


def fetch_trees_json():
    """2015 Street Tree Census uses latitude/longitude columns (fast lightweight JSON!)."""
    dest = os.path.join(RAW, "trees_manhattan.json")
    if os.path.exists(dest) and os.path.getsize(dest) > 5000:
        print(f"  [CACHED] trees_manhattan.json ({os.path.getsize(dest):,} B)")
        return
    where = f"boroname='Manhattan' AND latitude BETWEEN {SOUTH} AND {NORTH} AND longitude BETWEEN {WEST} AND {EAST}"
    r = S.get(
        "https://data.cityofnewyork.us/resource/uvpi-gqnh.json",
        params={"$select": "latitude,longitude,tree_dbh,spc_common", "$where": where, "$limit": 25000},
        timeout=60,
    )
    if r.status_code == 200:
        rows = r.json()
        with open(dest, "w", encoding="utf-8") as f:
            json.dump(rows, f)
        print(f"  [SAVED] trees_manhattan.json -> {len(rows)} trees ({os.path.getsize(dest):,} B)")
    else:
        print(f"  [FAIL {r.status_code}] trees: {r.text[:160]}")


def fetch_terrarium_tiles(z=13):
    tdir = os.path.join(RAW, "dem")
    os.makedirs(tdir, exist_ok=True)
    def deg2num(lat_d, lon_d, zoom):
        lat_r = math.radians(lat_d)
        n = 1 << zoom
        return int((lon_d + 180.0) / 360.0 * n), int((1.0 - math.asinh(math.tan(lat_r)) / math.pi) / 2.0 * n)

    x0, y0 = deg2num(NORTH, WEST, z)
    x1, y1 = deg2num(SOUTH, EAST, z)
    meta = {"z": z, "x0": x0, "y0": y0, "x1": x1, "y1": y1, "tiles": []}
    for tx in range(x0, x1 + 1):
        for ty in range(y0, y1 + 1):
            dest = os.path.join(tdir, f"{z}_{tx}_{ty}.png")
            if not os.path.exists(dest):
                url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{tx}/{ty}.png"
                r = S.get(url, timeout=30)
                if r.status_code == 200:
                    with open(dest, "wb") as f:
                        f.write(r.content)
                    print(f"  [OK] dem/{z}_{tx}_{ty}.png ({len(r.content):,} B)")
                else:
                    continue
            meta["tiles"].append({"x": tx, "y": ty, "file": f"{z}_{tx}_{ty}.png"})
    with open(os.path.join(tdir, "meta.json"), "w") as f:
        json.dump(meta, f, indent=2)


if __name__ == "__main__":
    print("=== FETCHING REAL MANHATTAN OPEN DATA ===")
    fetch_soda_geojson("buildings", "5zhs-2jue", "the_geom", max_rows=55000, chunk=20000)
    fetch_soda_geojson("streets", "inkn-q76z", "the_geom", max_rows=30000, chunk=20000)
    fetch_soda_geojson("parks", "enfh-gkve", "multipolygon", max_rows=5000, chunk=5000)
    fetch_soda_geojson("hydrography", "pjs3-c3z5", "the_geom", max_rows=10000, chunk=10000)
    fetch_trees_json()
    print("\n=== FETCHING AWS TERRARIUM DEM ===")
    fetch_terrarium_tiles(z=13)
    print("\n=== DONE! ===")
