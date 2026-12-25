import json, os, trimesh

root = r"c:\Users\Agastya\Documents\Codex\2026-12-19\r\manhattan"
raw = os.path.join(root, "assets", "raw")
for fn in ["buildings.geojson", "streets.geojson", "parks.geojson", "hydrography.geojson"]:
    d = json.load(open(os.path.join(raw, fn), encoding="utf-8"))
    feats = d["features"]
    f = feats[0]
    print(f"=== {fn} ({len(feats)} feats) ===")
    print("  geom:", f["geometry"]["type"], "props:", list(f["properties"].keys()))
    print("  sample:", {k: str(v)[:35] for k, v in list(f["properties"].items())[:12]})

# Check hydrography names & bounds
hy = json.load(open(os.path.join(raw, "hydrography.geojson"), encoding="utf-8"))
print("  hydrography names:", set(f["properties"].get("name") for f in hy["features"]))

# Check street width / type distribution
st = json.load(open(os.path.join(raw, "streets.geojson"), encoding="utf-8"))
rw = {}
for f in st["features"]:
    k = str(f["properties"].get("rw_type"))
    rw[k] = rw.get(k, 0) + 1
print("  streets rw_type counts:", rw)
widths = [f["properties"].get("st_width") for f in st["features"] if f["properties"].get("st_width")]
print("  streets st_width present:", len(widths), "sample:", widths[:6])
boros = {}
for f in st["features"]:
    b = str(f["properties"].get("borocode"))
    boros[b] = boros.get(b, 0) + 1
print("  streets borocode counts:", boros)

# Check landmark manifest & actual GLB bounds
lm = json.load(open(os.path.join(root, "assets", "city", "landmarks", "nyc_landmarks_manifest.json"), encoding="utf-8"))
print(f"\n=== LANDMARKS ({len(lm)}) ===")
for x in lm[:6]:
    print(" ", x["slug"], "->", x["meta"])

print("\n=== GLB BOUNDS CHECK ===")
for rel in [
    "assets/city/landmarks/empire-state-building.glb",
    "assets/city/landmarks/nyc-brooklyn-bridge.glb",
    "assets/city/landmarks/nyc-one-times-square.glb",
    "assets/city/landmarks/one-world-trade-center.glb",
    "assets/vehicles/kenney_taxi.glb",
    "assets/vehicles/kenney_police.glb",
    "assets/chars/modular_women_adventurer.glb",
    "assets/props/pf_cobra-head-street-light-3e25b8.glb",
    "assets/props/pf_traffic-light-b217a2.glb",
    "assets/props/pf_fire-hydrant-b68b17.glb",
    "assets/props/pf_hot-dog-cart-115192.glb",
    "assets/props/pf_subway-entrance-9ccc8b.glb",
    "assets/props/pf_street-tree-0d33f3.glb",
]:
    p = os.path.join(root, rel)
    if os.path.exists(p):
        try:
            sc = trimesh.load(p, force="scene")
            print(f"  {rel}: bounds={sc.bounds.round(2).tolist()} ext={sc.extents.round(2).tolist()}")
        except Exception as e:
            print(f"  {rel}: ERR {e}")
