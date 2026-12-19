# Simplify the app tabs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut the app from 7 tabs to 5 and fold everything a new user doesn't need into closed sections.

**Architecture:** Markup moves inside `src/desktop/ui.ts` (APP_PAGE) and `src/office/page.ts` (OFFICE_PAGE). Element ids stay the same so the existing script keeps reading and saving them; only containers, `<details>` wrappers and the nav change. One small pure helper (`noteLines`) renders memory notes readably.

**Tech Stack:** TypeScript, HTML template strings with inline ES5 scripts, vitest (string/parse tests, no DOM).

**Spec:** docs/superpowers/specs/2026-12-19-simplify-tabs-design.md

## Global Constraints

- No change to saved formats, server routes or `src/desktop/engine.ts`.
- Every existing element id keeps existing exactly once in APP_PAGE / OFFICE_PAGE (scripts look them up by id).
- Pages are inline ES5 scripts in template strings: no backticks or `${` in them; each script must pass `new Function(script)`.
- Folded sections are `<details>` without the `open` attribute.
- Static `class="help"` text stays <= 110 chars (test/text-budget.test.ts).
- Run tests in **PowerShell**, not Git Bash (Git Bash breaks vitest): `$t = Join-Path $env:TEMP ("aic-" + [guid]::NewGuid()); mkdir $t | Out-Null; $env:HOME=$t; $env:USERPROFILE=$t; npx vitest run <file>`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- Moving the agents panel into Team: `#saveagents` still saves models/helpers/skills, and errors still show in `#agentsmsg`, not only `#teammsg`.
- Ticking "Ask me to approve the plan" at the top still saves with **Save settings** (same section, same id `approvePlan`).
- A user who had the app on the Agents or Checks tab (or code calling `show("agents")`/`show("checks")`) lands on Team / Settings, not a blank view.
- Memory: a note that is only frontmatter + heading + placeholder shows "Nothing saved yet", and Edit still saves the full raw text including frontmatter.
- The office status line hides plan use and API cost exactly when their boxes are hidden today.

---

### Task 1: Five tabs (move Agents into Team, Checks into Settings)

**Files:**
- Modify: `src/desktop/ui.ts` (nav ~line 284; `#view-agents` ~377; `#view-team` ~384; `#view-settings` ~487; `#view-checks` ~561; `show()` ~877; start card line ~301)
- Test: `test/simplify-tabs.test.ts` (create)

**Interfaces:**
- Produces: `<details id="team-advanced">` at the end of `#view-team` (closed), containing a card "Claude and Codex defaults" with the old agents content (`#teamon`, `#sides`, `#saveagents`, `#agentsmsg`); `<details id="settings-advanced">` in `#view-settings` (Task 2 fills the rest) containing the old checks card (`#runchecks`, `#livechecks`, `#checklines`).

- [ ] **Step 1: Write failing tests** `test/simplify-tabs.test.ts` with APP_PAGE:
  - `it("has five tabs")`: nav `data-view` values are exactly `["office","tickets","team","memory","settings"]`.
  - `it("keeps the agents and checks controls, folded")`: no `id="view-agents"` or `id="view-checks"`; `#sides`, `#saveagents`, `#agentsmsg`, `#runchecks`, `#livechecks`, `#checklines` each appear once; `team-advanced` and `settings-advanced` details have no `open`; `#sides` sits inside `team-advanced`, `#runchecks` inside `settings-advanced` (index checks).
  - `it("sends old tab names to their new home")`: script maps `agents` to `team` and `checks` to `settings` in `show` (string check on a map like `{ agents: "team", checks: "settings" }`).
  - `it("serves a page whose script parses")`.
