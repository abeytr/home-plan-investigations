#!/usr/bin/env python3
"""Validate the home's config files (site/config/*.json). Standard library only.

Usage:
    python3 tools/check_layout.py            # errors + warnings
    python3 tools/check_layout.py --summary  # also print every room and its items (world footprints)
    python3 tools/check_layout.py --strict   # warnings count as failures too (used by the Pages deploy)

Exit code 1 if there are errors (things that will break or misplace the 3D model), or, with --strict,
any warnings. Warnings are layout problems: furniture outside its room, overlapping, blocking a doorway
or in the way of a door as it swings open.

The placement maths here mirrors site/src/config.js — keep them in sync.
"""
import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "site" / "config"
FACING = {"down": 0, "right": 90, "up": 180, "left": 270}
AGAINST_FACING = {"top": 0, "bottom": 180, "left": 90, "right": 270}
SIDES = ("top", "bottom", "left", "right")
OPENING_TYPES = ("door", "window", "opening", "sliding")
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
EPS = 0.05

errors, warnings = [], []


def err(msg):
    errors.append(msg)


def warn(msg):
    warnings.append(msg)


def load(name):
    path = CONFIG / f"{name}.json"
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        err(f"{path.relative_to(ROOT)} is missing")
    except json.JSONDecodeError as e:
        err(f"{path.relative_to(ROOT)} is not valid JSON: line {e.lineno}, column {e.colno}: {e.msg}")
    return None


def facing_deg(value, where):
    if value is None:
        return None
    if isinstance(value, str):
        if value not in FACING:
            err(f"{where}: facing '{value}' must be one of {', '.join(FACING)} or a number of degrees")
            return 0
        return FACING[value]
    if isinstance(value, (int, float)):
        return float(value) % 360
    err(f"{where}: facing must be a word or a number")
    return 0


def half_extents(w, d, deg):
    t = math.radians(deg)
    c, s = abs(math.cos(t)), abs(math.sin(t))
    return (w * c + d * s) / 2, (w * s + d * c) / 2


def rect_ok(rect, where):
    if not (isinstance(rect, list) and len(rect) == 4 and all(isinstance(v, (int, float)) for v in rect)):
        err(f"{where}: rect must be [x1, z1, x2, z2] numbers")
        return False
    if rect[0] >= rect[2] or rect[1] >= rect[3]:
        err(f"{where}: rect {rect} must have x1 < x2 and z1 < z2")
        return False
    return True


def extra_extent(type_name, options):
    """Parts that stick out beyond an item's [width, depth] box: dining chairs around a table.
    Returns (left, right, back, front) in feet. Mirrors extraExtent() in site/src/config.js."""
    if type_name == "diningTable":
        n = max(0, int(options.get("chairs", 6) or 0))
        ends = 2 if n >= 6 else 0
        back = (n - ends) // 2
        front = n - ends - back
        reach = 1.05
        return (reach if ends else 0, reach if ends else 0, reach if back else 0, reach if front else 0)
    return (0, 0, 0, 0)


def footprint(wx, wz, w, d, deg, ext=(0, 0, 0, 0)):
    """World-space bounding box of an item's (possibly rotated) box plus any extra extent."""
    left, right, back, front = ext
    t = math.radians(deg)
    c, s = math.cos(t), math.sin(t)
    pts = [(-w / 2 - left, -d / 2 - back), (w / 2 + right, -d / 2 - back), (w / 2 + right, d / 2 + front), (-w / 2 - left, d / 2 + front)]
    xs = [x * c + z * s for x, z in pts]
    zs = [-x * s + z * c for x, z in pts]
    return [wx + min(xs), wz + min(zs), wx + max(xs), wz + max(zs)]


def covered_by_rooms(fp, rooms):
    """True if every sample point of the footprint (inset by EPS) lies inside some room."""
    x1, z1, x2, z2 = fp[0] + EPS, fp[1] + EPS, fp[2] - EPS, fp[3] - EPS
    nx, nz = max(1, math.ceil((x2 - x1) / 0.5)), max(1, math.ceil((z2 - z1) / 0.5))
    for i in range(nx + 1):
        for j in range(nz + 1):
            x, z = x1 + (x2 - x1) * i / nx, z1 + (z2 - z1) * j / nz
            if not any(in_rect(x, z, r["rect"]) for r in rooms.values()):
                return False
    return True


def in_fp(x, z, fp):
    return fp[0] < x < fp[2] and fp[1] < z < fp[3]


def overlap(a, b, tol=EPS):
    return a[0] < b[2] - tol and b[0] < a[2] - tol and a[1] < b[3] - tol and b[1] < a[3] - tol


def fmt(r):
    return "[" + ", ".join(f"{v:.2f}" for v in r) + "]"


