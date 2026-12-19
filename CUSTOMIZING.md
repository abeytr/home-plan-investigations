# Customizing a home

Each home on the site is a folder, `site/homes/<id>/`, of JSON files. Edit them, reload the page, and the home
rebuilds. Normal restyling or rearranging needs no build step and no code changes. The first home is
`3bhk-1475`; the list of homes is `site/homes/index.json`.

| File | What it controls |
|---|---|
| `site/homes/<id>/structure.json` | The building: rooms, walls, doors, windows, ceiling height, where you start |
| `site/homes/<id>/finishes.json` | The look: wall paints, floor and wall tiles, furniture materials (colours), finishes by room use and per room |
| `site/homes/<id>/furniture.json` | What is in each room, where it sits and which way it faces |
| `site/homes/<id>/home.json` | The home's name, page title, share text and welcome line |
| `site/catalog.json` | The furniture *types* the 3D builder knows, shared by every home: default sizes, paintable parts, options |
| `site/homes/index.json` | Which homes the site has, and which one is the default at the site root |

After any edit, run the checker. It catches typos, bad references, overlapping furniture, blocked doorways,
walls cutting into rooms and rooms you can't walk to:

```sh
python3 tools/check_layout.py                    # validate every home
python3 tools/check_layout.py --home 3bhk-1475   # just one
python3 tools/check_layout.py --summary          # also print where every item ends up
python3 tools/check_layout.py --strict           # treat warnings as failures (this is what the deploy runs)
python3 tools/home_tools.py report 3bhk-1475     # room sizes in ft-in, areas, what every door connects
```

To add a whole new home from a 2D floor plan, follow [docs/NEW_HOME_FROM_PLAN.md](docs/NEW_HOME_FROM_PLAN.md).

## Preview locally

```sh
python3 -m http.server -d site 8000
# open http://localhost:8000 (the default home) or http://localhost:8000/?home=<id>
```

On `localhost` the page polls the home's files every 1.5 s and rebuilds itself when they change ("hot reload"),
so you can keep the page open while you edit. On any other host, add `?live` to the URL to turn this on.
If something in the config is wrong, a small "problems" panel appears in the corner and lists it.

Open the floor plan (click the mini-map, or press `M`) and tick **item names** to see the `id` of every piece
of furniture. That's the name to use when asking an AI to "move `living.diwan` to the other wall".

---

## Units and coordinates

- **Units are feet.** 1 unit in the scene = 1 ft. `10` = 10 ft, `0.5` = 6 inches.
- **Plan coordinates** (`structure.json`): origin `(0, 0)` is the outer top-left corner of the home's outer
  wall, as the plan is drawn. **x** grows to the right, **z** grows down. This matches the in-app floor plan,
  which is drawn with the same orientation. In `3bhk-1475` the origin is at the Utility, x runs toward the
  corridor and main door, and z runs toward Bedrooms 2 and 3.
- **Rectangles** are always `[x1, z1, x2, z2]` (top-left corner, bottom-right corner).
- **Wall sides** use the same orientation, both in `against` and in `accentWalls`: `top` (smaller z),
  `bottom` (larger z), `left` (smaller x), `right` (larger x). In `3bhk-1475`:
  - `top`: the side toward Utility and Bedroom 1
  - `bottom`: the side toward Bedrooms 2 and 3
  - `left`: the side toward the balconies
  - `right`: the side toward the corridor and main door

### Room ids in `3bhk-1475`

| id | Room | id | Room |
|---|---|---|---|
| `living` | Living | `bedroom2` | Bedroom 2 |
| `dining` | Dining | `bedroom3` | Bedroom 3 |
| `kitchen` | Kitchen | `dress3` | Bedroom 3 dress area |
| `utility` | Utility | `toilet3` | Bedroom 3 toilet |
| `bedroom1` | Bedroom 1 | `toilet2` | Common toilet |
| `dress1` | Bedroom 1 dress area | `lobby` | Lobby (passage to bedrooms 2/3) |
| `toilet1` | Bedroom 1 toilet | `balcony1` | Balcony off the dining room |
| `corridor` | Building corridor outside the main door | `balcony2` | Balcony off Bedroom 2 |

---

## finishes.json: colours, tiles, materials

There are three kinds of named finish:

| Kind | Used for | Example |
|---|---|---|
| `paints` | Wall paint and ceilings. Just a colour. | `"sage": "#a9b59a"` |
| `surfaces` | Floors and wall tiles. A procedurally drawn tile pattern. | `"marble-white": { "pattern": "marble", ... }` |
| `materials` | Furniture, doors, window frames, fittings | `"wood-dark": { "color": "#4b2e1e", "texture": "wood", "roughness": 0.55 }` |

