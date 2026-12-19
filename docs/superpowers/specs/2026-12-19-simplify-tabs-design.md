# Simplify the app tabs

## Intent
Users find the app overwhelming: every tab shows every control at once. Goal: a new user opens any tab
and sees the one or two things they need; everything else stays reachable but folded away.

## Goals
- 7 tabs become 5: Office, Tickets, Team, Memory, Settings.
  - "Agents and models" (Claude and Codex defaults: model, helpers, skills) moves into Team, folded.
  - "Checks" moves into Settings > Advanced.
- Team: agent list + one **Add an AI agent** button visible. Presets live in one closed "Start from a preset" menu.
  "How they work together", backups and the Claude/Codex defaults go in a closed **Advanced** section.
- Memory: search on top; notes shown as plain readable lines (no frontmatter/headings/placeholders) with an
  **Edit** button that reveals the raw editor; "Who changed what" folded.
- Settings: visible = "Which AI does the work", "Ask me to approve the plan", Save settings, This project.
  Everything else (API keys, steps of a run, usage hand-over, tests and deploy, token saving, Obsidian, checks)
  in a closed **Advanced** section.
- Office: the "Where it stands" stats (steps, plan used, API cost) become one small status line.

## Non-goals / anti-goals
- No change to saved settings, team, memory or design formats, or to server/engine logic.
- Nothing removed: every control still exists and still saves the same way.
- No new visual style.

## Approaches
1. Merge tabs + fold advanced sections (chosen, user picked (b)): fewest places to look.
2. Fold advanced sections only, keep 7 tabs: smaller, but Team vs Agents duplication stays confusing.
3. A global Simple/Advanced toggle: one more control to understand, and state to remember.

## Decisions
- User chose (b) and "do your recommendations".
- Builder's call (deviation from the chat sketch): the agent list stays the editable table rather than
  cards, because the Team editor reads its rows; rewriting it is out of proportion. Revisit later if wanted.
- Old links into removed tabs (`show("agents")`, `show("checks")`) land on Team and Settings.

## Left to the builder
- Exact wording of summaries, CSS for folded sections and the status line.
