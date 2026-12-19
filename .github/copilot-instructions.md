# Copilot instructions

This repo publishes walkable 3D models of homes from JSON config (`site/homes/<id>/`). Read [AGENTS.md](../AGENTS.md)
first: it is the project guide and its rules apply to every change. In particular:

- validate with `python3 tools/check_layout.py`;
- keep one item per line in the JSON;
- add no build steps;
- add no personal details or plan images (the repo is public).

- Restyling or rearranging a home: edit its JSON. The reference is [CUSTOMIZING.md](../CUSTOMIZING.md).
- A new home from a 2D floor-plan image: follow [docs/NEW_HOME_FROM_PLAN.md](../docs/NEW_HOME_FROM_PLAN.md)
  step by step. It includes confirming the layout with the owner before furnishing.
