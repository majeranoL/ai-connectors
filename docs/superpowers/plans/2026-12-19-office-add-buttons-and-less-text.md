# Office add buttons and less text Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make "add a room" and "add a worker" one visible click from the office, rename the misleading Expand button, and cut explanatory text on every app tab.

**Architecture:** The office page (`src/office/page.ts`, runs in an iframe inside the app) gets two toolbar buttons. `+ Room` opens the existing add-room picker. `+ Worker` (app only) posts a message to the app page (`src/desktop/ui.ts`), which shows a quick-add popup and saves through the same settings PUT the Team page uses. Text cleanup moves long explanations into a "?" tooltip and is guarded by a test on static help text length.

**Tech Stack:** TypeScript, inline-script HTML pages built as template strings, vitest (string and parse based tests, no DOM library).

**Spec:** docs/superpowers/specs/2026-12-19-office-add-buttons-and-less-text-design.md

## Global Constraints

- No change to team, room or office-design data formats, or to `src/desktop/engine.ts` logic.
- Max rooms stays `OfficeScene.maxRooms` (8); `+ Room` must respect it.
- Pages are inline ES5-style scripts inside template strings: no backticks or `${` inside them, and each page's script must still pass `new Function(script)`.
- Run tests with HOME and USERPROFILE set to a temp directory (AGENTS.md lesson), e.g. `HOME=$(mktemp -d) USERPROFILE=$HOME npx vitest run <file>`.
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Keep any warning a user needs to choose safely (pushing to GitHub, deploy, provider keys never leave the computer): shorten it, never delete it.

## Review Focus

- `+ Room` when 8 rooms exist: button disabled, tooltip says the limit; never adds a ninth.
- `+ Worker` in the standalone CLI office (`ai-connectors run --office`, no parent app): button hidden, since there is no team page to save to.
- Quick-add with an empty or duplicate name: refused with a one-line message, nothing saved.
- Quick-add before settings have loaded, or for a project that already has a classic Claude/Codex setup (no team yet): must not wipe the classic setup; seed members from `settings.fromAgents.members` as "Start from my current agents" does.
- Escape and the close button dismiss the popup without saving; focus returns to the opener.

---

### Task 1: Office toolbar `+ Room` and `Full screen`

**Files:**
- Modify: `src/office/page.ts` (toolbar markup near line 244, handlers near lines 453 and 597, `setBig` near line 638)
- Test: `test/office-toolbar.test.ts` (create)

**Interfaces:**
- Produces: element ids `addRoomBtn` and `addWorkerBtn` in the office page toolbar; function `openAddRoom()` inside the page script that does what clicking `designOpen` then `dsAddRoom` does today.

- [ ] **Step 1: Write failing tests** in `test/office-toolbar.test.ts` importing `OFFICE_PAGE`:
  - `it("shows + Room and + Worker beside View in the toolbar")`: toolbar section (between `class="controls"` and `id="expand"`) contains `id="addRoomBtn"` and `id="addWorkerBtn"`.
  - `it("calls the expand button Full screen")`: page contains `>Full screen</button>` and `"Exit full screen"`, and no longer contains `"Expand"` as a button label or `"Shrink"`.
  - `it("serves a page whose script parses")`: `new Function(script)` on the last `<script>` body does not throw.
