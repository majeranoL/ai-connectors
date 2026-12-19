# AI Office: visible add buttons and less text

## Intent
New users can't find how to grow the office or add a worker, and the app's tabs
(Team, Agents and models, Settings, Memory, Checks) are dense with explanatory
paragraphs. Goal: both actions are one visible click from the office, and every
tab reads at a glance.

## Goals
- Office toolbar gets **+ Worker** and **+ Room** buttons, always visible.
  - **+ Room** opens the existing add-room picker (size, side), without going through View > Design.
  - **+ Worker** opens a small popup: name, job (existing suggested jobs), Claude or Codex. Saves straight to the team, no page change.
- Rename **Expand** to **Full screen** (it only fills the window).
- Cut text on every tab: keep heading and controls; move needed explanations into a "?" tooltip; delete text that restates its label.

## Non-goals / anti-goals
- No change to team, room or office-design data formats or engine logic.
- No removal of information a user needs to make a safe choice (e.g. what pushing to GitHub does): shorten, don't hide the warning.
- Not a visual redesign.

## Approaches
1. Toolbar buttons that reuse the existing add-room and add-member code (chosen): smallest change, one source of truth.
2. A new "Build" panel replacing Design: bigger rewrite, no extra benefit.
3. Only rename/relocate Design: doesn't make adding a worker discoverable.

## Decisions
- Text cleanup scope: all tabs (user chose option b).
- Tests: new buttons present and wired; add-worker popup saves a member; existing tests stay green.

## Left to the builder
- Exact popup layout, tooltip styling, and per-tab wording.
