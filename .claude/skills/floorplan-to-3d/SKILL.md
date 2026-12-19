---
name: floorplan-to-3d
description: |
  Turn a 2D floor-plan image (brochure, architect's drawing, photo or PDF) of a new home into a walkable 3D
  home on this site: read the plan, draft rooms/walls/doors as JSON in site/homes/<id>/, confirm the layout
  with the owner, furnish it, check it against the plan (overlay + screenshots), and publish it at its own
  link. Use when the user gives a floor plan and asks for a 3D model / walkthrough of it, says "add this
  home", "make a 3D of this plan", "new house plan", or runs /floorplan-to-3d <path-to-plan>.
---

# Floor plan → 3D home

The canonical procedure is **`docs/NEW_HOME_FROM_PLAN.md`** in this repo, shared by every agent (Claude, Codex,
Copilot). **Read it in full now and follow it step by step.** Don't work from memory: the doc is the source
of truth, and the tools it names (`tools/home_tools.py`, `tools/check_layout.py`, `tools/plan_overlay.html`)
do the heavy lifting. Read `AGENTS.md` too if you haven't this session.

## Input

The argument is the path to the plan image or PDF. If there is none, ask for it, together with the step-1
questions in the doc: id and name, the entrance and what's outside it, ceiling height, look, furniture,
whether it becomes the default home. Offer the defaults so the owner can just say "defaults".

## Gates you must not skip

1. **Privacy.** Copy the plan into `.plans/<id>/` (git-ignored). Never commit, publish or quote personal
   details from it: names, addresses, flat or unit numbers, builder or project names. Run Python that reads
   the file with `python3 -I`.
2. **Read carefully.** Crop and enlarge until every label is unambiguous. Calibrate with the pixel grid in
   `tools/plan_overlay.html`.
3. **Owner confirms the layout (doc step 7)** before you furnish. Send the `home_tools.py sketch` output, the
   room table, the door swings, and every assumption and open question, then wait.
4. **Clean checks.** `python3 tools/check_layout.py --strict` (all homes), `python3 tools/home_tools.py sync
   --check`, `python3 tools/home_tools.py selftest`. The deploy runs the same checks.
5. **Look at it**: the overlay on the plan, plus screenshots of the dollhouse and every room, and a walk from
   the start into every room. Iterate until it matches the plan.
6. **Publish on request.** Work on a branch. Commit `site/homes/<id>/` and `site/homes/index.json` (never
   `.plans/`), get it onto `main` when the owner wants it live, watch the Pages deploy, and open the live
   `…/homes/<id>/` link to verify.

## Finish with

- the live link (or the local preview link, if it isn't published yet);
- a short room table: id, name, size, use;
- every assumption you made, and anything the plan didn't show that you had to choose;
- what to say to change things, e.g. "move `bedroom1.bed` to the left wall", "make all bathrooms grey";
- the cleanup done: servers stopped, and `.plans/<id>/` kept or deleted as the owner chose.
