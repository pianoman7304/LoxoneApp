"""Shared 2D plan geometry for Bramasole (model plan coordinates: X right, Y up/back; front is -Y).
Walls come from the generator data in the source build dir (house_geom.json / interior_geom.json)."""
import json, os, math
from shapely.geometry import Polygon, MultiPolygon, box as sbox
from shapely.ops import unary_union

SRC = os.environ.get("BRAMASOLE_SRC", os.path.expanduser(
    "~/Library/Mobile Documents/com~apple~CloudDocs/_WyrschFamily-Files/House/2021 Langmuriweg & Refin-ZG/"
    "Maienfeld Langmuriweg/Create 3D Model of Bramasole/Bramasole_3D_v2"))
HERE = os.path.dirname(os.path.abspath(__file__))

EG = [(0,0),(14.157,0),(14.157,-3.116),(15.140,-4.107),(15.140,-5.589),(14.157,-6.588),(12.659,-6.588),(11.770,-5.690),
      (8.002,-5.690),(5.529,-8.171),(5.529,-10.161),(6.537,-11.152),(6.537,-14.124),(5.546,-15.114),(2.472,-15.114),
      (1.482,-14.115),(0,-14.115)]
OG = [(0,0),(14.157,0),(14.157,-5.690),(8.002,-5.690),(5.529,-8.171),(5.529,-14.115),(0,-14.115)]
UG = [(0.09,0.44),(15.11,0.44),(15.11,-5.87),(16.44,-5.87),(16.44,-20.80),(-1.21,-20.80),(-1.21,-17.73),
      (-0.44,-16.99),(-0.44,-10.57),(0.09,-10.05)]
GB = [(8.002,-5.690),(10.123,-7.811),(7.650,-10.292),(5.529,-8.171)]
LEVELS = {  # name: (footprint, wall thickness, floor Y (m), interior wall top z)
    "UG": (UG, 0.35, -3.20, -0.62),
    "EG": (EG, 0.32, 0.00, 2.56),
    "OG": (OG, 0.32, 2.86, 5.00),
}
# plan-image registration (300 dpi render of the A3 PDF page): px -> model metres (from gen_interior.py)
def eg_px2m(px, py): return (px-850)/118.1, (1615-py)/118.1
def og_px2m(px, py): return eg_px2m(850+(px-880)*1.01456, 1615+(py-1630)*1.0042)
def ug_px2m(px, py): return (px-824)/118.1, (1112-py)/118.1
PX2M = {"UG": ug_px2m, "EG": eg_px2m, "OG": og_px2m}

def mitre_inset(poly, d):
    return poly.buffer(-d, join_style=2, mitre_limit=5)

def load_interior_walls(src=None):
    """Union of interior-wall top faces per level -> shapely geometry."""
    p = os.path.join(src or SRC, "build", "interior_geom.json")
    if not os.path.exists(p): p = os.path.join(HERE, "data", "interior_geom.json")
    data = json.load(open(p))["objects"]
    out = {}
    for o in data:
        if not o["name"].startswith("Interior_"): continue
        lvl = o["name"].split("_")[1]
        z1 = LEVELS[lvl][3]
        V, polys = o["V"], []
        for f in o["F"]:
            zs = [V[i][2] for i in f]
            if min(zs) > z1 - 1e-3 and max(zs) < z1 + 1e-3 and len(f) >= 3:
                pg = Polygon([(V[i][0], V[i][1]) for i in f]).buffer(0)
                if pg.area > 1e-6: polys.append(pg)
        out[lvl] = unary_union(polys)
    return out

def free_space(level, walls):
    fp, t, _, _ = LEVELS[level]
    inner = mitre_inset(Polygon(fp), t)
    return inner.difference(walls[level].buffer(0.005))
