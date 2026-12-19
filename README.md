# Our home in 3D

Walkable 3D models of homes, built from their 2D floor plans. The first is our 3-bedroom flat (about
1475 sq ft). It runs in any modern browser, on phones and computers, with nothing to install.

**Walk through it: https://abeytr.github.io/home-plan-investigations/**

## Getting around

| | Computer | Phone / tablet |
|---|---|---|
| Look around | Drag with the mouse | Drag with a finger |
| Walk | Click the floor to take a step toward it (click again to keep going) | Tap the floor to take a step |
| Walk freely | `W` `A` `S` `D` or arrow keys (`Q`/`E` to turn), mouse wheel to step | Joystick, bottom left |
| Overview | **Dollhouse** button, then drag to spin, scroll to zoom, click a room to go in | **Dollhouse** button, then drag, pinch, tap a room |
| Jump to a room | Click the mini-map (or press `M`) and pick a room | Tap the mini-map |
| Share | **Share** copies a link to exactly what you're looking at | **Share** opens the share sheet |

You start outside the main door. Doors open as you walk up to them.

## Changing the design

Furniture, colours, wall paint, tiles and layout all live in plain JSON files, one folder per home under
`site/homes/<id>/`. See **[CUSTOMIZING.md](CUSTOMIZING.md)** for the full guide and recipes. AI assistants
should start with [AGENTS.md](AGENTS.md).

```sh
python3 -m http.server -d site 8000     # preview at http://localhost:8000 (reloads when config changes)
python3 tools/check_layout.py           # check every home for mistakes
```

## Adding another home from a floor plan

Give an AI assistant the plan image and ask it to add the home. In Claude Code, run `/floorplan-to-3d` with the
image path. The assistant follows [docs/NEW_HOME_FROM_PLAN.md](docs/NEW_HOME_FROM_PLAN.md):

1. It reads the plan.
2. It drafts the rooms, walls and doors, and asks you to confirm the layout.
3. It furnishes the home and checks it against the plan.
4. It publishes the home at its own link, `…/homes/<id>/`.

The plan image itself is never committed: this repo is public.

## How it's built

- `site/`: the static website that gets published. Plain JavaScript modules, no build step.
  - `homes/`: one folder per home (`home.json`, `structure.json`, `finishes.json`, `furniture.json`,
    `preview.jpg`) and `index.json`, the list of homes
  - `catalog.json`: the furniture types every home can use
  - `src/`: config loader, procedural materials, walls/doors/windows builder, furniture builder,
    navigation (tap-to-walk path finding, joystick, collisions), and the UI
  - `vendor/three/`: [three.js](https://threejs.org) r187 (MIT), vendored
- `tools/`: Python 3, standard library only:
  - `check_layout.py` validates every home;
  - `home_tools.py` scaffolds homes, derives walls from rooms, sketches and reports plans, and syncs link
    pages;
  - `plan_overlay.html` overlays a home on its plan image.
- `templates/home/`: the starting point for a new home
- `.github/workflows/pages.yml`: checks every home and publishes `site/` to GitHub Pages on every push to `main`

All textures (marble, tiles, wood grain, fabric) are drawn procedurally at load time, so the whole site is
about 1 MB.
