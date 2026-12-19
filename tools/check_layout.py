#!/usr/bin/env python3
"""Validate the homes on the site. Standard library only.

Every home lives in site/homes/<id>/ (home.json, structure.json, finishes.json, furniture.json), is listed in
site/homes/index.json, and shares the furniture catalog site/catalog.json.

Usage:
    python3 tools/check_layout.py                   # check every home listed in site/homes/index.json
    python3 tools/check_layout.py --home 3bhk-1475  # check one home (repeat --home for several)
    python3 tools/check_layout.py --summary         # also print every room and its items (world footprints)
    python3 tools/check_layout.py --strict          # warnings count as failures too (used by the Pages deploy)

Exit code 1 if there are errors (things that will break or misplace the 3D model), or, with --strict, any
warnings. Warnings are layout problems: furniture outside its room, overlapping, blocking a doorway or in the
way of a door as it swings open; walls cutting into rooms; doors that lead nowhere; rooms you can't walk to.

The placement maths here mirrors site/src/config.js — keep them in sync. tools/home_tools.py imports the
helpers below (load_home, resolve_walls, resolve_openings, opening_sides, connections, room_finish…).
"""
import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
HOMES = SITE / "homes"
CATALOG = SITE / "catalog.json"
HOME_FILES = ("home", "structure", "finishes", "furniture")
FACING = {"down": 0, "right": 90, "up": 180, "left": 270}
AGAINST_FACING = {"top": 0, "bottom": 180, "left": 90, "right": 270}
SIDES = ("top", "bottom", "left", "right")
OPENING_TYPES = ("door", "window", "opening", "sliding")
WALKABLE_OPENINGS = ("door", "opening", "sliding")
ROOM_KINDS = ("interior", "balcony", "outside")
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
HOME_ID = re.compile(r"^[a-z0-9][a-z0-9-]*$")
EPS = 0.05

errors, warnings = [], []


def err(msg):
    errors.append(msg)


def warn(msg):
    warnings.append(msg)


def rel(path):
    try:
        return str(Path(path).relative_to(ROOT))
    except ValueError:
        return str(path)


def read_json(path):
    try:
        return json.loads(Path(path).read_text())
    except FileNotFoundError:
        err(f"{rel(path)} is missing")
    except json.JSONDecodeError as e:
        err(f"{rel(path)} is not valid JSON: line {e.lineno}, column {e.colno}: {e.msg}")
    return None


def load_registry():
    return read_json(HOMES / "index.json")


def registered_ids(registry):
    return [h.get("id") for h in (registry or {}).get("homes", []) if isinstance(h, dict)]


def load_home(home_id):
    """The raw JSON of one home plus the shared catalog: {home, structure, finishes, furniture, catalog}.
    Missing or invalid files are reported through err() and come back as None."""
    base = HOMES / home_id
    raw = {name: read_json(base / f"{name}.json") for name in HOME_FILES}
    raw["catalog"] = read_json(CATALOG)
    return raw


# ---------------------------------------------------------------- geometry helpers (mirror config.js)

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


def wall_axes(rect):
    """(horizontal?, (a1, a2) along the wall, (t1, t2) across it). A wall runs along its longer side."""
    x1, z1, x2, z2 = rect
    horizontal = (x2 - x1) >= (z2 - z1)
    return (True, (x1, x2), (z1, z2)) if horizontal else (False, (z1, z2), (x1, x2))


def wall_at(walls, x, z, width):
    """The wall an opening given by plan position ("at": [x, z]) sits in: the nearest wall rectangle (within
    0.4 ft) whose length can hold the whole opening. Mirrors wallAt() in site/src/config.js."""
    best, best_d = None, math.inf
    for w in walls.values():
        x1, z1, x2, z2 = w["rect"]
        d = math.hypot(max(x1 - x, 0, x - x2), max(z1 - z, 0, z - z2))
        if d > 0.4:
            continue
        horizontal, (a1, a2), _ = wall_axes(w["rect"])
        c = x if horizontal else z
        if c - width / 2 < a1 - 1e-6 or c + width / 2 > a2 + 1e-6:
            continue
        if d < best_d:
            best, best_d = w, d
    return best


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


def in_rect(x, z, r):
    return r[0] <= x <= r[2] and r[1] <= z <= r[3]


def room_at(x, z, rooms):
    for r in rooms.values():
        if in_rect(x, z, r["rect"]):
            return r["id"]
    return None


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


