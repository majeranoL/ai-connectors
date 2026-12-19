# Offices A: core (settings, routing, simple flow, CLI) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make offices real in `ai-connectors.yaml`: members belong to offices, work sent to an office is done only by its members, and non-code offices run a simple flow in their own folder.

**Architecture:** A new `src/core/offices.ts` owns office logic. Its key function, `recipeForOffice(recipe, id)`, returns an office-only copy of the recipe (only that office's members, its lead planner/backups/maxAtOnce, and for simple offices the simple steps with QA/deploy off). Entry points (CLI run/ask/chat, engine start/chat/tickets) pass that copy to the existing Runner and router, which stay unchanged except for a working-folder override. Desk numbers inside a run are office-local; member names are unique company-wide and are the cross-office identity (Plan C's picture maps by name).

**Tech Stack:** TypeScript, zod, vitest, commander.

**Spec:** docs/superpowers/specs/2026-12-19-offices-design.md

**Follow-up plans (not in this one):** B. offices working at the same time (engine per-office busy/queues); C. offices in the app (editor, Team page office menu, + Worker office, picture rooms, default break room, migration).

## Global Constraints

- A recipe with no `offices:` behaves exactly as today: one implied main office `{ id: "dev", name: "Development", flow: "development", purpose: "" }`, same steps, files and branch names. Existing tests must pass unchanged.
- Office ids: `^[a-z][a-z0-9-]{0,23}$`, unique. Up to 8 offices. The first office in the list is the main office; if the list is non-empty it must start with a `development` office.
- Team limit: 40 members (was 12). `maxAtOnce` max stays 12.
- Member names unique company-wide (case-insensitive) — already validated; keep it.
- Simple-flow folder: `<repo>/.ai-connectors/offices/<id>/`, created on first use, with `<repo>/.ai-connectors/offices/.gitignore` containing `*` and `!.gitignore`.
- Simple-flow steps: optional `plan` step (only if the office has a member with `plan`), then `{ name: "work", kind: "build", maxRounds: 2, worktree: false }`; QA tests/start/url off and deploy command null in the office copy.
- CLI: new `ai-connectors offices list|add|remove`; `team add ... --office <id>`; `run`, `ask`, `chat` take `--office <id>`. The existing `ai-connectors office` (opens the page) is unchanged.
- Run tests from **PowerShell** with a temp HOME (`$t = Join-Path $env:TEMP ("aic-" + [guid]::NewGuid()); mkdir $t | Out-Null; $env:HOME=$t; $env:USERPROFILE=$t; npx vitest run <file>`); Git Bash breaks vitest.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- A project whose yaml has no `offices:` and no member `office:` must produce byte-identical saved yaml after a load/save round trip in the app (no `offices: []` or `office:` written).
- A member whose `office` names a removed office: loading must fail with a message naming the member and the office, not crash.
- A simple-office run must never create a worktree or branch, and its agent's `cwd` must be the office folder even when `approvePlan` pauses and the run is resumed.
- A chat question sent to a simple office with no `answer` member must go to its doer, not to a Development member.
- `--office` with an unknown id: a one-line error listing the office ids, exit code non-zero.

---

### Task 1: Offices in the recipe

**Files:**
- Modify: `src/core/recipe.ts` (TeamMember gains `office`; Team members max 40; Team gains optional `offices` overrides are NOT here — see Office below; RecipeBase gains `offices`)
- Create: `src/core/offices.ts`
- Test: `test/offices.test.ts` (create)

