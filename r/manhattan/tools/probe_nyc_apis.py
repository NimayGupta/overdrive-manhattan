"""Phase 1: Smoke-test live NYC Open Data SODA GeoJSON schemas + Overpass mirror + AWS Terrarium DEM."""
import json
import requests
try:
    import truststore
    truststore.inject_into_ssl()
except ImportError:
    pass

H = {"User-Agent": "OverdriveManhattanLocal/1.0"}
DATASETS = [
    ("Buildings", "5zhs-2jue", "the_geom"),
    ("CSCL Streets", "exjm-f27b", "the_geom"),
    ("Parks", "enfh-gkve", "multipolygon"),
    ("Sidewalks", "vfx9-tbb6", "the_geom"),
    ("Hydrography", "pjs3-c3z5", "the_geom"),
    ("Shoreline", "2qj2-cctx", "the_geom"),
    ("Street Trees", "uvpi-gqnh", "the_geom"),
    ("Spot Elevations", "9uxf-ng6q", "the_geom"),
]

print("=== NYC OPEN DATA SCHEMA PROBE ===")
for name, did, geom_col in DATASETS:
    url = f"https://data.cityofnewyork.us/resource/{did}.geojson?$limit=1"
    try:
        r = requests.get(url, headers=H, timeout=15)
        if r.status_code == 200:
            data = r.json()
            feats = data.get("features", [])
            props = list(feats[0].get("properties", {}).keys()) if feats else []
            gtype = feats[0].get("geometry", {}).get("type") if feats else None
            print(f"  [OK] {name} ({did}): geom={gtype}, fields={props[:16]}")
        else:
            print(f"  [FAIL {r.status_code}] {name} ({did}): {r.text[:140]}")
    except Exception as e:
        print(f"  [ERR] {name} ({did}): {e}")

print("\n=== AWS TERRARIUM DEM PROBE (Times Square z=14) ===")
# lat 40.7580, lon -73.9855 -> tile x,y at z=14
import math
z = 14
lat, lon = 40.7580, -73.9855
tx = int((lon + 180.0) / 360.0 * (1 << z))
lat_r = math.radians(lat)
ty = int((1.0 - math.log(math.tan(lat_r) + 1.0 / math.cos(lat_r)) / math.pi) / 2.0 * (1 << z))
turl = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{tx}/{ty}.png"
r = requests.get(turl, headers=H, timeout=15)
print(f"  [{r.status_code}] {turl} -> {len(r.content):,} B")

print("\n=== OVERPASS PROBE (Times Square mini-box) ===")
q = '[out:json][timeout:15];node["highway"="street_lamp"](40.755,-73.990,40.761,-73.981);out count;'
for ep in ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"]:
    try:
        r = requests.post(ep, data={"data": q}, headers=H, timeout=15)
        print(f"  [{r.status_code}] {ep} -> {r.text[:140].replace(chr(10),' ')}")
        if r.status_code == 200:
            break
    except Exception as e:
        print(f"  [ERR] {ep} -> {e}")