# ---------------------------------------------------------------- structure helpers (shared with home_tools)

def resolve_rooms(structure, report=True):
    rooms = {}
    for r in structure.get("rooms", []):
        rid = r.get("id")
        if not rid:
            if report:
                err(f"a room has no id: {r}")
            continue
        if rid in rooms and report:
            err(f"room id '{rid}' is used twice")
        if rect_ok(r.get("rect"), f"room '{rid}'") if report else isinstance(r.get("rect"), list):
            rooms[rid] = r
    return rooms


def resolve_walls(structure, report=True):
    walls = {}
    for w in structure.get("walls", []):
        wid = w.get("id")
        if wid in walls and report:
            err(f"wall id '{wid}' is used twice")
        if rect_ok(w.get("rect"), f"wall '{wid}'") if report else isinstance(w.get("rect"), list):
            walls[wid] = w
    return walls


def resolve_openings(structure, walls, report=True):
    """Openings with their wall and centre filled in (an "at": [x, z] opening is matched to its wall).
    Returns a list of (opening, wall) pairs. Mirrors the opening loop in site/src/config.js."""
    out = []
    for o in structure.get("openings", []):
        oid = o.get("id", "?")
        width = o.get("width", 0)
        if not isinstance(width, (int, float)) or width <= 0:
            if report:
                err(f"opening '{oid}': needs a positive width")
            continue
        if isinstance(o.get("at"), list) and not o.get("wall"):
            at = o["at"]
            if len(at) != 2 or not all(isinstance(v, (int, float)) for v in at):
                if report:
                    err(f"opening '{oid}': at must be [x, z] numbers")
                continue
            w = wall_at(walls, at[0], at[1], width)
            if not w:
                if report:
                    err(f"opening '{oid}': no wall at ({at[0]}, {at[1]}) long enough for a {width} ft opening — "
                        f"put 'at' on the wall's centre line, or give 'wall' + 'center' instead")
                continue
            horizontal = wall_axes(w["rect"])[0]
            o = {**o, "wall": w["id"], "center": at[0] if horizontal else at[1]}
        wall = walls.get(o.get("wall"))
        if not wall:
            if report:
                err(f"opening '{oid}': wall '{o.get('wall')}' does not exist")
            continue
        if not isinstance(o.get("center"), (int, float)):
            if report:
                err(f"opening '{oid}': needs a numeric center (or 'at': [x, z])")
            continue
        out.append((o, wall))
    return out


def opening_sides(o, wall, rooms):
    """The rooms just beyond each face of an opening's wall: (low side, high side), i.e. above/below a
    horizontal wall or left/right of a vertical one. None where there is no room (outdoors)."""
    horizontal, _, (t1, t2) = wall_axes(wall["rect"])
    c = o["center"]
    if horizontal:
        return room_at(c, t1 - 0.3, rooms), room_at(c, t2 + 0.3, rooms)
    return room_at(t1 - 0.3, c, rooms), room_at(t2 + 0.3, c, rooms)


def shared_open_edge(a, b, walls, min_gap=1.5):
    """Length of the longest stretch where rooms a and b touch with no wall in between (0 if they don't)."""
    ax1, az1, ax2, az2 = a["rect"]
    bx1, bz1, bx2, bz2 = b["rect"]
    lines = []
    for ea, eb in ((ax2, bx1), (ax1, bx2)):
        if abs(ea - eb) < 0.02:
            lines.append(("x", ea, max(az1, bz1), min(az2, bz2)))
    for ea, eb in ((az2, bz1), (az1, bz2)):
        if abs(ea - eb) < 0.02:
            lines.append(("z", ea, max(ax1, bx1), min(ax2, bx2)))
    best = 0.0
    for axis, at, lo, hi in lines:
        if hi - lo < min_gap:
            continue
        cover = []
        for w in walls.values():
            x1, z1, x2, z2 = w["rect"]
            if axis == "x" and x1 - 0.02 <= at <= x2 + 0.02:
                cover.append((z1, z2))
            elif axis == "z" and z1 - 0.02 <= at <= z2 + 0.02:
                cover.append((x1, x2))
        pos = lo
        for c1, c2 in sorted(cover):
            if c2 <= pos:
                continue
            if c1 > pos:
                best = max(best, min(c1, hi) - pos)
            pos = max(pos, c2)
            if pos >= hi:
                break
        best = max(best, hi - pos)
    return best if best >= min_gap else 0.0


