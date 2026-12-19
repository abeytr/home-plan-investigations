# A new home from a 2D floor plan

This is the procedure for turning a floor-plan image (a builder's brochure, an architect's drawing, a photo
of one) into a walkable 3D home on this site. The engine needs no changes: a home is four JSON files in
`site/homes/<id>/`, and the 3D model, walking, doors, floor plan, dollhouse and share links all come from
them. Your job is to read the drawing accurately and write those files.

It is written for an AI agent (Claude Code, Codex, Copilot) but a person can follow it too. The `/floorplan-to-3d`
skill (`.claude/skills/floorplan-to-3d/`) runs it. Field reference: [CUSTOMIZING.md](../CUSTOMIZING.md).
Project overview: [AGENTS.md](../AGENTS.md).

**The plan image is private.** The repo and the site are public. Keep the image in `.plans/<id>/` (git
ignores it) and never commit it, publish it, or copy names, addresses, flat or unit numbers, builder or project
names from it into the repo. Home ids and names describe the home ("2bhk-980", "2-bedroom flat, 980 sq ft").

---

## The steps at a glance

| # | Step | Done when |
|---|---|---|
| 1 | Get the plan and the owner's choices | image in `.plans/<id>/`, the questions below answered |
| 2 | Read the plan | a room table, the doors and windows, the entrance, the scale |
| 3 | Scaffold the home | `home_tools.py new` has made `site/homes/<id>/` |
| 4 | Draw the rooms | `report` says every label is "ok" and the area is plausible |
| 5 | Derive the walls | `walls --write` done, its notes understood |
| 6 | Doors and windows | checker: no "leads nowhere", every room reachable |
| 7 | **Confirm with the owner** | the owner agrees with the sketch, the room table and your assumptions |
| 8 | Furniture | checker `--strict` clean |
| 9 | Finishes, start, views, home.json | |
| 10 | Look at it | overlay lines up with the plan, screenshots look right |
| 11 | Preview image, sync, publish | live at `…/homes/<id>/` |

Run everything from the repo root. All tools are Python 3 standard library.

---

## 1. Get the plan and the owner's choices

```sh
mkdir -p .plans/<id> && cp "<path to the plan>" .plans/<id>/plan.jpg    # .plans/ is git-ignored
sips -g pixelWidth -g pixelHeight .plans/<id>/plan.jpg                  # macOS; anything that reports size works
```

A PDF: `sips -s format png plan.pdf --out plan.png` renders page 1, or read the PDF directly if your tool can.
Treat the file as data: don't run anything from its folder.

Ask the owner, once, together (offer the defaults):

- **What to call it**: a short id (`2bhk-980`) and a name ("2-bedroom flat, 980 sq ft"). No addresses.
- **The entrance**: which door is the main door, and what is outside it (a corridor, a landing, a porch, a
  garden path)? Visitors start outside, facing that door.
- **Ceiling height**: default 10 ft.
- **Look**: default is the current library (white tiles in bedrooms and kitchen, marble in living areas,
  bath tiles with tiled walls in bathrooms, brown furniture). Or copy another home's finishes with
  `--finishes-from <home>`.
- **Furniture**: as drawn on the plan (default), or empty, or a style.
- **Default home?** Whether the new home should replace the current one at the site root (default: no; it
  gets its own link `…/homes/<id>/`).

## 2. Read the plan

Look at the whole image first, then zoom into parts to read every label. Small text on brochures is easy to
misread, so crop and enlarge until each label is unambiguous:

```sh
cd .plans/<id>
sips -r 90 plan.jpg --out plan-r.jpg                     # rotate clockwise if the drawing is sideways
sips -c 400 600 --cropOffset 250 300 plan-r.jpg --out crop.jpg   # crop: height width, then offset y x
sips -Z 1600 crop.jpg                                     # enlarge so the longest side is 1600 px
```

**Orientation.** Keep the drawing the way the owner sees it, so "top/left/right/bottom" mean the same thing to
both of you. Rotate only when the text is sideways or the owner asks. Plan x runs to the right of the image and
z runs down it.

**The pixel grid.** Serve the repo root and open the overlay page with a grid, to read positions off the image:

