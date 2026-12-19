Turn the 2D floor plan the user gives into a new walkable 3D home on this site.

Read AGENTS.md and then docs/NEW_HOME_FROM_PLAN.md in full, and follow the procedure step by step. Use the
tools it names: tools/home_tools.py, tools/check_layout.py and tools/plan_overlay.html.

Non-negotiable:
- Keep the plan image in .plans/<id>/ and never commit it or any personal details from it.
- Confirm the layout with the owner (doc step 7) before furnishing.
- Finish with `python3 tools/check_layout.py --strict`, `python3 tools/home_tools.py sync --check` and
  `python3 tools/home_tools.py selftest` all passing.
- Report the link, a room table and every assumption you made.

Plan to convert: $ARGUMENTS