def connections(rooms, walls, resolved):
    """Which rooms you can walk between: {room id: {neighbour id: how}} through doors, openings and sliding
    doors that aren't closed, and through open boundaries where two rooms touch with no wall between."""
    graph = {rid: {} for rid in rooms}
    for o, wall in resolved:
        if o.get("type") not in WALKABLE_OPENINGS or o.get("state", "open") == "closed":
            continue
        a, b = opening_sides(o, wall, rooms)
        if a and b and a != b:
            graph[a].setdefault(b, o.get("id"))
            graph[b].setdefault(a, o.get("id"))
    ids = list(rooms)
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            if shared_open_edge(rooms[a], rooms[b], walls):
                graph[a].setdefault(b, "open plan")
                graph[b].setdefault(a, "open plan")
    return graph


def reachable(graph, start):
    seen, todo = {start}, [start]
    while todo:
        for n in graph[todo.pop()]:
            if n not in seen:
                seen.add(n)
                todo.append(n)
    return seen


def room_finish(room, finishes):
    """defaults + the byUse preset for the room's use (or kind) + the room's own overrides.
    Mirrors the finish merge in site/src/config.js."""
    by_use = finishes.get("byUse", {}) or {}

    def preset(key):
        v = by_use.get(key) if isinstance(key, str) and not key.startswith("_") else None
        return v if isinstance(v, dict) else None

    rid = room.get("id")
    own = (finishes.get("rooms", {}) or {}).get(rid, {}) if isinstance(rid, str) and not rid.startswith("_") else {}
    return {**finishes.get("defaults", {}), **(preset(room.get("use")) or preset(room.get("kind")) or {}), **own}


# ---------------------------------------------------------------- the checks

def check_registry(registry):
    if not isinstance(registry, dict) or not isinstance(registry.get("homes"), list) or not registry["homes"]:
        err("site/homes/index.json needs a non-empty \"homes\": [{ \"id\": ..., \"name\": ... }] list")
        return []
    ids = []
    for h in registry["homes"]:
        hid = h.get("id") if isinstance(h, dict) else None
        if not isinstance(hid, str) or not HOME_ID.match(hid):
            err(f"site/homes/index.json: home id {hid!r} must be lowercase letters, digits and dashes")
            continue
        if hid in ids:
            err(f"site/homes/index.json: home '{hid}' is listed twice")
        if not isinstance(h.get("name"), str) or not h["name"].strip():
            err(f"site/homes/index.json: home '{hid}' needs a \"name\"")
        if not (HOMES / hid).is_dir():
            err(f"site/homes/index.json lists '{hid}' but site/homes/{hid}/ does not exist")
        ids.append(hid)
    if registry.get("default") not in ids:
        err(f"site/homes/index.json: \"default\" must be one of the listed homes ({', '.join(ids)})")
    for d in sorted(p.name for p in HOMES.iterdir() if p.is_dir()):
        if d not in ids:
            warn(f"site/homes/{d}/ is not listed in site/homes/index.json (it can't be opened)")
    return ids