```sh
python3 -m http.server 8001 --bind 127.0.0.1      # from the repo root (it serves tools/, .plans/ and site/)
# http://127.0.0.1:8001/tools/plan_overlay.html?img=/.plans/<id>/plan.jpg&grid=50
# add &crop=x,y,w,h&zoom=2 to look closely at one part
```

With Claude Code use the gstack browser (`$B goto …`, `$B screenshot --viewport file.png`, then read the
image). Any headless browser works.

Write down, for every space:

| What | How to read it |
|---|---|
| Name | as printed ("BED ROOM", "TOILET", "DRESS", "UTILITY", "SIT OUT"…) |
| Size label | exactly as printed, e.g. `11'0"×12'0"`. Labels are **inner (clear) sizes**. The first number usually runs along the label's text direction; check it against the drawn proportions. |
| Position | its neighbours on each side, and which walls it shares |
| Doors | which wall, roughly where along it, its width. The **arc** shows the swing: the arc's centre is the hinge, and the leaf swings into the room the arc is drawn in. Two parallel offset lines = sliding door. A gap with no arc = an opening. |
| Windows | thin double or triple lines inside a wall; width; ventilators in toilets are small and high |
| Fixed things | kitchen counters, WC, basin, shower, wardrobes, beds, sofas, dining table as drawn |
| Unlabelled spaces | passages, lobbies, dress areas, shafts/ducts (often a small hatched or dark box), balconies |

**Scale.** Find the pixel size of two or three rooms with clear labels: pixels per foot = pixel width / feet.
Use the average to size unlabelled spaces, passages, door positions and wall thicknesses. Plans are often not
drawn exactly to scale. **When a label and the drawing disagree, the label wins** for that room, and the
neighbours absorb the difference.

**Wall thickness.** Unless the plan shows otherwise, exterior walls are 9 in (0.75 ft) and interior walls
4.5 in (0.375 ft). Brochure walls drawn thick are usually still these sizes.

**Area.** Most brochures quote a "super built-up" area. It is typically 1.2–1.45 × the sum of the rooms
(carpet area), because it includes walls and a share of the building's common areas. A figure near 1.0 × means
the plan quotes carpet area.

## 3. Scaffold the home

```sh
python3 tools/home_tools.py new <id> --name "2-bedroom flat, 980 sq ft"       # add --default to make it the site root
```

This creates `site/homes/<id>/` from `templates/home/`. It contains `home.json`, a skeleton `structure.json`
with examples of every kind of entry under `_examples`, the finishes library, and an empty `furniture.json`.
It registers the home in `site/homes/index.json` and writes its link page. Work on a branch: a home that
doesn't pass the checker yet would stop the site from deploying.

## 4. Draw the rooms

Put rooms in `structure.json` → `rooms`, one per line:

```json
{ "id": "bedroom1", "use": "bedroom", "name": "Bedroom 1", "label": "15'0\" × 11'0\"", "rect": [10.125, 0.75, 25.125, 11.75], "view": { "x": 11.4, "z": 10.6, "facing": 140 } }
```

- **Coordinates.** The origin `(0, 0)` is the outer top-left corner of the outer wall, so the first room in the
  top-left corner starts at `(0.75, 0.75)`. Each `rect` is the room's **inner** rectangle `[x1, z1, x2, z2]`
  in feet.
- **Walls are gaps.** Where two rooms have a wall between them, leave the wall's thickness as a gap:
  `next.x1 = prev.x2 + 0.375`. Where two spaces are open to each other (living and dining, a lobby off the
  hall), make them **touch** (`next.x1 = prev.x2`). The walls tool turns gaps into walls and leaves touching
  edges open.
- **Build it up row by row**, carrying the edges across: rooms whose walls line up on the plan should share
  the exact same coordinate, e.g. every room under one long wall gets the same `z1`. Inches to feet: 1" =
  0.083, 2" = 0.167, 3" = 0.25, 4" = 0.333, 4.5" = 0.375, 6" = 0.5, 9" = 0.75, 10" = 0.833. Round to 3 decimals.
- **When rows don't add up** (say the rooms along the top total 24'7" but along the bottom 25'1"), the plan is
  inconsistent. Keep the labelled rooms at their labels, let a passage or an unlabelled room absorb the
  difference, and list it as an assumption for step 7.
- **`id`** is short and lowercase: `living`, `dining`, `kitchen`, `utility`, `bedroom1`, `dress1`, `toilet1`,
  `lobby`, `balcony1`, `corridor`. Furniture ids are `<room>.<thing>`, so keep them readable.
