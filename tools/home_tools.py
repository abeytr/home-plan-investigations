#!/usr/bin/env python3
"""Tools for the homes on this site (site/homes/<id>/). Standard library only.

    python3 tools/home_tools.py list
    python3 tools/home_tools.py new <id> --name "2-bed flat, 980 sq ft" [--default] [--finishes-from <home>]
    python3 tools/home_tools.py walls <id> [--write] [--exterior 0.75] [--compare]
    python3 tools/home_tools.py sketch <id> [--scale 0.5]
    python3 tools/home_tools.py report <id>
    python3 tools/home_tools.py sync [--check]
    python3 tools/home_tools.py remove <id> --yes
    python3 tools/home_tools.py selftest

new     Scaffold site/homes/<id>/ from templates/home/, register it in site/homes/index.json and run sync.
walls   Derive the wall rectangles from the room rectangles and print them. --write puts them in the home's
        structure.json, replacing earlier auto walls ("auto": true) and keeping hand-made ones. --compare
        checks the derivation against walls that already exist (and that every opening still finds its wall).
sketch  Draw the plan as text: walls #, doors D, sliding doors S, openings (gaps), windows =. Compare it
        with the plan image before going further.
report  Room sizes in feet-inches, areas, label check, every opening and the rooms it connects, which rooms
        can be reached from the start, furniture per room.
sync    Write site/homes/<id>/index.html (link-preview page that opens the home) for every home, and the
        title / link-preview block in site/index.html for the default home. --check only reports drift.
remove  Delete a home's folder and unregister it (not the default home).
selftest  Re-derive the walls of every home whose walls are all hand-made and check they match (run by CI,
        so a change to the wall derivation can't silently break new homes).

See docs/NEW_HOME_FROM_PLAN.md for the whole procedure of turning a 2D plan into a home.
"""
import html
import json
import math
import re
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_layout as cl  # noqa: E402

ROOT = cl.ROOT
HOMES = cl.HOMES
TEMPLATE = ROOT / "templates" / "home"
INDEX_HTML = cl.SITE / "index.html"
META_START = "<!-- home-meta: written by tools/home_tools.py sync from the default home's home.json -->"
META_END = "<!-- /home-meta -->"


def die(msg, code=1):
    print(msg)
    sys.exit(code)


def num(v):
    """A tidy JSON number: 3 decimals at most, integers without '.0'."""
    v = round(float(v), 3)
    return int(v) if v == int(v) else v


def ftin(v):
    inches = round(abs(v) * 12)
    return f"{'-' if v < 0 else ''}{inches // 12}'{inches % 12}\""


def obj_line(d):
    """One JSON object on one line, in the repo's style: { "id": "x", "rect": [0, 0, 1, 1] }"""
    return "{ " + ", ".join(f"{json.dumps(k)}: {json.dumps(v, ensure_ascii=False, separators=(', ', ': '))}"
                            for k, v in d.items()) + " }"


def load_or_die(home_id):
    reg = cl.load_registry()
    if reg is None or home_id not in cl.registered_ids(reg):
        die(f"Unknown home '{home_id}'. Homes: {', '.join(cl.registered_ids(reg or {})) or 'none'}")
    raw = cl.load_home(home_id)
    if cl.errors:
        die("\n".join(cl.errors))
    return reg, raw


def replace_json_array(text, key, lines, indent="    "):
    """Replace the top-level array `"key": [...]` in a JSON text with the given one-per-line items,
    leaving the rest of the file (and its hand formatting) untouched."""
    m = re.search(r'^(\s*)"' + re.escape(key) + r'"\s*:\s*\[', text, re.M)
    if not m:
        die(f'no "{key}" array found in the file')
    i, depth, in_str, esc = m.end(), 1, False, False
    while depth:
        c = text[i]
        if in_str:
            esc, in_str = (not esc and c == "\\"), (in_str if esc or c != '"' else False)
        elif c == '"':
            in_str = True
        elif c in "[{":
            depth += 1
        elif c in "]}":
            depth -= 1
        i += 1
    body = ("\n" + ",\n".join(indent + ln for ln in lines) + "\n" + m.group(1)) if lines else ""
    return text[:m.end()] + body + text[i - 1:]


# ---------------------------------------------------------------- walls from rooms

