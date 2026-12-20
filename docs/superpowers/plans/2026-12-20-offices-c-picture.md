# Offices C: the office picture follows the offices

**Goal:** The 3D office shows the company in `ai-connectors.yaml`: one room per office, its name and purpose on the
sign, its people at its desks, and always one break room. Offices are added, renamed, staffed and removed from the
office's design panel ("Your offices"), and saved to `ai-connectors.yaml` straight away.

**Spec:** docs/superpowers/specs/2026-12-19-offices-design.md ("The office picture follows `offices:`",
"Designing offices in the app", "Break room by default", "Migration").

## What changed

- `src/core/company.ts` (new): `officeIdFor`, `addOffice`, `updateOffice`, `removeOffice`, `putInOffice`,
  `companyOf`, `officesFromRooms`. The CLI's `offices add|remove` use the same helpers.
- `src/desktop/engine.ts`: `company()`, `changeCompany()` (add, update, remove, member), and a one-time migration
  when the office design is read: work rooms that were named or had agents become simple offices, their agents
  become the office's members, and the rooms are linked to the offices (`office` on a room). Rooms keep their look.
- `src/desktop/server.ts`: `/p/<id>/office/api/offices` (GET, POST), `/api/offices/<oid>` (PUT, DELETE),
  `/api/offices/<oid>/members` (PUT).
- `src/office/server.ts`: `api/team` also returns `company` (offices and who works in which).
- `src/office/scene.ts`: rooms keep an `office` id; `followOffices(design, company)` makes the design match the
  company (one room per office, unlinked work rooms leave, furniture goes with its room, new offices go before the
  break room, one break room always).
- `src/office/page.ts`: every design change goes through `followOffices`; the company is read every 5 seconds;
  "Your offices" cards for offices (name, purpose, flow, who works there, remove), the break room (no remove) and
  rooms without offices (as before); **Add an office** asks for name, purpose and flow. The office opened from the
  terminal shows offices read-only.

## Then: office menus and every office at once (branch offices-menus)

- `src/desktop/ui.ts`: an office menu beside "who handles it" (the who list follows it, and the chat sends the
  office), an Office menu on the ticket form (and an office tag on tickets), a **Works in** menu on each Team row,
  **Settings for** under Advanced for each office's lead planner, backups and most-at-once (saved on the office,
  dropping a planner or backup who left it), and **Works in** on + Worker (default: the office the chat sends to).
  Menus show only with more than the main office.
- `src/desktop/engine.ts`: the chat's members say which office each works in.
- `src/office/page.ts`: with offices, the latest running run of each other office is read with the run you look
  at; members the shown run doesn't have get desks of their own, working or waiting as their office's run says.
