#!/usr/bin/env python3
"""Build room floor polygons for Villa Bramasole by polygonising wall centre-lines.

Inputs : plan_geom.py (level footprints, wall thickness) + the hand-cleaned partition lines below.
         The partition lines were traced against the 1:100 floor-plan PDFs (registration is the same
         px->metre transform the original generator used; see overlay previews in previews/plan_overlay_*.png).
         The auto-traced interior_geom.json walls are too noisy for room extraction (dimension lines, furniture,
         hatch fragments), so they are only used for the visual checks, not for the polygons.
Outputs: public/models/bramasole/rooms.json
         public/models/bramasole/floorplan_{UG,EG,OG}.svg
Run with the tools/3d venv:  .venv/bin/python build_rooms.py
Coordinates: plan metres, X right, Y back (front of house is -Y).  rooms.json uses glTF/three.js coordinates
(x, floorY, z) with z = -Y.
"""
import json, os, math, sys
from shapely.geometry import Polygon, LineString, MultiLineString, Point
from shapely.ops import unary_union, polygonize

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from plan_geom import LEVELS, GB, mitre_inset

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, "..", "..", "public", "models", "bramasole"))

# --------------------------------------------------------------------------------------
# Partition lines (kind: wall | virtual | removed).  Lines deliberately overrun the footprint
# so that they node cleanly against the inner wall face.
# --------------------------------------------------------------------------------------
DIVIDERS = {
 "EG": [
  ("removed", [(-0.5,-2.35),(2.25,-2.35),(2.85,-1.9),(2.85,0.5)]),     # Geraete/Buero wall, demolished in 2022 plan
  ("wall",    [(-0.5,-4.85),(3.6,-4.85)]),                               # top of stair well
  ("wall",    [(3.6,-4.85),(4.3,-4.15)]),                                # diagonal glazed wall
  ("virtual", [(4.3,-4.15),(4.85,-3.0)]),
  ("wall",    [(4.85,-3.0),(4.85,0.5)]),                                 # Garderobe west wall
  ("virtual", [(4.85,-3.0),(6.45,-3.0)]),                                # Garderobe front (open)
  ("wall",    [(6.45,-3.0),(6.45,0.5)]),                                 # Garderobe/WC wall
  ("wall",    [(6.45,-2.6),(8.1,-2.6)]),                                 # WC front wall
  ("wall",    [(8.1,0.5),(8.1,-3.2)]),                                   # WC east wall
  ("wall",    [(8.1,-3.2),(11.7,-0.32),(12.3,0.3)]),                     # diagonal kitchen wall / counter
  ("virtual", [(8.1,-3.2),(8.1,-6.0)]),                                  # Essen | Kueche (open plan)
  ("virtual", [(3.6,-4.85),(3.6,-8.2)]),                                 # stair well | Essen
  ("virtual", [(-0.5,-8.2),(3.6,-8.2)]),                                 # stair well | Wohnen (Cheminee block)
  ("virtual", [(3.6,-8.2),(8.0,-8.2)]),                                  # Essen | Wohnen (open plan)
 ],
 "UG": [
  ("wall",    [(-1,-2.0),(2.7,-2.0),(3.05,-1.6),(3.05,1.0)]),            # Sauna
  ("wall",    [(2.1,-2.0),(2.1,-4.45)]),                                 # Dampfdusche
  ("wall",    [(-1,-4.45),(3.2,-4.45),(3.75,-5.1)]),                     # WC room top
  ("virtual", [(3.75,-5.1),(3.75,-7.95)]),                               # WC / stairs | pool hall
  ("wall",    [(-1,-7.95),(2.3,-7.95)]),
  ("virtual", [(2.3,-7.95),(3.75,-7.95)]),
  ("wall",    [(2.3,-7.95),(3.25,-8.85)]),                                 # Weinkeller
  ("wall",    [(3.25,-8.85),(3.25,-21.5)]),                                 # Weinkeller/Technik/Garage east wall
  ("wall",    [(-1,-10.45),(3.25,-10.45)]),
  ("wall",    [(-1,-14.5),(3.25,-14.5)]),                                 # Technik | Garage
  ("virtual", [(3.25,-9.15),(5.0,-9.15)]),                                # Entree | pool hall
  ("wall",    [(5.0,-9.15),(11.2,-9.15)]),                               # garage / hobby north wall
  ("wall",    [(5.0,-9.15),(5.0,-21.5)]),                                # Entree | Bestehende Garage
  ("wall",    [(9.45,-9.15),(9.45,-21.5)]),                              # new light-weight wall (red in plan)
  ("wall",    [(11.2,-8.4),(13.4,-8.4),(15.0,-6.25),(16.6,-6.25)]),      # Lueftung/Technik north
  ("wall",    [(11.2,-8.4),(11.2,-10.3)]),
  ("wall",    [(11.2,-10.3),(16.6,-10.3)]),
  ("wall",    [(9.45,-15.1),(16.6,-15.1)]),                              # Hobby 1 | Hobby 2 / Velo
  ("wall",    [(11.55,-15.1),(11.55,-21.5)]),                            # Velo/Keller | Hobbyraum 2
 ],
 "OG": [
  ("wall",    [(5.45,0.5),(6.15,-3.25)]),                                # bath-tub wall (Eltern | Bad)
  ("virtual", [(6.15,-3.25),(6.5,-3.8)]),
  ("wall",    [(6.5,-3.8),(5.4,-4.85)]),
  ("wall",    [(5.4,-4.85),(3.6,-4.85)]),
  ("virtual", [(3.6,-4.85),(2.8,-4.85)]),                                # Eltern door
  ("wall",    [(2.8,-4.85),(-0.5,-4.85)]),
  ("virtual", [(2.9,-4.85),(2.9,-8.3)]),                                 # stair well | Flur
  ("wall",    [(-0.5,-8.3),(5.6,-8.3)]),                                 # Heizverteilung / Zimmer 1 north wall
  ("wall",    [(3.3,-8.3),(3.3,-9.85)]),
  ("wall",    [(-0.5,-9.85),(3.3,-9.85)]),                               # Waschen | Zimmer 1
  ("wall",    [(6.5,-3.8),(6.5,-4.2)]),
  ("wall",    [(6.5,-4.2),(8.8,-4.2)]),                                  # Bad south wall
  ("wall",    [(8.8,-4.2),(8.8,0.5)]),                                   # Bad | DU/WC
  ("wall",    [(11.45,0.5),(10.4,-3.0)]),                                # DU/WC diagonal wall
  ("wall",    [(8.8,-3.0),(10.4,-3.0)]),
  ("wall",    [(9.2,-3.0),(9.2,-5.6)]),                                  # Flur | Zimmer 2
 ],
}