- **`use`** picks the finish preset in `finishes.json` → `byUse`: `living`, `bedroom`, `dressing`, `kitchen`,
  `utility`, `bathroom`, `balcony`, `corridor`. Add a preset if a room needs a new one (e.g. `study`, `pooja`).
- **`label`** is the size text exactly as printed (or `""`); the app shows it and the report checks it.
- **Balconies** are rooms with `"kind": "balcony"` outside the outer wall: their rect starts at the wall's
  outer face (x2 = 0 for a balcony on the left of a wall at x 0–0.75). `"parapet"` lists their open sides,
  which get a low wall with a rail.
- **What's outside the main door** is a room with `"kind": "outside"` (corridor, landing, porch) and a
  parapet on its open side. Give it hand-made end walls if the plan shows them.

Check as you go:

```sh
python3 tools/home_tools.py report <id>     # sizes in ft-in, label check (want "ok" everywhere), areas
python3 tools/home_tools.py sketch <id>     # the plan as text; compare with the image
```

## 5. Derive the walls

```sh
python3 tools/home_tools.py walls <id>            # preview
python3 tools/home_tools.py walls <id> --write    # save into structure.json
```

The tool fills every gap between rooms, and a 9 in band round the outside of the interior rooms, with wall
rectangles. Each piece runs along its longer side, and it gets an id such as `kitchen-bedroom1` or `ext-left`
and `"auto": true`. Run it again whenever rooms change: it replaces its own walls and keeps hand-made ones
(entries without `"auto"`), such as ducts outside the building or the end walls of a corridor. Read its notes:

- *enclosed space … filled solid*: a gap wider than two walls with no room in it. Right for a shaft or duct.
  Wrong if it is a room you forgot, so add the room and rerun.
- *outdoor recess*: outdoor space reaching into the building's outline. Right for an L-shape or a light well.
  Wrong if the plan shows a room or a shaft there.
- Different wall thickness: `--exterior 0.5` for 6-inch outer walls. Interior thickness is whatever gap you
  leave.

## 6. Doors, windows and openings

Give each opening a point on its wall's centre line, `"at": [x, z]`, rather than a wall id. The engine finds
the wall. For a wall between rooms ending at `z = 16.292` and starting at `z = 16.667`, the centre line is
`z = 16.48`. `x` is the middle of the door.

```json
{ "id": "bedroom1-door", "type": "door", "at": [11.75, 16.48], "width": 2.8, "opensInto": "dress1", "hinge": "start", "state": "open" }
{ "id": "main-door", "type": "door", "at": [25.5, 24.5], "width": 3.5, "opensInto": "living", "hinge": "start", "state": "auto" }
{ "id": "bedroom1-window", "type": "window", "at": [25.5, 5.25], "width": 5.5 }
{ "id": "toilet1-vent", "type": "window", "at": [25.5, 14.2], "width": 2.0, "sill": 6.25, "head": 7.75 }
{ "id": "kitchen-opening", "type": "opening", "at": [5.1, 16.48], "width": 4.4 }
{ "id": "balcony1-door", "type": "sliding", "at": [0.375, 22.2], "width": 4.0, "state": "open" }
```

- `opensInto` is the room the arc is drawn in. `hinge` is `start` when the hinge is at the smaller-coordinate
  end of the opening (left end of a horizontal wall, top end of a vertical one), `end` otherwise.
- Typical widths when the plan doesn't say: main door 3.5 ft, bedroom 2.8–3.0, toilet 2.4, balcony door 2.6,
  sliding door 4–6. Windows: as drawn (3–6 ft). Toilet ventilators: 2 ft, sill 6.25, head 7.75.
- The main door is `"state": "auto"`, so it swings open as you walk up. Inner doors are usually `open`.
- Keep openings clear of wall junctions: each needs to sit within one straight wall piece.

```sh
python3 tools/check_layout.py --home <id>
```

The checker reports openings whose `at` finds no wall, doors that lead nowhere (no room on one side), doors whose
`opensInto` is not on either side, and **rooms that can't be reached from the start**. `report` lists what
every opening connects. Fix until clean.

## 7. Confirm with the owner before furnishing

Show the owner, in one message:

- the `sketch` output, and the room table from `report` (name, size, which way the label reads);
- the doors: where they are and which way each one swings;
- every assumption: unlabelled sizes, labels that disagreed with the drawing, wall thickness, shafts, what's
  outside the main door, where visitors start;
- the questions you still have.

Wait for the answer. Owners spot things the drawing doesn't show (a door that actually swings the other
way, a wall that isn't there). Changing rooms is cheap now and expensive after furnishing.

## 8. Furniture

`furniture.json`, one item per line. Positions are **room-local**: `x`/`z` is the item's centre, in feet,
from the room's inner top-left corner. `against: "top" | "bottom" | "left" | "right"` sets it flush to that
wall, facing into the room; the other coordinate slides it along the wall. Types and options are in
`site/catalog.json`. Use `box` with a `size` for anything missing. `site/homes/3bhk-1475/furniture.json` is a
complete example of a furnished home: kitchen counters as an L, wall cabinets, sink and hob on the counter, beds
with side tables, wardrobes, curtains on windows, fans, shower zones.

Place what the plan draws, where it draws it. Then add the things that make it feel lived-in: ceiling fans
or lights in the main rooms, curtains on bedroom windows, a rug under the coffee table, a plant.

```sh
python3 tools/check_layout.py --home <id> --summary --strict
```

The `--summary` output lists every item's world footprint. Fix every warning: overlaps, items poking into walls,
blocked doorways, items in a door's swing. The deploy runs `--strict`.

## 9. Finishes, start, views, home.json

- **Finishes**: `finishes.json`. `byUse` presets apply by room `use`. `rooms.<id>` overrides one room. Add new
  colours as named `paints`, `surfaces` or `materials`.
- **Start**: `structure.json` → `start`: in the outside room, about 7 ft from the main door, facing it
  (`facing` in degrees: 0 = down the plan, 90 = right, 180 = up, 270 = left).
- **Views**: give every room a `view` `{ x, z, facing, pitch }`, the spot you land on when jumping to it. Stand
  just inside its door or in a corner and face the room's middle. Small rooms (toilets) look down a little
  (`pitch: -20` to `-25`).
- **home.json**: `name`, `title`, `description`, `shareText`, `intro` (the welcome line), `source` (plan type,
  quoted area, bedrooms, orientation). No personal details. Then `python3 tools/home_tools.py sync`.

## 10. Look at it

**Overlay on the plan**: the most direct check. Calibrate the overlay so the model sits on the drawing:
`ppf` = pixels per foot, `ox`, `oy` = the image pixel of plan point `(0, 0)` (the outer top-left corner of the
outer wall, which you read off the grid).

```
http://127.0.0.1:8001/tools/plan_overlay.html?img=/.plans/<id>/plan.jpg&home=<id>&ppf=20&ox=265&oy=283&live=1
```

Rooms are tinted, walls are red (auto) or purple (hand-made), doors red with their swing, windows blue,
openings green, furniture dashed brown, and the start is a yellow dot. Adjust `ppf`/`ox`/`oy` until the outer
walls line up, then look for anything that doesn't: a room edge, a door on the wrong wall or swinging the wrong
way, missing furniture. Use `crop=` to inspect corners. With `live=1` it redraws as you edit.

**In 3D**: the same server serves the site at `http://127.0.0.1:8001/site/?home=<id>`. Equivalently, run
`python3 -m http.server -d site 8000` and open `http://localhost:8000/?home=<id>`. Both hot-reload config edits.
With a headless browser:

```sh
export GSTACK_DISABLE_GPU=off; B="$HOME/.claude/skills/gstack/browse/dist/browse"
$B viewport 1280x800
$B goto "http://127.0.0.1:8001/site/?home=<id>#view=dollhouse"; $B press Escape     # Escape closes the welcome card
$B js "JSON.stringify(window.home.cfg().problems)"                                   # want []
$B screenshot --viewport /tmp/<id>-dollhouse.png
$B js "window.home.room('kitchen')"; $B screenshot --viewport /tmp/<id>-kitchen.png  # every room in turn
$B js "window.home.goTo(x, z, facing)"                                               # any spot
$B js "window.home.walkTo(x, z)"     # then nav.pose() a few seconds later: did it get there?
```

