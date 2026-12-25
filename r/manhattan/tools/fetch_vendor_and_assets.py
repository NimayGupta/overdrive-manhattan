"""Phase 1: Download Three.js vendor bundle, CC0/CC-BY vehicles, rigged characters, NYC props & landmarks."""
import json
import os
import re
import sys
import zipfile
import io
import requests
try:
    import truststore
    truststore.inject_into_ssl()
except ImportError:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HEADERS = {"User-Agent": "OverdriveManhattanLocal/1.0 (personal local project)"}
SESSION = requests.Session()
SESSION.headers.update(HEADERS)

CREDITS = []

def log_credit(name, url, license_name, dest):
    CREDITS.append({"name": name, "url": url, "license": license_name, "file": os.path.relpath(dest, ROOT)})

def fetch_file(url, dest, timeout=60):
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    if os.path.exists(dest) and os.path.getsize(dest) > 512:
        print(f"  [CACHED] {os.path.relpath(dest, ROOT)} ({os.path.getsize(dest):,} B)")
        return True
    try:
        r = SESSION.get(url, timeout=timeout, stream=True)
        if r.status_code != 200:
            print(f"  [FAIL {r.status_code}] {url}")
            return False
        tmp = dest + ".part"
        total = 0
        with open(tmp, "wb") as f:
            for chunk in r.iter_content(chunk_size=65536):
                if chunk:
                    f.write(chunk)
                    total += len(chunk)
        os.replace(tmp, dest)
        print(f"  [OK] {os.path.relpath(dest, ROOT)} ({total:,} B)")
        return True
    except Exception as e:
        print(f"  [ERR] {url} -> {e}")
        return False

def get_json(url, timeout=30):
    try:
        r = SESSION.get(url, timeout=timeout)
        if r.status_code == 200:
            return r.json()
        print(f"  [JSON {r.status_code}] {url}")
    except Exception as e:
        print(f"  [JSON ERR] {url} -> {e}")
    return None

def download_three():
    print("\n=== 1. THREE.JS VENDOR BUNDLE ===")
    # Check latest available r18x on jsdelivr, fallback cleanly
    ver = None
    for candidate in ["0.188.0", "0.184.0", "0.182.0", "0.180.0", "0.176.0", "0.175.0", "0.170.0"]:
        r = SESSION.get(f"https://cdn.jsdelivr.net/npm/three@{candidate}/package.json", timeout=15)
        if r.status_code == 200:
            ver = candidate
            break
    if not ver:
        meta = get_json("https://registry.npmjs.org/three/latest")
        ver = meta["version"] if meta else "0.170.0"
    print(f"  Selected three@{ver}")
    base = f"https://cdn.jsdelivr.net/npm/three@{ver}"
    vroot = os.path.join(ROOT, "vendor", "three")

    files = [
        "build/three.module.js",
        "build/three.core.js",
        "examples/jsm/loaders/GLTFLoader.js",
        "examples/jsm/loaders/DRACOLoader.js",
        "examples/jsm/loaders/HDRLoader.js",
        "examples/jsm/loaders/RGBELoader.js",
        "examples/jsm/controls/OrbitControls.js",
        "examples/jsm/postprocessing/EffectComposer.js",
        "examples/jsm/postprocessing/RenderPass.js",
        "examples/jsm/postprocessing/ShaderPass.js",
        "examples/jsm/postprocessing/UnrealBloomPass.js",
        "examples/jsm/postprocessing/OutputPass.js",
        "examples/jsm/postprocessing/Pass.js",
        "examples/jsm/postprocessing/MaskPass.js",
        "examples/jsm/shaders/CopyShader.js",
        "examples/jsm/shaders/LuminosityHighPassShader.js",
        "examples/jsm/shaders/OutputShader.js",
        "examples/jsm/objects/Water.js",
        "examples/jsm/objects/Sky.js",
        "examples/jsm/utils/SkeletonUtils.js",
        "examples/jsm/utils/BufferGeometryUtils.js",
        "examples/jsm/libs/meshopt_decoder.module.js",
        "examples/jsm/libs/draco/gltf/draco_decoder.js",
        "examples/jsm/libs/draco/gltf/draco_decoder.wasm",
        "examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js",
        "examples/jsm/libs/draco/draco_decoder.js",
        "examples/jsm/libs/draco/draco_decoder.wasm",
        "examples/jsm/libs/draco/draco_wasm_wrapper.js",
    ]
    for rel in files:
        fetch_file(f"{base}/{rel}", os.path.join(vroot, *rel.split("/")))
    with open(os.path.join(vroot, "VERSION.txt"), "w") as f:
        f.write(ver + "\n")
    return ver