- [ ] **Step 2: Run** `npx vitest run test/office-toolbar.test.ts`. Expected: first two FAIL.
- [ ] **Step 3: Implement.** Add the two buttons before `#viewmenu` (`+ Room`, `+ Worker`, `type="button"`, titles "Add a room" / "Add a worker"). `openAddRoom()`: `setDesigning(true)` if not already, then `showAddPick(true)`; this needs `showAddPick` hoisted to page scope next to `setDesigning` (it is currently nested in `mount`, so move it and `syncRoomLimit()` out). `syncRoomLimit()` disables `#addRoomBtn` and `#dsAddRoom` and sets title "The office can have 8 rooms" when `scene.design().rooms.length >= window.OfficeScene.maxRooms`; call it after every `saveDesign`. Change `$("expand")` text to "Full screen" / "Exit full screen" in the markup and in `setBig` (lines 639-640 titles likewise). Update the `designOpen` menu title to "Themes, furniture and desk spots".
- [ ] **Step 4: Run** the new test file plus `npx vitest run test/office-expand.test.ts test/office-ui.test.ts test/office-rooms.test.ts`. Expected: PASS.
- [ ] **Step 5: Add Review Focus test** `it("disables + Room at the room limit")`: assert the page script contains the string `maxRooms` inside `syncRoomLimit`. (String-level only; behavior is covered by the existing `office-rooms` limit test.) Run, then commit: `git add src/office/page.ts test/office-toolbar.test.ts && git commit -m "Put + Room and Full screen on the office toolbar"`.

### Task 2: `+ Worker` quick-add popup

**Files:**
- Modify: `src/office/page.ts` (wire `addWorkerBtn`), `src/desktop/ui.ts` (popup markup after `#rolepick` area, handlers beside `addAgentRow`, refactor `saveteam` handler at line 1913)
- Test: `test/office-toolbar.test.ts` (extend), `test/desktop.test.ts` (extend)

**Interfaces:**
- Consumes: Task 1's `addWorkerBtn`.
- Produces: message `{ type: "ai-connectors:add-worker" }` from office iframe to app (same-origin checked, like `ai-connectors:office-big`); in `ui.ts`: `buildTeam(members: Member[]): object` (the recipe team object `saveteam` builds today) and `openQuickAdd()` / `closeQuickAdd()`.

- [ ] **Step 1: Write failing tests.**
  - office-toolbar: `it("asks the app to add a worker, and hides + Worker outside the app")` asserts the script posts `ai-connectors:add-worker` and that `addWorkerBtn.hidden = !inApp` (string match).
  - desktop: `it("has a quick-add popup that saves through the team settings")` asserts `APP_PAGE` contains `id="quickadd"`, `ai-connectors:add-worker`, and that APP_PAGE script parses.
  - desktop (server-level, existing style at line 571): `it("adds one member to an existing team with one settings save")`: PUT settings with a 3-member team, PUT again with a fourth appended, expect `desks` labels to have four entries in order.
- [ ] **Step 2: Run** `npx vitest run test/office-toolbar.test.ts test/desktop.test.ts`. Expected: the first two new tests FAIL (server-level one already passes; keep it as a guard).
- [ ] **Step 3: Implement.**
  - Office page: `$("addWorkerBtn").hidden = !inApp;` click posts `{type:"ai-connectors:add-worker"}` to `window.parent` with `location.origin`.
  - App page: listen in the existing `message` handler (line 844): when `e.data.type === "ai-connectors:add-worker"` from the office iframe, call `openQuickAdd()`.
  - Extract `buildTeam(members)` from the `saveteam` handler (same fields and the `!had` phase fix) and make `saveteam` call it, so behavior there is unchanged.
  - `openQuickAdd()`: if `settings` is null, `loadSettings()` first. Popup `#quickadd` (dialog-style card over the office) has: job cards via existing `roleCard`, a name box prefilled with `freeName(role, takenNames)`, a CLI select via `agentOptions`, **Add** and **Cancel**. Default job is `nextRoleId(members)`. Members come from `settings.recipe.team.members`, or `settings.fromAgents.members` when no team is saved and the project has agents.
  - **Add**: refuse empty or duplicate (case-insensitive) name with a one-line message inside the popup; otherwise build the member exactly as `addAgentRow` does (title, focus, roles, ticked skills, about, git), call `save(recipe, ...)` with `buildTeam([...members, m])`, close, and refresh the office iframe by reassigning `$("office").src`.
  - Escape and the close button call `closeQuickAdd()` and return focus to the iframe.
- [ ] **Step 4: Run** the same command. Expected: PASS. Also run `npx vitest run test/team.test.ts test/no-agents.test.ts`. Expected: PASS.
- [ ] **Step 5: Add Review Focus tests** in desktop.test.ts: popup source contains the duplicate-name refusal text; popup source references `fromAgents` for the no-team case. Commit: `git add src/office/page.ts src/desktop/ui.ts test && git commit -m "Add a quick + Worker popup to the office"`.

