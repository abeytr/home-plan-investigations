# Agent guide

This repo publishes walkable 3D models of homes, built from their 2D floor plans, as a static GitHub Pages site
(`site/`). Visitors walk through with a mouse or a finger, flip to a dollhouse view, and share links to exact
spots. The owner changes things by asking an AI: rearrange the furniture, repaint, retile, or **add a whole new
home from a plan image**. This file is the map; the details live in:

- [CUSTOMIZING.md](CUSTOMIZING.md): the config reference (every field, coordinates, recipes). Read it before
  editing a home.
- [docs/NEW_HOME_FROM_PLAN.md](docs/NEW_HOME_FROM_PLAN.md): the procedure for turning a 2D plan into a new home.
  Follow it whenever you're given a floor plan. (Claude Code: the `floorplan-to-3d` skill runs it.)

Live site: https://abeytr.github.io/home-plan-investigations/ (from `siteUrl` in `site/homes/index.json`).

## Layout

```
site/                       the published website (static files, no build step)
  index.html                page shell; its <head> title/link-preview block is written by `home_tools.py sync`
  styles.css
  catalog.json              furniture TYPES shared by every home: size, paintable parts, options, describe
  homes/
    index.json              the homes on the site: { siteUrl, default, homes: [{ id, name }] }
    <id>/                   one folder per home
      home.json             name, page title, share text, welcome line, facts about the source plan
      structure.json        rooms, walls, doors/windows, settings (ceiling height…), environment, start
      finishes.json         paints, surfaces (tiles/marble), materials, defaults, byUse presets, per-room overrides
      furniture.json        every item: type, room, position, facing, size, materials, options
      preview.jpg           1200×630 link-preview image
      index.html            generated link page (own preview card) that opens ../../?home=<id>
  src/                      the engine (ES modules)
  vendor/three/             three.js r187, vendored (MIT)
templates/home/             what `home_tools.py new` copies into a new home
tools/
  check_layout.py           validator for every home; the deploy runs it with --strict
  home_tools.py             new / walls / sketch / report / sync / list / remove / selftest
  plan_overlay.html         draws a home over its plan image to compare them (dev only, not published)
docs/NEW_HOME_FROM_PLAN.md  plan → home procedure
.claude/skills/floorplan-to-3d/   Claude Code skill: runs the procedure
.github/workflows/pages.yml publishes site/ on every push to main, after the checks
.plans/                     git-ignored scratch space for plan images (private, never commit)
```

## How the engine works

`site/src/`:

| Module | Does |
|---|---|
| `main.js` | Boot. Picks the home (`?home=<id>`, else `default`), loads it, builds the scene, applies `#…` links, Share, hot reload (localhost or `?live`), `window.home` debug API |
| `config.js` | Loads one home + the catalog and resolves it: finishes merge, `at` openings → wall + centre, furniture `against`/`facing` → world position and footprint. **Mirrors `tools/check_layout.py`; keep the maths in sync.** |
| `materials.js` | Procedural textures and the material library (marble, tiles, wood grain, fabric, granite) from `finishes.json` |
| `structure.js` | Floors, ceilings, walls with openings cut out, door leaves and swings, sliding doors, windows, parapets, skirting/dado, colliders |
| `furniture.js` | One builder per catalog type (`bed`, `sofa`, `diwan`, `counter`, `wc`…) made of rounded boxes and cylinders |
| `navigation.js` | Walk mode (click/tap = one smooth step toward the point, A* path finding round furniture, keyboard/joystick, collisions, auto doors), dollhouse (orbit), view fitting |
| `ui.js` | HUD: room name, mini-map, floor-plan sheet with room chips, help, toasts, the "problems" panel |

All geometry is procedural, so a home is entirely data: the same engine renders any home whose JSON is valid.

## The data model in one screen

- **Units are feet.** Plan coordinates: x grows to the right of the plan image, z grows down it. The origin is
  the outer top-left corner of the outer wall. Rects are `[x1, z1, x2, z2]`.
- **Rooms** are inner (clear) rectangles with `id`, `use`, `name`, `label`, optional `kind` (`balcony`,
  `outside`), `parapet` and `view`. Rooms that touch are open-plan; a gap between rooms is a wall.
- **Walls** are rectangles. They can be derived from the rooms (`home_tools.py walls`; those get
  `"auto": true`) or drawn by hand. A wall runs along its longer side.
- **Openings** (`door`, `sliding`, `window`, `opening`) sit in a wall: `"at": [x, z]` (any point on the wall's
  centre line; the engine finds the wall) or `"wall": id` + `"center"`.
- **Finish of a room** = `defaults`, then `byUse[room.use]` (falling back to `byUse[room.kind]`), then
  `rooms[room.id]`.
- **Furniture** `x`/`z` are **room-local**: the item's centre, from the room's inner top-left corner. `against`
  sets it flush to a wall, facing in. `facing` is `down|right|up|left` or degrees (0 = down).
- **Ids**: rooms `living`, `bedroom2`…; items `<room>.<thing>` (`living.sofa`); walls and openings are
  descriptive (`kitchen-bedroom1`, `main-door`). The app's floor plan shows item ids when "item names" is
  ticked; refer to things by id.

## What to do for common requests