# --------------------------------------------------------------------------------------
# Rooms: slug, displayName, seed point (plan x,y), label area from plan (m2) or None, confidence, note
# --------------------------------------------------------------------------------------
ROOMS = {
 "EG": [
  ("geraete",   "Geräte",          (1.3,-1.2),  4,   "medium", "Plan label 'Geräte 4 m2'. Wall to Büro is marked for demolition (2022), so both may now be one room."),
  ("buero",     "Büro",            (1.5,-3.6),  15,  "medium", "Plan label 'Büro 15 m2'; open towards the hall, boundary east of it is approximate."),
  ("garderobe", "Garderobe",       (5.6,-1.5),  5,   "high",   "Plan label."),
  ("wc",        "WC",              (7.3,-1.4),  3,   "high",   "Plan label."),
  ("reduit",    "Reduit",          (8.9,-0.9),  5,   "medium", "Plan label 'Reduit 5 m2' (pantry behind the diagonal kitchen wall)."),
  ("kueche",    "Küche",           (13.0,-3.5), 25,  "high",   "Plan label."),
  ("essen",     "Essen",           (6.0,-4.5),  14,  "medium", "Open-plan zone, boundaries to Küche/Wohnen/Treppe are virtual lines. Includes the hall."),
  ("treppe",    "Treppenhaus",     (1.8,-6.5),  None,"low",    "Not labelled in the plan (stair well, derived)."),
  ("wohnen",    "Wohnen",          (2.5,-11.0), 36,  "high",   "Plan label 'Wohnen 36 m2' (incl. Cheminée side)."),
 ],
 "UG": [
  ("hallenbad",        "Hallenbad",          (8.0,-3.0),   63,   "high",   "Plan label; remainder of the pool hall (includes whirlpool and passage)."),
  ("sauna",            "Sauna",              (1.5,-1.0),   None, "medium", "Plan shows 'Sauna Starline Luxury 255x215x220'."),
  ("dampfdusche",      "Dampfdusche",        (1.2,-3.3),   None, "medium", "Plan shows 'Dampfdusche DeltaColorado Twin 175x175x223'."),
  ("wc_treppe",        "WC / Treppe",        (1.6,-6.2),   None, "low",    "Unlabelled WC room with stairs to EG; name derived."),
  ("weinkeller",       "Weinkeller",         (1.2,-9.2),   6,    "high",   "Plan label."),
  ("technik",          "Technik",            (1.7,-12.5),  10.1, "high",   "Plan label 'Technik 10.09 m2' (Elektroverteilung, WP)."),
  ("garage",           "Garage",             (1.8,-17.5),  17,   "high",   "Plan label."),
  ("entree",           "Entrée",             (4.2,-14.0),  23,   "medium", "Plan label; passage between garages, hall part is approximate."),
  ("garage_bestehend", "Bestehende Garage",  (7.2,-15.0),  48,   "high",   "Plan label."),
  ("hobbyraum_1",      "Hobbyraum 1",        (13.0,-12.7), 32.5, "high",   "Plan label."),
  ("hobbyraum_2",      "Hobbyraum 2",        (14.0,-18.0), 23.5, "high",   "Plan label."),
  ("velo_keller",      "Velo/Keller",        (10.5,-18.0), 9.9,  "high",   "Plan label."),
  ("lueftung_technik", "Lüftung / Technik",  (13.5,-9.3),  12,   "medium", "Plan label 'Lüftung / Technik 12 m2'."),
 ],
 "OG": [
  ("eltern",   "Eltern",   (2.5,-2.5),  24, "high",   "Plan label (master bedroom)."),
  ("bad_wc",   "Bad/WC",   (7.3,-1.8),  9,  "high",   "Plan label."),
  ("du_wc",    "DU/WC",    (10.0,-1.2), 5,  "high",   "Plan label."),
  ("zimmer_2", "Zimmer 2", (12.5,-3.5), 18, "high",   "Plan label."),
  ("treppe",   "Treppenhaus", (1.5,-6.5), None, "low", "Not labelled (stair well, derived)."),
  ("flur",     "Flur",     (5.0,-6.5),  15, "high",   "Plan label; remainder of the landing."),
  ("waschen",  "Waschen",  (1.8,-9.0),  4,  "high",   "Plan label."),
  ("zimmer_1", "Zimmer 1", (2.7,-12.0), 24, "high",   "Plan label."),
 ],
}
# rooms outside the main footprint: (slug, displayName, polygon, labelArea, confidence, note)
EXTRA = {
 "EG": [("glasbox", "Glas-Schieberanlage", mitre_inset(Polygon(GB), 0.05), None, "low",
         "Glazed sliding enclosure under the OG balcony (plan: 'Neue Glas-Schieberanlage'); name derived.")],
 "UG": [],
 "OG": [("balkon", "Balkon", mitre_inset(Polygon(GB), 0.10), 9, "medium", "Plan label 'Balkon 9 m2' (outdoor).")],
}