def check_home(home_id, summary=False):
    raw = load_home(home_id)
    if errors:
        return
    home, structure, finishes, furniture, catalog = (raw[n] for n in (*HOME_FILES, "catalog"))

    for key in ("name",):
        if not isinstance(home.get(key), str) or not home[key].strip():
            err(f"home.json: \"{key}\" must be a non-empty string")
    for key in ("title", "description", "shareText", "intro"):
        if key in home and not isinstance(home[key], str):
            err(f"home.json: \"{key}\" must be a string")

    settings = structure.get("settings", {})
    ceiling = settings.get("ceilingHeight", 10)
    door_h = settings.get("doorHeight", 7)

    # ---- rooms
    rooms = resolve_rooms(structure)
    if not rooms:
        err("structure.json has no rooms")
        return
    for rid, r in rooms.items():
        if r.get("kind", "interior") not in ROOM_KINDS:
            err(f"room '{rid}': kind must be one of {ROOM_KINDS}")
        if not isinstance(r.get("name"), str):
            err(f"room '{rid}': needs a \"name\"")
        for side in r.get("parapet", []):
            if side not in SIDES:
                err(f"room '{rid}': parapet side '{side}' must be one of {SIDES}")
    ids = list(rooms)
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            if overlap(rooms[a]["rect"], rooms[b]["rect"]):
                warn(f"rooms '{a}' {fmt(rooms[a]['rect'])} and '{b}' {fmt(rooms[b]['rect'])} overlap")

    # ---- walls & openings
    walls = resolve_walls(structure)
    for wid, w in walls.items():
        for rid, r in rooms.items():
            if r.get("kind", "interior") != "outside" and overlap(w["rect"], r["rect"], tol=0.02):
                warn(f"wall '{wid}' {fmt(w['rect'])} cuts into room '{rid}' {fmt(r['rect'])}")

    resolved = resolve_openings(structure, walls)
    openings, swings, spans, seen = [], [], [], set()
    for o, wall in resolved:
        oid = o.get("id", "?")
        if oid in seen:
            err(f"opening id '{oid}' is used twice")
        seen.add(oid)
        kind = o.get("type")
        if kind not in OPENING_TYPES:
            err(f"opening '{oid}': type must be one of {OPENING_TYPES}")
        x1, z1, x2, z2 = wall["rect"]
        horizontal, (a1, a2), _ = wall_axes(wall["rect"])
        width, c = o["width"], o["center"]
        s, e = c - width / 2, c + width / 2
        if s < a1 - 1e-6 or e > a2 + 1e-6:
            err(f"opening '{oid}': spans {s:.2f}–{e:.2f} but wall '{wall['id']}' only runs {a1:.2f}–{a2:.2f}")
        sill = o.get("sill", settings.get("windowSill", 3) if kind == "window" else 0)
        head = o.get("head", settings.get("windowHead", 7) if kind == "window" else door_h)
        if not (0 <= sill < head <= ceiling):
            err(f"opening '{oid}': need 0 <= sill ({sill}) < head ({head}) <= ceiling ({ceiling})")
        sides = opening_sides(o, wall, rooms)
        if kind in WALKABLE_OPENINGS and None in sides:
            warn(f"{kind} '{oid}' on wall '{wall['id']}' leads nowhere on one side (rooms either side: "
                 f"{sides[0] or 'none'} / {sides[1] or 'none'}) — add the room it opens onto, or make it a window")
        if kind == "door":
            into = o.get("opensInto")
            if into not in rooms:
                err(f"door '{oid}': opensInto '{into}' is not a room id")
            elif into not in sides:
                warn(f"door '{oid}': opensInto '{into}' but the rooms either side are "
                     f"{sides[0] or 'none'} / {sides[1] or 'none'}")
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
        if kind in WALKABLE_OPENINGS:
            clear = 2.0
            zone = [s, z1 - clear, e, z2 + clear] if horizontal else [x1 - clear, s, x2 + clear, e]
            openings.append((oid, zone))
        for other_id, other_s, other_e, other_wall in spans:
            if other_wall == wall["id"] and s < other_e - EPS and other_s < e - EPS:
                err(f"openings '{oid}' and '{other_id}' overlap on wall '{wall['id']}'")
        spans.append((oid, s, e, wall["id"]))

    start = structure.get("start", {})
    start_room = room_at(start.get("x", -999), start.get("z", -999), rooms)
    if not start_room:
        err("structure.start (x, z) is not inside any room")
    else:
        graph = connections(rooms, walls, resolved)
        got = reachable(graph, start_room)
        for rid in rooms:
            if rid not in got:
                warn(f"room '{rid}' can't be reached from the start in '{start_room}' — no open door, opening "
                     f"or open-plan edge leads to it")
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

    def check_finish(f, where):
        check_ref(f.get("floor"), surfaces, f"{where}.floor")
        check_ref(f.get("walls"), paints, f"{where}.walls")
        check_ref(f.get("ceiling"), paints, f"{where}.ceiling")
        for side, paint in (f.get("accentWalls") or {}).items():
            if side not in SIDES:
                err(f"{where}.accentWalls: side '{side}' must be one of {SIDES}")
            check_ref(paint, paints, f"{where}.accentWalls.{side}")
        if f.get("dado"):
            check_ref(f["dado"].get("surface"), surfaces, f"{where}.dado.surface")
        if f.get("skirting"):
            check_ref(f["skirting"].get("material"), materials, f"{where}.skirting.material")

    for name, s in surfaces.items():
        if s.get("pattern") not in ("marble", "tile", "plain"):
            err(f"surface '{name}': pattern must be marble | tile | plain")
        for key in ("base", "vein", "grout"):
            if key in s and not HEX.match(str(s[key])):
                err(f"surface '{name}': {key} must be #rrggbb")
    for name, m in materials.items():
        if not HEX.match(str(m.get("color", ""))):
            err(f"material '{name}': color must be #rrggbb")
    for name, p in paints.items():
        if not HEX.match(str(p)):
            err(f"paint '{name}': must be #rrggbb")
    defaults = finishes.get("defaults", {})
    for key, pool in (("exterior", paints), ("wallTop", paints), ("threshold", surfaces), ("doorLeaf", materials),
                      ("doorTrim", materials), ("windowFrame", materials), ("parapetRail", materials)):
        check_ref(defaults.get(key), pool, f"finishes.defaults.{key}")
    check_finish(defaults, "finishes.defaults")
    by_use = {k: v for k, v in (finishes.get("byUse") or {}).items() if not k.startswith("_")}
    for name, preset in by_use.items():
        if not isinstance(preset, dict):
            err(f"finishes.byUse.{name} must be an object")
            continue
        check_finish(preset, f"finishes.byUse.{name}")
    room_finishes = {k: v for k, v in (finishes.get("rooms") or {}).items() if not k.startswith("_")}
    for rid, rf in room_finishes.items():
        if rid not in rooms:
            err(f"finishes.rooms has '{rid}' but there is no such room in structure.json")
        elif isinstance(rf, dict):
            check_finish(rf, f"finishes.rooms.{rid}")
    for rid, r in rooms.items():
        use = r.get("use")
        if use is not None and use not in by_use:
            warn(f"room '{rid}': use '{use}' has no preset in finishes.byUse (known: {', '.join(by_use) or 'none'})")

    # ---- furniture
    types = catalog.get("types", {})
    for tname, t in types.items():
        for part, ref in (t.get("parts") or {}).items():
            check_ref(ref, materials, f"catalog type '{tname}' part '{part}'")
    placed = []
    item_ids = set()
    for item in furniture.get("items", []):
        iid = item.get("id", "?")
        where = f"item '{iid}'"
        if iid in item_ids:
            err(f"{where}: id is used twice")
        item_ids.add(iid)
        t = types.get(item.get("type"))
        if not t:
            err(f"{where}: unknown type '{item.get('type')}' (see site/catalog.json)")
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
                       "local": (x, z), "facing": deg, "h": size[2]})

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

    if summary:
        print_summary(rooms, placed)