**Restyle or rearrange an existing home** (config only; no code):
- colours, paints, tiles, materials, per-room finishes: that home's `finishes.json`;
- moving, adding, removing, resizing, rotating furniture: `furniture.json`;
- the building itself (walls, doors, windows, ceiling height, start position): `structure.json`, only when the
  building should change;
- a furniture *type*'s defaults for every home: `site/catalog.json`. Restyle a single item through its
  `materials`/`options` instead.

With one home on the site there is no ambiguity; with several, ask which home if it isn't clear.

**A new home from a 2D plan**: follow [docs/NEW_HOME_FROM_PLAN.md](docs/NEW_HOME_FROM_PLAN.md), all of it,
including the step where the owner confirms the layout before you furnish it.

**Change the engine** (`site/src/`): only when the config can't express it, e.g. a new furniture type or a new
tile pattern. For a new furniture type, add:
- a builder in `furniture.js`;
- a `catalog.json` entry with `size`, `parts`, `options` and `describe`;
- any placement rules in `tools/check_layout.py`, plus an extra extent in both `config.js` and the checker if
  parts stick out of its box.

Keep `config.js` and `check_layout.py` in step whenever placement or resolution rules change.

## Rules

1. **Units are feet**, coordinates as above. Furniture positions are room-local.
2. **Refer to things by id**, and keep ids in the existing forms.
3. **Prefer named finishes.** Add a new colour as a named entry in `finishes.json` rather than scattering hex
   values, unless it is a one-off.
4. **Validate after every config edit** and fix everything it reports (deploy runs `--strict`; a warning stops
   the site publishing):
   ```sh
   python3 tools/check_layout.py                    # every home (or --home <id>; --summary prints footprints)
   python3 tools/home_tools.py sync --check         # after editing home.json or homes/index.json: run `sync`
   ```
5. **Keep the JSON valid and the formatting style**: one room / wall / opening / furniture item per line.
6. **No build steps, package managers or CDNs.** Plain ES modules and the vendored three.js, served as static
   files. Tools are Python 3 standard library.
7. **Privacy: this repo is public.** No personal details: no names, addresses, flat or unit numbers, builder
   or project names, and no plan images or brochure scans (keep those in `.plans/`, which git ignores). Home
   ids and names describe the home, not the people.

## Previewing and testing

```sh
python3 -m http.server -d site 8000     # http://localhost:8000 (default home), …/?home=<id> for another
```

On localhost the page polls the open home's JSON every 1.5 s and rebuilds on change. Problems in the config
show in a panel in the corner and in `window.home.cfg().problems`.

Browser console / headless API (`window.home`):

| Call | Does |
|---|---|
| `home()` | id of the home being shown |
| `cfg()` | the resolved config (rooms, walls, openings, items with footprints, problems) |
| `room('kitchen')` | jump to a room's viewpoint |
| `goTo(x, z, yaw, pitch)` | stand somewhere (plan feet, degrees) |
| `walkTo(x, z)` | walk there along a path (check `nav.pose()` afterwards) |
| `dollhouse()`, `walk()` | switch modes |
| `stats()` | draw calls, triangles |

Claude Code: use the gstack browser for screenshots: `export GSTACK_DISABLE_GPU=off;
B="$HOME/.claude/skills/gstack/browse/dist/browse"`, then `$B goto <url>`, `$B press Escape` (closes the welcome
card), `$B js "…"`, `$B screenshot --viewport /tmp/x.png`, `$B device "iPhone 14"` for a phone. If synthetic mouse
input through CDP is refused, dispatch `PointerEvent`s in the page instead. After changing JS modules,
`$B stop` clears the module cache.

Syntax-check the JS without a build step: `~/.bun/bin/bun build site/src/main.js --external three --external
'three/addons/*' --outdir /tmp/home-build-check` (if bun is available).

Share-link formats: `#at=x,z,yaw[,pitch]&room=id`, `#room=id`, `#view=dollhouse[&cam=x,y,z,tx,ty,tz]`. Links to
a non-default home use `…/homes/<id>/#…`, which opens `…/?home=<id>#…`.

## Deploying

Pushing to `main` runs `.github/workflows/pages.yml`, which:
- runs `check_layout.py --strict` on every home, `home_tools.py sync --check` and `home_tools.py selftest`;
- publishes `site/`.

Work on a branch while a home is half-done, then merge. After a deploy, open the live URL and check that the
home loads.

## Gotchas

- `site/index.html`'s `<head>` block between the `home-meta` markers and every `site/homes/<id>/index.html`
  are generated. Edit `home.json` or `homes/index.json`, then run `home_tools.py sync`.
- `home_tools.py walls --write` replaces only walls marked `"auto": true`. Hand-made walls are kept, so
  remove a stale hand-made wall yourself.
- An opening's `at` must lie within 0.4 ft of a wall that is long enough for the whole opening. At a junction
  of walls, nudge it along the wall.
- Doors swing into `opensInto`, which must be one of the two rooms either side of the door. The checker sweeps
  the leaf and reports furniture in the way.
- Dining chairs stick out of the table's box; the checker and `config.js` both know (`extra_extent` /
  `extraExtent`).
- Keys that start with `_` (`_about`, `_examples`, and any inside `finishes.byUse` and `finishes.rooms`) are
  documentation. The engine and the checker ignore them.
