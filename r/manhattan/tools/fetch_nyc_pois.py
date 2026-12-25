"""Fetch real Manhattan neighborhood POIs (groceries, bodegas, cafes, restaurants,
bakeries, pizza, diners, pharmacies, banks, offices, apartments, subway entrances)
from free, unauthenticated NY State & NYC Open Data Socrata endpoints.

Outputs: r/manhattan/assets/data/venues_manhattan.json
Projection matches src/config.js and tools/build_manhattan.py:
  Origin (0, 0, 0) = Times Square (40.7580, -73.9855)
  +X = East, +Y = Up (meters), -Z = North (+Z = South)
"""
from __future__ import annotations

import json
import math
import os
import re
import time

import requests

try:
    import truststore
    truststore.inject_into_ssl()
except Exception:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_PATH = os.path.join(ROOT, "assets", "data", "venues_manhattan.json")
COLLIDERS_PATH = os.path.join(ROOT, "assets", "data", "colliders.json")

ORIGIN_LAT = 40.7580
ORIGIN_LON = -73.9855
M_PER_DEG_LAT = 111132.92
M_PER_DEG_LON = 111412.84 * math.cos(math.radians(ORIGIN_LAT))

# Focus bounding box covering FiDi/Wall St -> SoHo -> Midtown -> Central Park -> Upper East/West
MIN_LAT, MAX_LAT = 40.7010, 40.7850
MIN_LON, MAX_LON = -74.0190, -73.9620

HEADERS = {"User-Agent": "OverdriveManhattan/1.0 (personal open-data project)"}


def latlon_to_world(lat: float, lon: float) -> tuple[float, float]:
    x = (lon - ORIGIN_LON) * M_PER_DEG_LON
    z = -(lat - ORIGIN_LAT) * M_PER_DEG_LAT
    return round(x, 2), round(z, 2)


def clean_name(raw: str, fallback: str) -> str:
    s = re.sub(r"\s+", " ", (raw or "").strip())
    if not s:
        return fallback
    # Title-case ALL-CAPS names while keeping common NYC acronyms clean
    if s.isupper():
        s = s.title()
        for tok in ("Nyc", "Usa", "Llc", "Inc", "Dba", "Cvs", "Atm", "Nyu", "Mta", "Ymca", "Fidi"):
            s = re.sub(rf"\b{tok}\b", tok.upper() if tok in ("Nyc", "Usa", "Cvs", "Atm", "Nyu", "Mta", "Ymca") else ("FiDi" if tok == "Fidi" else tok), s)
        s = re.sub(r"\b(?:Llc|Inc|Corp|Ltd)\.?\b", "", s).strip(" ,.-")
    # Fix title-cased contractions/possessives after apostrophes (e.g., Gregory'S -> Gregory's)
    s = re.sub(r"'(S|T|D|M|Re|Ll|Ve)\b", lambda m: "'" + m.group(1).lower(), s)
    return s[:38] or fallback


def fetch_json(url: str, params: dict, timeout: int = 25) -> list[dict]:
    try:
        r = requests.get(url, params=params, headers=HEADERS, timeout=timeout)
        r.raise_for_status()
        data = r.json()
        return data if isinstance(data, list) else []
    except Exception as exc:
        print(f"  [warn] fetch failed {url}: {exc}")
        return []


def extract_latlon(row: dict, lat_key: str = "latitude", lon_key: str = "longitude", geo_key: str = "") -> tuple[float | None, float | None]:
    if lat_key in row and lon_key in row:
        try:
            lat = float(row[lat_key])
            lon = float(row[lon_key])
            if MIN_LAT <= lat <= MAX_LAT and MIN_LON <= lon <= MAX_LON:
                return lat, lon
        except Exception:
            pass
    if geo_key and geo_key in row and isinstance(row[geo_key], dict):
        g = row[geo_key]
        coords = g.get("coordinates")
        if isinstance(coords, list) and len(coords) >= 2:
            try:
                lon, lat = float(coords[0]), float(coords[1])
                if MIN_LAT <= lat <= MAX_LAT and MIN_LON <= lon <= MAX_LON:
                    return lat, lon
            except Exception:
                pass
        if "latitude" in g and "longitude" in g:
            try:
                lat = float(g["latitude"])
                lon = float(g["longitude"])
                if MIN_LAT <= lat <= MAX_LAT and MIN_LON <= lon <= MAX_LON:
                    return lat, lon
            except Exception:
                pass
    return None, None