**Interfaces:**
- Produces in `recipe.ts`: `export const Office = z.object({ id, name: string 1-40, purpose: string max 300 default "", flow: z.enum(["development","simple"]).default("simple"), leadPlanner: string|null default null, backups: same shape as Team.backups default {}, maxAtOnce: int 1-12 optional }).strict()`; `TeamMember.office: z.string().optional()`; `RecipeBase.offices: z.array(Office).max(8).default([])`. Validation (in the existing recipe-level refine/superRefine): ids match the pattern and are unique; non-empty list starts with a `development` office; every member's `office` names a listed office (an office id other than the implied `dev` when the list is empty is an error naming member and office).
- Produces in `offices.ts`: `export const MAIN_OFFICE_ID = "dev"`; `export function listOffices(recipe: Recipe): Office[]` (implied main when empty); `export function mainOffice(recipe): Office`; `export function findOffice(recipe, id: string): Office | null`; `export function officeOfMember(recipe, m: TeamMember): string` (member's office or the main office id).
- Serialization: whatever writes the recipe back (look for the yaml writer used by the app's settings PUT, e.g. `saveRecipe`) must omit `offices` when empty and `office` when undefined.

- [ ] **Step 1: Failing tests** in `test/offices.test.ts`:
  - `listOffices` of a default recipe → `[{ id: "dev", name: "Development", flow: "development", purpose: "", leadPlanner: null, backups: {} }]`.
  - parse with `offices: [{id:"dev",name:"Development",flow:"development"},{id:"social",name:"Social media",purpose:"Posts for us"}]` → social's flow defaults to `"simple"`.
  - rejects: duplicate ids; first office `simple`; 9 offices; id `"Social"`; member `office: "finance"` not listed (message contains the member name and `finance`).
  - team of 40 members parses; 41 fails.
  - round trip: load a yaml with no offices, save it (via the same writer the app uses), text has no `offices:` and no `office:`.
- [ ] **Step 2: Run** `npx vitest run test/offices.test.ts` → FAIL.
- [ ] **Step 3: Implement** the schema, validation and helpers above.
- [ ] **Step 4: Run** the file, then `npx vitest run test/core.test.ts test/team.test.ts test/presets.test.ts` → PASS.
- [ ] **Step 5: Commit** "Add offices to the recipe".

### Task 2: The office-only recipe

**Files:**
- Modify: `src/core/offices.ts`, `src/core/team.ts` (`teamNotes`, `readyToRun` message)
- Test: `test/offices.test.ts` (extend)

**Interfaces:**
- Consumes: Task 1 helpers.
- Produces: `export function recipeForOffice(recipe: Recipe, officeId?: string | null): Recipe` (null/undefined → main office). Rules:
  - Unknown id → `throw new RecipeError("No office called <id>. Offices: dev, social.")`.
  - No `offices` and no team → return the recipe unchanged (classic mode keeps working).
  - `team.members` → only members whose `officeOfMember` is the office (keep their order).
  - `team.leadPlanner` / `backups` / `maxAtOnce` → the office's own values when set; for the main office fall back to the team-level ones; for other offices fall back to `null` / `{}` / team-level `maxAtOnce`.
  - Simple office: `phases` → simple steps (Global Constraints); `qa` tests off, `start`/`url` null; `deploy.command` null; `tickets.autoShip` unchanged.
  - Development office: phases unchanged.
- Produces: `export function officeNotes(recipe: Recipe): string[]` — for each office other than an office with no members at all... exact rule: for every listed office, if it has members but none with `code`: `"Nobody in <name> does the work yet. Give someone the Writes code role."`; if it has no members: `"<name> has nobody yet."`. `teamNotes` appends `officeNotes` when `offices` is non-empty.
- `readyToRun` on an office copy of a simple office with no doer throws `"Nobody in <name> does the work yet."` (use the office name; the copy can carry it via a non-schema field or by passing the name — implementer's choice, but the message must name the office).

- [ ] **Step 1: Failing tests:** two offices (dev with PM/Frontend, social with "Mia" doing code + "Rex" review, `leadPlanner: "Mia"` on social): `recipeForOffice(r, "social").team.members.map(m=>m.name)` → `["Mia","Rex"]`; its phases → `[{name:"work",kind:"build",maxRounds:2,worktree:false,...}]` (no plan step since nobody plans) and with a planner added → `["plan","work"]`; its `qa.tests` false and `deploy.command` null; `recipeForOffice(r)` keeps dev members and original phases; `recipeForOffice(r,"nope")` throws listing `dev, social`; `teamNotes` mentions `Nobody in Social media does the work yet` when Mia loses `code`; default recipe unchanged by `recipeForOffice`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** the file + `test/team.test.ts test/no-agents.test.ts` → PASS.
- [ ] **Step 5: Commit** "Give each office its own copy of the recipe".

### Task 3: Runs remember their office and work in its folder

**Files:**
- Modify: `src/core/store.ts` (RunState `office?: string`, `workDir?: string | null`), `src/core/runner.ts` (`start` extra `{ office?, workDir? }`; a private `workDir(state)` = `state.worktree?.path ?? state.workDir ?? this.opts.repoDir` replacing every `state.worktree?.path ?? this.opts.repoDir`), `src/core/offices.ts` (`export async function officeDir(repoDir: string, id: string): Promise<string>` creating the folder and the `.gitignore`)
- Test: `test/offices-run.test.ts` (create), using `FakeAgent`/`tempGitRepo` from `test/helpers.ts`

**Interfaces:**
- Produces: `export async function startInOffice(runner: Runner, repoDir: string, task: string, recipe: Recipe, office?: string | null, extra?: { conversation?: string | null }): Promise<RunState>` in `offices.ts` — builds `recipeForOffice`, for a simple office resolves `officeDir`, and calls `runner.start(task, copy, { ...extra, office: id, workDir })`. Development office passes `workDir: null`.

- [ ] **Step 1: Failing tests:** simple office run with a FakeAgent records the `cwd` it was called with → equals `<repo>/.ai-connectors/offices/social`; no worktree in state, `git branch` lists no `ai-connectors/` branch; `.ai-connectors/offices/.gitignore` exists with `*`; `state.office === "social"`; dev office run behaves as before (worktree created on build). With `approvePlan: true` and a planner in social: run pauses, resume keeps the same cwd.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** the file + `test/runner.test.ts test/flow.test.ts test/e2e.test.ts` → PASS.
- [ ] **Step 5: Commit** "Run office work in the office's own folder".

### Task 4: Tickets and chat know their office

**Files:**
- Modify: `src/core/tickets.ts` (TicketInput `office?: string`; `checkTicket` accepts it; `nextUp(tickets, office?)` filters by office, treating missing as main), `src/core/router.ts` or the chat entry (`src/core/chat.ts`) to accept an office and use `recipeForOffice`
- Test: `test/offices.test.ts` (extend), `test/chat-team.test.ts` (extend if that's where routing is tested)

**Interfaces:**
- `nextUp(tickets: Ticket[], office?: string | null): Ticket | null`.
- Chat: the function that routes a chat message (find it via `router.ts` exports used by `engine.ts`/`commands.ts`) gains an `office?: string | null` input and routes on `recipeForOffice(recipe, office)`.

- [ ] **Step 1: Failing tests:** `nextUp` with a critical social ticket and a normal dev ticket returns the dev ticket for office `dev` and the social one for `social`; old tickets without `office` count as `dev`. Chat question to `social` with no `answer` member picks Mia (its doer); same question with no office picks a dev member.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** the files + `test/tickets.test.ts test/chat.test.ts` → PASS.
- [ ] **Step 5: Commit** "Send tickets and chat to an office".

### Task 5: Engine and CLI entry points

**Files:**
- Modify: `src/desktop/engine.ts` (every method that starts work — quick ask/run, chat send, ticket start/resume — reads `office` from its input and uses `startInOffice`/the office-aware chat; ticket creation stores `office`), `src/desktop/server.ts` (pass `office` from request bodies), `src/cli/index.ts` + `src/cli/commands.ts` (`offices list|add|remove`, `team add --office`, `--office` on run/ask/chat)
- Test: `test/offices-cli.test.ts` (create), `test/desktop.test.ts` (extend)

**Interfaces:**
- `offices add <id> --name <name> [--purpose <text>] [--flow simple|development]`: appends to `offices:`; when the list was empty, first writes the implied main office; turns the team on from current agents if `team` is null (same as "Start from my current agents").
- `offices remove <id>`: refuses the main office; moves its members to the main office; prints what moved.
- `offices list`: one line per office: id, name, flow, member names.
- Unknown `--office`: `No office called <id>. Offices: <ids>.` and exit code 1.

- [ ] **Step 1: Failing tests:** CLI: `offices add social --name "Social media"` writes both offices; `team add "Mia" --as fullstack --cli claude --office social` sets `office: social`; `offices list` shows Mia under social; `offices remove dev` refuses; `offices remove social` moves Mia to dev; `run --office nope "x"` exits 1 with the message. Desktop: POST a run with `{ task, office: "social" }` on a project with a social office → the saved run has `office: "social"`; POST a ticket with `office: "social"` → stored.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Full suite** `npm test` and `npm run typecheck` (PowerShell, temp HOME) → all PASS, typecheck clean.
- [ ] **Step 5: Commit** "Add offices to the CLI and the app's engine".