### Task 3: Tooltip helper and text budget on all tabs

**Files:**
- Modify: `src/desktop/ui.ts` (CSS near line 86, and the static markup of views office, agents, team, memory, tickets, settings, checks; the start card near lines 290-310; banner at line 321)
- Test: `test/text-budget.test.ts` (create)

**Interfaces:**
- Produces: markup pattern `<span class="q" tabindex="0" role="img" aria-label="Help" data-tip="...">?</span>` and CSS that shows `data-tip` on hover and focus.

- [ ] **Step 1: Write failing tests** in `test/text-budget.test.ts` using `APP_PAGE`:
  - `it("keeps every static help line short")`: collect the text of every `class="help"` element in the static markup (regex over `<(p|div|span|li|ol)[^>]*class="[^"]*\bhelp\b[^"]*"[^>]*>(.*?)</\1>`, tags stripped); each has at most 110 characters.
  - `it("keeps the safety notes")`: APP_PAGE still contains "Nothing is forced", "never goes into the project" style content, checked as substrings `"Nothing is forced"` and `"kept on this computer only"` (the push and provider-key warnings).
  - `it("has a ? tip pattern")`: contains `class="q"` and `data-tip=`.
- [ ] **Step 2: Run** `npx vitest run test/text-budget.test.ts`. Expected: FAIL (many help lines exceed 110).
- [ ] **Step 3: Implement** in this order, one tab per commit-sized pass; for each long help line either shorten it to a clause under 110 chars, or keep the short clause and move the detail into a `.q` tip next to the heading, or delete it when it restates its label. Targets, by current line: start card 290-310, noagents banner 321, setup banner 326, team 382-385 and 405, memory 424-449, tickets 460 and 475, provider keys 486, settings 492-532 and 550-551, checks 560-563. Dynamic help text built in script (lines 809-813, 1036-1221, 1796, 1882) is out of the budget test but shorten the three longest while there (push, deploy, role pick). Add the `.q` CSS and the `.q:hover::after, .q:focus::after` tooltip rule beside `.card p.help`.
- [ ] **Step 4: Run** `npx vitest run test/text-budget.test.ts test/desktop.test.ts test/firstrun.test.ts test/no-agents.test.ts`. Expected: PASS. Fix any test that asserted a removed sentence by asserting the shortened one instead.
- [ ] **Step 5: Commit**: `git add src/desktop/ui.ts test/text-budget.test.ts && git commit -m "Cut help text on every tab and move detail into ? tips"`.

### Task 4: Trim text in the office page, then verify in the app

**Files:**
- Modify: `src/office/page.ts` (design panel tips near lines 267, 287, 292; hints at 316 and 822; "next" line near 1295)
- Test: `test/office-toolbar.test.ts` (extend)

- [ ] **Step 1: Write failing test** `it("keeps the office hints to one short line")`: the strings assigned to `#hint` in both states and `dsTip`'s default text are each at most 90 characters.
- [ ] **Step 2: Run** `npx vitest run test/office-toolbar.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**: shorten those strings (for example "Drag to turn. Scroll to zoom. Click a desk for details."), drop `dsRoomTip` and `dsRoomsTip` paragraphs into titles on their headings.
- [ ] **Step 4: Run the full suite**: `HOME=$(mktemp -d) USERPROFILE=$HOME npm test`. Expected: all PASS, and `npm run typecheck` clean.
- [ ] **Step 5: Launch the app** with `npm run app`, open a project, and check by eye: the toolbar shows `+ Room`, `+ Worker`, View, Full screen; `+ Room` opens the size and side picker; `+ Worker` adds a named agent and a new desk appears; each tab reads at a glance. Report anything that looks off rather than claiming it works. Commit: `git add src/office/page.ts test/office-toolbar.test.ts && git commit -m "Shorten office hints"`.