def classify_retail(name: str, sqft: float) -> str:
    nl = name.lower()
    if any(k in nl for k in ("pharmacy", "cvs", "walgreens", "duane reade", "rite aid", "drug")):
        return "pharmacy"
    if any(k in nl for k in ("bakery", "bagel", "patisserie", "donut", "dunkin")):
        return "bakery"
    if any(k in nl for k in ("coffee", "cafe", "espresso", "starbucks", "roast", "tea")):
        return "cafe"
    if any(k in nl for k in ("deli", "bodega", "convenience", "gourmet", "news", "smoke", "7-eleven", "snack")):
        return "bodega"
    if sqft >= 4000 or any(k in nl for k in ("market", "supermarket", "whole foods", "trader joe", "gristedes", "morton williams", "grocery", "foods", "fresh", "organic", "target")):
        return "grocery"
    return "bodega"


def classify_restaurant(name: str, cuisine: str) -> str:
    nl = (name + " " + cuisine).lower()
    if any(k in nl for k in ("pizza", "pizzeria", "slice")):
        return "pizza"
    if any(k in nl for k in ("coffee", "cafe", "tea", "espresso", "starbucks", "blue bottle", "pret")):
        return "cafe"
    if any(k in nl for k in ("diner", "pancake", "waffle")):
        return "diner"
    if any(k in nl for k in ("bakery", "bagel", "donut", "pastry", "croissant")):
        return "bakery"
    return "restaurant"


def classify_pluto(bldgclass: str, landuse: str, office_area: float, retail_area: float, res_area: float, name_hint: str = "") -> str | None:
    bc = (bldgclass or "").upper()
    lu = (landuse or "").strip()
    if bc.startswith("O"):
        return "office"
    if bc.startswith("K"):
        return "bank" if "BANK" in name_hint.upper() else "retail"
    if bc.startswith("H"):
        return "hotel"
    if bc.startswith(("D", "R", "C")):
        return "apartment"
    if lu == "05":
        if office_area >= retail_area and office_area > 0:
            return "office"
        return "retail"
    if lu in ("02", "03", "04") and res_area > 0:
        return "apartment"
    if lu == "09":
        return "park"
    return None