def download_vehicles():
    print("\n=== 2. VEHICLES (SPORTS, TAXI, POLICE, TRAFFIC) ===")
    vdir = os.path.join(ROOT, "assets", "vehicles")

    # Ferrari 458 Italia (CC BY 4.0, separate wheels!)
    u1 = "https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/ferrari.glb"
    d1 = os.path.join(vdir, "ferrari.glb")
    if fetch_file(u1, d1):
        log_credit("Ferrari 458 Italia (vicent091036 / three.js)", u1, "CC BY 4.0", d1)

    # Khronos CarConcept (CC BY 4.0, clearcoat/iridescence PBR supercar)
    u2 = "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/CarConcept/glTF-Binary/CarConcept.glb"
    d2 = os.path.join(vdir, "car_concept.glb")
    if fetch_file(u2, d2, timeout=90):
        log_credit("Car Concept (Khronos glTF-Sample-Assets)", u2, "CC BY 4.0", d2)

    # Also grab Ferrari AO texture if available (nice bonus for grounded shadow!)
    fetch_file(
        "https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/ferrari_ao.png",
        os.path.join(vdir, "ferrari_ao.png"),
    )

    # Check Kenney Car Kit official zip OR GitHub mirrors for CC0 taxi/police/sedan/suv/van/truck/ambulance
    kenney_wanted = ["taxi", "police", "sedan", "sedan-sports", "suv", "van", "delivery", "truck", "ambulance", "hatchback-sports", "garbage-truck", "firetruck"]
    mirrors = [
        "https://api.github.com/repos/nikbgn/car-game/git/trees/main?recursive=1",
        "https://api.github.com/repos/KenneyNL/Starter-Kit-Racing/git/trees/main?recursive=1",
        "https://api.github.com/repos/drkNsubuga/nine-lives/git/trees/main?recursive=1",
    ]
    found_kenney = {}
    for murl in mirrors:
        tree = get_json(murl)
        if not tree or "tree" not in tree:
            continue
        repo = murl.split("/repos/")[1].split("/git/")[0]
        for item in tree["tree"]:
            path = item["path"]
            if not path.lower().endswith(".glb"):
                continue
            bn = os.path.splitext(os.path.basename(path))[0].lower()
            if bn in kenney_wanted and bn not in found_kenney:
                found_kenney[bn] = f"https://raw.githubusercontent.com/{repo}/main/{path}"
        if len(found_kenney) >= 6:
            break

    print(f"  Found {len(found_kenney)} Kenney Car Kit GLBs from mirrors: {sorted(found_kenney.keys())}")
    for bn, url in sorted(found_kenney.items()):
        dest = os.path.join(vdir, f"kenney_{bn}.glb")
        if fetch_file(url, dest):
            log_credit(f"Kenney Car Kit - {bn}", "https://kenney.nl/assets/car-kit", "CC0-1.0", dest)

    # Fallback: try direct Kenney zip page scraping if mirrors lacked taxi/police
    if "taxi" not in found_kenney or "police" not in found_kenney:
        print("  Probing kenney.nl/assets/car-kit download link...")
        try:
            r = SESSION.get("https://kenney.nl/assets/car-kit", timeout=20)
            m = re.search(r'href="(https://[^"]*kenney_car-kit[^"]*\.zip)"', r.text, re.I)
            if not m:
                m = re.search(r'href="(https://kenney\.nl/media/pages/assets/car-kit/[^"]+\.zip)"', r.text, re.I)
            if m:
                zurl = m.group(1)
                print(f"  Downloading {zurl}")
                zr = SESSION.get(zurl, timeout=60)
                if zr.status_code == 200:
                    with zipfile.ZipFile(io.BytesIO(zr.content)) as zf:
                        for name in zf.namelist():
                            if "GLB format/" in name and name.endswith(".glb"):
                                bn = os.path.splitext(os.path.basename(name))[0].lower()
                                if bn in kenney_wanted or "bus" in bn:
                                    dest = os.path.join(vdir, f"kenney_{bn}.glb")
                                    with open(dest, "wb") as f:
                                        f.write(zf.read(name))
                                    print(f"  [ZIP] assets/vehicles/kenney_{bn}.glb")
                                    log_credit(f"Kenney Car Kit - {bn}", zurl, "CC0-1.0", dest)
                        # Extract Textures if needed by GLB external refs (GLBs usually embed!)
            else:
                print("  No direct zip link matched on kenney.nl page.")
        except Exception as e:
            print(f"  Kenney page probe failed: {e}")

