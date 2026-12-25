"""Download real CC0 1K photographic PBR textures from Poly Haven (fallback: ambientCG)."""
import io
import os
import time
import zipfile
import requests

try:
    import truststore
    truststore.inject_into_ssl()
except ImportError:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEX_DIR = os.path.join(ROOT, "assets", "textures")
os.makedirs(TEX_DIR, exist_ok=True)
S = requests.Session()
S.headers.update({"User-Agent": "OverdriveManhattanLocal/1.0 (https://github.com/local-dev)"})

POLYHAVEN = [
    ("asphalt", "asphalt_02"),
    ("sidewalk", "concrete_pavement"),
    ("grass", "grass_ground"),
    ("brick", "brick_wall_001"),
]

def get_retry(url, tries=3, timeout=45):
    for i in range(tries):
        try:
            r = S.get(url, timeout=timeout, allow_redirects=True)
            if r.status_code == 200:
                return r
            print(f"    HTTP {r.status_code}: {url}")
        except Exception as e:
            print(f"    retry {i+1} ({e.__class__.__name__}): {url}")
            time.sleep(1.5 * (i + 1))
    return None

for folder, slug in POLYHAVEN:
    out_dir = os.path.join(TEX_DIR, folder)
    os.makedirs(out_dir, exist_ok=True)
    if os.path.exists(os.path.join(out_dir, "color.jpg")) and os.path.exists(os.path.join(out_dir, "normal.jpg")):
        print(f"  [CACHED] {folder} ({slug})")
        continue
    print(f"  Querying Poly Haven API: {slug}")
    rj = get_retry(f"https://api.polyhaven.com/files/{slug}")
    if not rj:
        continue
    data = rj.json()
    for api_key, out_name in [("Diffuse", "color.jpg"), ("nor_gl", "normal.jpg"), ("Rough", "roughness.jpg")]:
        node = data.get(api_key, {}).get("1k", {})
        jpg = node.get("jpg") or node.get("png")
        if not jpg:
            continue
        url = jpg["url"]
        rf = get_retry(url, timeout=60)
        if rf and len(rf.content) > 1000:
            ext = ".png" if url.lower().endswith(".png") else ".jpg"
            dest = os.path.join(out_dir, out_name if ext == ".jpg" else out_name.replace(".jpg", ext))
            with open(dest, "wb") as f:
                f.write(rf.content)
            print(f"    [OK] textures/{folder}/{os.path.basename(dest)} ({len(rf.content):,} B)")

print("DONE Poly Haven PBR textures!")