**Anywhere a paint, surface or material name is expected, you can also put a raw hex colour** such as
`"#7a4f31"` (a hex floor is a plain, untextured colour).

### Surfaces (floors and wall tiles)

```json
"marble-white": { "pattern": "marble", "base": "#f5f3ef", "vein": "#a7a199", "grout": "#dedad3", "tileSize": [2, 2], "roughness": 0.18 }
"tile-white":   { "pattern": "tile",   "base": "#f7f7f4", "grout": "#dad9d4", "tileSize": [2, 2], "roughness": 0.22 }
```

- `pattern`: `marble` (veined stone), `tile` (plain tiles with grout lines), or `plain` (no grout lines).
- `tileSize`: `[width, length]` of one tile in feet. `[2, 2]` is 2×2 ft, `[1, 1.5]` is 1×1.5 ft.
- `roughness`: 0 is mirror-polished, 1 is fully matte.

### Materials (furniture, doors, fittings)

```json
"wood-dark":  { "color": "#4b2e1e", "texture": "wood", "roughness": 0.55 }
"fabric-sofa":{ "color": "#6f4a33", "texture": "fabric", "roughness": 0.95 }
"glass":      { "color": "#d7ebf2", "opacity": 0.18, "roughness": 0.05 }
"lamp-shade": { "color": "#f3e3c6", "emissive": "#ffdca6", "emissiveIntensity": 0.55 }
```

Fields: `color`, optional `texture` (`wood`, `fabric`, `granite`), `roughness`, `metalness`, `opacity`
(below 1 makes it see-through), `emissive` and `emissiveIntensity` (for things that glow).

The furniture uses a **brown theme**: `wood-dark`, `wood-medium`, `wood-light`, `fabric-sofa`,
`fabric-armchair`, `leather-brown` and others. Change one of these and every item that uses it changes.

### Defaults, presets by room use, and per-room finishes

A room's finish is built in three layers:

1. `defaults` applies to every room.
2. `byUse.<use>` is a preset for every room with that `"use"` in `structure.json`: `living`, `bedroom`,
   `dressing`, `kitchen`, `utility`, `bathroom`, `balcony`, `corridor`, or any new name you add. A room
   without a `use` falls back to the preset named after its `kind` (`balcony`, `outside`), if there is one.
3. `rooms.<id>` overrides it for one room.

```json
"defaults": {
  "floor": "tile-white", "walls": "warm-white", "ceiling": "ceiling-white",
  "exterior": "exterior", "wallTop": "wall-cap", "threshold": "marble-white",
  "skirting": { "material": "skirting", "height": 0.33 },
  "dado": null,
  "doorLeaf": "wood-door", "doorTrim": "wood-trim", "windowFrame": "window-frame", "parapetRail": "rail-metal",
  "ceilingLights": true
},
"byUse": {
  "living":   { "floor": "marble-white" },
  "kitchen":  { "floor": "tile-white", "dado": { "surface": "tile-wall-white", "from": 2.85, "to": 5.0 } },
  "bathroom": { "floor": "tile-bath", "dado": { "surface": "tile-wall-white", "from": 0, "to": 7.0 }, "skirting": null }
},
"rooms": {
  "bedroom2": { "walls": "sage" }
}
```

So "all bathrooms" is one edit to `byUse.bathroom`, and "just this bathroom" is an entry in `rooms`.

| Key | Meaning |
|---|---|
| `floor` | Surface for the floor |
| `walls` | Paint for the room's walls (the room-facing side of every wall around it) |
| `accentWalls` | Paint one wall differently, e.g. `{ "top": "terracotta" }`. Sides are `top`, `bottom`, `left`, `right`. |
| `ceiling` | Paint for the ceiling |
| `dado` | Wall tiles from height `from` to `to` (ft). Kitchen backsplash, bathroom walls. `null` for none. |
| `skirting` | `{ "material", "height" }` strip at the bottom of the walls, or `null` for none |
| `ceilingLights` | `false` hides the ceiling light disc |
| `exterior` (defaults only) | Paint for the outside faces of the building |
| `threshold` (defaults only) | Surface used on the floor inside door openings |

Current floor choices (the `byUse` presets): **marble** in living, dining and lobby (`living`); **white
tiles** in bedrooms, dress areas and kitchen; **small white bath tiles** in the toilets, with white wall tiles
up to 7 ft (`bathroom`); **matte tiles** in the utility and balconies.

---

## furniture.json: what goes where