def download_characters():
    print("\n=== 3. RIGGED CHARACTERS (QUATERNIUS CC0 + BACKUPS) ===")
    cdir = os.path.join(ROOT, "assets", "chars")
    raw_base = "https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb"
    for sub in ["modular_men", "modular_women"]:
        listing = get_json(f"https://api.github.com/repos/trebeljahr/quaternius-showcase/contents/public/glb/{sub}")
        if not listing or not isinstance(listing, list):
            print(f"  Could not list {sub}")
            continue
        glbs = [x["name"] for x in listing if x["name"].lower().endswith(".glb")]
        print(f"  {sub}: {glbs}")
        # Download all (each is only ~150-500 KB, gives rich diverse cast + pedestrians!)
        for fn in glbs[:8]:
            url = f"{raw_base}/{sub}/{fn.replace(' ', '%20')}"
            safe = fn.lower().replace(" ", "_")
            dest = os.path.join(cdir, f"{sub}_{safe}")
            if fetch_file(url, dest):
                log_credit(f"Quaternius {sub}/{fn}", url, "CC0-1.0", dest)

    # Reliable animated backup (Apache 2.0)
    ru = "https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/RobotExpressive/RobotExpressive.glb"
    rd = os.path.join(cdir, "robot_expressive.glb")
    if fetch_file(ru, rd):
        log_credit("RobotExpressive (three.js)", ru, "Apache-2.0", rd)