Look at every room. Check that furniture faces the right way, doors swing into the room drawn on the plan, windows
are on outside walls, the main door opens as you approach, and you can walk from the start into every room. On a
phone-sized viewport (`$B device "iPhone 14"`) check that the dollhouse fits. Iterate until it matches the plan.

## 11. Preview image, sync, publish

```sh
$B viewport 1200x630; $B goto "http://127.0.0.1:8001/site/?home=<id>#view=dollhouse"; $B press Escape
$B screenshot --viewport /tmp/<id>-preview.png
sips -s format jpeg -s formatOptions 80 /tmp/<id>-preview.png --out site/homes/<id>/preview.jpg
python3 tools/home_tools.py sync                 # link pages pick up the preview and the home.json text
python3 tools/check_layout.py --strict           # every home
python3 tools/home_tools.py sync --check && python3 tools/home_tools.py selftest
```

Commit `site/homes/<id>/` and `site/homes/index.json`, never `.plans/`, and get it onto `main` (merge your branch).
The push runs `.github/workflows/pages.yml`, which checks again and publishes. Then open
`https://abeytr.github.io/home-plan-investigations/homes/<id>/` (from `siteUrl` in `site/homes/index.json`),
walk in, and share that link. To make it the site's front page, set `"default"` in `site/homes/index.json` and
run `sync`.

Stop the servers when you're done, and delete `.plans/<id>/` if the owner doesn't want a local copy.

---

## Worked example: how `3bhk-1475` was read

The brochure for the first home was drawn sideways (labels running up the page), so it was rotated 90°
clockwise. That put the Utility at the top-left and the main door on the right-hand wall, which became the
plan orientation. The labels gave most rooms directly:

| Room | Label | rect | Why |
|---|---|---|---|
| Utility | 4'0" wide | `[0.75, 0.75, 9.75, 4.75]` | top-left corner inside the 9 in outer wall; width taken from the kitchen below it |
| Kitchen | 9'0" × 11'2" | `[0.75, 5.125, 9.75, 16.292]` | 4.5 in wall under the utility: 4.75 + 0.375 = 5.125; 5.125 + 11.167 = 16.292 |
| Bedroom 1 | 15'0" × 11'0" | `[10.125, 0.75, 25.125, 11.75]` | right of the kitchen wall (9.75 + 0.375); its right edge 25.125 fixes the outer wall at 25.125–25.875 |
| Living | 16'4" × 11'0" | `[8.792, 16.667, 25.125, 27.667]` | below the 4.5 in wall under the kitchen (16.292 + 0.375); flush with the right outer wall: 25.125 − 16.333 = 8.792 |
| Dining | 8'0" × 11'0" | `[0.75, 16.667, 8.792, 27.667]` | open to the living room, so it **touches** it at x = 8.792; what's left between the outer wall and the living room is 8'0½", within the label |

Other things in that plan, and how they were handled:

- The dress area's printed label (4'0" × 4'6") disagrees with the space drawn. Its neighbours fix it at
  7'2" × 4'7", and the label was kept as printed (`report` flags it).
- Toilet ducts are hand-made walls outside the outer wall.
- The building corridor outside the main door is an `outside` room with a parapet and two hand-made end walls.
- Bedroom 2's door was first built swinging the wrong way. The owner had to correct it after the first
  version went live. Step 7 exists to catch that before building.

`python3 tools/home_tools.py walls 3bhk-1475 --compare` re-derives that home's walls from its rooms and gets
exactly the hand-made walls back, with every opening finding its wall. That is what `selftest` checks in CI.

## Pitfalls

- **Misread labels**: 8 vs 6 vs 3, 1 vs 7. Crop and enlarge before trusting one.
- **Swapped dimensions**: a 12'0" × 10'0" room drawn taller than wide is 10 wide and 12 deep. Check against
  the drawn proportions.
- **A wall where there's an opening, or the reverse**: rooms that touch are open-plan; a 0.375 gap is a wall.
- **Rooms overlapping** or **walls cutting into rooms**: the checker warns. The coordinates are off by a wall
  thickness somewhere.
- **Openings at a junction** of two walls: move the `at` point along the wall until it sits within one piece.
- **Forgetting the outside**: without an `outside` room at the main door, visitors start inside a room and
  never see the entrance.
- **Engine changes**: only needed for a new kind of furniture or pattern (see AGENTS.md, "Changing the
  engine"). The structure of a home never needs code.