def main():
    summary = "--summary" in sys.argv
    structure, finishes, furniture, catalog = (load(n) for n in ("structure", "finishes", "furniture", "catalog"))
    if errors:
        return report(summary, None, [])

    settings = structure.get("settings", {})
    ceiling = settings.get("ceilingHeight", 10)
    door_h = settings.get("doorHeight", 7)

    # ---- rooms
    rooms = {}
    for r in structure.get("rooms", []):
        rid = r.get("id")
        if not rid:
            err(f"a room has no id: {r}")
            continue
        if rid in rooms:
            err(f"room id '{rid}' is used twice")
        if rect_ok(r.get("rect"), f"room '{rid}'"):
            rooms[rid] = r
        for side in r.get("parapet", []):
            if side not in SIDES:
                err(f"room '{rid}': parapet side '{side}' must be one of {SIDES}")

    # ---- walls & openings
    walls = {}
    for w in structure.get("walls", []):
        wid = w.get("id")
        if wid in walls:
            err(f"wall id '{wid}' is used twice")
        if rect_ok(w.get("rect"), f"wall '{wid}'"):
            walls[wid] = w

    openings = []

    swings = []
    spans = []
    seen = set()
    for o in structure.get("openings", []):
        oid = o.get("id", "?")
        if oid in seen:
            err(f"opening id '{oid}' is used twice")
        seen.add(oid)
        if o.get("type") not in OPENING_TYPES:
            err(f"opening '{oid}': type must be one of {OPENING_TYPES}")
        wall = walls.get(o.get("wall"))
        if not wall:
            err(f"opening '{oid}': wall '{o.get('wall')}' does not exist")
            continue
        x1, z1, x2, z2 = wall["rect"]
        horizontal = (x2 - x1) >= (z2 - z1)
        a1, a2 = (x1, x2) if horizontal else (z1, z2)
        width = o.get("width", 0)
        c = o.get("center")
        if not isinstance(c, (int, float)) or width <= 0:
            err(f"opening '{oid}': needs numeric center and positive width")
            continue
        s, e = c - width / 2, c + width / 2
        if s < a1 - 1e-6 or e > a2 + 1e-6:
            err(f"opening '{oid}': spans {s:.2f}–{e:.2f} but wall '{wall['id']}' only runs {a1:.2f}–{a2:.2f}")
        kind = o.get("type")
        sill = o.get("sill", settings.get("windowSill", 3) if kind == "window" else 0)
        head = o.get("head", settings.get("windowHead", 7) if kind == "window" else door_h)
        if not (0 <= sill < head <= ceiling):
            err(f"opening '{oid}': need 0 <= sill ({sill}) < head ({head}) <= ceiling ({ceiling})")
        if kind == "door":
            into = o.get("opensInto")
            if into not in rooms:
                err(f"door '{oid}': opensInto '{into}' is not a room id")
            if o.get("hinge", "start") not in ("start", "end"):
                err(f"door '{oid}': hinge must be 'start' or 'end'")
            elif into in rooms and o.get("state", "open") != "closed":
                # The leaf sweeps a quarter circle into the 'opensInto' room. Mirrors buildDoor() in
                # structure.js: hinge 0.05 ft in from the jamb, at the room-side face of the wall, leaf
                # (width - 0.1) long, swinging 0..88 degrees away from the opening's far jamb.
                L, ix1, iz1, ix2, iz2 = width - 0.1, *rooms[into]["rect"]
                hinge_start = o.get("hinge", "start") == "start"
                a = s + 0.05 if hinge_start else e - 0.05
                along = 1 if hinge_start else -1          # closed leaf points from the hinge toward +along
                if horizontal:
                    side = 1 if (iz1 + iz2) / 2 > (z1 + z2) / 2 else -1
                    pivot = (a, (z2 if side > 0 else z1) - side * 0.085)
                    axes = ((along, 0), (0, side))       # (closed direction, opening direction)
                else:
                    side = 1 if (ix1 + ix2) / 2 > (x1 + x2) / 2 else -1
                    pivot = ((x2 if side > 0 else x1) - side * 0.085, a)
                    axes = ((0, along), (side, 0))
                swings.append((oid, pivot, axes, L, head))
        if kind in ("door", "sliding") and o.get("state", "open") not in ("open", "closed", "auto"):
            err(f"opening '{oid}': state must be open | closed | auto")
        # footprint of the doorway plus a clearance zone on both sides (for "blocking" checks)
        if kind in ("door", "opening", "sliding"):
            clear = 2.0
            if horizontal:
                zone = [s, z1 - clear, e, z2 + clear]
            else:
                zone = [x1 - clear, s, x2 + clear, e]
            openings.append((oid, zone))
        for other_id, other_s, other_e, other_wall in spans:
            if other_wall == wall["id"] and s < other_e - EPS and other_s < e - EPS:
                err(f"openings '{oid}' and '{other_id}' overlap on wall '{wall['id']}'")
        spans.append((oid, s, e, wall["id"]))

    start = structure.get("start", {})
    if not any(in_rect(start.get("x", -999), start.get("z", -999), r["rect"]) for r in rooms.values()):
        err("structure.start (x, z) is not inside any room")
    for r in rooms.values():
        v = r.get("view")
        if v and not in_rect(v.get("x", -999), v.get("z", -999), r["rect"]):
            warn(f"room '{r['id']}': its view point ({v.get('x')}, {v.get('z')}) is outside the room")

    # ---- finishes
    paints = finishes.get("paints", {})
    surfaces = finishes.get("surfaces", {})
    materials = finishes.get("materials", {})

    def check_ref(value, pool, where, allow_hex=True):
        if value is None:
            return
        if isinstance(value, str) and (value in pool or (allow_hex and HEX.match(value))):
            return
        err(f"{where}: '{value}' is not a known name" + (" or #rrggbb colour" if allow_hex else ""))

    for name, s in surfaces.items():
        if s.get("pattern") not in ("marble", "tile", "plain"):
            err(f"surface '{name}': pattern must be marble | tile | plain")
        for key in ("base", "vein", "grout"):
            if key in s and not HEX.match(str(s[key])):
                err(f"surface '{name}': {key} must be #rrggbb")
    for name, m in materials.items():
        if not HEX.match(str(m.get("color", ""))):
            err(f"material '{name}': color must be #rrggbb")
    defaults = finishes.get("defaults", {})
    room_finishes = finishes.get("rooms", {})
    for rid in room_finishes:
        if rid not in rooms:
            err(f"finishes.rooms has '{rid}' but there is no such room in structure.json")
    for key, pool in (("exterior", paints), ("wallTop", paints), ("threshold", surfaces), ("doorLeaf", materials),
                      ("doorTrim", materials), ("windowFrame", materials), ("parapetRail", materials)):
        check_ref(defaults.get(key), pool, f"finishes.defaults.{key}")
    for rid in rooms:
        rf = room_finishes.get(rid, {})
        merged = {**defaults, **rf}
        check_ref(merged.get("floor"), surfaces, f"finishes.rooms.{rid}.floor")
        check_ref(merged.get("walls"), paints, f"finishes.rooms.{rid}.walls")
        check_ref(merged.get("ceiling"), paints, f"finishes.rooms.{rid}.ceiling")
        for side, paint in (rf.get("accentWalls") or {}).items():
            if side not in SIDES:
                err(f"finishes.rooms.{rid}.accentWalls: side '{side}' must be one of {SIDES}")
            check_ref(paint, paints, f"finishes.rooms.{rid}.accentWalls.{side}")
        dado = merged.get("dado")
        if dado:
            check_ref(dado.get("surface"), surfaces, f"finishes.rooms.{rid}.dado.surface")
        sk = merged.get("skirting")
        if sk:
            check_ref(sk.get("material"), materials, f"finishes.rooms.{rid}.skirting.material")

    # ---- furniture
    types = catalog.get("types", {})
    for tname, t in types.items():
        for part, ref in (t.get("parts") or {}).items():
            check_ref(ref, materials, f"catalog type '{tname}' part '{part}'")
    placed = []
    ids = set()
    for item in furniture.get("items", []):
        iid = item.get("id", "?")
        where = f"item '{iid}'"
        if iid in ids:
            err(f"{where}: id is used twice")
        ids.add(iid)
        t = types.get(item.get("type"))
        if not t:
            err(f"{where}: unknown type '{item.get('type')}' (see catalog.json)")
            continue
        room = rooms.get(item.get("room"))
        if not room:
            err(f"{where}: unknown room '{item.get('room')}'")
            continue
        size = item.get("size", t["size"])
        if not (isinstance(size, list) and len(size) == 3 and all(isinstance(v, (int, float)) and v > 0 for v in size)):
            err(f"{where}: size must be [width, depth, height] positive numbers")
            continue
        for part, ref in (item.get("materials") or {}).items():
            if part not in t.get("parts", {}):
                err(f"{where}: type '{item['type']}' has no part '{part}' (parts: {', '.join(t.get('parts', {}))})")
            check_ref(ref, materials, f"{where}.materials.{part}")
        for opt in (item.get("options") or {}):
            if opt not in (t.get("options") or {}):
                warn(f"{where}: option '{opt}' is not used by type '{item['type']}'")
        against = item.get("against")
        if against is not None and against not in SIDES:
            err(f"{where}: against must be one of {SIDES}")
            continue
        deg = facing_deg(item.get("facing"), where)
        if deg is None:
            deg = AGAINST_FACING.get(against, 0)
        rx1, rz1, rx2, rz2 = room["rect"]
        rw, rd = rx2 - rx1, rz2 - rz1
        hx, hz = half_extents(size[0], size[1], deg)
        # like config.js: a missing coordinate means "the middle of the room"; 'against' sets the other one
        x = item.get("x", rw / 2)
        z = item.get("z", rd / 2)
        for key in ("x", "z"):
            if key in item and not isinstance(item[key], (int, float)):
                err(f"{where}: {key} must be a number of feet")
        if not isinstance(x, (int, float)) or not isinstance(z, (int, float)):
            continue
        if against == "top":
            z = hz
        elif against == "bottom":
            z = rd - hz
        elif against == "left":
            x = hx
        elif against == "right":
            x = rw - hx
        wx, wz = rx1 + x, rz1 + z
        opts = {**(t.get("options") or {}), **(item.get("options") or {})}
        fp = footprint(wx, wz, size[0], size[1], deg, extra_extent(item["type"], opts))
        if item.get("hidden"):
            continue
        if not in_rect(wx, wz, room["rect"]):
            warn(f"{where}: its centre ({wx:.2f}, {wz:.2f}) is outside room '{room['id']}' {fmt(room['rect'])}")
        elif not covered_by_rooms(fp, rooms):
            # spilling across an open boundary into the next room (e.g. dining chairs into the living
            # area) is fine; walls and doorways are checked separately below
            warn(f"{where}: footprint {fmt(fp)} goes outside the floor area of room '{room['id']}' {fmt(room['rect'])}")
        placed.append({"id": iid, "type": item["type"], "room": room["id"], "fp": fp, "solid": t.get("solid", False),
                       "mount": t.get("mount", "floor"), "elev": item.get("elevation", t.get("elevation", 0)),
                       "local": (x, z), "facing": deg, "h": size[2] if isinstance(size, list) and len(size) == 3 else 0})

    floor_solids = [p for p in placed if p["solid"] and p["mount"] == "floor" and p["elev"] < 2]
    for i, a in enumerate(floor_solids):
        for b in floor_solids[i + 1:]:
            if overlap(a["fp"], b["fp"]):
                warn(f"items '{a['id']}' and '{b['id']}' overlap")
        for oid, zone in openings:
            if overlap(a["fp"], zone, tol=0.2):
                warn(f"item '{a['id']}' blocks doorway '{oid}'")
        for wid, w in walls.items():
            if overlap(a["fp"], w["rect"], tol=0.02):
                warn(f"item '{a['id']}' pokes into wall '{wid}'")

    # sweep every swinging door leaf from closed to open (every 4 degrees, points every 0.2 ft along the
    # leaf, inset a little for the leaf's thickness) and flag anything the leaf would hit on the way
    for oid, pivot, ((cx, cz), (ox, oz)), L, head in swings:
        hit = set()
        for step in range(0, 23):
            ang = math.radians(min(88, step * 4))
            dx, dz = cx * math.cos(ang) + ox * math.sin(ang), cz * math.cos(ang) + oz * math.sin(ang)
            n = int(L / 0.2) + 1
            for k in range(1, n + 1):
                px, pz = pivot[0] + dx * L * k / n, pivot[1] + dz * L * k / n
                for p in placed:
                    if p["id"] in hit or p["mount"] != "floor" or p["h"] + p["elev"] <= 0.1 or p["elev"] >= head:
                        continue
                    if in_fp(px, pz, [p["fp"][0] + 0.03, p["fp"][1] + 0.03, p["fp"][2] - 0.03, p["fp"][3] - 0.03]):
                        hit.add(p["id"])
                        warn(f"item '{p['id']}' is in the way of door '{oid}' as it swings open")

    return report(summary, rooms, placed)


def in_rect(x, z, r):
    return r[0] <= x <= r[2] and r[1] <= z <= r[3]


def report(summary, rooms, placed):
    if summary and rooms:
        for rid, r in rooms.items():
            x1, z1, x2, z2 = r["rect"]
            print(f"\n{r['name']} [{rid}]  {x2 - x1:.2f} ft wide × {z2 - z1:.2f} ft deep  rect {fmt(r['rect'])}")
            for p in placed:
                if p["room"] == rid:
                    lx, lz = p["local"]
                    print(f"   - {p['id']:<28} {p['type']:<14} at x={lx:.2f} z={lz:.2f} facing {p['facing']:.0f}°  world {fmt(p['fp'])}")
        print()
    for e in errors:
        print(f"ERROR   {e}")
    for w in warnings:
        print(f"WARNING {w}")
    if not errors and not warnings:
        print("OK — no problems found.")
    elif not errors:
        print(f"OK with {len(warnings)} warning(s).")
    else:
        print(f"{len(errors)} error(s), {len(warnings)} warning(s).")
    if errors:
        return 1
    if warnings and "--strict" in sys.argv:
        print("(--strict: warnings count as failures)")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