def download_props_and_landmarks():
    print("\n=== 4. NYC PROPS (POLYFORK + QUATERNIUS NATURE) & LANDMARKS ===")
    pdir = os.path.join(ROOT, "assets", "props")
    ldir = os.path.join(ROOT, "assets", "city", "landmarks")
    os.makedirs(ldir, exist_ok=True)

    # Quaternius CC0 nature_pack (trees, bushes, rocks for Central Park & sidewalks!)
    nat_list = get_json("https://api.github.com/repos/trebeljahr/quaternius-showcase/contents/public/glb/nature_pack")
    if nat_list and isinstance(nat_list, list):
        glbs = [x["name"] for x in nat_list if x["name"].lower().endswith(".glb")]
        print(f"  nature_pack: {len(glbs)} files -> sample {glbs[:12]}")
        # Grab varied trees + bushes + palms
        picked = [g for g in glbs if any(k in g.lower() for k in ["common", "pine", "birch", "palm", "bush", "tree_1", "tree_2", "tree_3", "rock_1"])][:8]
        for fn in picked:
            url = f"https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/nature_pack/{fn.replace(' ', '%20')}"
            dest = os.path.join(pdir, "nature_" + fn.lower().replace(" ", "_"))
            if fetch_file(url, dest):
                log_credit(f"Quaternius Nature Pack - {fn}", url, "CC0-1.0", dest)

    # Polyfork NYC City Kit & Pathways Kit (CC BY 4.0, direct CDN!)
    cat_kits = ["kits/nyc-city-kit-fbca88.md", "kits/neighborhood-pathways-kit-a992cf.md"]
    slugs = []
    for kpath in cat_kits:
        try:
            r = SESSION.get(f"https://raw.githubusercontent.com/lucas-martinic/polyfork-catalog/main/{kpath}", timeout=20)
            if r.status_code == 200:
                print(f"  Parsed {kpath} ({len(r.text)} chars)")
                # Extract slug/id patterns referencing polyfork.dev/cdn/ or asset slugs
                for m in re.findall(r"https://polyfork\.dev/cdn/([a-zA-Z0-9_\-]+\.glb)", r.text):
                    slugs.append(m)
                if not slugs:
                    for m in re.findall(r"\b([a-z0-9]+(?:-[a-z0-9]+){1,6}-[a-f0-9]{6})\b", r.text):
                        if any(k in m for k in ["street", "light", "lamp", "hydrant", "hot-dog", "hotdog", "traffic", "mailbox", "trash", "bench", "subway", "newsstand", "bollard", "tree", "taxi"]):
                            slugs.append(m + ".glb")
        except Exception as e:
            print(f"  Polyfork kit err {kpath}: {e}")
    slugs = list(dict.fromkeys(slugs))[:14]
    print(f"  Polyfork slugs to fetch: {slugs}")
    for sl in slugs:
        url = f"https://polyfork.dev/cdn/{sl}"
        dest = os.path.join(pdir, f"pf_{sl}")
        if fetch_file(url, dest):
            log_credit(f"Polyfork {sl}", url, "CC BY 4.0", dest)

    # CC0 Landmarks (alexwohlbruck/landmarks -> Brooklyn Bridge!)
    lm_tree = get_json("https://api.github.com/repos/alexwohlbruck/landmarks/git/trees/main?recursive=1")
    if not lm_tree:
        lm_tree = get_json("https://api.github.com/repos/alexwohlbruck/landmarks/git/trees/master?recursive=1")
    if lm_tree and "tree" in lm_tree:
        branch = "main" if "/main" in lm_tree.get("url", "") else "master"
        glbs = [x["path"] for x in lm_tree["tree"] if x["path"].lower().endswith(".glb") and any(k in x["path"].lower() for k in ["nyc", "brooklyn", "manhattan", "empire", "liberty", "chrysler", "wtc"])]
        print(f"  Landmarks matching NYC: {glbs}")
        for gp in glbs[:8]:
            url = f"https://raw.githubusercontent.com/alexwohlbruck/landmarks/{branch}/{gp}"
            dest = os.path.join(ldir, os.path.basename(gp))
            if fetch_file(url, dest):
                log_credit(f"alexwohlbruck/landmarks - {os.path.basename(gp)}", url, "CC0-1.0", dest)

def write_credits():
    cpath = os.path.join(ROOT, "CREDITS.md")
    lines = ["# Overdrive: Manhattan Edition — Asset Credits & Licenses\n", "| Asset | File | License | Source |", "|---|---|---|---|"]
    for c in CREDITS:
        lines.append(f"| {c['name']} | `{c['file']}` | {c['license']} | {c['url']} |")
    with open(cpath, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    with open(os.path.join(ROOT, "assets", "manifest_assets.json"), "w", encoding="utf-8") as f:
        json.dump(CREDITS, f, indent=2)
    print(f"\nSaved {len(CREDITS)} credited assets to CREDITS.md")

if __name__ == "__main__":
    download_three()
    download_vehicles()
    download_characters()
    download_props_and_landmarks()
    write_credits()
