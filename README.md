# Our home in 3D

A walkable 3D model of our 3-bedroom flat (about 1475 sq ft), built from the 2D floor plan. It runs in any
modern browser, on phones and computers, with nothing to install.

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

You start in the corridor outside the main door. Doors open as you walk up to them.

## Changing the design

Furniture, colours, wall paint, tiles and layout all live in plain JSON files under `site/config/`.
See **[CUSTOMIZING.md](CUSTOMIZING.md)** for the full guide and recipes. AI assistants should start with
[AGENTS.md](AGENTS.md).

```sh
python3 -m http.server -d site 8000     # preview at http://localhost:8000 (reloads when config changes)
python3 tools/check_layout.py           # check the config for mistakes
```

## How it's built

- `site/`: the static website that gets published. Plain JavaScript modules, no build step.
  - `config/`: structure, finishes, furniture and catalog (JSON)
  - `src/`: config loader, procedural materials, walls/doors/windows builder, furniture builder,
    navigation (tap-to-walk path finding, joystick, collisions), and the UI
  - `vendor/three/`: [three.js](https://threejs.org) r187 (MIT), vendored
- `tools/check_layout.py`: config validator (Python 3, standard library only)
- `.github/workflows/pages.yml`: publishes `site/` to GitHub Pages on every push to `main`

All textures (marble, tiles, wood grain, fabric) are drawn procedurally at load time, so the whole site is
about 1 MB.
