# Offices B: offices work at the same time Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each office runs its own task at the same time as other offices: Development can build while Social media posts.

**Architecture:** `src/desktop/engine.ts` keeps one running slot per project today (`busy: Set<projectId>`, `running: Map<projectId, Slot>`). They become per office, keyed by `slotKey(projectId, officeId)`. A run's office is `state.office ?? mainOffice(recipe).id`. Git work on the user's checkout (keep, push, deploy, discard) only waits for the main (development) office, since simple offices never touch git. The ticket queue runs one ticket per office. CLI is unaffected (one process per run already).

**Tech Stack:** TypeScript, vitest, the existing FakeAgent test helpers.

**Spec:** docs/superpowers/specs/2026-12-19-offices-design.md ("Offices work at the same time")

## Global Constraints

- Projects without offices behave exactly as today: one slot (the implied main office `dev`), same messages, same HTTP shapes (new fields may be added, none removed or renamed).
- Busy messages name the office when the project has offices: `"<Office name> is already working on a task. Wait for it to finish first."`; without offices keep today's text.
- `stop(id, office?)`: with an office, stops that office's slot; without, stops every running slot in the project.
- Keep / push / deploy / discard / keep-and-push refuse only while the **main office** slot is busy (today's message), never because a simple office is busy.
- Ticket queue: at most one ticket in progress per office; a `needs-approval` / `needs-info` ticket holds only its own office's queue. `nextUp` takes the main office id instead of assuming `"dev"`.
- Run tests from **PowerShell** with a temp HOME (`$t = Join-Path $env:TEMP ("aic-" + [guid]::NewGuid()); mkdir $t | Out-Null; $env:HOME=$t; $env:USERPROFILE=$t; npx vitest run <file>`). CLI tests need `npm run build` first.
- Commit messages end with `Co-Authored-By:` naming the model that wrote the commit (e.g. `Claude Sonnet 5.5 <noreply@anthropic.com>`).

## Review Focus

- Two offices finishing at the same moment: both runs saved, both slots cleared, neither run's result shows in the other's chat or ticket.
- Stopping one office mid-run must not abort the other office's agents (each slot has its own AbortController).
- A dev run waiting on "keep" while a social run is busy: Keep must work.
- Usage-limit swap or pause in one office must not mark the other office's slot as stopped or errored.
- The project list's existing `running` / `stopping` / `error` fields keep their old meaning for projects without offices (the UI still reads them).

---

### Task 1: One slot per office in the engine

**Files:**
- Modify: `src/desktop/engine.ts` (`busy`, `running`, every `this.busy.has(id)` / `.add` / `.delete` and `this.running.get/set/delete(id)`; `start`, `resume`, `approve`, the generic launcher near line 1118, `stop`)
- Modify: `src/desktop/server.ts` (stop endpoint passes `office` from the body when it is a non-empty string)
- Test: `test/offices-parallel.test.ts` (create)

**Interfaces:**
- Produces (private in engine): `slotKey(id: string, office: string): string`; `officeFor(p, given?: string | null): Promise<{ id: string; name: string; hasOffices: boolean }>` (validates with `requireOffice`, defaults to the main office); `busyIn(id, office): boolean`; `anyBusy(id): boolean`; `mainBusy(id): boolean`.
- `stop(id: string, office?: string | null): { stopping: true }` — 409 "Nothing is running in this project." when nothing matches.
- Resume/approve paths take the office from the saved run state (`state.office ?? main`), not from the request.

- [ ] **Step 1: Failing tests** (server-level, like test/desktop.test.ts, with FakeAgents that wait on a promise you release, so runs overlap):
  - `it("runs two offices at the same time")`: project with dev + social offices, a dev member and a social member; POST a run to dev, then to social while dev is still working → both 200; both runs exist with offices `dev` and `social`; release both; both end `done`.
  - `it("refuses a second task in the same office")`: second POST to social while social works → 409 with `Social media is already working on a task. Wait for it to finish first.`
  - `it("stops only the office you name")`: stop `{ office: "social" }` → social run ends stopped; dev run still finishes `done`.
  - `it("stops everything when no office is named")`.
  - `it("keeps the old message without offices")`: project without offices, second start → today's exact 409 text.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** the file + `test/desktop.test.ts test/offices-cli.test.ts` → PASS.
- [ ] **Step 5: Commit** "Give each office its own running slot".

### Task 2: Chat per office

**Files:**
- Modify: `src/desktop/engine.ts` (chat send ~1040-1110, chat state ~1014-1035)
- Test: `test/offices-parallel.test.ts` (extend)

**Interfaces:**
- Chat send uses the slot of the message's office (the `office` in the request, else main). The chat state response keeps `pending` (the pending message of the **requested conversation's** office, or main) and adds `pendingByOffice: Record<officeId, { …pending, stopping }>`.

- [ ] **Step 1: Failing tests:** a chat message to social while a dev run is working → 200 and starts; a second chat message to social while the first is pending → 409 naming Social media; the chat state lists both offices in `pendingByOffice`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** the file + `test/chat.test.ts test/offices-chat.test.ts test/desktop.test.ts` → PASS.
- [ ] **Step 5: Commit** "Let each office chat at the same time".

### Task 3: One ticket queue per office

**Files:**
- Modify: `src/core/tickets.ts` (`nextUp(tickets, office?, mainId = MAIN_OFFICE_ID)`), `src/desktop/engine.ts` (`pumpTickets`, `nextUpAnywhere` removal or rewrite, the `shipping` set and keep/push/deploy/discard checks)
- Test: `test/offices-parallel.test.ts` (extend), `test/tickets.test.ts` (extend)

**Interfaces:**
- `pumpTickets(id)` starts, for every office whose slot is idle and whose queue isn't held by a `needs-approval`/`needs-info` ticket, that office's `nextUp`.
- `nextUp(tickets, office, mainId)`: a ticket without `office` belongs to `mainId`.
- Keep/push/deploy/discard/keep-and-push check `mainBusy(id)` (and `shipping`) only.

- [ ] **Step 1: Failing tests:** a dev ticket and a social ticket created together both start (two runs at once); a social ticket in `needs-approval` doesn't stop the next dev ticket; a dev run finished and waiting on Keep can be kept while a social run is busy; `nextUp` with main id `eng` picks an office-less ticket for `eng`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** the file + `test/tickets.test.ts test/desktop.test.ts` → PASS.
- [ ] **Step 5: Commit** "Run one ticket per office at a time".

### Task 4: The project list shows every office's work

**Files:**
- Modify: `src/desktop/engine.ts` (`projects()` ~310-335), `src/desktop/ui.ts` (only where it reads `running`/`stopping` for the Stop button: Stop sends the office of the run it shows, or none)
- Test: `test/offices-parallel.test.ts` (extend), `test/desktop.test.ts` (string test for ui.ts)

**Interfaces:**
- Each project in the list gains `offices: Array<{ id: string; name: string; running: string | null; stopping: boolean; error: string | null }>` (only listed offices; empty when the project has none).
- Existing `running` / `stopping` / `error` = the main office's slot when the project has offices; unchanged otherwise. `waiting` is computed when the **main** slot is idle (not when every slot is idle).

- [ ] **Step 1: Failing tests:** with dev idle and social busy, the project's `offices` shows social running and `running` is null; `waiting` still reports a dev run waiting on Keep; the page script parses and the Stop call passes an office when it knows one.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Full suite** `npm test` + `npm run typecheck` (PowerShell, temp HOME) → all PASS.
- [ ] **Step 5: Commit** "Show each office's work in the project list".