- [ ] **Step 2: Run** `npx vitest run test/simplify-tabs.test.ts` (PowerShell, temp HOME). Expected: FAIL.
- [ ] **Step 3: Implement.** Drop the two nav buttons; move markup as above; in `show(v)` first do `v = ({ agents: "team", checks: "settings" })[v] || v;`; `loadSettings()` already runs for `team`/`settings`, and the agents panel renders from settings (confirm `renderAgents` runs in `loadSettings`). Route agents errors: where the code says `view === "agents" ? "agentsmsg"` (~1505), keep `agentsmsg` for the save-agents path (the `#saveagents` handler's own catch) and `teammsg`/`settingsmsg` otherwise. Opening `#team-advanced` when the user clicks a link that targets agents is not needed. Start card: "On **Checks**" becomes "In **Settings**, under Advanced". Update any test asserting the removed tabs.
- [ ] **Step 4: Run** the new test plus `npx vitest run test/desktop.test.ts test/firstrun.test.ts test/text-budget.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/desktop/ui.ts test && git commit -m "Merge Agents into Team and Checks into Settings"`.

### Task 2: Settings shows the basics, the rest under Advanced

**Files:**
- Modify: `src/desktop/ui.ts` (`#view-settings`)
- Test: `test/simplify-tabs.test.ts` (extend)

**Interfaces:**
- Consumes: Task 1's `#settings-advanced`.

- [ ] **Step 1: Failing tests:** `it("shows only the basics in Settings")`: inside `#view-settings`, before `settings-advanced`: `#onlyPick`, `#approvePlan`, `#savesettings`; inside `settings-advanced`: `#keyscard`, `#phases`, `#warnAt`, `#qaTests`, `#savingOn`, `#vault`, `#runchecks`; `#removeproj` after the details (still visible).
- [ ] **Step 2: Run**, expect FAIL.
- [ ] **Step 3: Implement.** Order: "Which AI does the work" card, now also holding the `approvePlan` label (moved out of "Steps of a full run"); `<details id="settings-advanced" class="advanced"><summary>Advanced</summary>` with keys, steps, usage, tests and deploy, token saving, Obsidian and checks cards; then the `#savesettings` row; then "This project". Add `.advanced > summary` CSS beside `.card p.help` (bold, pointer, margin).
- [ ] **Step 4: Run** the file plus desktop tests. Expected: PASS.
- [ ] **Step 5: Commit** "Fold advanced settings away".

### Task 3: Team shows the list and one button

**Files:**
- Modify: `src/desktop/ui.ts` (`#view-team`)
- Test: `test/simplify-tabs.test.ts` (extend)

- [ ] **Step 1: Failing tests:** `it("puts presets in one menu and folds team details")`: `#addmember` is outside any `<details>`; `#fromagents`, `#presetsoftware`, `#presetlean` and `#officerow` are inside `<details id="presets">` (closed, summary "Start from a preset"); the "How they work together" card (`#leadplanner`, `#mergeplans`, `#maxatonce`, backups container) is inside `#team-advanced`; `#saveteam` is outside it.
- [ ] **Step 2: Run**, expect FAIL.
- [ ] **Step 3: Implement** the moves; keep `#rolepick`, `#presetinfo`, `#members` where they are. If `openRolePick`/preset handlers rely on `#officerow` being visible, opening `#presets` when a preset shows info is the fix (`$("presets").open = true` in the code that fills `#presetinfo`).
- [ ] **Step 4: Run** the file plus `test/team.test.ts test/presets.test.ts test/desktop.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** "Simplify the Team tab".

### Task 4: Memory reads like notes

**Files:**
- Modify: `src/desktop/ui.ts` (`#view-memory` markup; `loadMemory` ~2150; notes click handler)
- Test: `test/simplify-tabs.test.ts` (extend)

**Interfaces:**
- Produces: `function noteLines(text: string): string[]` in the APP_PAGE script.

- [ ] **Step 1: Failing tests.** Extract `noteLines` from the script source with a regex (`/function noteLines\(text\) \{[\s\S]*?\n  \}/`) and build it with `new Function`. Cases:
  - frontmatter `---\ntags:\n  - x\n---\n# Conventions\n\nIntro sentence.\n- (add your first convention here)\n- Use pnpm` gives `["Intro sentence.", "Use pnpm"]`;
  - empty string gives `[]`;
  - a line `- [Lesson] run tests from PowerShell (claude, 2026...)` keeps its text without the leading `- `.
  Also `it("orders memory: search first, changes folded")`: in `#view-memory`, `#memsearch` comes before the add form; `#changes` is inside a closed `<details>`.
- [ ] **Step 2: Run**, expect FAIL.
- [ ] **Step 3: Implement.** `noteLines`: drop a leading `---`...`---` block, lines starting with `#`, blank lines, and lines whose text (after an optional `- `) is wrapped in parentheses; strip a leading `- `. In `loadMemory`, each note's body shows `<ul class="notelines">` of `noteLines(f.text)` (or "Nothing saved yet.") and an **Edit** button (`data-edit`) that toggles the existing textarea + Save row (hidden by default). The textarea still holds the full raw `f.text`, so Save is unchanged.
- [ ] **Step 4: Run** the file plus `test/memory.test.ts test/shared-memory.test.ts test/desktop.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** "Show memory notes as plain lines".

### Task 5: Office status line, then full check

**Files:**
- Modify: `src/office/page.ts` ("Where it stands" card ~line 321 and its CSS)
- Test: `test/office-toolbar.test.ts` (extend)

- [ ] **Step 1: Failing test** `it("shows run stats as one line")`: the `.stats` grid is gone; `#steps`, `#plan-box`, `#plan-used`, `#cost-box`, `#api-cost`, `#plan-what`, `#cost-what` each still appear once, inside one `<p class="statline">`.
- [ ] **Step 2: Run**, expect FAIL.
- [ ] **Step 3: Implement** as inline spans (`<span id="plan-box">` etc.) so `hidden` still works; separator dots via CSS `.statline > span:not([hidden]) + span:not([hidden])::before { content: " · "; }`.
- [ ] **Step 4: Full suite + typecheck** in PowerShell with temp HOME: `npm test` and `npm run typecheck`. Expected: all PASS, typecheck clean.
- [ ] **Step 5: Commit** "Fold office run stats into one line".