def slugpoly(poly):
    poly = poly.simplify(0.003)
    if not poly.exterior.is_ccw:
        poly = Polygon(list(poly.exterior.coords)[::-1])
    return poly

def polygonise(level):
    fp, t, floor_y, _ = LEVELS[level]
    inner = mitre_inset(Polygon(fp), t)
    lines = [inner.exterior] + [LineString(p) for k, p in DIVIDERS[level]]
    faces = [f for f in polygonize(unary_union(lines)) if inner.contains(f.representative_point())]
    seeds = {s: Point(p) for s, _, p, *_ in ROOMS[level]}
    owner = {}
    for i, f in enumerate(faces):
        for s, pt in seeds.items():
            if f.contains(pt):
                owner.setdefault(s, []).append(i)
    assigned = {i: s for s, idx in owner.items() for i in idx}
    missing = [s for s in seeds if s not in owner]
    if missing:
        raise SystemExit(f"{level}: seeds without face: {missing}")
    # merge un-seeded faces (slivers, passages) into the neighbour sharing the longest boundary
    changed = True
    while changed:
        changed = False
        for i, f in enumerate(faces):
            if i in assigned: continue
            best, bl = None, 1e-6
            for j, g in enumerate(faces):
                if j in assigned:
                    l = f.boundary.intersection(g.boundary).length
                    if l > bl: best, bl = j, l
            if best is not None:
                assigned[i] = assigned[best]; changed = True
    rooms = {}
    for i, s in assigned.items():
        rooms.setdefault(s, []).append(faces[i])
    out = {}
    for s, parts in rooms.items():
        u = unary_union([p.buffer(0.004) for p in parts]).buffer(-0.004)
        if u.geom_type == "MultiPolygon":
            u = max(u.geoms, key=lambda g: g.area)
        out[s] = slugpoly(Polygon(u.exterior))
    return inner, out

