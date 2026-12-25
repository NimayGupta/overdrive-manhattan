"""Download crisp Polyfork NYC Kit vehicles (Yellow Cab, Police Cruiser, City Bus, Hatchback, SUV)
+ Mint.gg CC0 detailed Yellow Taxi Van / Cab + inspect storefront awning/building props!
"""
import os
import re
import requests

try:
    import truststore
    truststore.inject_into_ssl()
except ImportError:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VDIR = os.path.join(ROOT, "assets", "vehicles")
PDIR = os.path.join(ROOT, "assets", "props")
os.makedirs(VDIR, exist_ok=True)
os.makedirs(PDIR, exist_ok=True)
S = requests.Session()
S.headers.update({"User-Agent": "OverdriveManhattanLocal/1.0"})

print("=== 1. POLYFORK NYC KIT VEHICLES & STOREFRONTS ===")
slugs_veh = []
slugs_store = []
for kpath in ["kits/nyc-city-kit-fbca88.md", "kits/neighborhood-pathways-kit-a992cf.md", "models/vehicles.md"]:
    r = S.get(f"https://raw.githubusercontent.com/lucas-martinic/polyfork-catalog/main/{kpath}", timeout=20)
    if r.status_code != 200:
        continue
    for sl in re.findall(r"polyfork\.dev/asset/([a-z0-9\-]+)", r.text):
        low = sl.lower()
        if any(k in low for k in ["yellow-cab", "taxi", "police-cruiser", "city-bus", "compact-hatchback", "crossover", "sedan", "police-car", "delivery-van"]):
            slugs_veh.append(sl)
        elif any(k in low for k in ["awning", "storefront", "bodega", "shop", "deli", "cafe", "bakery", "diner", "marquee", "billboard", "canopy", "sign"]):
            slugs_store.append(sl)

slugs_veh = list(dict.fromkeys(slugs_veh))
slugs_store = list(dict.fromkeys(slugs_store))
print("  Vehicle slugs:", slugs_veh)
print("  Storefront slugs:", slugs_store[:18])

for sl in slugs_veh[:12]:
    dest = os.path.join(VDIR, f"pf_{sl}.glb")
    if os.path.exists(dest) and os.path.getsize(dest) > 1000:
        print(f"  [CACHED] pf_{sl}.glb")
        continue
    r = S.get(f"https://polyfork.dev/cdn/{sl}.glb", timeout=30)
    if r.status_code == 200 and r.content[:4] == b"glTF":
        with open(dest, "wb") as f:
            f.write(r.content)
        print(f"  [OK] vehicles/pf_{sl}.glb ({len(r.content):,} B)")
    else:
        print(f"  [MISS {r.status_code}] {sl}")

for sl in slugs_store[:10]:
    dest = os.path.join(PDIR, f"pf_{sl}.glb")
    if os.path.exists(dest) and os.path.getsize(dest) > 1000:
        continue
    r = S.get(f"https://polyfork.dev/cdn/{sl}.glb", timeout=30)
    if r.status_code == 200 and r.content[:4] == b"glTF":
        with open(dest, "wb") as f:
            f.write(r.content)
        print(f"  [OK] props/pf_{sl}.glb ({len(r.content):,} B)")

print("\n=== 2. MINT.GG CC0 DETAILED TAXI / POLICE CHECK ===")
for name, url in [
    ("mint_yellow_taxi_van", "https://mint.gg/free-3d-models/download/yellow-taxi-van.glb"),
    ("mint_yellow_taxi_cab", "https://mint.gg/free-3d-models/download/yellow-taxi-cab.glb"),
    ("mint_police_suv", "https://mint.gg/free-3d-models/download/police-suv.glb"),
]:
    try:
        r = S.get(url, timeout=30, allow_redirects=True)
        if r.status_code == 200 and r.content[:4] == b"glTF":
            dest = os.path.join(VDIR, f"{name}.glb")
            with open(dest, "wb") as f:
                f.write(r.content)
            print(f"  [OK] vehicles/{name}.glb ({len(r.content):,} B)")
        else:
            print(f"  [MISS {r.status_code}] {name} (type={r.headers.get('content-type')})")
    except Exception as e:
        print(f"  [ERR] {name}: {e}")