def make_curated_anchors() -> list[dict]:
    """Curated iconic Free-City neighborhood anchors around Times Square, Midtown,
    SoHo, Central Park South & Wall St so walking right outside spawn feels rich & lively.
    """
    raw = [
        # Times Square / Midtown core (right around player spawn!)
        ("free-city-bank-ts", "Free City Bank", "bank", 40.758648, -73.985263, "BANK", "#2563EB"),
        ("midtown-market-ts", "Midtown Market Grocery", "grocery", 40.75710, -73.98470, "GROCERY", "#27A85E"),
        ("corner-bodega-45", "45th St Corner Bodega", "bodega", 40.75780, -73.98665, "BODEGA", "#16A34A"),
        ("bluebird-coffee-ts", "Bluebird Coffee", "cafe", 40.75890, -73.98605, "COFFEE", "#1FB5AD"),
        ("dollar-slice-bway", "Broadway Dollar Slice", "pizza", 40.75685, -73.98620, "PIZZA", "#E84A43"),
        ("starlight-diner-42", "Starlight Diner 24H", "diner", 40.75625, -73.98485, "DINER", "#F59E0B"),
        ("one-astor-office", "One Astor Office Tower", "office", 40.75735, -73.98690, "OFFICE", "#3B82F6"),
        ("midtown-pharmacy-7", "7th Ave Pharmacy", "pharmacy", 40.75955, -73.98495, "PHARMACY", "#DC2626"),
        ("sunrise-bakery-44", "Sunrise Bagel & Bakery", "bakery", 40.75665, -73.98395, "BAKERY", "#EA580C"),
        ("bryant-park-lawn", "Bryant Park Plaza", "park", 40.75360, -73.98320, "PARK", "#22C55E"),
        ("duffy-square-plaza", "Duffy Square Plaza", "park", 40.75905, -73.98505, "PLAZA", "#22C55E"),
        ("midtown-apts-46", "West 46th Residences", "apartment", 40.76020, -73.98740, "APTS", "#6366F1"),
        ("paramount-office", "Paramount Offices", "office", 40.75670, -73.98760, "OFFICE", "#3B82F6"),
        ("rockefeller-office", "Rockefeller Center Offices", "office", 40.75870, -73.97870, "OFFICE", "#3B82F6"),
        ("grand-central-market", "Grand Central Market", "grocery", 40.75270, -73.97720, "GROCERY", "#27A85E"),
        # Wall St / FiDi (around Guy!)
        ("free-city-bank-hq", "Free City Bank HQ", "bank", 40.70695, -74.01135, "BANK", "#2563EB"),
        ("fidi-coffee-bar", "Liberty Street Coffee", "cafe", 40.70825, -74.01085, "COFFEE", "#1FB5AD"),
        ("fidi-bodega-bway", "Broadway Express Deli", "bodega", 40.70595, -74.01245, "BODEGA", "#16A34A"),
        ("fidi-office-tower", "Exchange Plaza Offices", "office", 40.70630, -74.01380, "OFFICE", "#3B82F6"),
        ("fidi-grocery-fulton", "Fulton Street Grocery", "grocery", 40.70980, -74.00680, "GROCERY", "#27A85E"),
        ("battery-park-rest", "Battery Park Lawn", "park", 40.70330, -74.01550, "PARK", "#22C55E"),
        # Central Park South
        ("cps-cafe-plaza", "Parkview Espresso", "cafe", 40.76640, -73.98060, "COFFEE", "#1FB5AD"),
        ("cps-market-columbus", "Columbus Circle Market", "grocery", 40.76810, -73.98290, "GROCERY", "#27A85E"),
        ("central-park-sheep", "Central Park Meadow", "park", 40.77170, -73.97490, "PARK", "#22C55E"),
        # SoHo
        ("soho-bodega-spring", "Spring St Corner Market", "bodega", 40.72350, -74.00220, "BODEGA", "#16A34A"),
        ("soho-cafe-mercer", "Mercer Street Cafe", "cafe", 40.72290, -74.00050, "COFFEE", "#1FB5AD"),
        ("soho-office-lofts", "Cast-Iron Creative Studios", "office", 40.72440, -74.00180, "OFFICE", "#3B82F6"),
        ("soho-garage-apt", "SoHo Lofts", "apartment", 40.72520, -74.00380, "APTS", "#6366F1"),
        # Empire State / 34th St
        ("herald-sq-office", "34th St Tower Offices", "office", 40.74890, -73.98730, "OFFICE", "#3B82F6"),
        ("herald-sq-pizza", "34th St Famous Pizza", "pizza", 40.74950, -73.98820, "PIZZA", "#E84A43"),
    ]
    out = []
    for vid, name, vtype, lat, lon, badge, color in raw:
        x, z = latlon_to_world(lat, lon)
        out.append({
            "id": vid,
            "name": name,
            "type": vtype,
            "badge": badge,
            "color": color,
            "lat": round(lat, 6),
            "lon": round(lon, 6),
            "x": x,
            "z": z,
            "source": "curated",
            "priority": 10,
        })
    return out


TYPE_STYLE = {
    "grocery": ("GROCERY", "#27A85E"),
    "bodega": ("BODEGA", "#16A34A"),
    "cafe": ("COFFEE", "#1FB5AD"),
    "restaurant": ("EATERY", "#F97316"),
    "pizza": ("PIZZA", "#E84A43"),
    "diner": ("DINER", "#F59E0B"),
    "bakery": ("BAKERY", "#EA580C"),
    "pharmacy": ("PHARMACY", "#DC2626"),
    "bank": ("BANK", "#2563EB"),
    "office": ("OFFICE", "#3B82F6"),
    "apartment": ("APTS", "#6366F1"),
    "hotel": ("HOTEL", "#0EA5E9"),
    "retail": ("SHOP", "#EC4899"),
    "subway": ("SUBWAY", "#10B981"),
    "park": ("PARK", "#22C55E"),
}