def build():
    all_rooms, svg_data = [], {}
    for level in ("UG", "EG", "OG"):
        fp, t, floor_y, _ = LEVELS[level]
        inner, polys = polygonise(level)
        for slug, disp, _, la, conf, note in ROOMS[level]:
            all_rooms.append((level, slug, disp, polys[slug], la, conf, note))
        for slug, disp, poly, la, conf, note in EXTRA[level]:
            all_rooms.append((level, slug, disp, slugpoly(poly), la, conf, note))
        svg_data[level] = (inner, [r for r in all_rooms if r[0] == level])
    rooms_json = []
    for level, slug, disp, poly, la, conf, note in all_rooms:
        floor_y = LEVELS[level][2]
        c = poly.centroid if poly.contains(poly.centroid) else poly.representative_point()
        rooms_json.append({
            "id": f"Room_{level}_{slug}", "level": level, "slug": slug, "displayName": disp,
            "polygon": [[round(x, 3), round(-y, 3)] for x, y in list(poly.exterior.coords)[:-1]],
            "floorY": floor_y,
            "centroid": [round(c.x, 3), floor_y, round(-c.y, 3)],
            "areaM2": round(poly.area, 1), "labelAreaM2": la, "confidence": conf, "note": note,
            "loxoneRoomName": None,
        })
    os.makedirs(OUT, exist_ok=True)
    json.dump(rooms_json, open(os.path.join(OUT, "rooms.json"), "w"), ensure_ascii=False, indent=1)
    for level in ("UG", "EG", "OG"):
        write_svg(level, *svg_data[level])
    print(f"{'room':26s} {'area':>6s} {'plan':>6s}")
    for r in rooms_json:
        print(f"{r['id']:26s} {r['areaM2']:6.1f} {str(r['labelAreaM2'] or '-'):>6s}  {r['confidence']}")
    return rooms_json

PALETTE = ["#cfe3f0", "#f0e4cf", "#d9efd2", "#efd2de", "#e0d8f2", "#f2efc9", "#cfeee9", "#f4d9c6"]

def write_svg(level, inner, rooms):
    fp, t, floor_y, _ = LEVELS[level]
    outer = Polygon(fp)
    minx, miny, maxx, maxy = unary_union([outer] + [r[3] for r in rooms]).bounds
    m = 1.0
    vb = (minx - m, -maxy - m, (maxx - minx) + 2 * m, (maxy - miny) + 2 * m)
    ring = lambda poly: "M" + " L".join(f"{x:.3f},{-y:.3f}" for x, y in list(poly.exterior.coords)[:-1]) + " Z"
    s = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb[0]:.2f} {vb[1]:.2f} {vb[2]:.2f} {vb[3]:.2f}" '
         f'width="{vb[2]*40:.0f}" height="{vb[3]*40:.0f}" data-level="{level}" data-units="m" data-floor-y="{floor_y}">',
         f'<title>Villa Bramasole {level} - floor plan (model metres, y axis = -plan Y)</title>',
         '<style>.room{stroke:#8a8a8a;stroke-width:.03;stroke-linejoin:round}.room:hover{filter:brightness(.92)}'
         '.label{font:.42px sans-serif;text-anchor:middle;fill:#333;pointer-events:none}'
         '.wall{fill:#3a3a3a}.pwall{stroke:#3a3a3a;stroke-width:.14;fill:none;stroke-linecap:square}</style>',
         '<g id="rooms">']
    for i, (lv, slug, disp, poly, la, conf, note) in enumerate(rooms):
        c = poly.centroid if poly.contains(poly.centroid) else poly.representative_point()
        s.append(f'<path id="Room_{level}_{slug}" class="room" stroke="#8a8a8a" stroke-width="0.03" stroke-linejoin="round" data-slug="{slug}" data-name="{disp}" '
                 f'data-area="{poly.area:.1f}" fill="{PALETTE[i % len(PALETTE)]}" d="{ring(poly)}"><title>{disp} ({poly.area:.1f} m²)</title></path>')
    s.append('</g><g id="partition-walls">')
    for kind, pts in DIVIDERS[level]:
        if kind != "wall": continue
        seg = LineString(pts).intersection(inner.buffer(0.05))
        for g in (seg.geoms if hasattr(seg, "geoms") else [seg]):
            if g.geom_type == "LineString" and g.length > 0.05:
                s.append('<path class="pwall" stroke="#3a3a3a" stroke-width="0.14" fill="none" stroke-linecap="square" d="M' + " L".join(f"{x:.3f},{-y:.3f}" for x, y in g.coords) + '"/>')
    s.append('</g>')
    s.append(f'<path id="outer-walls" class="wall" fill="#3a3a3a" fill-rule="evenodd" d="{ring(outer)} {ring(inner)}"/>')
    s.append(f'<path id="inner-walls-outline" fill="none" stroke="#111" stroke-width=".03" d="{ring(inner)}"/>')
    s.append('<g id="labels">')
    for lv, slug, disp, poly, la, conf, note in rooms:
        c = poly.centroid if poly.contains(poly.centroid) else poly.representative_point()
        s.append(f'<text class="label" font-family="sans-serif" font-size="0.42" text-anchor="middle" fill="#333" pointer-events="none" x="{c.x:.2f}" y="{-c.y:.2f}">{disp}</text>')
    s.append('</g></svg>')
    open(os.path.join(OUT, f"floorplan_{level}.svg"), "w", encoding="utf-8").write("\n".join(s))

if __name__ == "__main__":
    build()