```json
{ "id": "bedroom1.bed", "type": "bed", "room": "bedroom1", "x": 7.45, "against": "top" }
```

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Unique name. Convention: `<room>.<thing>`, e.g. `living.sofa`, `kitchen.counter.back`. |
| `type` | yes | A type from `catalog.json` (`bed`, `sofa`, `wardrobe`, …) |
| `room` | yes | Room id. Coordinates below are relative to this room. |
| `x`, `z` | no | Position of the item's **centre**, in feet, measured from the room's inner **top-left** corner. `x` runs right, `z` runs down. Default: centre of the room. |
| `against` | no | `top`, `bottom`, `left` or `right`. Pushes the item's back flat against that wall and turns it to face into the room. The coordinate across that wall is then ignored; use the other one to slide the item along the wall (`x` for `top`/`bottom`, `z` for `left`/`right`). |
| `facing` | no | Which way the item's **front** points: `down`, `right`, `up`, `left`, or degrees (0 = down, 90 = right, 180 = up, 270 = left; any angle works). Overrides the direction implied by `against`. |
| `size` | no | `[width, depth, height]` in feet. Width is left-to-right as you face the front, depth is front-to-back. Default: the type's size. |
| `elevation` | no | Height of the item's bottom above the floor (ft). Wall cabinets default to 4.9 ft. Ceiling items hang from the ceiling. |
| `materials` | no | Recolour individual parts: `{ "frame": "wood-light", "mattress": "#ffffff" }`. Part names are listed per type in `catalog.json`. |
| `options` | no | Type-specific settings, e.g. `{ "chairs": 4 }` for a dining table. Listed per type in `catalog.json` (`options` and `describe`). |
| `hidden` | no | `true` removes the item without deleting its entry |

Room size helps when placing things: a room's inner width is `x2 - x1` and its depth is `z2 - z1` from
its `rect` in `structure.json`. Bedroom 1 is `[10.125, 0.75, 25.125, 11.75]`, so 15 ft wide and 11 ft deep. In
it, `"x": 7.5` is the middle and `"z": 10.5` is half a foot from the bottom wall.

### Furniture types (catalog.json)

`bed`, `sideTable`, `wardrobe`, `dressingTable`, `stool`, `sofa`, `armchair`, `diwan`, `coffeeTable`, `rug`, `tvUnit`,
`desk`, `officeChair`, `diningTable`, `diningChair`, `counter`, `wallCabinet`, `sink`, `hob`, `fridge`,
`washingMachine`, `wc`, `washbasin`, `shower`, `ceilingFan`, `pendantLight`, `plant`, `curtains`, `box`.

Each type in `catalog.json` lists its default `size`, its paintable `parts` and their default materials, its
`options`, and a `describe` sentence. `box` is a plain block, useful as a stand-in for anything not in the
catalog (a shoe rack, a piano). Give it a `size` and a colour.

Restyle one item through its `materials` and `options` in `furniture.json`. Change a type's defaults in
`catalog.json` only when every item of that type should change.

---

## structure.json: the building

Change this only if the building itself is wrong. Moving furniture or repainting doesn't need it.

- `settings`: `ceilingHeight` (10 ft), `eyeHeight` (5.25 ft), `doorHeight` (7), `windowSill` (3),
  `windowHead` (7), `parapetHeight`, `walkSpeed` (ft per second), `bodyRadius` (how close you can get to walls),
  `autoDoorDistance` (how near you must be for an `auto` door to swing open), `stepLength` (how far one
  click or tap on the floor moves you, default 4 ft).
- `environment`: sun direction and strength, sky colours, ground colour.
- `start`: where visitors appear: `{ "x", "z", "facing" }` in plan coordinates. They start in the corridor,
  facing the main door.
- `rooms`: `{ "id", "use", "name", "label", "rect", "view" }`. `rect` is the room's **inner** rectangle. Rooms
  that touch are open to each other; a gap between two rooms is the wall between them. `use` picks the
  finish preset (`byUse`). `label` is the size text shown on screen. `view` is where
  you land when you jump to that room: `{ "x", "z", "facing", "pitch" }`, where `pitch` is degrees up (+) or
  down (−). `kind` is `interior` (default), `balcony` or `outside`. `parapet` lists which sides get a
  low wall with a rail. `short` is an optional shorter name for the floor plan.
- `walls`: `{ "id", "rect" }`. Exterior walls are 0.75 ft (9 in) thick, interior walls 0.375 ft (4.5 in).
  `python3 tools/home_tools.py walls <id> --write` derives them from the rooms. Those walls are marked
  `"auto": true` and get replaced the next time it runs. Walls without `"auto"` are hand-made and always kept.
- `openings`: doors and windows cut into a wall. Give either a point on the wall, `"at": [x, z]`, or the
  wall's id and a centre:

```json
{ "id": "bedroom1-door", "type": "door", "at": [11.75, 16.48], "width": 2.8, "opensInto": "dress1", "hinge": "start", "state": "open" }
{ "id": "bedroom1-window", "type": "window", "wall": "ext-right", "center": 5.25, "width": 5.5 }
```

| Field | Meaning |
|---|---|
| `type` | `door` (hinged leaf), `sliding` (glass sliding door), `window`, or `opening` (an empty gap) |
| `at` | A point on the wall's centre line, `[x, z]`: the opening's middle. The engine uses the nearest wall (within 0.4 ft) long enough to hold it. |
| `wall`, `center` | Instead of `at`: the wall's id, and the position along it in plan coordinates (x for horizontal walls, z for vertical walls) |
| `width` | Width of the opening in feet |
| `sill`, `head` | Bottom and top height (ft). Windows default to 3 and 7, doors to 0 and 7. |
| `opensInto` | Room the door leaf swings into |
| `hinge` | `start` or `end`: which side of the opening the hinge is on (smaller or larger coordinate) |
| `state` | `open`, `closed`, or `auto` (swings open as you approach). `sliding` doors use `open` or `closed`. |

---

## Recipes

Edits for common requests. Run `python3 tools/check_layout.py` after each one.

**Repaint the living room sage, with a terracotta accent wall behind the sofa**
`finishes.json` → `"rooms": { "living": { "walls": "sage", "accentWalls": { "top": "terracotta" } } }`

**Use a new colour that has no name yet**
Add it to `paints` (`"dusty-blue": "#8fa3b5"`) and refer to it by name, or put the hex in directly.

**Lighter wood everywhere**
`finishes.json` → `materials.wood-dark.color` → `"#8a5a3a"` (and `wood-medium` to match).

**Marble in the bedrooms too**
`finishes.json` → `byUse.bedroom.floor` → `"marble-white"` (every bedroom), or
`"rooms": { "bedroom1": { "floor": "marble-white" } }` (just one).

**Bigger floor tiles**
`finishes.json` → `surfaces.tile-white.tileSize` → `[4, 2]`

**Move the Bedroom 2 bed to the other wall**
`furniture.json` → `bedroom2.bed` → `"against": "left"`, then adjust `z` to slide it along that wall. Move the
side tables (`bedroom2.sideTable.top`, `bedroom2.sideTable.bottom`) to match.

**Turn the coffee table at an angle**
`furniture.json` → `living.coffeeTable` → `"facing": 15` (any angle works).

**A 4-seater dining table instead of 6**
`furniture.json` → `dining.table` → `"options": { "chairs": 4 }, "size": [4.0, 2.6, 2.5]`

**Wall-mounted TV**
`furniture.json` → `living.tvUnit` → `"options": { "tvMount": "wall" }`

**Add a bookshelf to Bedroom 3**
```json
{ "id": "bedroom3.bookshelf", "type": "box", "room": "bedroom3", "z": 10.2, "against": "left", "size": [3.0, 1.0, 6.0], "materials": { "body": "wood-medium" } }
```

**Remove the living-room side table**
`"hidden": true` on `living.sideTable`, or delete the entry.

**Close a door / make it automatic**
`structure.json` → opening → `"state": "closed"` or `"auto"`.

**Higher ceilings**
`structure.json` → `settings.ceilingHeight`. Ceiling fans and lights follow automatically.

---

## Sharing links

The **Share** button creates a link to exactly what you're looking at:

- `#at=x,z,yaw[,pitch]&room=id`: a spot and direction inside the home
- `#room=bedroom2`: that room's viewpoint
- `#view=dollhouse`: the overview from above

Links to the default home start with the site address. Every other home has its own address,
`…/homes/<id>/`, with its own link-preview card, and it opens `…/?home=<id>`.

Other URL options: `?home=<id>` (which home), `?quality=low` (faster on old phones, no shadows) and `?live`
(hot reload on any host).

## Several homes

`site/homes/index.json` lists the homes. `default` is the one at the site root.

```sh
python3 tools/home_tools.py list                      # homes and their links
python3 tools/home_tools.py new 2bhk-980 --name "2-bedroom flat, 980 sq ft"   # scaffold a new one
python3 tools/home_tools.py sync                      # after editing home.json or index.json
```

`sync` writes each home's link page (`site/homes/<id>/index.html`) and the title / link-preview block at the
top of `site/index.html` (for the default home). Don't edit those by hand. A home's preview picture is its
`preview.jpg` (1200×630).

## Debugging from the browser console

`window.home` exposes `home()` (which home), `room('kitchen')`, `goTo(x, z, yaw)`, `walkTo(x, z)`,
`dollhouse()`, `walk()`, `cfg()` (the parsed config) and `stats()` (draw calls, triangles).