def load_collider_push():
    """Optional slight push outside building AABBs so venue labels/awnings sit on sidewalks."""
    if not os.path.isfile(COLLIDERS_PATH):
        return lambda x, z, r=2.6: (x, z)
    try:
        with open(COLLIDERS_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
        cell_size = float(data.get("cellSize", 200))
        cells = data.get("cells", {})

        def nudge_out(x: float, z: float, r: float = 2.6) -> tuple[float, float]:
            px, pz = x, z
            for _ in range(2):
                gx = math.floor(px / cell_size)
                gz = math.floor(pz / cell_size)
                for dz in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        for box in cells.get(f"{gx + dx}_{gz + dz}", ()):
                            minx, minz, maxx, maxz = box[0], box[1], box[2], box[3]
                            if px < minx - r or px > maxx + r or pz < minz - r or pz > maxz + r:
                                continue
                            cx = max(minx, min(px, maxx))
                            cz = max(minz, min(pz, maxz))
                            diffx, diffz = px - cx, pz - cz
                            d2 = diffx * diffx + diffz * diffz
                            if d2 == 0:
                                dl, dr = px - minx, maxx - px
                                dt, db = pz - minz, maxz - pz
                                md = min(dl, dr, dt, db)
                                if md == dl:
                                    px = minx - r
                                elif md == dr:
                                    px = maxx + r
                                elif md == dt:
                                    pz = minz - r
                                else:
                                    pz = maxz + r
                            elif d2 < r * r:
                                d = math.sqrt(d2)
                                px += (diffx / d) * (r - d)
                                pz += (diffz / d) * (r - d)
            return round(px, 2), round(pz, 2)

        return nudge_out
    except Exception as exc:
        print(f"  [warn] collider nudge unavailable: {exc}")
        return lambda x, z, r=2.6: (x, z)


def dedupe_spatial(venues: list[dict], min_dist: float = 24.0) -> list[dict]:
    """Keep higher-priority venues and prevent overcrowded overlapping signs."""
    ordered = sorted(venues, key=lambda v: (-v.get("priority", 0), v["id"]))
    kept: list[dict] = []
    grid: dict[tuple[int, int], list[dict]] = {}
    cell = max(25.0, min_dist)
    for v in ordered:
        x, z = v["x"], v["z"]
        gx, gz = int(math.floor(x / cell)), int(math.floor(z / cell))
        too_close = False
        for dz in (-1, 0, 1):
            for dx in (-1, 0, 1):
                for other in grid.get((gx + dx, gz + dz), ()):
                    # Allow different types closer (e.g. subway next to cafe), keep same types spaced
                    md = min_dist if other["type"] == v["type"] else (min_dist * 0.52)
                    if (x - other["x"]) ** 2 + (z - other["z"]) ** 2 < md * md:
                        too_close = True
                        break
                if too_close:
                    break
            if too_close:
                break
        if too_close:
            continue
        kept.append(v)
        grid.setdefault((gx, gz), []).append(v)
    return kept


def main() -> None:
    t0 = time.time()
    nudge = load_collider_push()
    all_venues: list[dict] = []

    print("[1/5] Adding curated Free-City neighborhood anchors…")
    all_venues.extend(make_curated_anchors())

    print("[2/5] Fetching NY State Retail Food Stores (9a8c-vfzj)…")
    retail_rows = fetch_json(
        "https://data.ny.gov/resource/9a8c-vfzj.json",
        {
            "$select": "dba_name,entity_name,estab_type,square_footage,street_number,street_name,georeference",
            "$where": "upper(county)='NEW YORK'",
            "$order": ":id",
            "$limit": "1500",
        },
    )
    print(f"  -> {len(retail_rows)} retail food rows")
    for idx, row in enumerate(retail_rows):
        lat, lon = extract_latlon(row, geo_key="georeference")
        if lat is None:
            lat, lon = extract_latlon(row, geo_key="location")
        if lat is None:
            continue
        raw_name = row.get("dba_name") or row.get("entity_name") or ""
        name = clean_name(raw_name, "Manhattan Market")
        try:
            sqft = float(row.get("square_footage") or 0)
        except Exception:
            sqft = 0.0
        vtype = classify_retail(name, sqft)
        badge, color = TYPE_STYLE[vtype]
        x, z = latlon_to_world(lat, lon)
        addr = f"{row.get('street_number', '')} {row.get('street_name', '')}".strip()
        all_venues.append({
            "id": f"ret-{idx}",
            "name": name,
            "type": vtype,
            "badge": badge,
            "color": color,
            "address": clean_name(addr, ""),
            "lat": round(lat, 6),
            "lon": round(lon, 6),
            "x": x,
            "z": z,
            "source": "9a8c-vfzj",
            "priority": 5 if vtype in ("grocery", "pharmacy") else 4,
        })

    print("[3/5] Fetching DOHMH Manhattan Restaurants & Cafes (43nn-pn8j)…")
    rest_rows = fetch_json(
        "https://data.cityofnewyork.us/resource/43nn-pn8j.json",
        {
            "$select": "camis,dba,cuisine_description,building,street,latitude,longitude",
            "$where": "upper(boro)='MANHATTAN' AND latitude IS NOT NULL AND longitude IS NOT NULL",
            "$order": ":id",
            "$limit": "2200",
        },
    )
    print(f"  -> {len(rest_rows)} restaurant inspection rows")
    seen_camis = set()
    for row in rest_rows:
        cid = row.get("camis")
        if not cid or cid in seen_camis:
            continue
        seen_camis.add(cid)
        lat, lon = extract_latlon(row)
        if lat is None:
            continue
        name = clean_name(row.get("dba") or "", "NYC Eatery")
        cuisine = row.get("cuisine_description") or ""
        vtype = classify_restaurant(name, cuisine)
        badge, color = TYPE_STYLE[vtype]
        x, z = latlon_to_world(lat, lon)
        addr = f"{row.get('building', '')} {row.get('street', '')}".strip()
        all_venues.append({
            "id": f"eat-{cid}",
            "name": name,
            "type": vtype,
            "badge": badge,
            "color": color,
            "cuisine": cuisine[:28],
            "address": clean_name(addr, ""),
            "lat": round(lat, 6),
            "lon": round(lon, 6),
            "x": x,
            "z": z,
            "source": "43nn-pn8j",
            "priority": 4 if vtype in ("cafe", "pizza", "diner", "bakery") else 2,
        })

    print("[4/5] Fetching NYC PLUTO Land-Use Offices, Banks & Apartments (64uk-42ks)…")
    pluto_rows = fetch_json(
        "https://data.cityofnewyork.us/resource/64uk-42ks.json",
        {
            "$select": "bbl,address,landuse,bldgclass,officearea,retailarea,resarea,numfloors,latitude,longitude",
            "$where": f"borough='MN' AND latitude BETWEEN {MIN_LAT} AND {MAX_LAT} AND longitude BETWEEN {MIN_LON} AND {MAX_LON} AND (landuse='05' OR bldgclass LIKE 'O%' OR bldgclass LIKE 'K%' OR bldgclass LIKE 'D%' OR bldgclass LIKE 'H%')",
            "$order": ":id",
            "$limit": "2000",
        },
    )
    print(f"  -> {len(pluto_rows)} PLUTO rows")
    for row in pluto_rows:
        lat, lon = extract_latlon(row)
        if lat is None:
            continue
        addr = clean_name(row.get("address") or "", "Manhattan Bldg")
        try:
            oa = float(row.get("officearea") or 0)
            ra = float(row.get("retailarea") or 0)
            rsa = float(row.get("resarea") or 0)
            floors = int(float(row.get("numfloors") or 0))
        except Exception:
            oa = ra = rsa = 0.0
            floors = 0
        vtype = classify_pluto(row.get("bldgclass", ""), row.get("landuse", ""), oa, ra, rsa, addr)
        if not vtype:
            continue
        badge, color = TYPE_STYLE[vtype]
        x, z = latlon_to_world(lat, lon)
        if vtype == "office":
            name = f"{addr} Offices" if floors >= 10 else addr
        elif vtype == "apartment":
            name = f"{addr} Apts"
        else:
            name = addr
        all_venues.append({
            "id": f"lot-{row.get('bbl', len(all_venues))}",
            "name": name[:38],
            "type": vtype,
            "badge": badge,
            "color": color,
            "floors": floors,
            "lat": round(lat, 6),
            "lon": round(lon, 6),
            "x": x,
            "z": z,
            "source": "64uk-42ks",
            "priority": 4 if (vtype == "bank" or floors >= 25) else (3 if vtype in ("office", "hotel") else 1),
        })

    print("[5/5] Fetching MTA Subway Entrances (i9wp-a4ja)…")
    sub_rows = fetch_json(
        "https://data.ny.gov/resource/i9wp-a4ja.json",
        {
            "$select": "station_id,stop_name,daytime_routes,entrance_latitude,entrance_longitude",
            "$where": "borough='M'",
            "$limit": "1000",
        },
    )
    print(f"  -> {len(sub_rows)} subway entrance rows")
    seen_stops = set()
    for idx, row in enumerate(sub_rows):
        lat, lon = extract_latlon(row, lat_key="entrance_latitude", lon_key="entrance_longitude")
        if lat is None:
            continue
        stop = clean_name(row.get("stop_name") or "", "Subway")
        # Keep one entrance per stop name grid bucket so we don't spam 6 entrances on one corner
        key = (stop, round(lat, 3), round(lon, 3))
        if key in seen_stops:
            continue
        seen_stops.add(key)
        routes = (row.get("daytime_routes") or "").strip()
        x, z = latlon_to_world(lat, lon)
        all_venues.append({
            "id": f"sub-{idx}",
            "name": f"{stop} ({routes})" if routes else f"{stop} Subway",
            "type": "subway",
            "badge": "SUBWAY",
            "color": "#10B981",
            "lat": round(lat, 6),
            "lon": round(lon, 6),
            "x": x,
            "z": z,
            "source": "i9wp-a4ja",
            "priority": 6,
        })

    print(f"Raw collected venues: {len(all_venues)}")
    deduped = dedupe_spatial(all_venues, min_dist=36.0)

    # Balance categories so Manhattan feels like a real neighborhood (not just subways & pharmacies!)
    QUOTAS = {
        "office": 110,
        "bodega": 75,
        "cafe": 65,
        "grocery": 55,
        "restaurant": 55,
        "apartment": 50,
        "subway": 50,
        "pizza": 35,
        "pharmacy": 35,
        "retail": 35,
        "bakery": 30,
        "hotel": 25,
        "diner": 20,
        "bank": 20,
        "park": 20,
    }
    curated = [v for v in deduped if v["source"] == "curated"]
    others = [v for v in deduped if v["source"] != "curated"]
    # Sort each bucket closest to Times Square, Central Park South, SoHo, or Wall St first!
    def hub_dist_sq(v: dict) -> float:
        return min(
            v["x"] ** 2 + v["z"] ** 2,                          # Times Square
            (v["x"] + 2150) ** 2 + (v["z"] - 5600) ** 2,       # Wall St / FiDi
            (v["x"] - 200) ** 2 + (v["z"] + 1100) ** 2,        # Central Park South
            (v["x"] + 1500) ** 2 + (v["z"] - 3800) ** 2,       # SoHo
        )

    others.sort(key=hub_dist_sq)
    bucket_counts: dict[str, int] = {}
    selected = list(curated)
    for v in others:
        vt = v["type"]
        cap = QUOTAS.get(vt, 20)
        if bucket_counts.get(vt, 0) >= cap:
            continue
        selected.append(v)
        bucket_counts[vt] = bucket_counts.get(vt, 0) + 1

    # Nudge sidewalk position slightly outside building AABBs so badges/awnings never hide inside walls
    for v in selected:
        sx, sz = nudge(v["x"], v["z"], 2.8)
        v["sidewalkX"] = sx
        v["sidewalkZ"] = sz

    counts: dict[str, int] = {}
    for v in selected:
        counts[v["type"]] = counts.get(v["type"], 0) + 1

    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    payload = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "origin": {"lat": ORIGIN_LAT, "lon": ORIGIN_LON},
        "total": len(selected),
        "counts": counts,
        "venues": selected,
    }
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(payload, f, separators=(",", ":"))

    print(f"Saved {len(selected)} Manhattan venues -> {OUT_PATH} ({os.path.getsize(OUT_PATH)/1024:.1f} KB) in {time.time()-t0:.1f}s")
    print("Counts:", json.dumps(counts, indent=2))


if __name__ == "__main__":
    main()