def print_summary(rooms, placed):
    for rid, r in rooms.items():
        x1, z1, x2, z2 = r["rect"]
        use = f" use={r['use']}" if r.get("use") else ""
        print(f"\n{r.get('name', rid)} [{rid}]{use}  {x2 - x1:.2f} ft wide × {z2 - z1:.2f} ft deep  rect {fmt(r['rect'])}")
        for p in placed:
            if p["room"] == rid:
                lx, lz = p["local"]
                print(f"   - {p['id']:<28} {p['type']:<14} at x={lx:.2f} z={lz:.2f} facing {p['facing']:.0f}°  world {fmt(p['fp'])}")
    print()


def flush(title):
    """Print and clear the problems collected so far. Returns (error count, warning count)."""
    print(f"== {title}")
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
    counts = (len(errors), len(warnings))
    errors.clear()
    warnings.clear()
    return counts


def main(argv):
    summary, strict = "--summary" in argv, "--strict" in argv
    wanted = [argv[i + 1] for i, a in enumerate(argv[:-1]) if a == "--home"]
    if "--home" in argv[-1:]:
        print("--home needs a home id")
        return 2

    registry = load_registry()
    listed = check_registry(registry) if registry is not None else []
    totals = [flush("site (site/homes/index.json, site/catalog.json)")]
    for hid in wanted:
        if hid not in listed:
            print(f"Unknown home '{hid}'. Homes: {', '.join(listed) or 'none'}")
            return 2
    for hid in wanted or listed:
        name = next((h.get("name") for h in registry["homes"] if h.get("id") == hid), hid)
        check_home(hid, summary)
        totals.append(flush(f"{hid} — {name}"))

    n_err, n_warn = sum(t[0] for t in totals), sum(t[1] for t in totals)
    if n_err:
        return 1
    if n_warn and strict:
        print("(--strict: warnings count as failures)")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