def derive_walls(structure, exterior=0.75, keep=()):
    """Wall rectangles for a home whose rooms are drawn as inner (clear) rectangles.

    Rule: walls fill every place within `exterior` feet of an interior room that isn't itself a room (of any
    kind) or one of the `keep` rectangles. So a gap left between two rooms becomes the wall between them
    (gaps up to 2 × exterior), the outer edge of the interior rooms gets an exterior wall, rooms that touch
    are open-plan, and balconies/outside areas stay open. Enclosed leftover spaces (shafts, ducts, or a room
    that was forgotten) are filled solid and reported.

    The solid area is cut into long thin rectangles, each wall piece running along its longer side, so
    doors and windows ("at": [x, z]) can find the wall they sit in.
    Returns (walls, fills, notes)."""
    rooms = cl.resolve_rooms(structure, report=False)
    interior = [r["rect"] for r in rooms.values() if r.get("kind", "interior") == "interior"]
    if not interior:
        return [], [], ["no interior rooms yet"]
    T = exterior
    dil = [[x1 - T, z1 - T, x2 + T, z2 + T] for x1, z1, x2, z2 in interior]
    bx1, bz1 = min(d[0] for d in dil), min(d[1] for d in dil)
    bx2, bz2 = max(d[2] for d in dil), max(d[3] for d in dil)
    rects = dil + [r["rect"] for r in rooms.values()] + [list(k) for k in keep]
    xs = sorted({round(min(max(v, bx1), bx2), 4) for r in rects for v in (r[0], r[2])})
    zs = sorted({round(min(max(v, bz1), bz2), 4) for r in rects for v in (r[1], r[3])})

    def classify(cx, cz):
        for r in rooms.values():
            if cl.in_rect(cx, cz, r["rect"]):
                return "room" if r.get("kind", "interior") == "interior" else "open"
        if any(cl.in_rect(cx, cz, k) for k in keep):
            return "keep"
        if any(cl.in_rect(cx, cz, d) for d in dil):
            return "wall"
        return "empty"

    grid = [[classify((xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2) for j in range(len(zs) - 1)]
            for i in range(len(xs) - 1)]

    # drop grid lines that change nothing (they would only chop walls into pieces)
    def squeeze(lines, cols):
        keep_i = [0]
        for i in range(1, len(cols)):
            if cols[i] != cols[keep_i[-1]]:
                keep_i.append(i)
        return [lines[i] for i in keep_i] + [lines[-1]], [cols[i] for i in keep_i]

    xs, grid = squeeze(xs, grid)
    zs, rows = squeeze(zs, [list(r) for r in zip(*grid)])
    grid = [list(c) for c in zip(*rows)]
    nx, nz = len(xs) - 1, len(zs) - 1
    w = [xs[i + 1] - xs[i] for i in range(nx)]
    h = [zs[j + 1] - zs[j] for j in range(nz)]

    # empty space connected to the edge, a balcony or an outside area is outdoors; the rest is enclosed
    outdoors = set()
    todo = [(i, j) for i in range(nx) for j in range(nz)
            if grid[i][j] == "open" or (grid[i][j] == "empty" and (i in (0, nx - 1) or j in (0, nz - 1)))]
    outdoors.update(todo)
    while todo:
        i, j = todo.pop()
        for a, b in ((i + 1, j), (i - 1, j), (i, j + 1), (i, j - 1)):
            if 0 <= a < nx and 0 <= b < nz and (a, b) not in outdoors and grid[a][b] in ("empty", "open"):
                outdoors.add((a, b))
                todo.append((a, b))
    notes, fills = [], []

    def component(i, j, ok, seen):
        comp, todo = [], [(i, j)]
        seen.add((i, j))
        while todo:
            a, b = todo.pop()
            comp.append((a, b))
            for c, d in ((a + 1, b), (a - 1, b), (a, b + 1), (a, b - 1)):
                if 0 <= c < nx and 0 <= d < nz and (c, d) not in seen and ok(c, d):
                    seen.add((c, d))
                    todo.append((c, d))
        return comp

    # outdoor space reaching into the rooms' bounding box: a recess in the outer wall (L-shapes, light
    # wells, a missing room…). Not wrong in itself, but worth comparing with the plan.
    ix1, iz1 = min(r[0] for r in interior), min(r[1] for r in interior)
    ix2, iz2 = max(r[2] for r in interior), max(r[3] for r in interior)
    seen = set()
    for i in range(nx):
        for j in range(nz):
            if grid[i][j] == "empty" and (i, j) in outdoors and (i, j) not in seen:
                comp = component(i, j, lambda a, b: grid[a][b] == "empty" and (a, b) in outdoors, seen)
                box = [max(xs[min(a for a, _ in comp)], ix1), max(zs[min(b for _, b in comp)], iz1),
                       min(xs[max(a for a, _ in comp) + 1], ix2), min(zs[max(b for _, b in comp) + 1], iz2)]
                if box[2] - box[0] > 0.5 and box[3] - box[1] > 0.5:
                    notes.append(f"outdoor recess at {cl.fmt(box)} ({(box[2] - box[0]) * (box[3] - box[1]):.1f} sq ft): the outer "
                                 f"wall goes round it. Fine for an L-shape or a light well; if the plan shows a shaft, "
                                 f"duct or room there, add it")
    seen = set()
    for i in range(nx):
        for j in range(nz):
            if grid[i][j] != "empty" or (i, j) in outdoors or (i, j) in seen:
                continue
            comp, todo = [], [(i, j)]
            seen.add((i, j))
            while todo:
                a, b = todo.pop()
                comp.append((a, b))
                for c, d in ((a + 1, b), (a - 1, b), (a, b + 1), (a, b - 1)):
                    if 0 <= c < nx and 0 <= d < nz and grid[c][d] == "empty" and (c, d) not in outdoors and (c, d) not in seen:
                        seen.add((c, d))
                        todo.append((c, d))
            for a, b in comp:
                grid[a][b] = "fill"
            area = sum(w[a] * h[b] for a, b in comp)
            box = [xs[min(a for a, _ in comp)], zs[min(b for _, b in comp)], xs[max(a for a, _ in comp) + 1], zs[max(b for _, b in comp) + 1]]
            hint = " — big enough to be a room: if it is one, add it to rooms and run this again" if area > 25 else ""
            notes.append(f"enclosed space with no room at {cl.fmt(box)} ({area:.1f} sq ft) was filled solid (shaft/duct?){hint}")
            fills.append(comp)

    # each wall cell joins the horizontal or the vertical wall through it, whichever is longer
    def run(i, j, di, dj, size):
        total, a, b = 0.0, i, j
        while 0 <= a < nx and 0 <= b < nz and grid[a][b] == "wall":
            total += size(a, b)
            a, b = a + di, b + dj
        a, b = i - di, j - dj
        while 0 <= a < nx and 0 <= b < nz and grid[a][b] == "wall":
            total += size(a, b)
            a, b = a - di, b - dj
        return total

    assign = {}
    for i in range(nx):
        for j in range(nz):
            if grid[i][j] == "wall":
                hr = run(i, j, 1, 0, lambda a, b: w[a])
                vr = run(i, j, 0, 1, lambda a, b: h[b])
                assign[(i, j)] = "h" if hr >= vr else "v"

    def runs(cells_of, outer, inner):
        """Group cells into rectangles: runs along `inner`, then merge identical runs along `outer`."""
        out = []
        open_runs = {}
        for o in range(outer):
            cur = {}
            k = 0
            while k < inner:
                if cells_of(o, k):
                    s = k
                    while k < inner and cells_of(o, k):
                        k += 1
                    cur[(s, k)] = open_runs.pop((s, k), o)
                else:
                    k += 1
            for (s, e), o0 in open_runs.items():
                out.append((o0, o, s, e))
            open_runs = cur
        for (s, e), o0 in open_runs.items():
            out.append((o0, outer, s, e))
        return out

    pieces = []
    for j0, j1, i0, i1 in runs(lambda j, i: assign.get((i, j)) == "h", nz, nx):
        pieces.append([xs[i0], zs[j0], xs[i1], zs[j1]])
    for i0, i1, j0, j1 in runs(lambda i, j: assign.get((i, j)) == "v", nx, nz):
        pieces.append([xs[i0], zs[j0], xs[i1], zs[j1]])
    fill_rects = []
    for comp in fills:
        cells = set(comp)
        for j0, j1, i0, i1 in runs(lambda j, i: (i, j) in cells, nz, nx):
            fill_rects.append([xs[i0], zs[j0], xs[i1], zs[j1]])
    pieces.sort(key=lambda r: (r[1], r[0]))
    return pieces, fill_rects, notes


def name_walls(pieces, fills, rooms, taken=()):
    """Descriptive ids: '<room above>-<room below>' (or left-right) for inner walls, 'ext-<side>' for the
    outer walls (with the main room appended when a side has several pieces), 'shaft-N' for fills."""
    used = set(taken)

    def unique(name):
        n, k = name, 2
        while n in used:
            n, k = f"{name}-{k}", k + 1
        used.add(n)
        return n

    # filled shafts count as neighbours too, so the walls round a shaft aren't called exterior walls
    fill_named = [{"id": unique(f"shaft-{k}"), "rect": rect} for k, rect in enumerate(fills, 1)]
    interior = [r for r in rooms.values() if r.get("kind", "interior") == "interior"] + fill_named

    def best_room(strip, axis):
        best, best_len = None, 0.01
        for r in interior:
            x1, z1, x2, z2 = r["rect"]
            if cl.overlap(strip, r["rect"], tol=0):
                length = (min(x2, strip[2]) - max(x1, strip[0])) if axis == "x" else (min(z2, strip[3]) - max(z1, strip[1]))
                if length > best_len:
                    best, best_len = r["id"], length
        return best

    named = []
    for rect in pieces:
        x1, z1, x2, z2 = rect
        if (x2 - x1) >= (z2 - z1):
            a = best_room([x1, z1 - 0.4, x2, z1], "x")
            b = best_room([x1, z2, x2, z2 + 0.4], "x")
            sides = ("top", "bottom")
        else:
            a = best_room([x1 - 0.4, z1, x1, z2], "z")
            b = best_room([x2, z1, x2 + 0.4, z2], "z")
            sides = ("left", "right")
        if a and b:
            base, extra = f"{a}-{b}", None
        elif a or b:
            base, extra = f"ext-{sides[0] if b else sides[1]}", a or b
        else:
            base, extra = "wall", None
        named.append([base, extra, rect])
    counts = {}
    for base, _, _ in named:
        counts[base] = counts.get(base, 0) + 1
    out = []
    for base, extra, rect in named:
        name = f"{base}-{extra}" if base.startswith("ext-") and counts[base] > 1 and extra else base
        out.append({"id": unique(name), "rect": [num(v) for v in rect], "auto": True})
    for f in fill_named:
        out.append({"id": f["id"], "rect": [num(v) for v in f["rect"]], "auto": True,
                    "note": "enclosed space with no room, filled solid"})
    return out


def cell_area(a_rects, b_rects):
    """(area only in a, area only in b) for two sets of rectangles."""
    rects = list(a_rects) + list(b_rects)
    xs = sorted({v for r in rects for v in (r[0], r[2])})
    zs = sorted({v for r in rects for v in (r[1], r[3])})
    only_a = only_b = 0.0
    for i in range(len(xs) - 1):
        for j in range(len(zs) - 1):
            cx, cz = (xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2
            ina = any(cl.in_rect(cx, cz, r) for r in a_rects)
            inb = any(cl.in_rect(cx, cz, r) for r in b_rects)
            if ina != inb:
                area = (xs[i + 1] - xs[i]) * (zs[j + 1] - zs[j])
                if ina:
                    only_a += area
                else:
                    only_b += area
    return only_a, only_b


def cmd_walls(home_id, write=False, exterior=0.75, compare=False):
    _, raw = load_or_die(home_id)
    structure = raw["structure"]
    rooms = cl.resolve_rooms(structure, report=False)
    existing = structure.get("walls", [])
    interior = [r["rect"] for r in rooms.values() if r.get("kind", "interior") == "interior"]
    dil = [[x1 - exterior, z1 - exterior, x2 + exterior, z2 + exterior] for x1, z1, x2, z2 in interior]

    if compare:
        # pretend the walls inside the building were never drawn; keep the ones outside it (ducts, corridor ends)
        outside = [w for w in existing if not any(cl.overlap(w["rect"], d, tol=0.02) for d in dil)]
        inside = [w for w in existing if w not in outside]
        pieces, fills, notes = derive_walls(structure, exterior, keep=[w["rect"] for w in outside])
        gen = name_walls(pieces, fills, rooms, taken=[w["id"] for w in outside])
        only_gen, only_old = cell_area([w["rect"] for w in gen], [w["rect"] for w in inside])
        print(f"derived {len(gen)} wall pieces for the {len(inside)} hand-made walls inside the building "
              f"(kept {len(outside)} outside it)")
        print(f"area only in derived walls: {only_gen:.3f} sq ft; only in hand-made walls: {only_old:.3f} sq ft")
        for n in notes:
            print("note:", n)
        walls_now = cl.resolve_walls(structure, report=False)
        walls_gen = {w["id"]: w for w in gen + outside}
        bad = 0
        for o, wall in cl.resolve_openings(structure, walls_now, report=False):
            horizontal, _, (t1, t2) = cl.wall_axes(wall["rect"])
            at = (o["center"], (t1 + t2) / 2) if horizontal else ((t1 + t2) / 2, o["center"])
            found = cl.wall_at(walls_gen, at[0], at[1], o["width"])
            if not found or cl.wall_axes(found["rect"])[0] != horizontal:
                bad += 1
                print(f"opening '{o['id']}' at {at} does not find a matching derived wall (got {found and found['id']})")
        print(f"{len(cl.resolve_openings(structure, walls_now, report=False)) - bad} openings re-found their wall, {bad} did not")
        ok = only_gen < 0.01 and only_old < 0.01 and not bad
        print("MATCH" if ok else "DIFFERENT")
        return 0 if ok else 1

    manual = [w for w in existing if not w.get("auto")]
    pieces, fills, notes = derive_walls(structure, exterior, keep=[w["rect"] for w in manual])
    gen = name_walls(pieces, fills, rooms, taken=[w["id"] for w in manual])
    walls = manual + gen
    width = max([len(w["id"]) for w in walls] + [8]) + 4
    lines = []
    for wl in walls:
        d = dict(wl)
        lines.append(("{ " + f'"id": {json.dumps(d.pop("id"))},').ljust(width + 8) + " " + obj_line(d)[2:])
    for n in notes:
        print("note:", n)
    if not write:
        print(f"{len(manual)} hand-made + {len(gen)} derived walls (run with --write to save them):")
        print("\n".join("    " + ln for ln in lines))
        return 0
    path = HOMES / home_id / "structure.json"
    text = replace_json_array(path.read_text(), "walls", lines)
    json.loads(text)
    path.write_text(text)
    print(f"wrote {len(gen)} derived walls (+ {len(manual)} hand-made kept) to {cl.rel(path)}")
    print(f"next: python3 tools/check_layout.py --home {home_id}")
    return 0


def cmd_selftest():
    reg = cl.load_registry() or {}
    tested = failed = 0
    for hid in cl.registered_ids(reg):
        structure = cl.read_json(HOMES / hid / "structure.json") or {}
        walls = structure.get("walls", [])
        if walls and not any(w.get("auto") for w in walls):
            print(f"-- {hid}")
            tested += 1
            failed += cmd_walls(hid, compare=True) != 0
    print(f"selftest: {tested} home(s) compared, {failed} failed" if tested else "selftest: no home with hand-made walls to compare against")
    return 1 if failed else 0


# ---------------------------------------------------------------- sketch / report

def cmd_sketch(home_id, scale=0.5):
    _, raw = load_or_die(home_id)
    print(sketch(raw["structure"], scale))
    return 0


def sketch(structure, scale=0.5):
    rooms = cl.resolve_rooms(structure, report=False)
    walls = cl.resolve_walls(structure, report=False)
    resolved = cl.resolve_openings(structure, walls, report=False)
    rects = [r["rect"] for r in rooms.values()] + [w["rect"] for w in walls.values()]
    if not rects:
        return "(nothing to draw yet)"
    x0, z0 = min(r[0] for r in rects), min(r[1] for r in rects)
    x1, z1 = max(r[2] for r in rects), max(r[3] for r in rects)
    sx, sz = scale, scale * 2               # text cells are about twice as tall as they are wide
    cols, rows = math.ceil((x1 - x0) / sx), math.ceil((z1 - z0) / sz)
    canvas = [[" "] * cols for _ in range(rows)]

    def cells(rect):
        a, b = int((rect[0] - x0) / sx), int((rect[1] - z0) / sz)
        c, d = math.ceil((rect[2] - x0) / sx - 1e-9), math.ceil((rect[3] - z0) / sz - 1e-9)
        for j in range(max(b, 0), min(d, rows)):
            for i in range(max(a, 0), min(c, cols)):
                yield i, j

    for r in rooms.values():
        ch = "," if r.get("kind", "interior") != "interior" else " "
        for i, j in cells(r["rect"]):
            canvas[j][i] = ch
    for wl in walls.values():
        for i, j in cells(wl["rect"]):
            canvas[j][i] = "#"
    marks = {"door": "D", "sliding": "S", "opening": " ", "window": "="}
    for o, wl in resolved:
        horizontal, _, (t1, t2) = cl.wall_axes(wl["rect"])
        s, e = o["center"] - o["width"] / 2, o["center"] + o["width"] / 2
        rect = [s, t1, e, t2] if horizontal else [t1, s, t2, e]
        for i, j in cells(rect):
            canvas[j][i] = marks.get(o.get("type"), "?")
    for r in rooms.values():
        rx1, rz1, rx2, rz2 = r["rect"]
        label = r["id"]
        room_cols = int((rx2 - rx1) / sx) - 1
        if len(label) > room_cols:
            label = label[:max(room_cols, 1)]
        j = int(((rz1 + rz2) / 2 - z0) / sz)
        i = int(((rx1 + rx2) / 2 - x0) / sx) - len(label) // 2
        for k, ch in enumerate(label):
            if 0 <= j < rows and 0 <= i + k < cols:
                canvas[j][i + k] = ch
    start = structure.get("start")
    if start:
        i, j = int((start["x"] - x0) / sx), int((start["z"] - z0) / sz)
        if 0 <= j < rows and 0 <= i < cols:
            canvas[j][i] = "@"
    head = (f"x {x0:g}..{x1:g} ft left→right, z {z0:g}..{z1:g} ft top→bottom; 1 column = {sx:g} ft, 1 row = {sz:g} ft\n"
            f"# wall  D door  S sliding door  = window  (gap) opening  , balcony/outside  @ start")
    return head + "\n" + "\n".join("".join(row).rstrip() for row in canvas)


LABEL_DIM = re.compile(r"(\d+)\s*'\s*(?:(\d+(?:\.\d+)?)\s*(?:\"|''|”|″))?")


def label_dims(label):
    return [int(f) + (float(i) if i else 0) / 12 for f, i in LABEL_DIM.findall(label or "")]


def cmd_report(home_id):
    _, raw = load_or_die(home_id)
    home, structure, furniture = raw["home"], raw["structure"], raw["furniture"]
    rooms = cl.resolve_rooms(structure, report=False)
    walls = cl.resolve_walls(structure, report=False)
    resolved = cl.resolve_openings(structure, walls, report=False)
    print(f"{home.get('name', home_id)}  [{home_id}]")
    print(f"\n{'room':<11} {'use':<9} {'kind':<9} {'width × depth':<17} {'sq ft':>6}  label check")
    totals = {"interior": 0.0, "balcony": 0.0, "outside": 0.0}
    for rid, r in rooms.items():
        x1, z1, x2, z2 = r["rect"]
        wd, dp = x2 - x1, z2 - z1
        kind = r.get("kind", "interior")
        totals[kind] = totals.get(kind, 0) + wd * dp
        dims = label_dims(r.get("label"))
        check = ""
        if len(dims) >= 2:
            a, b = dims[:2]
            diff = min(max(abs(a - wd), abs(b - dp)), max(abs(a - dp), abs(b - wd)))
            check = f"{r['label']}  " + ("ok" if diff <= 0.13 else f"OFF by {ftin(diff)}")
        elif len(dims) == 1:
            diff = min(abs(dims[0] - wd), abs(dims[0] - dp))
            check = f"{r['label']}  " + ("ok" if diff <= 0.13 else f"OFF by {ftin(diff)}")
        print(f"{rid:<11} {r.get('use', '-'):<9} {kind:<9} {ftin(wd) + ' × ' + ftin(dp):<17} {wd * dp:6.1f}  {check}")
    wall_area = sum((w["rect"][2] - w["rect"][0]) * (w["rect"][3] - w["rect"][1]) for w in walls.values())
    print(f"\ncarpet area (interior rooms) {totals['interior']:.0f} sq ft; balconies {totals['balcony']:.0f}; "
          f"walls {wall_area:.0f}; together {totals['interior'] + totals['balcony'] + wall_area:.0f} sq ft")
    src = home.get("source") or {}
    if isinstance(src.get("areaSqFt"), (int, float)) and totals["interior"]:
        print(f"the plan says {src['areaSqFt']} sq ft = {src['areaSqFt'] / totals['interior']:.2f} × the carpet area "
              f"(1.2–1.45× is usual for a 'super built-up' figure; near 1.0 means the plan quotes carpet area)")

    print(f"\n{'opening':<18} {'type':<8} {'width':<7} {'wall':<22} rooms either side")
    for o, wl in resolved:
        a, b = cl.opening_sides(o, wl, rooms)
        extra = ""
        if o.get("type") == "door":
            extra = f"  opens into {o.get('opensInto')}, hinge {o.get('hinge', 'start')}, {o.get('state', 'open')}"
        print(f"{o['id']:<18} {o.get('type', '?'):<8} {ftin(o['width']):<7} {wl['id']:<22} {a or 'outside'} | {b or 'outside'}{extra}")

    graph = cl.connections(rooms, walls, resolved)
    print("\nwalkable connections:")
    for rid, nb in graph.items():
        print(f"  {rid:<11} → " + (", ".join(f"{n} ({how})" for n, how in nb.items()) or "NOTHING"))
    start = structure.get("start", {})
    sroom = cl.room_at(start.get("x", -999), start.get("z", -999), rooms)
    if sroom:
        missing = [r for r in rooms if r not in cl.reachable(graph, sroom)]
        print(f"start ({start.get('x')}, {start.get('z')}) is in '{sroom}'; "
              + (f"NOT reachable from there: {', '.join(missing)}" if missing else "every room is reachable from there"))
    else:
        print("start is not inside any room")
    counts = {}
    for it in furniture.get("items", []):
        counts[it.get("room")] = counts.get(it.get("room"), 0) + 1
    print("\nfurniture items per room: " + (", ".join(f"{k} {v}" for k, v in counts.items()) or "none yet"))
    no_view = [rid for rid, r in rooms.items() if not r.get("view")]
    if no_view:
        print("rooms without a 'view' (they get the room centre): " + ", ".join(no_view))
    return 0


# ---------------------------------------------------------------- registry, new, remove, sync, list

def write_registry(reg):
    head = {k: v for k, v in reg.items() if k != "homes"}
    lines = ["{"] + [f"  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}," for k, v in head.items()]
    lines.append('  "homes": [')
    lines.append(",\n".join("    " + obj_line(h) for h in reg["homes"]))
    lines += ["  ]", "}", ""]
    text = "\n".join(lines)
    json.loads(text)
    (HOMES / "index.json").write_text(text)


def cmd_list():
    reg = cl.load_registry() or {}
    for h in reg.get("homes", []):
        d = HOMES / h["id"]
        flag = " (default)" if h["id"] == reg.get("default") else ""
        url = reg.get("siteUrl", "").rstrip("/") + ("/" if h["id"] == reg.get("default") else f"/homes/{h['id']}/")
        print(f"{h['id']:<16} {h.get('name', ''):<40}{flag}\n{'':<16} {url}{'' if d.is_dir() else '  (folder missing!)'}")
    return 0


def cmd_new(home_id, name, default=False, finishes_from=None):
    if not cl.HOME_ID.match(home_id):
        die("A home id is lowercase letters, digits and dashes, e.g. 2bhk-980 or villa-plot12")
    reg = cl.load_registry()
    if reg is None:
        die("site/homes/index.json is missing or broken")
    target = HOMES / home_id
    if target.exists() or home_id in cl.registered_ids(reg):
        die(f"site/homes/{home_id}/ already exists")
    if finishes_from and not (HOMES / finishes_from / "finishes.json").is_file():
        die(f"no site/homes/{finishes_from}/finishes.json to copy")
    target.mkdir(parents=True)
    for f in ("structure.json", "finishes.json", "furniture.json"):
        shutil.copyfile(TEMPLATE / f, target / f)
    if finishes_from:
        shutil.copyfile(HOMES / finishes_from / "finishes.json", target / "finishes.json")
    home = json.loads((TEMPLATE / "home.json").read_text())
    home["name"] = name
    home["title"] = f"{name} · 3D walkthrough"
    (target / "home.json").write_text(json.dumps(home, indent=2, ensure_ascii=False) + "\n")
    reg["homes"].append({"id": home_id, "name": name})
    if default:
        reg["default"] = home_id
    write_registry(reg)
    print(f"created site/homes/{home_id}/ and registered it" + (" as the default home" if default else ""))
    cmd_sync()
    print(f"next: draw the rooms in site/homes/{home_id}/structure.json (docs/NEW_HOME_FROM_PLAN.md), then\n"
          f"      python3 tools/home_tools.py walls {home_id} --write")
    return 0


def cmd_remove(home_id, yes=False):
    reg = cl.load_registry()
    if reg is None or home_id not in cl.registered_ids(reg):
        die(f"Unknown home '{home_id}'")
    if reg.get("default") == home_id:
        die("That is the default home; make another home the default in site/homes/index.json first")
    if not yes:
        die(f"This deletes site/homes/{home_id}/ — run again with --yes to confirm")
    if not cl.HOME_ID.match(home_id):
        die("bad id")
    shutil.rmtree(HOMES / home_id)
    reg["homes"] = [h for h in reg["homes"] if h.get("id") != home_id]
    write_registry(reg)
    print(f"removed site/homes/{home_id}/")
    return cmd_sync()


def meta_block(reg, home_id, home, indent="  "):
    site = reg.get("siteUrl", "").rstrip("/") + "/"
    is_default = home_id == reg.get("default")
    url = site if is_default else f"{site}homes/{home_id}/"
    image_home = home_id if (HOMES / home_id / "preview.jpg").is_file() else reg.get("default")
    image = f"{site}homes/{image_home}/preview.jpg"
    title = home.get("title") or home.get("name") or home_id
    desc = home.get("description") or ""
    e = lambda s: html.escape(s, quote=True)  # noqa: E731
    return [
        f"<title>{e(title)}</title>",
        f'<meta name="description" content="{e(desc)}">',
        '<meta property="og:type" content="website">',
        f'<meta property="og:title" content="{e(title)}">',
        f'<meta property="og:description" content="{e(desc)}">',
        f'<meta property="og:url" content="{e(url)}">',
        f'<meta property="og:image" content="{e(image)}">',
        '<meta name="twitter:card" content="summary_large_image">',
    ], url, title


def stub_html(reg, home_id, home):
    meta, url, title = meta_block(reg, home_id, home)
    target = "../../" if home_id == reg.get("default") else f"../../?home={home_id}"
    lines = ["<!doctype html>",
             "<!-- Written by tools/home_tools.py sync from site/homes/index.json and this home's home.json. Don't edit:",
             "     it gives the home its own link with its own preview card, and opens the walkthrough. -->",
             '<html lang="en">', "<head>", '  <meta charset="utf-8">',
             '  <meta name="viewport" content="width=device-width, initial-scale=1">']
    lines += ["  " + m for m in meta]
    lines += [f'  <link rel="canonical" href="{html.escape(url, quote=True)}">',
              f"  <script>location.replace({json.dumps(target)} + location.search.replace(/^\\?/, {json.dumps('&' if '?' in target else '?')}) + location.hash);</script>",
              "</head>", "<body>",
              f'  <p><a href="{html.escape(target, quote=True)}">Open {html.escape(title)}</a></p>',
              "</body>", "</html>", ""]
    return "\n".join(lines)


def cmd_sync(check=False):
    reg = cl.load_registry()
    if reg is None:
        die("site/homes/index.json is missing or broken")
    changes = []
    for hid in cl.registered_ids(reg):
        home_path = HOMES / hid / "home.json"
        if not home_path.is_file():
            print(f"skipping '{hid}': {cl.rel(home_path)} is missing")
            continue
        home = json.loads(home_path.read_text())
        path = HOMES / hid / "index.html"
        want = stub_html(reg, hid, home)
        if not path.is_file() or path.read_text() != want:
            changes.append(path)
            if not check:
                path.write_text(want)
    default = reg.get("default")
    page = INDEX_HTML.read_text()
    if META_START in page and META_END in page and (HOMES / str(default) / "home.json").is_file():
        home = json.loads((HOMES / default / "home.json").read_text())
        a = page.index(META_START)
        b = page.index(META_END)
        line_start = page.rfind("\n", 0, a) + 1
        indent = page[line_start:a]
        meta, _, _ = meta_block(reg, default, home)
        block = META_START + "\n" + "".join(f"{indent}{m}\n" for m in meta) + indent
        want = page[:a] + block + page[b:]
        if want != page:
            changes.append(INDEX_HTML)
            if not check:
                INDEX_HTML.write_text(want)
    elif META_START not in page:
        print(f"note: {cl.rel(INDEX_HTML)} has no {META_START} … {META_END} block, so its title was not updated")
    if check:
        if changes:
            print("out of date (run: python3 tools/home_tools.py sync): " + ", ".join(cl.rel(p) for p in changes))
            return 1
        print("sync: up to date")
        return 0
    print("sync: " + (("updated " + ", ".join(cl.rel(p) for p in changes)) if changes else "nothing to change"))
    return 0


# ---------------------------------------------------------------- command line

def opt(args, name, default=None):
    if name in args:
        i = args.index(name)
        if i + 1 >= len(args):
            die(f"{name} needs a value", 2)
        value = args[i + 1]
        del args[i:i + 2]
        return value
    return default


def flag(args, name):
    if name in args:
        args.remove(name)
        return True
    return False


def main(argv):
    args = list(argv)
    if not args or args[0] in ("-h", "--help", "help"):
        print(__doc__)
        return 0
    cmd = args.pop(0)
    if cmd == "list":
        return cmd_list()
    if cmd == "sync":
        return cmd_sync(check=flag(args, "--check"))
    if cmd == "new":
        name = opt(args, "--name")
        finishes_from = opt(args, "--finishes-from")
        default = flag(args, "--default")
        if len(args) != 1 or not name:
            die('usage: home_tools.py new <id> --name "Home name" [--default] [--finishes-from <home>]', 2)
        return cmd_new(args[0], name, default, finishes_from)
    if cmd == "walls":
        exterior = float(opt(args, "--exterior", 0.75))
        write, compare = flag(args, "--write"), flag(args, "--compare")
        if len(args) != 1:
            die("usage: home_tools.py walls <id> [--write] [--exterior 0.75] [--compare]", 2)
        return cmd_walls(args[0], write, exterior, compare)
    if cmd == "sketch":
        scale = float(opt(args, "--scale", 0.5))
        if len(args) != 1:
            die("usage: home_tools.py sketch <id> [--scale 0.5]", 2)
        return cmd_sketch(args[0], scale)
    if cmd == "report":
        if len(args) != 1:
            die("usage: home_tools.py report <id>", 2)
        return cmd_report(args[0])
    if cmd == "selftest":
        return cmd_selftest()
    if cmd == "remove":
        yes = flag(args, "--yes")
        if len(args) != 1:
            die("usage: home_tools.py remove <id> --yes", 2)
        return cmd_remove(args[0], yes)
    die(f"unknown command '{cmd}'\n{__doc__}", 2)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
