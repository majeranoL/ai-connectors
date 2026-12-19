# Offices: the company's departments

Project 1 of 4 toward "the app is a company and the user is its CEO" (then: tools and keys per agent
over MCP, schedules, CEO inbox; then the README roadmap items).

## Intent
The user wants to run the app like a company: they are the CEO, and they design offices
(departments), each with its own purpose and workers. The main office is the development team
(project manager, front-end and back-end developers, QA). Other offices do non-code work, for
example a Social media office that posts, or a Finance office that handles bills and cash flow.
Today, rooms in the AI Office are only a picture: all work runs as one development team on one
code project. This project makes offices real: work sent to an office goes to that office's workers.

The user also wants a break room by default, so they can always see which agents are resting at a
usage limit.

## Goals
- **Offices are part of the project.** `ai-connectors.yaml` gets an `offices:` list. Each office
  has: `id` (stable, like `dev`, `social`), `name`, `purpose` (one or two sentences, the user's words),
  and `flow`: `development` or `simple`.
- **Every team member belongs to one office** (`office: <id>` on the member). Members without one
  belong to the first office.
- **The first office is the main office**, created as `{ id: dev, name: Development, flow: development }`
  when a project has none. It cannot be removed, but can be renamed.
- **Work goes to one office.**
  - Tickets get an `office` field (default: the main office). The ticket form has an Office menu.
  - The chat composer's "who handles it" menu lists offices as well as Claude and Codex; the default
    stays "Let ai-connectors pick", which means the main office.
  - A run records which office it belongs to, and only that office's members take its steps
    (`membersFor` filters by office). Roles (plan, code, review, answer), lead planner, backups and
    "most members at once" work within the office.
- **Development flow** is today's flow, unchanged: plan, build on its own branch and worktree,
  QA tests, review, keep, push.
- **Simple flow** is for offices whose work isn't code:
  - One phase: a member with the `code` role (shown as "Does the work" in simple offices) does the
    task; if the office has a member with `review`, that member checks it once; blocking findings go
    back once (maxRounds 2 like today).
  - No git branch, no worktree, no QA tests, no keep/push/deploy step.
  - The work happens in the office's own folder, `.ai-connectors/offices/<id>/`, created on first use,
    so notes, drafts and reports it writes live there. The office's purpose and the member's
    "what it does" go into the prompt.
  - A plan step is used only if the office has a member with `plan`; otherwise it is skipped.
  - Plan approval follows the project's existing `approvePlan` setting.
- **The office picture follows `offices:`.** One room per office (the main office is today's main
  room), plus the break room. A room shows the office's name and purpose on its sign, and seats that
  office's members. Each room's look (colour, floor, desk style, furniture, size, side) stays in the
  app's office design, keyed by office id.
- **Designing offices in the app.** Office design panel "Your rooms" becomes "Your offices": add an
  office (name, purpose, flow, side, size), rename, change purpose, move, remove (not the main office).
  Removing an office moves its members to the main office after a confirm. Team page rows get an
  Office menu. `+ Worker` asks which office (default: the office the user is looking at; the main
  office otherwise).
- **CLI**: `ai-connectors office add|list|remove`, `ai-connectors team add ... --office <id>`,
  `ai-connectors run --office <id> "task"`, tickets `--office`.
- **Break room by default.** Every project always has exactly one break room. Existing designs
  without one get it added. It can be renamed, resized, moved and given games, but not removed.
  Agents at their 5-hour or weekly limit wait there with the existing reset countdown.
- **Offices work at the same time.** Each office has its own running task and its own ticket queue:
  Development can build while Social posts. A project may have one active run per office (today: one
  per project). Engine "busy" tracking, run listing, "what waits on you" and the office picture become
  per office. Offices on the same CLI account share its usage limit; the usage tracker and break room
  already show that, and backups still apply per office.
- **Bigger team.** The team limit goes from 12 to 40 members. Up to 8 offices (main included);
  with the break room that stays within the scene's current 8 extra rooms.

## Decided with the user (concurrency)
- Offices work at the same time (option b), so a scheduled post never waits behind a build.

## Non-goals (this project)
- Tools and keys per agent (MCP), schedules, the CEO inbox, worker-raised critical problems:
  later projects. Today's ticket priority "critical" keeps its current behaviour.
- Cross-office hand-offs (one office sending work to another).
- Office templates (Social media office, Finance office presets): later, with the recipe gallery.
- Changing how the development flow works.

## Anti-goals
- A project that has no `offices:` must keep working exactly as today (one main office, same flow,
  same files, same branch names).
- Simple-flow work must never touch the user's code checkout or git branches.
- No setting that decides who does the work may live only in the app's design file; the CLI and the
  agents must see the same company the app shows.

## Constraints
- Windows is the main platform; tests run on Windows and Linux (run vitest from PowerShell locally).
- Recipe parsing is zod (`src/core/recipe.ts`); old files must keep parsing.
- Pages are inline ES5 scripts in template strings; static help text stays within the 110-char budget.
- Saved office designs (app side) keep loading; rooms that had agents assigned are migrated once.

## Approaches
1. **Offices in `ai-connectors.yaml`, the picture follows (chosen).** One source of truth; CLI, app
   and agents see the same company. Cost: one-time migration of existing rooms into the file.
2. Offices stay in the app's office design and routing reads it: smallest change, but the CLI and
   agents can't see offices, and a picture setting would decide real work. Rejected.
3. Each office is its own project folder: clean for code, but non-code offices have no project and
   hand-offs get hard. Rejected.

## Decided with the user
- The user is the CEO; offices and their workers are theirs to design.
- Non-dev offices will act for real (posting, finance) through tools the user gives each agent (MCP),
  with keys kept on the computer. That is project 2; this project only gives such offices a place,
  workers and a simple flow.
- Money actions will always need the CEO's approval (applies once tools exist; recorded here so the
  simple flow doesn't preclude it).
- Break room always present; team limit 40.

## Calls made during design review (builder's questions, settled)
- **Migration is app-only.** The CLI never reads the app's design file; a recipe without `offices:`
  means one implied main office.
- **Offices need a team.** Adding an office turns `team` on (from the current agents, like "Start from
  my current agents"). An office with nobody who does the work (no `code` role) gets a team note
  ("Nobody in <office> does the work yet") and its runs are refused, like today's "Nobody writes code".
- **Simple-flow access.** The agent's working directory is the office folder; Claude (acceptEdits) and
  Codex (workspace-write) only write inside their working directory, so the code checkout can't be
  changed. Reading outside it stays allowed. `.ai-connectors/offices/` gets its own `.gitignore` so
  office files stay out of git.
- **Chat to an office.** A question goes to that office's member with `answer` (else its doer), on the
  answer path; a change runs that office's flow.
- **Names, lead planner, backups.** Member names stay unique across the company. Each office may have
  its own `leadPlanner`, `backups` and `maxAtOnce`; the existing team-level values apply to the main
  office and are the fallback. A backup must be in the same office.
- **Where settings live.** Settings that decide who does the work (office id, name, purpose, flow,
  members, lead planner, backups) live in `ai-connectors.yaml`. Picture-only settings (side, size,
  colour, floor, desk style, furniture, the break room and its games) live in the app's design file.
  This refines the anti-goal below.

## Migration
- On first load of a project's settings in the app (and on `ai-connectors office list`), if the recipe
  has no `offices:` but the app's design has work rooms with names or assigned agents, those rooms
  become offices (`flow: simple` unless the room is the main room), their `agents` become the members'
  `office`, and the recipe is saved once. The design keeps the rooms' looks under the new office ids.
- Without design rooms, nothing is written until the user adds an office; the main office is implied.

## Left to the builder
- Exact UI layout of the office editor and menus; wording within the text budget.
- How the simple-flow prompt is worded, as long as it carries the office purpose, the member's
  instructions, the task and the office folder.
- Internal data structures and where `office` is threaded through the runner.
