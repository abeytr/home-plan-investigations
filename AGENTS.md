# Agent guide

This repo is a 3D walkthrough of a 3-bedroom flat, published with GitHub Pages from `site/`. The owner changes
it by asking an AI to rearrange furniture, change colours, repaint walls and so on. Read `CUSTOMIZING.md`
before editing anything. It is the full reference for the config schema, the coordinate system and common
recipes.

## Where to make changes

- Restyling and rearranging are **config-only**. Edit the JSON in `site/config/`:
  - colours, paints, tiles, furniture materials, per-room finishes: `finishes.json`
  - moving, adding, removing, resizing or rotating furniture: `furniture.json`
  - walls, doors, windows, ceiling height, start position: `structure.json` (only when the building itself
    should change)
  - furniture *type* defaults: `catalog.json` (only when every item of a type should change; restyle a single
    item through its `materials` / `options` in `furniture.json`)
- Change JavaScript in `site/src/` only when the request needs something the config can't express, such as a
  new furniture type or a new pattern. When you add a furniture type, add a builder in
  `site/src/furniture.js`, an entry in `catalog.json` (with `size`, `parts`, `options`, `describe`), and update
  `tools/check_layout.py` if it adds placement rules.

## Rules

1. **Units are feet.** Plan coordinates: x grows right (toward the main door), z grows down (toward Bedrooms
   2 and 3), and rects are `[x1, z1, x2, z2]`. Furniture `x`/`z` are **room-local**: the item's centre, measured
   from the room's inner top-left corner.
2. Refer to things by `id`. Room ids and item ids are listed in the config files and shown in the app's floor
   plan when "item names" is ticked. Keep ids in the form `<room>.<thing>`.
3. Prefer existing named paints, surfaces and materials. To add a new colour, add a named entry to
   `finishes.json` rather than scattering raw hex values, unless it's a one-off.
4. **Always run `python3 tools/check_layout.py` after editing config** and fix everything it reports:
   furniture outside its room or inside a wall, overlapping solid items, blocked doorways, unknown names.
   `--summary` prints the world footprint of every item, which helps with placement. The deploy runs
   `--strict`, so a warning will stop the site from publishing.
5. Keep the JSON valid and keep the existing formatting style: one item per line in `furniture.json`.
6. Don't add build steps, package managers or CDNs. The site is plain ES modules plus a vendored three.js in
   `site/vendor/three/`, served as static files.
7. Privacy: this repo is public. Don't add personal details, such as the owner's name, address, flat or unit
   number, or the original brochure image.

## Previewing

```sh
python3 -m http.server -d site 8000   # then open http://localhost:8000 (hot reloads config edits)
```

Deployment is automatic: pushing to `main` runs `.github/workflows/pages.yml`, which publishes `site/`.
