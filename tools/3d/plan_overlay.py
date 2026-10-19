#!/usr/bin/env python3
"""Check the derived room polygons against the original floor-plan PDFs.
Renders each plan at 300 dpi, registers it with the same px->metre transform the original generator used and
overlays rooms.json (+ 1 m grid).  Output: previews/plan_overlay_{UG,EG,OG}.png.   Run: .venv/bin/python plan_overlay.py
"""
import glob, json, os, sys
import numpy as np, cv2, pymupdf
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from plan_geom import SRC, PX2M, LEVELS, HERE
from shapely.geometry import Polygon

PDFDIR = os.path.normpath(os.path.join(SRC, ".."))
PDF = {"UG": "Grundrissplan UG*.pdf", "EG": "Grundrissplan EG*.pdf", "OG": "Grundrissplan DG*.pdf"}
rooms = json.load(open(os.path.join(HERE, "..", "..", "public", "models", "bramasole", "rooms.json")))
COL = [(255, 150, 0), (0, 200, 0), (0, 150, 255), (200, 0, 200), (0, 200, 200), (120, 120, 255)]
os.makedirs(os.path.join(HERE, "previews"), exist_ok=True)
for lvl in ("UG", "EG", "OG"):
    f = glob.glob(os.path.join(PDFDIR, PDF[lvl]))[0]
    pix = pymupdf.open(f)[0].get_pixmap(dpi=300)
    img = cv2.cvtColor(np.frombuffer(pix.samples, np.uint8).reshape(pix.h, pix.w, pix.n)[:, :, :3].copy(), cv2.COLOR_RGB2BGR)
    fn = PX2M[lvl]; x0, y0 = fn(0, 0); x1, y1 = fn(1000, 1000); sx, sy = (x1 - x0) / 1000, (y1 - y0) / 1000
    inv = lambda x, y: (int(round((x - x0) / sx)), int(round((y - y0) / sy)))
    ov = img.copy()
    for i, r in enumerate([r for r in rooms if r["level"] == lvl]):
        pts = np.array([inv(x, -z) for x, z in r["polygon"]], np.int32)
        cv2.fillPoly(ov, [pts], COL[i % 6])
        cx, cy = inv(r["centroid"][0], -r["centroid"][2])
        cv2.putText(ov, r["slug"], (cx - 70, cy), cv2.FONT_HERSHEY_SIMPLEX, 1.3, (0, 0, 0), 3)
    img = cv2.addWeighted(ov, 0.4, img, 0.6, 0)
    fp = Polygon(LEVELS[lvl][0]); minx, miny, maxx, maxy = fp.bounds
    for g in range(int(minx) - 1, int(maxx) + 2):
        cv2.line(img, (inv(g, 0)[0], 0), (inv(g, 0)[0], img.shape[0]), (0, 0, 255), 1)
    for g in range(int(miny) - 1, int(maxy) + 2):
        cv2.line(img, (0, inv(0, g)[1]), (img.shape[1], inv(0, g)[1]), (0, 0, 255), 1)
    (a, b), (c, d) = inv(minx - 1.5, maxy + 1.5), inv(maxx + 1.5, miny - 1.5)
    crop = cv2.resize(img[min(b, d):max(b, d), a:c], None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
    cv2.imwrite(os.path.join(HERE, "previews", f"plan_overlay_{lvl}.png"), crop)
    print("wrote plan_overlay", lvl, crop.shape)
