import { MODEL_CATALOG } from "../core/models.js";
import { LOOK_CSS } from "./look.js";
import { OFFICE_SCENE } from "./scene.js";

// The office page is one self-contained file: no build step and no network requests
// beyond the local API. Everything an agent wrote is escaped before it is shown.
// The 3D room is drawn by OFFICE_SCENE, which is inlined below.
export const OFFICE_PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ai-connectors · AI Office</title>
<style>
${LOOK_CSS}
  * { box-sizing: border-box; }
  /* hidden always wins, even over a class that sets display. */
  [hidden] { display: none !important; }
  body { margin: 0; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--ink); }
  header { display: flex; align-items: center; gap: 12px; padding: 12px 20px; border-bottom: 1px solid var(--line); flex-wrap: wrap; background: var(--side); }
  header h1 { font-size: 18px; margin: 0; letter-spacing: .2px; }
  header .task { color: var(--muted); flex: 1; min-width: 200px; }
  select { font: inherit; padding: 4px 8px; border-radius: 6px; border: 1px solid var(--line); background: var(--panel); color: var(--ink); max-width: 340px; }
  .pill { padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .4px; border: 1px solid currentColor; }
  .tkpill { padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: var(--go-bg); color: var(--go-ink); white-space: nowrap; }
  .tkpill.ask { background: var(--warn-fill); color: var(--on-fill); } .tkpill.ok { background: var(--ok-bg); color: var(--ok-ink); } .tkpill.bad { background: var(--bad-bg); color: var(--bad-ink); } .tkpill.off { background: transparent; color: var(--muted); border: 1px solid var(--line); }
  .pill.running { color: var(--codex); } .pill.done { color: var(--ok); } .pill.stopped, .pill.paused { color: var(--warn); } .pill.failed { color: var(--bad); }
  main { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 16px; padding: 16px 20px; }
  @media (max-width: 980px) { main { grid-template-columns: 1fr; } }
  .stage { container: stage / inline-size; position: relative; height: calc(100vh - 100px); min-height: 460px; border-radius: 14px; overflow: hidden; border: 1px solid var(--line);
    background: radial-gradient(ellipse at 50% 42%, color-mix(in srgb, var(--room, #173440) var(--stage-tint), var(--stage-mid)) 0%, var(--stage-mid) 55%, var(--stage-edge) 100%); }
  @media (max-width: 980px) { .stage { height: 68vh; min-height: 380px; } }
  .stage canvas { position: absolute; inset: 0; cursor: grab; touch-action: none; outline: none; }
  .stage canvas:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); }
  .stage canvas.dragging { cursor: grabbing; }
  .labels { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
  .lbl { position: absolute; left: 0; top: 0; white-space: nowrap; will-change: transform; }
  .lbl.sign { background: var(--sign); color: var(--sign-ink); font-weight: 800; letter-spacing: .8px; font-size: 12px; padding: 3px 8px; border-radius: 4px; text-align: center; }
  .lbl.sign small { display: block; font-weight: 500; letter-spacing: 0; font-size: 10px; color: var(--sign-sub); }
  .lbl.board { background: var(--tag); color: var(--ink); font-size: 11px; padding: 2px 7px; border-radius: 4px; }
  .lbl.agent { background: var(--tag); border-left: 3px solid var(--claude); padding: 5px 9px; border-radius: 5px; font-size: 12px; min-width: 130px; max-width: 240px; }
  .lbl.agent.codex { border-left-color: var(--codex); }
  .lbl.agent.out { opacity: .75; }
  .lbl.agent .nm { display: flex; gap: 8px; align-items: baseline; }
  .lbl.agent .nm b { flex: 1; }
  .lbl.agent .has { font-size: 10px; font-weight: 700; color: var(--on-fill); background: var(--warn-fill); border-radius: 4px; padding: 0 5px; }
  .lbl.agent .say { color: var(--muted); white-space: normal; font-size: 11px; margin-top: 2px; }
  .lbl.agent.helper { min-width: 90px; max-width: 150px; font-size: 11px; padding: 3px 7px; }
  .lbl.agent.helper .say { font-size: 10px; }
  .lbl.agent .live { display: flex; max-width: 200px; margin-top: 2px; font-size: 11px; color: var(--amber); }
  .lbl.agent .live span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .lbl.agent .live b { flex: none; font-weight: 600; }
  .lbl.agent .md { color: var(--muted); font-size: 10px; letter-spacing: .02em; overflow: hidden; text-overflow: ellipsis; }
  .lbl.agent .sk { font-size: 10px; color: var(--teal); max-width: 220px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .lbl.agent .ab { font-size: 10px; color: var(--muted); font-style: italic; max-width: 220px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .labels.many .lbl.agent.helper:not(.working) .say { display: none; }
  .lbl.agent .ab { display: none; }
  .lbl.agent:hover .ab, .lbl.agent.picked .ab, .lbl.agent:focus-visible .ab { display: block; }
  .lbl.agent { pointer-events: auto; cursor: pointer; }
  .lbl.agent:hover { background: var(--tag-over); }
  .lbl.agent:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .lbl.agent.picked { box-shadow: 0 0 0 2px var(--ink); }
  .lbl.agent.ask { border-left-color: var(--amber-line); box-shadow: 0 0 0 2px color-mix(in srgb, #ffb52e 75%, transparent), 0 0 18px color-mix(in srgb, #ffb52e 45%, transparent); }
  .lbl.agent .talk { margin-top: 4px; padding: 4px 8px; border-radius: 8px; background: var(--say); color: var(--say-ink); font-size: 12px; font-weight: 600; white-space: normal; width: max-content; max-width: 190px; }
  .lbl.agent.talking { z-index: 5; }
  .lbl { transition: opacity .25s; }
  .lbl.faded { opacity: .12; }
  .lbl.agent .needs { font-size: 10px; font-weight: 700; color: var(--on-fill); background: var(--warn-fill); border-radius: 4px; padding: 0 5px; }
  .labels.compact .lbl.agent .md, .labels.compact .lbl.agent .sk, .labels.compact .lbl.agent .ab,
  .labels.compact .lbl.agent .say, .labels.compact .lbl.agent .mb { display: none; }
  .labels.compact .lbl.agent { min-width: 0; padding: 2px 7px; font-size: 11px; }
  .notice { position: absolute; bottom: 40px; left: 12px; right: 12px; max-width: 760px; display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border-radius: 10px;
    background: var(--notice); border: 1px solid var(--amber-line); color: var(--amber); font-size: 13px; z-index: 3; }
    .stage.replaying .notice, .stage:has(.desk:not([hidden])) .notice { display: none; }
  .notice > div { min-width: 0; }
  /* In the app the same ask sits in the chat beside the office, so here it's one line. */
  .inapp .notice { padding: 6px 10px; align-items: center; }
  .inapp .notice b { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .inapp .notice .where { display: none; }
  /* Beside the app's chat and tabs, those say it. At full screen they are hidden, so the office does. */
  .inapp body:not(.big) .notice { display: none; }
  .inapp body:not(.big) .tkpill.ask { background: var(--go-bg); color: var(--go-ink); } .inapp body:not(.big) .tkpill.ask .st { display: none; }
  .notice b { color: var(--amber); display: block; }
  .notice .where { color: var(--amber); font-size: 12px; margin-top: 2px; }
  .notice button { flex: none; } .notice > div { flex: 1; }
  .btn.go { background: var(--accent); border-color: var(--accent); color: var(--on-fill); }
  .notice code { color: var(--amber); }
  .btn { font: inherit; font-weight: 600; min-height: 34px; padding: 0 12px; border-radius: 9px; border: 1px solid var(--btn-line); background: var(--btn); color: var(--ink); cursor: pointer; }
  .btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .btn[aria-pressed="true"], .btn[aria-expanded="true"] { background: var(--btn-on); border-color: var(--btn-on-line); }
  .desk { position: absolute; left: 12px; bottom: 44px; width: 330px; max-width: calc(100% - 24px); max-height: calc(100% - 120px); overflow: auto; z-index: 4;
    background: var(--glass); border: 1px solid var(--line); border-left: 4px solid var(--claude); border-radius: 12px; padding: 12px 14px; }
  .desk.codex { border-left-color: var(--codex); }
  .desk h3 { margin: 0; font-size: 16px; display: flex; gap: 8px; align-items: baseline; }
  .desk h3 span { flex: 1; }
  .desk .x { min-height: 30px; min-width: 30px; padding: 0; font-size: 18px; line-height: 1; }
  .desk .sub { color: var(--muted); font-size: 12px; margin: 2px 0 8px; }
  .desk h4 { margin: 10px 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .5px; color: var(--muted); }
  .desk .now { font-size: 13px; }
  .desk .chips { display: flex; flex-wrap: wrap; gap: 5px; }
  .desk .chips span { font-size: 11px; padding: 1px 7px; border-radius: 6px; background: var(--teal-bg); color: var(--teal); }
  .desk ul { margin: 0; padding-left: 18px; font-size: 12px; }
  .desk .plan { white-space: pre-wrap; font-size: 12px; max-height: 220px; overflow: auto; background: var(--floor); border-radius: 8px; padding: 8px; margin-top: 4px; }
  .desk .row { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
  .desk .ask { margin-top: 8px; padding: 6px 8px; border-radius: 8px; background: color-mix(in srgb, #ffb52e 14%, transparent); color: var(--amber); font-size: 12px; }
  .replay { position: absolute; left: 12px; right: 12px; bottom: 10px; z-index: 3; display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
    background: var(--glass); border: 1px solid var(--line); border-radius: 10px; padding: 8px 10px; }
  .replay input[type=range] { flex: 1; min-width: 120px; accent-color: var(--accent); }
  .replay .pos { font-size: 12px; color: var(--muted); min-width: 92px; }
  .replay .say { flex-basis: 100%; font-size: 13px; }
  .replay .say .who { font-weight: 600; }
  .replay .say .finding { display: none; }
  .stage.replaying .hint { display: none; }
  .stage.replaying .desk { bottom: 120px; max-height: calc(100% - 190px); }
  .desks { list-style: none; margin: 0; padding: 0; }
  .desks li { display: flex; gap: 8px; align-items: center; padding: 6px 4px; border-bottom: 1px solid var(--line); cursor: pointer; border-radius: 6px; }
  .desks li:last-child { border-bottom: 0; }
  .desks li:hover, .desks li:focus-visible { background: var(--panel2); outline: none; }
  .desks .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--muted); flex: none; }
  .desks .dot.working { background: var(--ok); } .desks .dot.out { background: var(--bad); } .desks .dot.done { background: var(--ok); }
  .desks .dot.ask { background: var(--amber-line); box-shadow: 0 0 6px var(--amber-line); }
  .desks .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .desks .nm .tt { color: var(--muted); font-weight: 400; }
  .desks .st { font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 150px; }
  .pc { font-weight: 700; } .pc.ok { color: var(--ok); } .pc.warn { color: var(--warn); } .pc.high { color: var(--bad); }
  .mb { height: 5px; background: var(--track); border-radius: 3px; margin: 3px 0 2px; overflow: hidden; }
  .mb i { display: block; height: 100%; background: var(--ok); transition: width .6s; } .mb i.warn { background: var(--warn); } .mb i.high { background: var(--bad); }
  .controls { position: absolute; top: 10px; right: 10px; display: flex; gap: 6px; z-index: 5; align-items: flex-start; }
  .controls button, .controls summary { font: inherit; font-size: 13px; font-weight: 600; min-height: 34px; min-width: 34px; padding: 0 12px; border-radius: 9px; border: 1px solid var(--btn-line); background: var(--btn); color: var(--ink); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
  .controls summary { list-style: none; user-select: none; }
  .controls summary::-webkit-details-marker { display: none; }
  .controls summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .controls details { position: relative; }
  .controls details[open] summary { border-color: var(--accent); }
  .controls .menu { position: absolute; right: 0; top: 40px; display: flex; flex-direction: column; gap: 6px; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 8px; min-width: 160px; box-shadow: 0 8px 24px var(--shadow); }
  .controls .menu > button { width: 100%; justify-content: flex-start; }
  .turns { display: flex; gap: 4px; } .viewbar .turns { display: contents; } .viewbar .turns button { order: -1; }
  .controls button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .viewbar { position: absolute; right: 10px; bottom: 10px; z-index: 4; display: flex; gap: 4px; }
  :is(.viewbar, .turns) button { width: 34px; height: 34px; padding: 0; display: grid; place-items: center; border-radius: 9px; border: 1px solid var(--btn-line); background: var(--btn); color: var(--ink); cursor: pointer; }
  .viewbar button:hover, .controls button:hover, .controls summary:hover { border-color: var(--btn-on-line); }
  .viewbar button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  :is(.viewbar, .turns) button[aria-pressed="true"] { background: var(--btn-on); border-color: var(--btn-on-line); }
  :is(.viewbar, .turns) svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  .stage.replaying .viewbar { bottom: 104px; }
  .hint { position: absolute; z-index: 2; left: 10px; bottom: 10px; padding: 3px 7px; border-radius: 6px; background: var(--glass); max-width: calc(100% - 252px); font-size: 12px; color: var(--muted); pointer-events: none; }
  @container stage (max-width: 620px) { .hint { bottom: 50px; max-width: calc(100% - 20px); } }
  .link { font: inherit; font-weight: 600; padding: 0; border: 0; background: none; color: var(--sky); cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
  .link:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .side { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; }
  .card:has(> ul:empty) { display: none; }
  .card h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .6px; color: var(--muted); margin: 0 0 10px; }
  .phases { display: flex; gap: 6px; flex-wrap: wrap; margin: 4px 0 10px; }
  .chip { font-size: 12px; padding: 1px 8px; border-radius: 6px; border: 1px solid var(--line); color: var(--muted); }
  .chip.now { border-color: var(--amber); color: var(--amber); font-weight: 600; }
  .chip.past { color: var(--ok); border-color: var(--ok-line); }
  .statline { margin: 12px 0 0; font-size: 12.5px; color: var(--muted); }
  .statline b { color: var(--ink); font-weight: 600; }
  .statline > span:not([hidden]) ~ span:not([hidden])::before { content: " \00b7  "; }
  .feed { list-style: none; margin: 0; padding: 0; max-height: 420px; overflow: auto; }
  .feed li { padding: 8px 0; border-bottom: 1px solid var(--line); }
  .feed li:last-child { border-bottom: 0; }
  .feed li.bad { color: var(--bad-ink); }
  .who { font-weight: 600; } .who.claude { color: var(--claude); } .who.codex { color: var(--codex); }
  .feed time { color: var(--muted); font-size: 12px; float: right; }
  .finding { font-size: 12px; margin: 3px 0 0 10px; }
  .sev { font-weight: 700; font-size: 11px; text-transform: uppercase; }
  .sev.blocking { color: var(--bad); } .sev.person { color: var(--warn); } .sev.minor { color: var(--muted); }
  .next { font-size: 14px; }
  .reason { margin-top: 10px; padding: 8px 10px; border-radius: 8px; background: var(--floor); }
  .empty { color: var(--muted); padding: 40px; text-align: center; }
  .meter { margin: 8px 0 12px; }
  .meter .top { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
  .meter .pct { font-size: 20px; font-weight: 700; }
  .meter .bar { height: 10px; border-radius: 5px; background: var(--floor); border: 1px solid var(--line); overflow: hidden; margin: 4px 0; }
  .meter .fill { height: 100%; width: 0; transition: width .6s; background: var(--ok); }
  .meter.warn .fill { background: var(--warn); } .meter.high .fill { background: var(--bad); }
  .meter.warn .pct { color: var(--warn); } .meter.high .pct { color: var(--bad); }
  .meter .what, .meter .note { font-size: 12px; color: var(--muted); }
  .meter .what .warn { color: var(--warn); } .meter .what .high { color: var(--bad); }
  .meter .pct.usd { color: var(--ink); }
  .spent summary { cursor: pointer; font-size: 13px; color: var(--muted); }
  .spent ul { list-style: none; margin: 8px 0 0; padding: 0; }
  .spent li { padding: 8px 0; border-top: 1px solid var(--line); font-size: 13px; }
  .spent li b { font-weight: 500; }
  .spent .n { float: right; font-variant-numeric: tabular-nums; }
  .spent .what { font-size: 12px; color: var(--muted); }
  .basis { font-size: 11px; padding: 0 6px; border-radius: 5px; border: 1px solid var(--line); color: var(--muted); }
  code { font: 12px ui-monospace, SFMono-Regular, Menlo, monospace; }
  /* A bigger office: the room takes the whole window. */
  body.big header, body.big .side { display: none; }
  body.big main { grid-template-columns: 1fr; padding: 8px; }
  body.big .stage { height: calc(100vh - 16px); }
  /* In the app the office fills its frame: one line on top, and the cards on the right in a Details drawer. */
  .inapp, .inapp body { height: 100%; }
  .inapp body { display: flex; flex-direction: column; overflow: hidden; }
  .inapp header { padding: 8px 12px; gap: 8px 12px; }
  .inapp header h1 { display: none; }
  /* The name of the work on screen, all of it, over more lines when it's long. */
  .inapp header .task { flex: 1 1 110px; min-width: 0; color: var(--ink); font-weight: 600; overflow-wrap: anywhere; }
  /* The ticket says where it stands, so the run's own state steps aside for it. */
  .inapp #status:has(~ #ticket:not([hidden])) { display: none; }
  .inapp header select { width: 128px; } .inapp #status.done { display: none; }
  .inapp .nowline { color: var(--muted); font-size: 12.5px; }
  .inapp #app { flex: 1; min-height: 0; }
  .inapp main { height: 100%; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); gap: 0; padding: 0; position: relative; }
  .inapp .stage { height: 100%; min-height: 0; border: 0; border-radius: 0; }
  .inapp .controls { flex-wrap: wrap; justify-content: flex-end; max-width: calc(100% - 20px); }
  .inapp .controls button, .inapp .controls summary { white-space: nowrap; }
  .inapp .side { display: none; }
  .inapp body.details:not(.big) main { grid-template-columns: minmax(0, 1fr) 280px; }
  .inapp body.details:not(.big) .side { display: flex; gap: 12px; overflow: auto; padding: 12px; border-left: 1px solid var(--line); background: var(--bg); }
  /* Too narrow to share: the drawer lies over the office. */
  @media (max-width: 560px) {
    .inapp body.details:not(.big) main { grid-template-columns: minmax(0, 1fr); }
    .inapp body.details:not(.big) .side { position: absolute; top: 0; right: 0; bottom: 0; width: min(280px, 100%); z-index: 6; }
  }
  /* Designing the office */
  .stage canvas.designing { cursor: default; }
  .stage canvas.placing { cursor: crosshair; }
  /* Designing and drawing take the whole window: one bar on top, the office under it, and the panel beside it. */
  body.wide .notice, body.wide .desk, body.wide .controls { display: none; }
  body.wide main { padding: 0; gap: 0; }
  body.wide .stage { height: calc(100vh - 52px); min-height: 0; border: 0; border-radius: 0; }
  .dbar { grid-column: 1 / -1; box-sizing: border-box; height: 52px; display: flex; align-items: center; gap: 8px; padding: 0 12px; background: var(--panel); border-bottom: 1px solid var(--line); white-space: nowrap; overflow: hidden; }
  .dbar b { font-size: 15px; margin-right: 8px; }
  .dbar .gap { flex: 1; }
  .dbar .saved { font-size: 13px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; }
  .dbar .need { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 13px; padding: 3px 3px 3px 10px; border-radius: 9px; border: 1px solid var(--amber-line); background: var(--warn-fill); color: var(--on-fill); }
  .dbar .need span { overflow: hidden; text-overflow: ellipsis; }
  body:not(.drawing) :is(#dsSay, #placeIt, #dsStop), body.drawing :is(#dsAddOne, #dsUndo, #dsRedo, #dsArrange, #dsSaved, #dsDone, #hintBox) { display: none; }
  .stage.designing .viewbar { right: 326px; }
  .stage.designing .hint { max-width: calc(100% - 582px); }
  .stage.designing.tight .viewbar { right: 10px; bottom: calc(46% + 8px); }
  .stage.designing.tight .hint { display: none; }
  .stage.designing.tight .design { top: auto; bottom: 0; left: 0; right: 0; width: auto; max-width: none; max-height: 46%; border-radius: 12px 12px 0 0; }
  .design { position: absolute; right: 0; top: 0; bottom: 0; width: 316px; box-sizing: border-box; overflow-x: hidden; overflow-y: auto; z-index: 4;
    background: var(--panel); border-left: 1px solid var(--line); padding: 12px 14px; }
  /* The new office's name is asked beside the room you drew. */
  .addbox { position: absolute; left: 12px; top: 56px; width: 270px; max-width: calc(100% - 24px); max-height: calc(100% - 70px); overflow-y: auto; z-index: 6;
    background: var(--glass); border: 1px solid var(--line); border-radius: 12px; padding: 12px 14px; box-shadow: 0 8px 24px var(--shadow); }
  .addbox .fld > span { font-size: 14px; font-weight: 600; color: var(--ink); }
  .addbox summary { cursor: pointer; font-size: 12px; color: var(--sky); margin-top: 10px; }
  .addbox summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .addbox .tip:empty { display: none; }
  .design .part { border-top: 1px solid var(--line); margin-top: 10px; padding-top: 8px; }
  .design .part > summary { cursor: pointer; font-size: 13px; font-weight: 600; padding: 4px 0; }
  .design .part > summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .design h4 { margin: 12px 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: .5px; color: var(--muted); }
  .design .x { min-height: 30px; min-width: 30px; padding: 0; font-size: 18px; line-height: 1; }
  .themes { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 6px; }
  .themes button { display: flex; flex-direction: column; gap: 4px; align-items: stretch; padding: 6px; min-height: 0; font-size: 11px; font-weight: 600; text-align: left; }
  .themes .sw { display: flex; height: 16px; border-radius: 4px; overflow: hidden; }
  .themes .sw i { flex: 1; }
  .kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .kinds button { min-height: 32px; font-size: 12px; text-align: left; }
  .rooms { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 6px; }
  .rooms button { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 6px 8px; min-height: 0; font-size: 12px; font-weight: 600; text-align: left; }
  .rooms button small { font-weight: 400; color: var(--muted); font-size: 11px; }
  .design .tip, .addbox .tip { font-size: 12px; color: var(--muted); margin-top: 8px; }
  .design .picked { margin-top: 10px; padding: 8px; border-radius: 8px; background: var(--panel2); display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .design .picked b { flex-basis: 100%; font-size: 13px; }
  .design .chk { display: flex; gap: 8px; align-items: center; margin-top: 12px; font-size: 13px; }
  .design .row, .addbox .row { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
  .design .fld, .addbox .fld { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--muted); margin-top: 8px; }
  .design .fld input, .design .fld textarea, .addbox .fld input, .addbox .fld textarea { font: inherit; font-size: 13px; color: var(--ink); background: var(--field); border: 1px solid var(--line); border-radius: 7px; padding: 5px 7px; }
  .design .fld textarea, .addbox .fld textarea { resize: vertical; min-height: 44px; }
  .design .oroom { margin-top: 10px; padding: 8px; border: 1px solid var(--line); border-radius: 9px; background: var(--floor); }
  .design .oroom.break { border-color: var(--break-line); background: var(--break-bg); }
  .design .oroom .top { display: flex; gap: 6px; align-items: center; }
  .design .oroom .top b { flex: 1; font-size: 13px; }
  .design .oroom .who { display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 6px; font-size: 12px; font-weight: 400; color: var(--ink); }
  .design .oroom .who label { display: flex; gap: 4px; align-items: center; }
  .design .oroom .who .elsewhere { color: var(--muted); }
  .design .fld select, .addbox .fld select { font: inherit; font-size: 13px; color: var(--ink); background: var(--field); border: 1px solid var(--line); border-radius: 7px; padding: 4px 6px; }
  .design .two { display: grid; grid-template-columns: 1fr 1fr; gap: 0 8px; }
  .design .look { margin-top: 8px; }
  .design .lh { font-size: 12px; color: var(--muted); margin-top: 12px; }
  .design .tools { margin-top: 8px; gap: 6px; } .design .tools button { padding: 0 9px; font-size: 13px; }
  .btn:disabled { opacity: .5; cursor: default; }
  .design .kinds button[aria-pressed="true"] { background: var(--btn-on); }
  .design .kinds + .kinds { margin-top: 6px; }
  .design .styles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-top: 4px; }
  .design .styles button { display: flex; flex-direction: column; gap: 4px; padding: 5px; min-height: 0; font-size: 11px; text-align: left; }
  .design .styles .sw, .design .paint .sw { display: flex; }
  .design .styles .sw { height: 16px; border-radius: 4px; overflow: hidden; } .design .styles .sw i { flex: 1; }
  .design .paint { display: grid; grid-template-columns: 42px 40px minmax(0, 1fr) auto; gap: 8px; align-items: center; margin-top: 8px; font-size: 13px; }
  .design .paint input[type=color] { width: 40px; height: 28px; padding: 2px; border: 1px solid var(--line); border-radius: 7px; background: var(--field); cursor: pointer; }
  .design .paint input[type=color]:focus-visible, .design .dots button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .design .dots { display: flex; gap: 4px; }
  .design .dots button { width: 18px; height: 18px; padding: 0; border-radius: 50%; border: 1px solid color-mix(in srgb, var(--ink) 30%, transparent); cursor: pointer; }
  .design .paint .link { font-size: 12px; font-weight: 400; } .design .paint .link:disabled { visibility: hidden; }
  .design .sizes { display: flex; gap: 12px; align-items: flex-end; }
  .design .sizes input { width: 74px; }
  .design #dsBack { margin-top: 12px; font-size: 13px; }
  .design .adds { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 4px; }
  .design .adds button { min-height: 28px; padding: 2px 8px; font-size: 12px; }
  .design .games { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 10px; margin-top: 4px; font-size: 12px; color: var(--ink); }
  .design .games label { display: flex; gap: 5px; align-items: center; }
  .design .warn { color: var(--amber); }
  .lbl.sign .go { pointer-events: auto; cursor: pointer; font: inherit; letter-spacing: inherit; color: inherit; padding: 0; border: 0; background: none; }
  .lbl.sign .go:hover { text-decoration: underline; text-underline-offset: 2px; }
  .lbl.sign .go:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  .lbl.sign.room { background: var(--sign-room); }
  /* While you draw or shape rooms the signs are only names, so they hide less of the floor. */
  .labels.shaping .lbl.sign .hire, .labels.shaping .lbl.sign small { display: none; }
  .labels.high .lbl.sign { white-space: normal; font-size: 11px; letter-spacing: .3px; line-height: 1.25; padding: 2px 6px; }
  /* An office with nobody in it shows only its name. Point at it, or reach it with Tab, for the button that hires. */
  .lbl.sign.room.nobody .hire { display: none; position: absolute; top: 100%; left: 50%; transform: translateX(-50%); margin: 0; padding: 4px 8px 6px; border-radius: 0 0 4px 4px; background: inherit; }
  .labels:not(.shaping) .lbl.sign.room.nobody { pointer-events: auto; } .lbl.sign.room.nobody:is(:hover, :focus-within) { z-index: 6; }
  .labels:not(.shaping) .lbl.sign.room.nobody:is(:hover, :focus-within) .hire { display: flex; }
  .lbl.sign .hire { display: flex; gap: 6px; align-items: center; justify-content: center; margin: 2px 0 1px; }
  .lbl.sign:not(.room) .hire { flex-wrap: wrap; max-width: 160px; margin-inline: auto; }
  .lbl.sign:not(.room) .hire small { flex-basis: 100%; }
  .lbl.sign .hire button { pointer-events: auto; cursor: pointer; font: inherit; font-size: 11px; font-weight: 600; letter-spacing: 0; padding: 3px 8px; border: 0; border-radius: 4px; background: var(--sign-ink); color: var(--sign); }
  .lbl.sign .hire button.opt { background: transparent; color: var(--sign-ink); box-shadow: inset 0 0 0 1px var(--sign-ink); }
  .lbl.sign .hire button:hover { filter: brightness(1.15); }
  .lbl.sign .hire button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .lbl.sign.room.break { background: var(--sign-break); color: var(--break-ink); }
  .lbl.sign.room.break small { color: var(--amber); }
  .lbl.agent .brk { margin-top: 3px; font-size: 11px; font-weight: 600; color: var(--amber); white-space: normal; }
  .labels.compact .lbl.agent .brk { display: block; }
</style>
</head>
<body>
<header>
  <h1>AI Office</h1>
  <span class="task" id="task">Waiting for a run…</span>
  <span class="pill" id="status" hidden></span>
  <span class="tkpill" id="ticket" hidden></span>
  <div class="nowline" id="nowline" hidden></div>
  <select id="runs" aria-label="Earlier work" hidden></select>
  <button type="button" class="btn" id="details" aria-expanded="false" aria-controls="side" hidden>Details</button>
</header>
<div id="app" class="empty">No runs yet. Start one with <code>ai-connectors run "your task"</code>.</div>
<template id="layout">
  <main>
    <div class="dbar" id="dsBar" role="toolbar" aria-label="Design" hidden>
      <b id="dsTitle">Design</b>
      <button type="button" class="btn" id="dsAddOne">+ Office</button>
      <button type="button" class="btn" id="dsUndo" title="Ctrl+Z" disabled>Undo</button>
      <button type="button" class="btn" id="dsRedo" title="Ctrl+Shift+Z" disabled>Redo</button>
      <button type="button" class="btn" id="dsArrange" title="Put the rooms together in one block">Arrange for me</button>
      <span class="saved" id="dsSay"></span>
      <button type="button" class="btn" id="placeIt">Place it for me</button>
      <span class="gap"></span>
      <span class="saved" id="dsSaved" aria-live="polite"></span>
      <span class="need" id="dsNeed" role="status" hidden><span id="dsNeedText"></span><button type="button" class="btn" id="dsNeedShow">Show</button></span>
      <button type="button" class="btn" id="dsStop">Cancel</button>
      <button type="button" class="btn go" id="dsDone">Done</button>
    </div>
    <section class="stage" id="stage">
      <div class="addbox" id="addBox" role="dialog" aria-label="New office" hidden>
        <label class="fld"><span id="dsAddTitle">New office</span> <input id="dsAddName" maxlength="40" placeholder="Name it yourself" autocomplete="off"></label>
        <details id="dsAddOffice" hidden><summary>What it does and how it works</summary>
          <label class="fld">What the office does <textarea id="dsAddPurpose" maxlength="300" rows="2" placeholder="In your own words"></textarea></label>
          <label class="fld">How it works <select id="dsAddFlow"><option value="simple">Work that isn't code, in its own folder</option><option value="development">Builds code on its own branch</option></select></label>
        </details>
        <div class="tip" id="dsRoomsTip" role="status"></div>
        <div class="row"><button type="button" class="btn go" id="dsAddGo">Add</button><button type="button" class="btn" id="dsAddCancel">Cancel</button></div>
      </div>
      <div class="viewbar" id="viewbar" role="group" aria-label="Look around">
        <button type="button" id="seeAll" title="See everything (0)" aria-label="See everything"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4"/></svg></button>
        <button type="button" id="zoomOut" title="Zoom out" aria-label="Zoom out"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12"/></svg></button>
        <button type="button" id="zoomIn" title="Zoom in" aria-label="Zoom in"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12M10 4v12"/></svg></button>
      </div>
      <div class="controls">
        <details id="viewmenu"><summary id="menuopen" title="Add an office or a worker, design the office, and change the view">Office menu</summary>
          <div class="menu" id="menuitems">
            <button type="button" id="addRoomBtn" title="Add a room">+ Room</button>
            <button type="button" id="addWorkerBtn" title="Add a worker">+ Worker</button>
            <button type="button" id="designOpen" title="Sizes, colors, themes and furniture">Design</button>
            <button type="button" id="replayOpen" hidden>Replay</button>
            <button type="button" id="compact" aria-pressed="false" title="Show only names and usage on the desks">Compact desks</button>
            <div class="turns" id="turns" role="group" aria-label="Turn the office">
              <button type="button" id="turnLeft" title="Turn left" aria-label="Turn left"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 4v4h4"/><path d="M4.6 8A6.5 6.5 0 1 1 4 12.5"/></svg></button>
              <button type="button" id="turnRight" title="Turn right" aria-label="Turn right"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 4v4h-4"/><path d="M15.4 8A6.5 6.5 0 1 0 16 12.5"/></svg></button>
              <button type="button" id="fromAbove" title="From above" aria-label="From above" aria-pressed="false"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="1"/><path d="M10 4v12M10 10h7"/></svg></button>
            </div>
          </div>
        </details>
        <button type="button" id="expand" aria-pressed="false" title="Make the office fill the window">Full screen</button>
      </div>
      <div class="notice" id="ask" role="status" hidden>
        <div><b id="askText"></b><div class="where" id="askWhere"></div></div>
        <button type="button" class="btn" id="askShow">Show the desk</button>
        <button type="button" class="btn go" id="askTicket" hidden></button>
      </div>
      <aside class="desk" id="desk" aria-label="Desk details" hidden></aside>
      <aside class="design" id="design" aria-label="Design the office" hidden>
        <div id="dsWhole">
          <div class="lh" id="dsPickLabel">Click a room in the office, or pick it here</div>
          <div class="kinds" id="dsPick" role="group" aria-labelledby="dsPickLabel"></div>
          <details class="part" open><summary>Theme</summary>
          <div class="themes" id="dsThemes"></div>
          </details>
          <details class="part" open><summary>Colors of the whole office</summary>
          <div id="dsAllLook" data-room-id="all"></div>
          </details>
        </div>
        <div id="dsOne" hidden>
          <button type="button" class="link" id="dsBack">&lsaquo; Whole office</button>
          <div id="dsMainBox" data-room-id="main">
            <label class="fld">Main office name <input id="dsMainName" maxlength="40" placeholder="The office"></label>
            <label class="fld">What happens in the main office <textarea id="dsMainAbout" maxlength="200" rows="2" placeholder="In your own words"></textarea></label>
            <div id="dsMainSize"></div>
            <div id="dsMainLook"></div>
          </div>
          <div id="dsRoomList"></div>
        </div>
        <details class="part"><summary>Furniture and corners</summary>
        <div class="kinds" id="dsCorners"></div>
        <div class="kinds" id="dsKinds"></div>
        <label class="chk"><input type="checkbox" id="dsClassic"> Keep the furniture the office comes with</label>
        </details>
        <div class="tip" id="dsTip">Pick something, then click the floor. Drag furniture or a desk to move it.</div>
        <div class="picked" id="dsPicked" hidden>
          <b id="dsPickedName"></b>
          <button type="button" class="btn" id="dsTurn">Turn</button>
          <button type="button" class="btn" id="dsRemove">Remove</button>
        </div>
        <div class="row">
          <button type="button" class="btn" id="dsReset">Start over</button>
        </div>
      </aside>
      <div class="replay" id="replay" hidden>
        <button type="button" class="btn" id="rpStart" aria-label="Back to the start">&#x23EE;</button>
        <button type="button" class="btn" id="rpBack" aria-label="Step back">&#x25C0;</button>
        <button type="button" class="btn" id="rpPlay" aria-label="Play">Play</button>
        <button type="button" class="btn" id="rpFwd" aria-label="Step forward">&#x25B6;</button>
        <input type="range" id="rpAt" min="0" max="0" value="0" aria-label="Where in the run">
        <span class="pos" id="rpPos"></span>
        <select id="rpSpeed" aria-label="Replay speed"><option value="1">1x</option><option value="2">2x</option><option value="4">4x</option></select>
        <button type="button" class="btn" id="rpExit">Back to now</button>
        <div class="say" id="rpSay" aria-live="polite"></div>
      </div>
      <div class="hint" id="hintBox"><span id="hint">Drag to move, right-drag to turn, scroll to zoom, double-click a room to go there.</span></div>
    </section>
    <section class="side" id="side">
      <div class="card">
        <h2>Where it stands</h2>
        <div id="phaseTitle"></div>
        <div class="phases" id="phases"></div>
        <div class="next" id="next"></div>
        <div id="findings"></div>
        <div class="reason" id="reason" hidden></div>
        <p class="statline"><span><b id="steps">0</b> steps</span><span id="plan-box"><b id="plan-used">&ndash;</b> <span id="plan-what">of your plan used</span></span><span id="cost-box" hidden><b id="api-cost">$0.00</b> <span id="cost-what">API cost</span></span></p>
      </div>
      <div class="card">
        <h2>Desks</h2>
        <ul class="desks" id="desks"></ul>
      </div>
      <div class="card">
        <h2>Usage</h2>
        <div id="usage"></div>
        <details class="spent" id="spent-box" hidden><summary id="spent-sum"></summary><ul id="spent"></ul></details>
      </div>
      <div class="card">
        <h2>What happened</h2>
        <ul class="feed" id="feed"></ul>
      </div>
    </section>
  </main>
</template>
<script>
${OFFICE_SCENE}
</script>
<script>
(function () {
  var selected = new URLSearchParams(location.search).get("run");
  var lastHolder = null;
  var mounted = false;
  var scene = null;
  var heard = {};
  // idle: the desks before any run, from the team itself (agents and team), so rooms can list them.
  var idle = null;
  var latest = null, view = null, deskId = null, askId = null, baseTitle = document.title;
  var rp = { on: false, at: 0, timer: null, data: null };
  var inApp = window.parent !== window;
  if (inApp) document.documentElement.classList.add("inapp");
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function $(id) { return document.getElementById(id); }
  // With a team, desks are numbered per CLI in member order and carry the member's name.
  // PM mode's steps for "Where it stands": the PM sizes, builds (alone or with devs), the app runs the tests, QA checks.
  function pmName(s) {
    var t = s.recipe.team; if (!t) return "the PM";
    var want = String(t.leadPlanner || "").toLowerCase();
    var lead = want && t.members.filter(function (m) { return m.name.toLowerCase() === want; })[0];
    var pm = lead || t.members.filter(function (m) { return m.roles.indexOf("plan") >= 0; })[0];
    return pm ? pm.name : "the PM";
  }
  function pmWorkers(s) {
    var names = [pmName(s)];
    (s.pm.calls || []).forEach(function (c) { if (c.name && names.indexOf(c.name) < 0) names.push(c.name); });
    return names;
  }
  function pmStepsOf(s) {
    var pm = pmName(s), calls = s.pm.calls || [];
    var who = function (jobs) { var n = []; calls.forEach(function (c) { if (jobs.indexOf(c.job) >= 0 && n.indexOf(c.name) < 0) n.push(c.name); }); return n; };
    var builders = who(["dev", "pm", "designer", "devops"]).filter(function (n) { return n !== pm; });
    var qa = who(["qa"]);
    return [
      { stage: "size", name: "size", by: pm, title: "Sizing the ticket" },
      { stage: "work", name: "build", by: [pm].concat(builders).join(" + "), title: "Building it" },
      // Past the test step with no test result: no test command was set, so nothing ran.
      { stage: "check", name: "tests", by: s.qa && s.qa.tests ? "the app" : (s.status === "done" || s.pm.stage === "qa" || s.pm.stage === "browser") ? "none set" : "the app", title: "Running the tests" },
      { stage: "qa", name: "QA", by: qa.join(" + ") || "nobody yet", title: "QA is checking it" },
    ].concat(s.pm.stage === "browser" || (s.qa && s.qa.browser && s.qa.browser.points.length) ? [{ stage: "browser", name: "browser", by: (s.qa && s.qa.browser && s.qa.browser.by) || "QA", title: "QA is testing it in the browser" }] : []);
  }
  var teamDesks = {};
  function setTeam(team) {
    teamDesks = {};
    if (!team) return;
    var n = {};
    team.members.forEach(function (m) { n[m.cli] = (n[m.cli] || 0) + 1; teamDesks[n[m.cli] > 1 ? m.cli + "#" + n[m.cli] : m.cli] = m; });
  }
  var ROLE_WORD = { plan: "plans", code: "codes", review: "reviews", answer: "answers" };
  var BACKUP_WORD = { plan: "planning", code: "coding", review: "reviews", answer: "answers" };
  function rolesOf(m, team) {
    if (!m) return null;
    var words = m.roles.map(function (r) { return ROLE_WORD[r] || r; });
    if (team.leadPlanner === m.name) words.unshift("leads planning");
    Object.keys(team.backups || {}).forEach(function (r) { if (team.backups[r] === m.name) words.push("backup for " + (BACKUP_WORD[r] || r)); });
    return words.join(", ");
  }
  function label(a, worker) {
    var m = teamDesks[worker > 1 ? a + "#" + worker : a];
    return m ? m.name : (a === "claude" ? "Claude" : a === "codex" ? "Codex" : LABELS[a] || a) + (worker > 1 ? " " + worker : "");
  }
  // Agents the person added (like ds-pro on DeepSeek) sit on a side of the room: ones that run through
  // Claude Code with Claude, the rest with Codex, at the desks Claude and Codex leave free. alias maps an
  // added agent's desk ("ds-pro#2") to the seat the room draws ("claude#2").
  var alias = {}, LABELS = {};
  function sideOf(a, r) {
    if (a === "claude" || a === "codex") return a;
    var c = (r.agents || {})[a] || {};
    return c.type === "codex" || c.type === "custom-api" ? "codex" : "claude";
  }
  function desksOf(a, r) {
    if (r.team) return r.team.members.filter(function (m) { return m.cli === a; }).length;
    return 1 + Math.min(2, (r.agents[a] && r.agents[a].helpers) || 0);
  }
  function buildAlias(r) {
    alias = {}; LABELS = {};
    var used = usedAgents(r), next = { claude: 1, codex: 1 };
    ["claude", "codex"].forEach(function (a) { if (used.indexOf(a) >= 0) next[a] += Math.max(1, desksOf(a, r)); });
    used.forEach(function (a) {
      if (a === "claude" || a === "codex") return;
      var side = sideOf(a, r), c = (r.agents || {})[a] || {};
      LABELS[a] = c.label || a;
      for (var w = 1; w <= Math.max(1, desksOf(a, r)); w++) {
        var n = next[side]++;
        if (n > 40) break;
        alias[w > 1 ? a + "#" + w : a] = n > 1 ? side + "#" + n : side;
      }
    });
  }
  // Once a run is over, the office seats today's team. shown maps each desk of the run to the desk its
  // member has now; a desk nobody in the team has is left out, so its work isn't put on someone else.
  var shown = null;
  function seatFor(id) { var seat = alias[id] || id; return shown ? shown[seat] || null : seat; }
  // "claude-opus-5-5:high" reads as "Opus 5.5 · high"; names it doesn't know stay as written.
  var MODELS = ${JSON.stringify(MODEL_CATALOG)};
  var EFFORT_WORD = { low: "low", medium: "medium", high: "high", xhigh: "extra high", max: "max" };
  function prettyModel(cli, spec) {
    if (!spec) return null;
    var m = /^(.*?)(?::(low|medium|high|xhigh|max))?$/i.exec(String(spec)), id = (m[1] || "").toLowerCase(), base = m[1] || "Default";
    (MODELS[cli] || []).forEach(function (f) {
      if (id === f.latest) base = f.name;
      f.versions.forEach(function (v) { if (v.id === id) base = f.name + " " + v.label; });
    });
    return m[2] ? base + " · " + EFFORT_WORD[m[2].toLowerCase()] : base;
  }
  function seatOf(e) { return seatFor(e.worker > 1 ? e.agent + "#" + e.worker : e.agent); }
  // ---- who walks over to whom ----
  function rawSeat(e) { return e.worker > 1 ? e.agent + "#" + e.worker : e.agent; }
  function leads(e) { return e.lead !== undefined ? e.lead : !(e.worker > 1); }
  // The hand-offs in a run, from its events: the first planner picks the task up at the board, planners bring
  // their plans to the one who merges them, the planner tells each coder its part, coders bring their parts
  // together and take the work to the reviewers, and a reviewer who found something walks back.
  // Each is { step, at, seat, board, stops: [{ seat, say, key }] }, with the run's own desk ids.
  function visitsOf(events, s, isTicket) {
    var out = [], done = [], begun = false;
    function add(e, from, say, board) {
      var to = rawSeat(e);
      if (!from || (from === to && !board)) return;
      var id = [e.step, e.phase, e.role, e.round || 0, e.merge ? "merge" : "", from].join(":"), v = out.filter(function (x) { return x.id === id; })[0];
      if (!v) { v = { id: id, step: e.step, at: e.at, seat: from, board: !!board, stops: [] }; out.push(v); }
      if (!v.stops.some(function (x) { return x.seat === to; })) v.stops.push({ seat: to, say: say, key: id + ">" + to });
    }
    function last(test) { for (var i = done.length - 1; i >= 0; i--) if (test(done[i])) return done[i]; return null; }
    function made(e) { return e.role !== "review" && leads(e); }
    events.forEach(function (e) {
      if (e.type === "step.finished") { done.push(e); return; }
      if (e.type !== "step.started") return;
      var kind = kindOf(s, e.phase), who = e.name || label(e.agent, e.worker), from, n;
      if (kind === "answer") return;
      if (!begun) {
        begun = true;
        add(e, rawSeat(e), (isTicket ? "New ticket: " : "New task: ") + clip(String(s.task).split("\n")[0], 60), true);
        return;
      }
      if (!done.length) return;
      if (e.role === "review") {
        from = last(function (d) { return made(d) && d.phase === e.phase; });
        add(e, from && rawSeat(from), kind === "plan" ? "Can you check the plan?" : "Ready for review");
      } else if (e.role === "fix") {
        // QA's own checks can send work back too; then no reviewer has anything to say.
        if (done[done.length - 1].role !== "review") return;
        n = function (d) { return (d.findings || []).filter(function (f) { return f.severity === "blocking"; }).length; };
        from = last(function (d) { return d.role === "review" && d.phase === e.phase && d.round === done[done.length - 1].round && n(d) > 0; }) || done[done.length - 1];
        add(e, rawSeat(from), n(from) > 1 ? n(from) + " things to fix" : "One thing to fix");
      } else if (e.merge || (!e.part && done[done.length - 1].part && done[done.length - 1].phase === e.phase)) {
        done.forEach(function (d) { if (d.phase === e.phase && d.role === "author" && (e.merge || d.part)) add(e, rawSeat(d), e.merge ? "Here's my plan" : "My part is ready"); });
      } else {
        from = last(made);
        if (from && from.phase !== e.phase) add(e, rawSeat(from), e.part ? who + ": " + clip(e.part, 60) : who + ", the plan is ready. Over to you");
      }
    });
    return out;
  }
  // end of visitsOf
  // The same with the desks as the office shows them, without anyone who has no desk now.
  function visitsNow(events, s, isTicket, agents) {
    return visitsOf(events, s, isTicket).map(function (v) {
      return { step: v.step, seat: seatFor(v.seat), board: v.board, fresh: !rp.on && Date.now() - Date.parse(v.at) < 12000,
        stops: v.stops.map(function (x) { return { seat: seatFor(x.seat), say: x.say, key: x.key }; }).filter(function (x) { return x.seat && agents[x.seat]; }) };
    }).filter(function (v) { return v.seat && agents[v.seat] && v.stops.length; });
  }
  function roleWord(role, kind) {
    if (role === "review") return kind === "plan" ? "reviewing the plan" : "reviewing the code";
    if (role === "fix") return kind === "plan" ? "revising the plan" : "fixing what the review found";
    return kind === "plan" ? "writing the plan" : kind === "answer" ? "answering" : "building";
  }
  // The one line on a working person's tag: what they do now, and the tokens the run used so far. The number
  // moves when an AI reports it, which some do only at the end of a step. A replay doesn't know it for each step.
  // now: what each person does this moment, as the app hears it from the AI's own output.
  function liveOf(s, e, events, now, name) {
    var kind = kindOf(s, e.phase), task = clip(String(s.task).split("\n")[0].replace(/^T-\d+ · /, ""), 60);
    var verb = e.role === "review" ? "Checking" : e.role === "fix" ? "Fixing" : kind === "plan" ? "Planning" : kind === "answer" ? "Answering" : "Building";
    // A PM's session is saved when it ends; its count so far is in the events.
    var told = s.pm ? events.filter(function (x) { return x.type === "pm.tokens"; }).pop() : null;
    var n = rp.on ? 0 : s.pm ? Math.max(s.pm.tokens || 0, told ? told.tokens : 0) : Object.keys(s.cost || {}).reduce(function (sum, a) { return sum + (s.cost[a].tokens || 0); }, 0);
    return { text: !rp.on && now && now.by[name] ? now.by[name] : e.merge ? "Merging the plans" : e.part ? verb + " " + e.part : verb + ": " + task,
      tokens: !n ? "" : n >= 1000000 ? Math.round(n / 100000) / 10 + "m" : n >= 1000 ? Math.round(n / 1000) + "k" : String(n) };
  }
  function stepDone(role, phase) {
    if (role === "review") return "reviewed the " + phase;
    if (role === "fix") return "made fixes to the " + phase;
    return "finished the " + phase;
  }
  function timeOf(iso) { try { return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); } catch (e) { return ""; } }

  function mount() {
    if (mounted) return;
    var app = $("app");
    app.className = "";
    app.innerHTML = "";
    app.appendChild($("layout").content.cloneNode(true));
    mounted = true;
    if (inApp) {
      // The step stays in sight above the office, also with the drawer closed. The plan share is at the top of every tab.
      $("nowline").appendChild($("phaseTitle"));
      $("nowline").hidden = $("details").hidden = false;
      $("details").addEventListener("click", function () {
        $("details").setAttribute("aria-expanded", document.body.classList.toggle("details") ? "true" : "false");
      });
    }
    scene = window.OfficeScene.mount($("stage"), {
      onPick: function (id) { openDesk(id === deskId ? null : id); },
      design: design, onDesign: function (d) { saveDesign(d); syncDesignPanel(); }, onSelect: showPicked, onHire: hire, onRoom: showRoom, onDraft: showDraft,
      onView: function (v) { $("fromAbove").setAttribute("aria-pressed", v.above ? "true" : "false"); }
    });
    paintStage();
    buildDesignPanel();
    followNow();
    $("designOpen").addEventListener("click", function () { setDesigning(true); });
    $("dsAddOne").addEventListener("click", openAddRoom);
    $("dsAddOne").textContent = inApp ? "+ Office" : "+ Room";
    $("dsStop").addEventListener("click", stopDraw);
    // What waits on you is answered on the usual screen, so that comes back first. The app says which it is.
    $("dsNeedShow").addEventListener("click", function () {
      back = false; stopDraw(); setDesigning(false); if (inApp) { if (document.body.classList.contains("big")) setBig(false); try { window.parent.postMessage({ type: "ai-connectors:show-need" }, location.origin); } catch (e) {} }
    });
    $("dsDone").addEventListener("click", function () { setDesigning(false); });
    $("dsTurn").addEventListener("click", function () { scene.turn(); });
    $("dsRemove").addEventListener("click", function () { scene.remove(); });
    $("dsClassic").addEventListener("change", function (e) { var d = scene.design(); d.classic = e.target.checked; saveDesign(setD(d)); });
    $("dsReset").addEventListener("click", function () {
      if (!window.confirm("Start over with the office as it came? Your theme, colors, room shapes, furniture and desk spots go back to how they were.")) return;
      saveDesign(setD({})); syncDesignPanel(); paintStage(); scene.seeAll();
    });
    $("dsThemes").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-theme]"); if (!b) return;
      var d = scene.design(); d.theme = b.getAttribute("data-theme"); saveDesign(setD(d)); syncDesignPanel(); paintStage();
    });
    function armKind(e) {
      var b = e.target.closest("button[data-kind]"); if (!b) return;
      var k = b.getAttribute("data-kind");
      scene.arm(b.getAttribute("aria-pressed") === "true" ? null : k);
    }
    $("dsKinds").addEventListener("click", armKind);
    $("dsCorners").addEventListener("click", armKind);
    $("dsUndo").addEventListener("click", function () { step(past, future); });
    $("dsRedo").addEventListener("click", function () { step(future, past); });
    $("dsArrange").addEventListener("click", function () { scene.shape("arrange"); });
    $("dsBack").addEventListener("click", function () { scene.pickRoom(null); });
    $("dsPick").addEventListener("click", function (e) { var b = e.target.closest("button[data-pick]"); if (b) { scene.pickRoom(b.getAttribute("data-pick")); $("dsBack").focus(); } });
    // Your rooms: names, what happens there, who works there and the break room. Typing saves as you go.
    // Without offices, the main office's name is the picture's own. With offices, it is the main office's, saved when you leave the field.
    function mainField() { if (officeMode()) return; var d = scene.design(); d.main.name = $("dsMainName").value; d.main.about = $("dsMainAbout").value; saveDesign(setD(d), "main"); }
    function mainOffice() { if (officeMode() && inApp) companyCall("PUT", "/" + company.offices[0].id, { name: $("dsMainName").value, purpose: $("dsMainAbout").value }).then(renderRoomList, function () {}); }
    $("dsMainName").addEventListener("input", mainField);
    $("dsMainAbout").addEventListener("input", mainField);
    $("dsMainName").addEventListener("change", mainOffice);
    $("dsMainAbout").addEventListener("change", mainOffice);
    // Adding a room: draw it on the floor, then name it.
    $("addRoomBtn").addEventListener("click", function () { openAddRoom(); });
    $("addRoomBtn").textContent = inApp ? "+ Office" : "+ Room";
    $("dsAddTitle").textContent = inApp ? "New office" : "New room";
    $("dsAddOffice").hidden = !inApp;
    $("placeIt").addEventListener("click", function () { scene.placeDraft(); });
    // + Worker only makes sense inside the app, which owns the team settings.
    $("addWorkerBtn").hidden = !inApp;
    $("addWorkerBtn").addEventListener("click", function () {
      stopDraw();
      try { window.parent.postMessage({ type: "ai-connectors:add-worker" }, location.origin); } catch (e) {}
    });
    syncRoomLimit();
    $("dsAddCancel").addEventListener("click", stopDraw);
    $("dsAddName").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); $("dsAddGo").click(); } });
    $("dsAddGo").addEventListener("click", function () {
      if (inApp) return addOffice();
      var id = scene.keepDraft(), d = scene.design();
      d.rooms.forEach(function (r) { if (r.id === id) r.name = $("dsAddName").value; });
      saveDesign(setD(d), false); stopDraw();
    });
    // A room's size, games and look, the main office's and the whole office's. Each change saves and redraws the panel.
    ["dsAllLook", "dsMainBox"].forEach(function (id) {
      $(id).addEventListener("change", function (e) { lookChange(e); });
      $(id).addEventListener("input", lookPreview);
      $(id).addEventListener("click", function (e) { if (!paintPress(e)) addFromCard(e); });
    });
    $("dsRoomList").addEventListener("input", lookPreview);
    function lookOfDesign(d, id) {
      var o = id === "all" ? d : id === "main" ? d.main : d.rooms.filter(function (x) { return x.id === id; })[0];
      if (!o) return null;
      o.look = o.look || {};
      return o.look;
    }
    // One part of a look. A room colored before you could pick any color keeps the part you didn't touch.
    function setLook(look, f, v) {
      if (look.color && f !== "floor" && f !== "top") {
        var hex = (window.OfficeScene.looks.colors.filter(function (c) { return c.id === look.color; })[0] || {}).hex;
        if (f === "ground" && !v) { look.wall = look.wall || hex; delete look.color; }
        if (f === "wall" && !v) delete look.color;
      }
      if (f === "top") delete look.desk;
      if (v) look[f] = v; else delete look[f];
    }
    function withLook(e, f, v) {
      var box = e.target.closest("[data-room-id]"), d = scene.design(), id = box && box.getAttribute("data-room-id"), look = box && lookOfDesign(d, id);
      if (look) setLook(look, f, v);
      return look ? { d: d, id: id } : null;
    }
    // While the color picker is open the office shows the color; it is saved once, when you close it.
    function lookPreview(e) {
      var f = e.target.getAttribute("data-f"), to = e.target.type === "color" && withLook(e, f, e.target.value);
      if (to) setD(to.d);
    }
    function lookChange(e) {
      var f = e.target.getAttribute("data-f"), box = e.target.closest("[data-room-id]");
      if (!box) return true;
      if (f === "w" || f === "d") {
        var id = box.getAttribute("data-room-id"), p = planOf(id), w = Number(box.querySelector('[data-f="w"]').value), dd = Number(box.querySelector('[data-f="d"]').value);
        var ok = w > 0 && dd > 0 && scene.shape("size", id, w, dd);
        if (!ok) { syncDesignPanel(); var t = document.querySelector("#dsOne .sizetip"); if (t) t.textContent = "That doesn't fit: its people need " + (p && p.cap != null ? "their desks" : "the room") + ", and the main office stays where it is."; }
        refocus(id, f);
        return true;
      }
      if (["wall", "ground", "top", "floor"].indexOf(f) < 0) return false;
      var to = withLook(e, f, e.target.value === "same" ? "" : e.target.value);
      if (to) { saveDesign(setD(to.d)); syncDesignPanel(); refocus(to.id, f); }
      return true;
    }
    // A ready-made style, a suggested color, or back to how it was.
    function paintPress(e) {
      var b = e.target.closest("button[data-style], button[data-set]"); if (!b) return false;
      var to, name = b.getAttribute("data-style"), f = b.getAttribute("data-set");
      if (f) to = withLook(e, f, b.getAttribute("data-v"));
      else {
        var st = window.OfficeScene.styles.filter(function (x) { return x.id === name; })[0], box = e.target.closest("[data-room-id]"), d = scene.design();
        var look = lookOfDesign(d, box.getAttribute("data-room-id")); if (!look) return true;
        delete look.color; delete look.desk;
        ["wall", "ground", "top", "floor"].forEach(function (k) { look[k] = st[k]; });
        to = { d: d, id: box.getAttribute("data-room-id") };
      }
      if (to) {
        var sel = f ? '[data-set="' + f + '"][data-v="' + b.getAttribute("data-v") + '"]' : '[data-style="' + name + '"]';
        saveDesign(setD(to.d)); syncDesignPanel();
        var again = boxFor(to.id).querySelector(sel) || boxFor(to.id).querySelector('[data-f="' + f + '"]'); if (again) again.focus();
      }
      return true;
    }
    function boxFor(id) { return id === "all" ? $("dsAllLook") : id === "main" ? $("dsMainBox") : $("dsRoomList").querySelector('[data-room-id="' + id + '"]'); }
    function addFromCard(e) {
      var b = e.target.closest("button[data-add]"); if (!b) return false;
      var box = b.closest("[data-room-id]"), id = box.getAttribute("data-room-id"), d = scene.addItem(b.getAttribute("data-add"), id === "main" ? null : id);
      var say = box.querySelector(".addsay");
      if (say) say.textContent = d ? "Added. Drag it in the office to move it." : "There's no free spot left in this room for that.";
      return true;
    }
    // After a card is drawn again, the control you just used keeps the focus.
    function refocus(id, f, value) {
      var box = boxFor(id);
      if (!box) return;
      var el = box.querySelector('[data-f="' + f + '"]' + (f === "agent" || f === "game" ? '[value="' + value + '"]' : ""));
      if (el) el.focus();
    }
    $("dsRoomList").addEventListener("input", function (e) {
      var box = e.target.closest("[data-room-id]"); if (!box) return;
      var d = scene.design(), r = d.rooms.filter(function (x) { return x.id === box.getAttribute("data-room-id"); })[0];
      if (!r) return;
      var f = e.target.getAttribute("data-f");
      // An office's name and purpose are saved with the company when you leave the field.
      if (r.office) return;
      if (f === "name") r.name = e.target.value;
      else if (f === "about") r.about = e.target.value;
      else return;
      saveDesign(setD(d), r.id + f);
      var title = box.querySelector(".top b"); if (title && f === "name") title.textContent = e.target.value.trim() || "Room " + (d.rooms.indexOf(r) + 1);
    });
    $("dsRoomList").addEventListener("change", function (e) {
      var box = e.target.closest("[data-room-id]"); if (!box) return;
      var d = scene.design(), id = box.getAttribute("data-room-id"), r = d.rooms.filter(function (x) { return x.id === id; })[0];
      if (!r) return;
      var f = e.target.getAttribute("data-f");
      if (lookChange(e)) return;
      if (r.office && (f === "name" || f === "about")) {
        var said = {}; said[f === "name" ? "name" : "purpose"] = e.target.value;
        companyCall("PUT", "/" + r.office, said).then(function () { renderRoomList(); refocus(id, f, e.target.value); }, function () {});
        return;
      }
      if (r.office && f === "web") {
        companyCall("PUT", "/" + r.office, { web: e.target.checked }).then(function () { renderRoomList(); refocus(id, f); }, function () { e.target.checked = !e.target.checked; });
        return;
      }
      if (r.office && f === "agent") {
        // Ticking someone puts them in this office; unticking sends them back to the main office.
        companyCall("PUT", "/" + (e.target.checked ? r.office : company.offices[0].id) + "/members", { name: e.target.value })
          .then(function () { renderRoomList(); refocus(id, f, e.target.value); }, function () {});
        return;
      }
      if (f === "game") {
        var games = r.games ? r.games.slice() : ["arcade"];
        games = games.filter(function (g) { return g !== e.target.value; });
        if (e.target.checked) games.push(e.target.value);
        r.games = games;
      } else if (f === "break") {
        // One break room: making this one the break room makes any other a work room again.
        d.rooms.forEach(function (x) { if (x.kind === "break") x.kind = "work"; });
        r.kind = e.target.checked ? "break" : "work";
        if (r.kind === "break") r.agents = [];
      } else if (f === "agent") {
        var who = e.target.value, k = who.toLowerCase();
        // An agent works in one room: ticking it here takes it out of any other.
        d.rooms.forEach(function (x) { x.agents = x.agents.filter(function (n) { return n.toLowerCase() !== k; }); });
        if (e.target.checked) r.agents.push(who);
      } else return;
      saveDesign(setD(d)); renderRoomList();
      refocus(id, f, e.target.value);
    });
    $("dsRoomList").addEventListener("click", function (e) {
      if (paintPress(e) || addFromCard(e)) return;
      var b = e.target.closest("button[data-act]"); if (!b) return;
      var box = b.closest("[data-room-id]"), d = scene.design(), id = box.getAttribute("data-room-id"), i = -1;
      d.rooms.forEach(function (x, j) { if (x.id === id) i = j; });
      if (i < 0) return;
      var act = b.getAttribute("data-act");
      if (act === "remove" && d.rooms[i].office) {
        var o = d.rooms[i], home = company.offices[0].name;
        if (!window.confirm("Remove the " + (o.name || "office") + " office? Its people move to " + home + ", and furniture you put in its room goes too.")) return;
        companyCall("DELETE", "/" + o.office).then(function () { renderRoomList(); }, function () {});
        return;
      }
      if (act === "remove") {
        var r = d.rooms[i];
        if (r.kind === "break") return;
        if ((r.name || r.about || r.agents.length) && !window.confirm("Take out " + (r.name || "this room") + "? Its agents go back to the main office, and furniture you put in it goes too.")) return;
        d.rooms.splice(i, 1);
      } else return;
      saveDesign(setD(d)); renderRoomList();
    });
    $("expand").addEventListener("click", function () { setBig(!document.body.classList.contains("big")); });
    // A choice in the Office menu closes it, but not a turn: you often press that more than once.
    $("viewmenu").addEventListener("click", function (e) { if (e.target.closest(".menu > button")) $("viewmenu").open = false; });
    document.addEventListener("click", function (e) { if ($("viewmenu").open && !e.target.closest("#viewmenu")) $("viewmenu").open = false; });
    $("turnLeft").addEventListener("click", function () { scene.turnBy(-1); });
    $("turnRight").addEventListener("click", function () { scene.turnBy(1); });
    $("fromAbove").addEventListener("click", function () { scene.above(); });
    $("seeAll").addEventListener("click", function () { scene.seeAll(); });
    $("zoomIn").addEventListener("click", function () { scene.zoomBy(1.2); });
    $("zoomOut").addEventListener("click", function () { scene.zoomBy(1 / 1.2); });
    $("compact").addEventListener("click", function () { scene.setCompact(!scene.isCompact()); syncCompact(); });
    // Room for the desk panel on the left, on a stage wide enough to show both.
    function panelRoom() { var st = $("stage"); return st && st.clientWidth > 760 ? 170 : 0; }
    $("askTicket").addEventListener("click", function () {
      if (askTicket) { try { window.parent.postMessage({ type: "ai-connectors:ticket", id: askTicket.id, ask: askTicket.ask }, location.origin); } catch (e) {} }
    });
    $("askShow").addEventListener("click", function () { if (askId) { scene.focus(askId, panelRoom()); openDesk(askId); } });
    $("desk").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-act]"); if (!b) return;
      if (b.getAttribute("data-act") === "close") openDesk(null);
      else if (deskId) scene.focus(deskId, panelRoom());
    });
    $("desks").addEventListener("click", function (e) { var li = e.target.closest("li[data-id]"); if (li) { scene.focus(li.getAttribute("data-id"), panelRoom()); openDesk(li.getAttribute("data-id")); } });
    $("desks").addEventListener("keydown", function (e) {
      var li = e.target.closest("li[data-id]");
      if (li && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); scene.focus(li.getAttribute("data-id"), panelRoom()); openDesk(li.getAttribute("data-id")); }
    });
    document.addEventListener("keydown", function (e) {
      if (designing && (e.ctrlKey || e.metaKey) && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && /^[zy]$/i.test(e.key)) {
        e.preventDefault();
        if (e.shiftKey || e.key.toLowerCase() === "y") step(future, past); else step(past, future);
        return;
      }
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // While you design or draw, the first press lets go of what you have in hand and the next one closes it.
      if ($("viewmenu").open) { $("viewmenu").open = false; $("menuopen").focus(); }
      else if (drawing) { if (!scene.drop()) stopDraw(); }
      else if (designing) { if (!scene.drop()) setDesigning(false); }
      else if (deskId) openDesk(null);
      else if (document.body.classList.contains("big")) setBig(false);
    });
    $("replayOpen").addEventListener("click", startReplay);
    $("rpExit").addEventListener("click", stopReplay);
    $("rpStart").addEventListener("click", function () { pause(); seek(0); });
    $("rpBack").addEventListener("click", function () { pause(); seek(rp.at - 1); });
    $("rpFwd").addEventListener("click", function () { pause(); seek(rp.at + 1); });
    $("rpPlay").addEventListener("click", function () { if (rp.timer) pause(); else play(); });
    $("rpAt").addEventListener("input", function (e) { pause(); seek(Number(e.target.value)); });
    $("rpSpeed").addEventListener("change", function () { if (rp.timer) { pause(); play(); } });
  }
  function syncCompact() { $("compact").setAttribute("aria-pressed", scene.isCompact() ? "true" : "false"); }

  // ---- a bigger office ----
  // In the app, the window around the office makes room for it too.
  function setBig(on) {
    document.body.classList.toggle("big", on);
    $("expand").setAttribute("aria-pressed", on ? "true" : "false");
    $("expand").textContent = on ? "Exit full screen" : "Full screen";
    $("expand").title = on ? "Back to the usual size" : "Make the office fill the window";
    if (inApp) { try { window.parent.postMessage({ type: "ai-connectors:office-big", on: on }, location.origin); } catch (e) {} }
    if (latest && !rp.on) render(latest);
  }
  // Something that needs you still shows while you design. The app knows about every office and ticket.
  function showNeed(text) { $("dsNeed").hidden = !text; $("dsNeedText").textContent = text || ""; }
  window.addEventListener("message", function (e) {
    if (e.origin === location.origin && e.data && e.data.type === "ai-connectors:needs" && $("dsNeed")) showNeed(String(e.data.text || ""));
    if (e.origin === location.origin && e.data && e.data.type === "ai-connectors:office-big" && e.data.from === "app" && $("expand")) {
      if (!e.data.on && small !== null) { small = true; back = false; stopDraw(); if (designing) setDesigning(false); } else setBig(!!e.data.on);
    }
  });

  // The app says when the team changed, so new people sit down at once instead of at the next look.
  window.addEventListener("message", function (e) {
    if (e.origin === location.origin && e.data && e.data.type === "ai-connectors:team") refreshCompany();
  });

  // ---- designing the office ----
  // Saved for this project by the app, or in this browser for the office you open from the terminal.
  var design = null, designing = false, DKEY = "ai-connectors-office-design", saveTimer = null;
  function loadDesign() {
    return fetch("api/design").then(function (r) { if (!r.ok) throw new Error("no design"); return r.json(); })
      .catch(function () { try { return JSON.parse(localStorage.getItem(DKEY) || "null"); } catch (e) { return null; } });
  }
  // ---- the company: offices from ai-connectors.yaml, and who works in which ----
  // The picture follows it: every design change goes through followOffices, and so does each new reading of it.
  var company = null, companyKey = "", designLoaded = false;
  function officeMode() { return !!(company && company.offices && company.offices.length); }
  // Offices are made in the app, which saves them; the office you open from the terminal only shows them.
  function canAdd() { return inApp || !officeMode(); }
  function setD(d) { return scene.setDesign(window.OfficeScene.followOffices(d, company)); }
  // What an office that needs someone says on its sign. Only the app can hire, so elsewhere it has no button.
  var NEEDS = { pm: ["Needs a project manager", "Add a project manager"], worker: ["No workers yet", "Add a worker"] };
  function showHiring() {
    var out = {}, main = officeMode() ? company.offices[0].id : "", inIt = (companyTeam || []).filter(function (m) { return (m.office || main) === main; });
    if (officeMode()) company.offices.forEach(function (o, i) {
      var n = NEEDS[o.needs]; if (n) out[i ? o.id : "main"] = { text: n[0], nobody: o.needs === "worker", jobs: inApp ? [{ id: o.needs === "pm" ? "pm" : "", name: n[1] }] : [] };
    });
    // The main office can take a developer and QA too, and says so once it takes tickets, until the first run.
    if (out.main && inApp) [["code", "fullstack", "Developer"], ["review", "qa", "QA"]].forEach(function (x) {
      if (!inIt.some(function (m) { return m.roles.indexOf(x[0]) >= 0; })) out.main.jobs.push({ id: x[1], name: x[2], optional: true });
    });
    if (main && !out.main && inIt.length && !latest) out.main = { text: "Ready for tickets", jobs: [] };
    scene.hiring(out);
  }
  function hire(office, job) {
    try { window.parent.postMessage({ type: "ai-connectors:add-worker", office: office === "main" ? "" : office, job: job }, location.origin); } catch (e) {}
  }
  function followNow() {
    if (!scene || !designLoaded) return;
    showHiring();
    var before = JSON.stringify(scene.design()), d = setD(scene.design());
    // A project that opens its office for the first time starts with its offices in one block.
    if (fresh && officeMode()) { fresh = false; scene.shape("arrange"); past = []; syncSteps(); }
    else if (JSON.stringify(d) !== before) saveDesign(d, false);
    syncRoomLimit();
    if (designing && !$("design").contains(document.activeElement)) syncDesignPanel();
  }
  function refreshCompany() {
    return fetch("api/team").then(function (r) { return r.ok ? r.json() : null; }).then(function (r) {
      if (!r || !r.company) return;
      companyTeam = r.team ? r.team.members : null; companyAgents = r.agents || {};
      if (idle && !latest) seatIdle(r);
      var key = JSON.stringify(r.company);
      if (key === companyKey) return;
      companyKey = key; company = r.company; followNow();
    }).catch(function () {});
  }
  // A change to the offices, saved by the app; the answer is the company as it is now.
  // A change that needs your yes first is asked on the app's page around this one, then sent again.
  function companyCall(method, path, body) {
    return companySend(method, path, body).catch(function (e) {
      if (!e || !e.ask || !window.parent.askFirst) throw e;
      return window.parent.askFirst(e.ask).then(function (yes) {
        if (!yes) throw new Error("Nothing was changed.");
        var again = Object.assign({}, body); again.allow = (again.allow || []).concat(e.ask.id);
        return companyCall(method, path, again);
      });
    }).catch(function (e) { $("dsRoomsTip").textContent = String(e && e.message || e); throw e; });
  }
  function companySend(method, path, body) {
    return fetch("api/offices" + path, { method: method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) { var e = new Error(j && j.error ? j.error : "Couldn't save that."); e.ask = j && j.ask; throw e; } return j; }); })
      .then(function (c) {
        company = { offices: c.offices, members: c.members }; companyKey = JSON.stringify(company);
        $("dsRoomsTip").textContent = ""; followNow(); return c;
      });
  }
  function addOffice() {
    var name = $("dsAddName").value.trim();
    if (!name) { $("dsRoomsTip").textContent = "Give the office a name first."; $("dsAddName").focus(); return; }
    var d = scene.design(), body = { name: name, purpose: $("dsAddPurpose").value, flow: $("dsAddFlow").value };
    if (!officeMode()) body.main = { name: d.main.name, purpose: d.main.about };
    $("dsAddGo").disabled = true;
    companyCall("POST", "", body).then(function (c) {
      var made = scene.design().rooms.filter(function (r) { return r.office === c.added; })[0];
      if (made) scene.keepDraft(made.id);
      stopDraw();
    }, function () {}).then(function () { $("dsAddGo").disabled = false; });
  }
  // Drawing a new office: + Office shows the floor from above, you drag its shape, and its name is asked beside it.
  // back: Design was open before, and opens again after.
  var drawing = false, back = false;
  function openAddRoom() {
    if (!scene || scene.design().rooms.length >= window.OfficeScene.maxRooms) return;
    if (!canAdd()) { $("hint").textContent = "Add offices in the app, or with ai-connectors offices add."; return; }
    back = designing; drawing = true;
    if (designing) setDesigning(false);
    openDesk(null); syncWide(); scene.draw(true);
    $("hint").textContent = "Drag on the floor to draw the new " + (inApp ? "office" : "room") + ".";
  }
  function stopDraw() {
    if (!drawing) return;
    drawing = false; scene.draw(false);
    $("addBox").hidden = true;
    $("dsAddName").value = ""; $("dsAddPurpose").value = ""; $("dsAddFlow").value = "simple"; $("dsAddOffice").open = false; $("dsRoomsTip").textContent = "";
    $("hint").textContent = HINT;
    if (back) { back = false; setDesigning(true); } else syncWide();
  }
  // The room you drew, by where it is on screen; none while it is too small, or when you started inside another room.
  function showDraft(at, blocked) {
    $("addBox").hidden = !at;
    $("hint").textContent = at ? "Draw it again to change its shape." : blocked ? "Rooms can't overlap. Start on an empty spot." : "Drag on the floor. An office is at least 4 by 4 m.";
    if (!at) return;
    var st = $("stage"), bx = $("addBox"), wide = bx.offsetWidth, x = at.x1 + 12;
    if (x + wide > st.clientWidth - 8) x = at.x0 - wide - 12;
    if (x < 8) x = Math.max(8, st.clientWidth - wide - 8);
    bx.style.left = x + "px"; bx.style.top = Math.max(8, Math.min(at.y0, st.clientHeight - bx.offsetHeight - 56)) + "px";
    $("dsAddName").focus();
  }
  function syncRoomLimit() {
    if (!scene || !$("addRoomBtn")) return;
    var full = scene.design().rooms.length >= window.OfficeScene.maxRooms;
    $("addRoomBtn").disabled = full;
    $("addRoomBtn").title = full ? "The office can have " + window.OfficeScene.maxRooms + " rooms" : inApp ? "Add an office" : "Add a room";
  }
  function savedSay(t) { if ($("dsSaved")) $("dsSaved").textContent = t; }
  // Undo and Redo while the office is open. key: changes to the same field while you type are one step; false: not yours to undo.
  var past = [], future = [], stepKey = null, fresh = false;
  function syncSteps() { $("dsUndo").disabled = !past.length; $("dsRedo").disabled = !future.length; }
  function step(from, to) {
    if (!from.length) return;
    to.push(JSON.stringify(scene.design())); stepKey = null;
    var d = setD(JSON.parse(from.pop()));
    saveDesign(d, false); syncDesignPanel(); paintStage(); syncSteps();
  }
  function saveDesign(d, key) {
    var was = JSON.stringify(design || {});
    if (key !== false && was !== JSON.stringify(d)) {
      if (!key || key !== stepKey) { past.push(was); if (past.length > 60) past.shift(); }
      stepKey = key || null; future = []; syncSteps();
    }
    design = d;
    syncRoomLimit();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      fetch("api/design", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(d) })
        .then(function (r) { if (!r.ok) throw new Error("no"); savedSay("Saved for this project."); })
        .catch(function () {
          try { localStorage.setItem(DKEY, JSON.stringify(d)); savedSay("Saved in this browser."); } catch (e) { savedSay("Couldn't save the design."); }
        });
    }, 350);
  }
  function paintStage() {
    var bg = scene && scene.themeBackground ? scene.themeBackground() : "#173440";
    $("stage").style.setProperty("--room", bg);
  }
  function buildDesignPanel() {
    $("dsThemes").innerHTML = window.OfficeScene.themes.map(function (t) {
      return '<button type="button" class="btn" data-theme="' + esc(t.id) + '" aria-pressed="false"><span class="sw">' +
        t.swatch.map(function (c) { return '<i style="background:' + esc(c) + '"></i>'; }).join("") + "</span>" + esc(t.name) + "</button>";
    }).join("");
    function kindButtons(group) {
      return window.OfficeScene.kinds.filter(function (k) { return (k.group || "furniture") === group; }).map(function (k) {
        return '<button type="button" class="btn" data-kind="' + esc(k.id) + '" aria-pressed="false">' + esc(k.name) + "</button>";
      }).join("");
    }
    $("dsKinds").innerHTML = kindButtons("furniture");
    $("dsCorners").innerHTML = kindButtons("room");
    syncDesignPanel();
  }
  // The agents you can put in a room: everyone at a desk in this project, by the name you gave them.
  function teamNames() {
    var out = [], seen = view && view.agents ? view.agents : idle ? idle.agents : null;
    // Before any run the desks come from the team itself, so agents you just named can go in a room.
    if (seen) Object.keys(seen).forEach(function (id) {
      var st = seen[id];
      if (st && !st.unused && st.name && out.indexOf(st.name) < 0) out.push(st.name);
    });
    // In the order of the Team page, when there is a team.
    var team = companyTeam ? { members: companyTeam } : view && view.data ? view.data.state.recipe.team : idle ? idle.team : null, order = team ? team.members.map(function (m) { return m.name; }) : [];
    return out.sort(function (a, b) { var i = order.indexOf(a), j = order.indexOf(b); return (i < 0 ? 999 : i) - (j < 0 ? 999 : j); });
  }
  var FLOW_WORDS = { simple: "Work that isn't code, in its own folder", development: "Builds code on its own branch" };
  function renderRoomList() {
    var d = scene.design(), names = teamNames(), where = {}, offices = officeMode(), main = offices ? company.offices[0] : null, byId = {};
    if (offices) {
      company.offices.forEach(function (o) { byId[o.id] = o; });
      names = company.members.map(function (m) { return m.name; });
      company.members.forEach(function (m) { if (m.office !== main.id) where[m.name.toLowerCase()] = d.rooms.filter(function (r) { return r.office === m.office; })[0]; });
    } else d.rooms.forEach(function (r) { r.agents.forEach(function (n) { where[n.toLowerCase()] = r; }); });
    // Leave a field you are typing in alone.
    if (document.activeElement !== $("dsMainName")) $("dsMainName").value = d.main.name;
    if (document.activeElement !== $("dsMainAbout")) $("dsMainAbout").value = d.main.about;
    // With offices, the main office's name is saved with the project, so the office from the terminal only shows it.
    $("dsMainName").disabled = $("dsMainAbout").disabled = offices && !inApp;
    $("dsMainBox").hidden = roomPicked !== "main";
    $("dsRoomList").innerHTML = d.rooms.map(function (r, i) {
      if (r.id !== roomPicked) return "";
      var title = r.name || "Room " + (i + 1), who, office = r.office ? byId[r.office] : null, edit = !office || inApp;
      if (r.kind === "break") who = '<div class="tip">Agents that reach their 5-hour or weekly limit wait here, with a timer that shows when the limit resets.</div>';
      else if (!names.length) who = '<div class="tip">Add agents on the Team page, then pick who works here.</div>';
      else if (office && !inApp) {
        var here = company.members.filter(function (m) { return m.office === r.office; }).map(function (m) { return esc(m.name); });
        who = '<div class="tip">' + (here.length ? "Works here: " + here.join(", ") : "Nobody works here yet.") + "</div>";
      } else who = '<div class="who" role="group" aria-label="Who works in ' + esc(title) + '">' + names.map(function (n) {
        var at = where[n.toLowerCase()], mine = at && at.id === r.id;
        return '<label' + (at && !mine ? ' class="elsewhere" title="Works in ' + esc(at.name || "another room") + ' now"' : "") + '><input type="checkbox" data-f="agent" value="' + esc(n) + '"' + (mine ? " checked" : "") + "> " + esc(n) + "</label>";
      }).join("") + "</div>";
      var games = "";
      if (r.kind === "break") {
        var picked = r.games || ["arcade"];
        games = '<div class="look"><div class="lh" id="gm-' + esc(r.id) + '">Games in the break room</div><div class="games" role="group" aria-labelledby="gm-' + esc(r.id) + '">' +
          window.OfficeScene.games.map(function (g) {
            return '<label><input type="checkbox" data-f="game" value="' + esc(g.id) + '"' + (picked.indexOf(g.id) >= 0 ? " checked" : "") + "> " + esc(g.name) + "</label>";
          }).join("") + "</div></div>";
      }
      // Every office has its break room, so it has no button to take it out; an office leaves only from the app.
      var remove = r.kind === "break" || (office && !inApp) ? "" :
        '<button type="button" class="btn" data-act="remove" aria-label="' + (office ? "Remove the " + esc(title) + " office" : "Take out " + esc(title)) + '">Remove</button>';
      var fields = office
        ? '<label class="fld">Office name <input data-f="name" maxlength="40" value="' + esc(r.name) + '"' + (edit ? "" : " disabled") + "></label>" +
          '<label class="fld">What the office does <textarea data-f="about" maxlength="300" rows="2" placeholder="In your own words"' + (edit ? "" : " disabled") + ">" + esc(office.purpose) + "</textarea></label>" +
          '<div class="tip">' + esc(FLOW_WORDS[office.flow] || "") + "</div>" +
          (office.flow === "simple" ? '<label class="chk"><input type="checkbox" data-f="web"' + (office.web ? " checked" : "") + (edit ? "" : " disabled") + "> Can search the web (uses more tokens)</label>" : "")
        : '<label class="fld">Room name <input data-f="name" maxlength="40" placeholder="Name it yourself" value="' + esc(r.name) + '"></label>' +
          (r.kind === "break" ? "" : '<label class="fld">What work happens here <textarea data-f="about" maxlength="200" rows="2" placeholder="In your own words">' + esc(r.about) + "</textarea></label>");
      return '<div class="oroom' + (r.kind === "break" ? " break" : "") + '" data-room-id="' + esc(r.id) + '">' +
        '<div class="top"><b>' + esc(title) + "</b>" +
        remove + "</div>" + fields +
        sizeFields(r.id) +
        '<div class="tip' + (fits(r) ? "" : " warn") + '">' + esc(roomFit(r)) + "</div>" +
        (office || r.kind === "break" ? "" : '<label class="chk"><input type="checkbox" data-f="break"> Break room for agents at a usage limit</label>') +
        who + games + lookFields(r.look || {}, r.id, title) + "</div>";
    }).join("");
    renderMainLook();
  }
  // A room's width and depth, to type when dragging its edges isn't exact enough.
  function sizeFields(id) {
    var p = planOf(id); if (!p) return "";
    function n(v) { return Math.round(v * 2) / 2; }
    return '<div class="sizes"><label class="fld">Width, m <input type="number" data-f="w" min="4" max="40" step="0.5" value="' + n(p.x1 - p.x0) + '"></label>' +
      '<label class="fld">Depth, m <input type="number" data-f="d" min="4" max="40" step="0.5" value="' + n(p.z1 - p.z0) + '"></label></div><div class="tip warn sizetip" role="status"></div>';
  }
  // What a room holds at its size: desks and anyone who doesn't fit, or games left out of the break room.
  function planOf(id) { var p = scene.plan ? scene.plan() : window.OfficeScene.plan(); if (id === "main") return p.main; return p.rooms.filter(function (x) { return x.id === id; })[0] || null; }
  function fits(r) { var p = planOf(r.id); return !p || (r.kind === "break" ? !(p.left && p.left.length) : !p.over); }
  function roomFit(r) {
    var p = planOf(r.id), names = {};
    window.OfficeScene.games.forEach(function (g) { names[g.id] = g.name; });
    if (!p) return "";
    if (r.kind === "break") {
      var left = (p.left || []).map(function (g) { return names[g]; });
      return left.length ? left.join(" and ") + (left.length > 1 ? " don't" : " doesn't") + " fit. Make the room bigger, or untick " + (left.length > 1 ? "them." : "it.") : "Everything you picked fits.";
    }
    var desks = (p.cap || 0) + (p.cap === 1 ? " desk" : " desks");
    return p.over ? "Holds " + desks + ". " + p.over + (p.over > 1 ? " agents who don't fit work" : " agent who doesn't fit works") + " in the main office." : "Room for " + desks + ".";
  }
  // A room's look, and pieces to add to it: the same for the main office and every room.
  var PAINTS = [["wall", "Walls"], ["ground", "Floor"], ["top", "Desks"]];
  var DOTS = { wall: ["#e88aa6", "#7fb8e6", "#8fd6b0", "#f2d46b", "#f4f1ea"], ground: ["#d9c3a0", "#8a5a3c", "#cfd8dc", "#4b4478", "#7fb069"], top: ["#d09a6a", "#7c5439", "#f4f6f9", "#3a3f4c", "#f2d46b"] };
  function lookFields(look, id, title) {
    var L = window.OfficeScene.looks, d = scene.design(), all = d.look || {}, theme = window.OfficeScene.themes.filter(function (t) { return t.id === d.theme; })[0];
    var old = look.color && L.colors.filter(function (c) { return c.id === look.color; })[0], base = { wall: theme.swatch[1], ground: theme.swatch[0], top: theme.top };
    return '<div class="look"><div class="lh" id="st-' + esc(id) + '">Ready-made styles</div><div class="styles" role="group" aria-labelledby="st-' + esc(id) + '">' +
      window.OfficeScene.styles.map(function (s) {
        var on = ["wall", "ground", "top", "floor"].every(function (k) { return look[k] === s[k]; });
        return '<button type="button" class="btn" data-style="' + s.id + '" aria-pressed="' + on + '"><span class="sw">' + [s.wall, s.ground, s.top].map(function (c) { return '<i style="background:' + c + '"></i>'; }).join("") + "</span>" + esc(s.name) + "</button>";
      }).join("") + "</div>" +
      PAINTS.map(function (p) {
        var f = p[0], own = look[f] || (f !== "top" && old ? old.hex : null) || (f === "top" && look.desk ? "" : null), now = own || (id !== "all" && all[f]) || base[f];
        return '<div class="paint"><span>' + p[1] + '</span><input type="color" data-f="' + f + '" value="' + esc(now) + '" aria-label="' + p[1] + " of " + esc(title) + ', any color"><span class="dots">' +
          DOTS[f].map(function (c) { return '<button type="button" data-set="' + f + '" data-v="' + c + '" style="background:' + c + '" aria-label="' + p[1] + " " + c + '"></button>'; }).join("") +
          '</span><button type="button" class="link" data-set="' + f + '" data-v=""' + (own == null ? " disabled" : "") + ' aria-label="Reset ' + p[1].toLowerCase() + '">Reset</button></div>';
      }).join("") +
      '<label class="fld">Floor type <select data-f="floor">' + L.floors.map(function (o) { return '<option value="' + esc(o.id) + '"' + (o.id === (look.floor || "same") ? " selected" : "") + ">" + esc(id === "all" && o.id === "same" ? "As the theme has it" : o.name) + "</option>"; }).join("") + "</select></label>" +
      (id === "all" ? "" : '<div class="lh">Add to ' + esc(title) + '</div><div class="adds">' +
      ADD_KINDS.map(function (k) { return '<button type="button" class="btn" data-add="' + k[0] + '">' + k[1] + "</button>"; }).join("") +
      '</div><div class="tip addsay" aria-live="polite"></div>') + "</div>";
  }
  var ADD_KINDS = [["plant", "Plant"], ["tree", "Tall plant"], ["flowers", "Flowers"], ["carpet", "Carpet"], ["rug", "Rug"], ["desk", "Desk"]];
  function renderMainLook() {
    var d = scene.design();
    $("dsMainSize").innerHTML = sizeFields("main");
    $("dsMainLook").innerHTML = lookFields(d.main.look || {}, "main", d.main.name || "the main office");
    $("dsAllLook").innerHTML = lookFields(d.look || {}, "all", "the whole office");
    $("dsPick").innerHTML = [["main", d.main.name || "Main office"]].concat(d.rooms.map(function (r, i) { return [r.id, r.name || "Room " + (i + 1)]; })).map(function (r) {
      return '<button type="button" class="btn" data-pick="' + esc(r[0]) + '">' + esc(r[1]) + "</button>";
    }).join("");
  }
  function syncDesignPanel() {
    var d = scene.design();
    $("dsWhole").hidden = !!roomPicked; $("dsOne").hidden = !roomPicked;
    renderRoomList();
    Array.prototype.forEach.call($("dsThemes").querySelectorAll("button"), function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-theme") === d.theme ? "true" : "false"); });
    $("dsClassic").checked = d.classic;
  }
  // The room you picked in the office, or none: the panel shows that room, or the whole office.
  var roomPicked = null;
  function showRoom(id) {
    var other = id !== roomPicked;
    roomPicked = id; syncDesignPanel();
    if (other) $("design").scrollTop = 0;
  }
  function showPicked(info, armed) {
    Array.prototype.forEach.call(document.querySelectorAll("#dsKinds button, #dsCorners button"), function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-kind") === armed ? "true" : "false"); });
    $("dsPicked").hidden = !info;
    if (info) {
      $("dsPickedName").textContent = info.name;
      $("dsTurn").hidden = info.type !== "item";
      $("dsRemove").textContent = info.type === "item" ? "Remove" : "Put it back";
      $("dsRemove").hidden = info.type === "desk" && !info.moved;
    }
    var names = {}; window.OfficeScene.kinds.forEach(function (k) { names[k.id] = k.name; });
    $("dsTip").textContent = armed ? "Click the floor to put down the " + names[armed].toLowerCase() + ". Press Escape to stop." :
      info ? "Drag it to move it, or use the arrow keys. R turns it and Delete " + (info.type === "item" ? "removes it." : "puts the desk back.") :
      "Pick something, then click the floor. Drag furniture or a desk to move it.";
  }
  var HINT = "Drag to move, right-drag to turn, scroll to zoom, double-click a room to go there.";
  function setDesigning(on) {
    designing = on;
    if (on) { openDesk(null); stopDraw(); }
    // On a narrow office the panel lies along the bottom instead of over its right side.
    if (on) syncWide();
    var tight = $("stage").clientWidth < 620 && !inApp;
    $("stage").classList.toggle("tight", tight);
    roomPicked = null; scene.setDesignMode(on, tight ? 0 : 316);
    $("design").hidden = !on;
    $("stage").classList.toggle("designing", on);
    $("hint").textContent = on ? "Click a room, then drag its edges, or its floor to move it." : HINT;
    if (on) { syncDesignPanel(); savedSay(""); }
    syncWide();
  }
  // Designing and drawing have the whole window to themselves. small is how it was before, to go back to.
  var small = null;
  function syncWide() {
    var on = designing || drawing;
    document.body.classList.toggle("drawing", drawing);
    $("dsTitle").textContent = drawing ? (inApp ? "New office" : "New room") : "Design";
    $(drawing ? "dsSay" : "hintBox").appendChild($("hint"));
    if (on === (small !== null)) return;
    // The menu is away while you design, so its turn buttons stand with the zoom.
    $(on ? "viewbar" : "menuitems").appendChild($("turns"));
    document.body.classList.toggle("wide", on); $("dsBar").hidden = !on;
    if (on) { small = !document.body.classList.contains("big"); if (small) setBig(true); }
    else { var s = small; small = null; if (s) setBig(false); $("menuopen").focus(); }
  }
  loadDesign().then(function (d) {
    designLoaded = true;
    if (d) design = d; else fresh = true;
    if (scene) { if (d) scene.setDesign(d); followNow(); syncDesignPanel(); paintStage(); syncRoomLimit(); }
    // Loading the design can turn old rooms into offices, so read the company again once it has.
    companyKey = ""; refreshCompany();
  });
  // Who works in which office can change on the Team page or in the terminal, so the picture checks now and then.
  refreshCompany();
  setInterval(function () { if (!(document.hidden || !window.innerWidth)) refreshCompany(); }, 5000);

  // With a team, a hand-off names only the CLI; the desks that finished before it and started after it say who.
  function annotate(events) {
    var lastLead = null;
    events.forEach(function (e, i) {
      if (e.type === "step.finished" && e.lead !== false && !(e.worker > 1 && e.lead === undefined)) lastLead = e;
      if (e.type !== "handoff") return;
      if (lastLead && lastLead.agent === e.from) e._fromName = lastLead.name || label(lastLead.agent, lastLead.worker);
      for (var j = i + 1; j < events.length; j++) {
        var n = events[j];
        if (n.type === "step.started" && n.lead !== false && !(n.worker > 1 && n.lead === undefined)) {
          if (n.agent === e.to) e._toName = n.name || label(n.agent, n.worker);
          break;
        }
      }
    });
  }

  // ---- every office at once: the run you look at, and what the other offices are doing ----
  // With offices, the latest run of each other office that is still going; its people show at their own desks.
  var others = {}, companyTeam = null, companyAgents = {};
  function refreshOthers(selectedId) {
    if (!officeMode() || !companyTeam) { others = {}; return Promise.resolve(); }
    var mainId = company.offices[0].id, picked = runsList.filter(function (r) { return r.id === selectedId; })[0], mine = picked ? picked.office || mainId : mainId, latestBy = {};
    runsList.forEach(function (r) { var o = r.office || mainId; if (o !== mine && !latestBy[o]) latestBy[o] = r; });
    var ids = Object.keys(latestBy).filter(function (o) { return latestBy[o].status === "running"; });
    return Promise.all(ids.map(function (o) {
      return fetch("api/runs/" + encodeURIComponent(latestBy[o].id)).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
    })).then(function (list) {
      var next = {};
      list.forEach(function (d) { if (d) next[d.state.office || mainId] = d; });
      others = next;
    });
  }
  // Who is busy in the other offices' runs, by member name.
  function othersByName() {
    var out = {};
    Object.keys(others).forEach(function (o) {
      var d = others[o], s = d.state, open = {}, phase = s.recipe.phases[s.phaseIndex], desk = {}, n = {};
      // A step names its member, or only its CLI and desk number. Desks count per CLI in member order: the run's
      // own team first, then the office's other people (a quick ask may run on fewer members, or on Claude or Codex).
      var people = (s.recipe.team ? s.recipe.team.members.slice() : []);
      company.members.forEach(function (c) {
        var m = companyTeam.filter(function (x) { return x.name === c.name; })[0];
        if (c.office === o && m && !people.some(function (p) { return p.name === m.name; })) people.push(m);
      });
      people.forEach(function (m) { n[m.cli] = (n[m.cli] || 0) + 1; desk[n[m.cli] > 1 ? m.cli + "#" + n[m.cli] : m.cli] = m.name; });
      d.events.forEach(function (e) {
        var who = e.name || desk[e.worker > 1 ? e.agent + "#" + e.worker : e.agent];
        if (!who) return;
        var k = who.toLowerCase();
        if (e.type === "step.started") open[k] = e;
        if (e.type === "step.finished" || e.type === "helper.dropped") delete open[k];
        if (e.type === "run.finished") open = {};
      });
      people.forEach(function (m) {
        var e = open[m.name.toLowerCase()], task = clip(String(s.task).split("\n")[0], 60);
        out[m.name.toLowerCase()] = e && s.status === "running"
          ? { state: "working", doing: "Busy " + roleWord(e.role, phase ? phase.kind : "build"), say: "Busy " + roleWord(e.role, phase ? phase.kind : "build") + ": " + task, live: liveOf(s, e, d.events, d.live, m.name) }
          : { state: "waiting", doing: "Waiting for their turn", say: "On " + task };
      });
    });
    return out;
  }
  // A team member's desk when the run you look at has none for it. b is what it does in another office's run, if anything.
  function memberDesk(m, s, usage, b) {
    var u = sessionFirst(usage.filter(function (v) { return v.agent === m.cli; })[0]), tool = u && u.tool ? u.tool : toolOf(m.cli, { agents: companyAgents });
    var lim = window.OfficeScene.limitOf(m.cli, s.exhausted, usage), doing = lim ? "Out of usage for now" : b ? b.doing : "Waiting for a task";
    return { name: m.name, state: lim ? "out" : b ? b.state : "waiting", doing: doing, say: b && !lim ? b.say : doing, live: b && !lim ? b.live || null : null,
      model: prettyModel(m.cli, m.model), role: m.roles.map(function (r) { return ROLE_WORD[r] || r; }).join(", "), title: m.title || null,
      skills: m.skills || [], about: m.about || null, git: !!m.git, percent: u && u.percent != null ? u.percent : null, percentOf: u && u.basis === "plan" ? u.label : null, level: u ? u.level : "unknown",
      tool: tool, billing: u && u.billing ? u.billing : m.cli === "claude" || m.cli === "codex" ? "plan" : "api", usd: u ? u.usd || 0 : 0,
      limit: lim ? { until: lim.until, label: lim.label, tool: tool } : null };
  }
  // Adds a desk for each team member the run you look at doesn't have, so every office shows its people.
  function addOthers(agents, s, usage) {
    if (!companyTeam) return;
    var inRun = {}, next = { claude: 1, codex: 1 }, busy = othersByName();
    Object.keys(agents).forEach(function (id) { if (!agents[id].unused) inRun[agents[id].name.toLowerCase()] = true; });
    Object.keys(agents).forEach(function (id) {
      var side = id.split("#")[0], n = id.indexOf("#") > 0 ? Number(id.split("#")[1]) : 1;
      if (next[side] !== undefined && n >= next[side]) next[side] = n + 1;
    });
    companyTeam.forEach(function (m) {
      if (inRun[m.name.toLowerCase()]) return;
      var side = sideOf(m.cli, { agents: companyAgents });
      if (next[side] > 40) return;
      var id = next[side] > 1 ? side + "#" + next[side] : side;
      next[side]++;
      agents[id] = memberDesk(m, s, usage, busy[m.name.toLowerCase()]);
    });
  }
  // The desks once a run is over: today's team, each member keeping what it did in the run. Sets shown.
  function teamNow(agents, s, usage) {
    var was = {}, map = {}, out = {}, next = { claude: 1, codex: 1 }, busy = othersByName();
    if (s.recipe.team) Object.keys(agents).forEach(function (id) { if (!agents[id].unused) was[agents[id].name.toLowerCase()] = id; });
    companyTeam.forEach(function (m) {
      var side = sideOf(m.cli, { agents: companyAgents }), n = next[side]++, k = m.name.toLowerCase(), old = was[k];
      if (n > 40) return;
      var id = n > 1 ? side + "#" + n : side, st = memberDesk(m, s, usage, busy[k]);
      if (old) {
        map[old] = id;
        if (!busy[k] && !st.limit) { st.state = agents[old].state; st.doing = agents[old].doing; st.say = agents[old].say; }
      }
      out[id] = st;
    });
    // The room always has Claude's and Codex's desks in mind, so say which of them nobody has.
    ["claude", "codex"].forEach(function (a) { if (!out[a]) out[a] = { name: a, state: "waiting", doing: "", say: "", level: "unknown", unused: true }; });
    shown = map;
    return out;
  }
  function render(data) {
    var s = data.state, events = data.events;
    mount();
    setTeam(s.recipe.team);
    annotate(events);
    // A ticket's task holds the whole write-up; its first line is the ticket's number and title.
    $("task").textContent = inApp && data.ticket ? data.ticket.title : String(s.task).split("\n")[0]; $("task").title = s.task;
    var tk = $("ticket"), t = data.ticket;
    tk.hidden = !t;
    if (t) {
      var tone = { "needs-install": "ask", "needs-info": "ask", "needs-approval": "ask", shipped: "ok", deployed: "ok", failed: "bad", closed: "off" }[t.status] || "";
      if (t.label === "Waiting to ship") tone = "";
      tk.className = "tkpill " + tone; tk.innerHTML = esc(t.id) + '<span class="st"> · ' + esc(t.label) + "</span>"; tk.title = t.note;
    }
    var pill = $("status");
    pill.hidden = false; pill.className = "pill " + s.status; pill.textContent = s.status;

    setTeam(s.recipe.team);
    var phase = s.recipe.phases[s.phaseIndex];
    $("phaseTitle").textContent = phase ? (phase.name + (s.round ? " · review round " + s.round + " of " + phase.maxRounds : "")) : "All steps done";
    // PM mode: the PM's own steps, not the plan and build phases a full team would go through.
    var pmWorked = s.pm ? pmWorkers(s) : null;
    if (s.pm) {
      var pmSteps = pmStepsOf(s), at = s.status === "done" ? pmSteps.length : Math.max(0, pmSteps.map(function (x) { return x.stage; }).indexOf(s.pm.stage));
      $("phaseTitle").textContent = s.status === "done" ? "All steps done" : (pmSteps[at] || pmSteps[0]).title;
      $("phases").innerHTML = pmSteps.map(function (x, i) {
        return '<span class="chip ' + (i === at ? "now" : i < at ? "past" : "") + '">' + esc(x.name) + " · " + esc(x.by) + "</span>";
      }).join("");
    } else $("phases").innerHTML = s.recipe.phases.map(function (p, i) {
      var cls = i === s.phaseIndex ? "now" : i < s.phaseIndex ? "past" : "";
      if (s.recipe.team) {
        var want = p.kind === "plan" ? "plan" : p.kind === "answer" ? "answer" : "code";
        var by = s.recipe.team.members.filter(function (m) { return m.roles.indexOf(want) >= 0; }).map(function (m) { return m.name; });
        var checks = p.review === false ? [] : s.recipe.team.members.filter(function (m) { return m.roles.indexOf("review") >= 0; }).map(function (m) { return m.name; });
        return '<span class="chip ' + cls + '">' + esc(p.name) + " · " + esc(by.join(" + ") || "nobody") + (checks.length ? " → " + esc(checks.join(" + ")) : "") + "</span>";
      }
      return '<span class="chip ' + cls + '">' + esc(p.name) + " · " + esc(label(p.author)) + (p.reviewer ? " → " + esc(label(p.reviewer)) : "") + "</span>";
    }).join("");

    buildAlias(s.recipe);
    shown = null;
    // Who is working right now: steps that started and have not finished, one per desk.
    var open = {}, lead = null;
    events.forEach(function (e) {
      var isLead = e.lead !== undefined ? e.lead : !(e.worker > 1);
      if (e.type === "step.started") { open[seatOf(e)] = e; if (isLead) lead = e; }
      if (e.type === "step.finished") { delete open[seatOf(e)]; if (isLead) lead = null; }
      if (e.type === "helper.dropped") delete open[seatOf(e)];
      if (e.type === "run.finished") { open = {}; lead = null; }
    });
    // The person with the work, by desk: a team can all run on one AI, so the AI alone doesn't say who.
    var latestLead = null;
    events.forEach(function (e) { if (e.type === "step.finished" && leads(e)) latestLead = e; });
    var holder = lead ? rawSeat(lead) : latestLead && latestLead.agent === s.baton.agent ? rawSeat(latestLead) : s.baton.agent;
    if (lastHolder && lastHolder !== holder) heard[holder] = { text: "Got the work from " + label(lastHolder.split("#")[0], Number(lastHolder.split("#")[1]) || 1), until: Date.now() + 5000 };
    lastHolder = holder;
    var lastFinished = null, beats = 0, trips = 0, tripBy = null;
    events.forEach(function (e) {
      if (e.type === "step.finished") { lastFinished = e; beats++; }
      if (e.type === "memory.saved") { trips++; tripBy = seatOf(e); }
    });

    var agents = {}, kind = phase ? phase.kind : "build";
    function seatState(a, id) {
      var o = open[seatFor(id)], state = "waiting", doing = id === a ? "Waiting for their turn" : "Waiting to help";
      var lim = window.OfficeScene.limitOf(a, s.exhausted, data.usage);
      if (lim) { state = "out"; doing = "Out of usage for now"; }
      else if (o && s.status === "running") { state = "working"; doing = o.merge ? "Merging the plans" : o.part ? "Building " + o.part : "Busy " + roleWord(o.role, kind); }
      else if (s.recipe.team && !teamDesks[id]) { doing = "Not in the team"; }
      else if (pmWorked && teamDesks[id] && pmWorked.indexOf(teamDesks[id].name) < 0) { doing = s.status === "done" ? "Not needed for this ticket" : "Waiting to be called"; }
      else if (s.status === "done") { state = "done"; doing = "Done for this task"; }
      var say = doing;
      if (state === "waiting" && holder === id && heard[id] && heard[id].until > Date.now()) say = heard[id].text;
      else if (state === "waiting" && lastFinished && seatOf(lastFinished) === seatFor(id)) say = clip(lastFinished.summary, id === a ? 110 : 60);
      // Helpers draw on the same plan limits as their lead, so they show the side's percentage.
      var u = sessionFirst((data.usage || []).filter(function (v) { return v.agent === a; })[0]);
      var cfg = s.recipe.agents[a] || {}, w = id === a ? 1 : Number(id.split("#")[1]);
      var model = w > 1 ? ((cfg.helperModels || [])[w - 2] || cfg.model) : cfg.model;
      var role = null, title = null, own = w === 1 ? cfg : null;
      if (s.recipe.team) { model = teamDesks[id] ? teamDesks[id].model : null; role = rolesOf(teamDesks[id], s.recipe.team); own = teamDesks[id] || null; title = own && own.title ? own.title : null; }
      return { name: label(a, w), state: state, doing: doing, say: say, live: state === "working" ? liveOf(s, o, events, data.live, label(a, w)) : null, model: prettyModel(a, model), role: role, title: title,
        skills: own && own.skills ? own.skills : [], about: own && own.about ? own.about : null, git: !!(own && own.git), percent: u && u.percent != null ? u.percent : null, percentOf: u && u.basis === "plan" ? u.label : null, level: u ? u.level : "unknown",
        tool: u && u.tool ? u.tool : toolOf(a, s.recipe), billing: u && u.billing ? u.billing : (a === "claude" || a === "codex" ? "plan" : "api"), usd: u ? u.usd || 0 : 0,
        limit: lim ? { until: lim.until, label: lim.label, tool: (u && u.tool) || toolOf(a, s.recipe) } : null };
    }
    // One desk per team member (or per helper without a team). An AI the project doesn't use keeps an empty desk.
    var used = usedAgents(s.recipe);
    ["claude", "codex"].forEach(function (a) {
      agents[a] = seatState(a, a);
      if (used.indexOf(a) < 0) {
        agents[a].doing = agents[a].say = "Not used in this project";
        agents[a].state = "waiting";
        // The office leaves out the desk of an AI the project doesn't use, so a team of others, or none, has no empty desk.
        agents[a].unused = true;
        return;
      }
      var n = s.recipe.team
        ? Math.max(0, s.recipe.team.members.filter(function (m) { return m.cli === a; }).length - 1)
        : Math.min(2, (s.recipe.agents[a] && s.recipe.agents[a].helpers) || 0);
      for (var w = 2; w <= n + 1; w++) agents[a + "#" + w] = seatState(a, a + "#" + w);
    });
    used.forEach(function (a) {
      if (a === "claude" || a === "codex") return;
      for (var w = 1; w <= Math.max(1, desksOf(a, s.recipe)); w++) {
        var id = w > 1 ? a + "#" + w : a;
        if (alias[id]) agents[alias[id]] = seatState(a, id);
      }
    });
    // A run that is over shows the team as it is now, so a team you just set up is all there. Replay shows who was there.
    if (!rp.on && s.status !== "running" && s.status !== "paused" && companyTeam && companyTeam.length) {
      agents = teamNow(agents, s, data.usage || []);
      tripBy = tripBy && shown[tripBy] || null;
    } else addOthers(agents, s, data.usage || []);
    var asksHere = !!data.waiting && (!inApp || document.body.classList.contains("big"));
    askId = askSeat(data.waiting, s, events, holder);
    if (data.waiting && (!askId || !agents[askId])) askId = seatFor(holder) || jobSeat(agents, data.waiting);
    if (!asksHere) askId = null;
    scene.update({
      run: s.id, status: s.status, holder: seatFor(holder), agents: agents, beats: beats, lastBy: lastFinished ? seatOf(lastFinished) : null,
      trips: trips, tripBy: tripBy, visits: visitsNow(events, s, !!data.ticket, agents), waiting: askId ? { seat: askId, kind: data.waiting.kind } : null,
      phaseTitle: phase ? phase.name.charAt(0).toUpperCase() + phase.name.slice(1) + (s.round ? " · review round " + s.round : "") : "All steps done",
      phases: s.recipe.phases.map(function (p, i) { return { name: p.name, state: i < s.phaseIndex ? "past" : i === s.phaseIndex ? "now" : "next" }; })
    });

    $("next").textContent = s.baton.next;
    $("findings").innerHTML = s.baton.openFindings.map(function (f) {
      return '<div class="finding"><span class="sev ' + esc(f.severity) + '">' + (f.severity === "person" ? "for you to check" : esc(f.severity)) + "</span> " + (f.file ? "<code>" + esc(f.file) + "</code> " : "") + esc(f.note) + "</div>";
    }).join("");
    var reason = $("reason");
    reason.hidden = !s.reason; reason.textContent = appWords(s.reason) || "";
    $("steps").textContent = s.step;

    renderStats(data.usage || [], true);
    renderUsage(data.usage || []);
    renderSpent(s.use || []);
    $("feed").innerHTML = events.slice().reverse().map(feedItem).filter(Boolean).join("");
    syncCompact();
    view = { data: data, agents: agents, open: open, holder: holder };
    renderAsk(data.waiting, data.ticket);
    renderDesks();
    renderDesk();
    // A new agent shows up in the room list while you design, unless you are typing in it.
    if (designing && !$("dsRoomList").contains(document.activeElement)) renderRoomList();
    $("replayOpen").hidden = rp.on || s.status === "running" || events.length < 2;
  }

  // The AIs a project uses: the only one, the team's CLIs, or both.
  function usedAgents(r) {
    if (r.only && r.agents[r.only]) return [r.only];
    if (r.only) {
      // only names a provider: every agent on it.
      var on = Object.keys(r.agents).filter(function (id) { return r.agents[id].provider === r.only; });
      if (!r.team) return on.length ? on : [r.only];
      return on.filter(function (id) { return r.team.members.some(function (m) { return m.cli === id; }); });
    }
    if (r.team) {
      var out = [];
      r.team.members.forEach(function (m) { if (out.indexOf(m.cli) < 0) out.push(m.cli); });
      return out;
    }
    return ["claude", "codex"];
  }

  // ---- something waits on you ----
  function kindOf(s, phaseName) {
    var p = s.recipe.phases.filter(function (x) { return x.name === phaseName; })[0];
    return p ? p.kind : null;
  }
  // Whose job it is to hear your answer, when nobody at a desk now did the work that waits on it.
  function jobSeat(agents, w) {
    var ids = Object.keys(agents).filter(function (id) { return !agents[id].unused; }), role = w.kind === "keep" || w.kind === "push" || (w.kind === "ticket" && w.ticket !== "info") ? "codes" : "plans";
    return (w.kind === "push" && ids.filter(function (id) { return agents[id].git; })[0]) ||
      ids.filter(function (id) { return (agents[id].role || "").indexOf(role) >= 0; })[0] || ids[0] || null;
  }
  function askSeat(w, s, events, holder) {
    if (!w) return null;
    if (w.kind === "push") {
      var git = null;
      if (s.recipe.team) Object.keys(teamDesks).forEach(function (id) { if (!git && teamDesks[id].git) git = id; });
      else ["claude", "codex"].forEach(function (a) { if (!git && s.recipe.agents[a] && s.recipe.agents[a].git) git = a; });
      return seatFor(git || holder || "claude");
    }
    var want = w.kind === "keep" || (w.kind === "ticket" && w.ticket !== "info") ? "build" : "plan";
    for (var i = events.length - 1; i >= 0; i--) {
      var e = events[i];
      if (e.type === "step.finished" && e.role !== "review" && e.lead !== false && kindOf(s, e.phase) === want) return seatOf(e);
    }
    return seatFor(holder || "claude");
  }
  // The runner's reasons name terminal commands; in the app the same step is a button or a "go on".
  var BT = String.fromCharCode(96);
  function appWords(text) {
    if (!inApp || !text) return text;
    var cmd = BT + "ai-connectors resume[^" + BT + "]*" + BT;
    return String(text)
      .replace(new RegExp("(picks the task back up by itself then if it's open\\.)\\s*Run " + cmd + " once a limit resets\\.", "g"), "$1")
      .replace(new RegExp("\\s*Run " + cmd + " once a limit resets\\.", "g"), " Pick it up once a limit resets.")
      .replace(new RegExp("then run " + cmd + " for (one more [a-z]+)", "g"), "then pick it up for $1")
      .replace(new RegExp("Pick one with " + cmd + ", or leave out --pick to have ([^.]+?) merge them", "g"), "Pick one, or let $1 merge them")
      .replace(new RegExp(",? or run " + cmd, "g"), "")
      .replace(new RegExp("[Rr]un " + cmd, "g"), "pick it up")
      .replace(new RegExp(BT + "ai-connectors [^" + BT + "]*" + BT, "g"), "the app")
      .replace(/\s{2,}/g, " ").trim();
  }
  var WHERE_APP = { plan: "Approve it or ask for changes in the chat beside the office.", pick: "Pick one in the chat beside the office.",
    keep: "Keep or throw them away in the chat beside the office.", push: "Press Push to GitHub above the chat when you're ready. Nothing is pushed until you do." };
  var WHERE_CLI = { plan: "Answer it in the ai-connectors app, or run ai-connectors resume (add --change to ask for changes).",
    pick: "Pick one in the ai-connectors app, or run ai-connectors resume --pick with its number.",
    keep: "Keep or throw them away in the ai-connectors app.", push: "Push from the ai-connectors app, or run ai-connectors push. Nothing is pushed until you say so." };
  // In the app, a ticket that waits on you is answered from here: the app opens it.
  var askTicket = null, ASK_BUTTON = { approval: "Review and keep", finish: "Finish it", info: "Answer" };
  function renderAsk(w, ticket) {
    var box = $("ask");
    askTicket = inApp && w && w.kind === "ticket" && ticket ? { id: ticket.id, ask: w.ticket } : null;
    $("askTicket").hidden = !askTicket;
    if (askTicket) $("askTicket").textContent = ASK_BUTTON[askTicket.ask];
    box.hidden = !w;
    if (!inApp) showNeed(w ? w.text : "");
    document.title = (w ? "(1) " : "") + baseTitle;
    if (!w) return;
    $("askText").textContent = w.text;
    $("askWhere").textContent = w.kind === "ticket"
      ? (w.ticket === "info" ? "Answer it" : w.ticket === "finish" ? "Finish it" : "Keep it or throw it away") + (inApp ? " on the Tickets page, next to Office above." : " on the Tickets page in the ai-connectors app.")
      : (inApp ? WHERE_APP : WHERE_CLI)[w.kind] || "";
    $("askShow").hidden = !askId;
  }

  // ---- the desks list and one desk's details ----
  var STATE_WORD = { working: "Working", waiting: "Waiting", out: "Out of usage", done: "Done" };
  function deskIds() { return view ? Object.keys(view.agents).filter(function (id) { return !view.agents[id].unused; }) : []; }
  function renderDesks() {
    $("desks").innerHTML = deskIds().map(function (id) {
      var st = view.agents[id], pct = st.percent != null ? " · " + Math.round(st.percent) + "%" : st.billing === "api" && st.usd ? " · $" + st.usd.toFixed(2) : "";
      return '<li tabindex="0" role="button" data-id="' + esc(id) + '"' + (id === deskId ? ' aria-current="true"' : "") + ">" +
        '<span class="dot ' + esc(id === askId ? "ask" : st.state) + '"></span>' +
        '<span class="nm who ' + esc(id.split("#")[0]) + '">' + esc(st.name) + (st.title && st.title.toLowerCase() !== st.name.toLowerCase() ? '<span class="tt"> · ' + esc(st.title) + "</span>" : "") + "</span>" +
        '<span class="st">' + esc(id === askId ? "Needs you" : (STATE_WORD[st.state] || st.state) + pct) + "</span></li>";
    }).join("");
  }
  // The room you added that this desk is in, if any.
  function roomOfDesk(id) {
    var seat = view && window.OfficeScene.layout(view.agents)[id];
    if (!seat || !seat.room) return null;
    return scene.design().rooms.filter(function (r) { return r.id === seat.room; })[0] || null;
  }
  function openDesk(id) {
    deskId = id && view && view.agents[id] ? id : null;
    renderDesk();
    renderDesks();
  }
  function ofSeat(id) { return function (e) { return seatOf(e) === id; }; }
  function renderDesk() {
    var box = $("desk");
    document.querySelectorAll(".lbl.agent.picked").forEach(function (el) { el.classList.remove("picked"); });
    if (!deskId || !view || !view.agents[deskId]) { box.hidden = true; box.innerHTML = ""; return; }
    var st = view.agents[deskId], d = view.data, s = d.state, mine = d.events.filter(ofSeat(deskId));
    var a = deskId.split("#")[0], o = view.open[deskId];
    box.className = "desk " + a;
    var files = {}, steps = [], saved = [];
    mine.forEach(function (e) {
      if (e.type === "step.finished") { (e.files || []).forEach(function (f) { files[f] = true; }); steps.push(e); }
      if (e.type === "memory.saved") saved.push(e);
    });
    var fileList = Object.keys(files);
    var now = st.doing;
    if (o && s.status === "running") now = "Step " + o.step + ": " + (o.part ? "building " + o.part : roleWord(o.role, kindOf(s, o.phase) || "build")) + " in " + o.phase + (o.round ? ", review round " + o.round : "") + " · since " + timeOf(o.at);
    var html = '<h3><span class="who ' + esc(a) + '">' + esc(st.name) + "</span>" +
      '<button type="button" class="btn x" data-act="close" aria-label="Close">&times;</button></h3>' +
      '<div class="sub">' + esc([st.tool, st.model, usageWords(st)].filter(Boolean).join(" · ")) + "</div>" +
      (deskId === askId && d.waiting ? '<div class="ask">' + esc(d.waiting.text) + "</div>" : "") +
      "<h4>Now</h4><div class=\"now\">" + esc(now) + "</div>";
    if (st.limit) html += "<h4>Usage limit</h4><div class=\"now\">" + esc(window.OfficeScene.breakText(st.limit)) + "</div>";
    var where = roomOfDesk(deskId);
    if (where) html += "<h4>Room</h4><div class=\"now\">" + esc(where.name || "A room you added") + (where.about ? ": " + esc(where.about) : "") + "</div>";
    if (st.title || st.role || st.git) html += "<h4>Job</h4><div class=\"now\">" + esc([st.title, st.role, st.git ? "writes the commit message when you keep changes" : null].filter(Boolean).join("; ")) + "</div>";
    if (st.about) html += "<h4>What it does</h4><div class=\"now\">" + esc(st.about) + "</div>";
    html += "<h4>Skills</h4>" + (st.skills && st.skills.length ? '<div class="chips">' + st.skills.map(function (k) { return "<span>" + esc(k) + "</span>"; }).join("") + "</div>" : '<div class="now">None given.</div>');
    html += "<h4>Files it changed</h4>" + (fileList.length ? "<ul>" + fileList.slice(0, 30).map(function (f) { return "<li><code>" + esc(f) + "</code></li>"; }).join("") + (fileList.length > 30 ? "<li>and " + (fileList.length - 30) + " more</li>" : "") + "</ul>" : '<div class="now">None yet.</div>');
    if (steps.length) html += "<h4>Its last steps</h4><ul>" + steps.slice(-3).reverse().map(function (e) { return "<li>" + esc(timeOf(e.at)) + " · " + esc(e.part ? "built " + e.part : stepDone(e.role, e.phase)) + ": " + esc(clip(e.summary, 160)) + "</li>"; }).join("") + "</ul>";
    if (saved.length) html += "<h4>Saved to the brain</h4><ul>" + saved.slice(-3).reverse().map(function (e) { return "<li>" + esc(clip((e.lessons || []).concat(e.decisions || []).join("; "), 160)) + "</li>"; }).join("") + "</ul>";
    if (s.baton.plan) html += "<details><summary><h4 style=\"display:inline\">The plan it works from</h4></summary><div class=\"plan\">" + esc(clip(s.baton.plan, 6000)) + "</div></details>";
    html += '<div class="row"><button type="button" class="btn" data-act="focus">Zoom in on this desk</button></div>';
    box.innerHTML = html;
    box.hidden = false;
  }

  // ---- replay a finished run, step by step ----
  function captionOf(e) {
    if (!e) return "";
    if (e.type === "step.started") return '<span class="who ' + esc(e.agent) + '">' + esc(e.name || label(e.agent, e.worker)) + "</span> started " + esc(e.part ? "building " + e.part : e.merge ? "merging the plans" : roleWord(e.role, kindOf(rp.data.state, e.phase) || "build")) + " (" + esc(e.phase) + ")";
    var li = feedItem(e);
    if (!li) return esc(e.type);
    return li.replace(/^<li>/, "").replace(/<\/li>$/, "").replace(/<time>[^<]*<\/time>/, "");
  }
  function replayData(d, i) {
    var evs = d.events.slice(0, i + 1), s = JSON.parse(JSON.stringify(d.state)), phases = s.recipe.phases;
    var status = "running", reason = null, step = 0, round = 0, at = 0, holder = d.events.length ? null : s.baton.agent, findings = [], out = [];
    evs.forEach(function (e) {
      if (e.type === "step.started") {
        var k = -1;
        phases.forEach(function (p, j) { if (k < 0 && p.name === e.phase) k = j; });
        if (k >= 0) at = k;
        round = e.round || 0;
        if (e.lead !== false && !(e.worker > 1)) holder = e.agent;
      }
      if (e.type === "step.finished") { step = Math.max(step, e.step || 0); if (e.role === "review") findings = e.findings || []; }
      if (e.type === "handoff") holder = e.to;
      if (e.type === "swap" && !e.early && out.indexOf(e.from) < 0) out.push(e.from);
      if (e.type === "run.finished") { status = e.status; reason = e.reason; if (e.status === "done") at = phases.length; }
    });
    var tmp = document.createElement("div");
    tmp.innerHTML = captionOf(evs[evs.length - 1]);
    s.status = status; s.reason = reason; s.step = step; s.round = round; s.phaseIndex = at; s.exhausted = out;
    s.baton = Object.assign({}, s.baton, { agent: holder || s.baton.agent, next: tmp.textContent, openFindings: findings });
    return { state: s, events: evs, usage: d.usage, waiting: null };
  }
  function startReplay() {
    if (!latest) return;
    rp.on = true; rp.data = latest; rp.at = 0;
    lastHolder = null; heard = {};
    openDesk(null);
    $("stage").classList.add("replaying");
    $("replay").hidden = false; $("replayOpen").hidden = true;
    var n = latest.events.length;
    $("rpAt").max = String(n - 1);
    seek(0);
    play();
  }
  function stopReplay() {
    pause();
    rp.on = false; rp.data = null; lastHolder = null; heard = {};
    $("stage").classList.remove("replaying");
    $("replay").hidden = true;
    if (latest) render(latest);
  }
  function seek(i) {
    if (!rp.on) return;
    var n = rp.data.events.length;
    rp.at = Math.max(0, Math.min(n - 1, i));
    $("rpAt").value = String(rp.at);
    $("rpPos").textContent = "Event " + (rp.at + 1) + " of " + n;
    render(replayData(rp.data, rp.at));
    $("rpSay").innerHTML = captionOf(rp.data.events[rp.at]);
    if (rp.at >= n - 1) pause();
  }
  function play() {
    if (!rp.on) return;
    if (rp.at >= rp.data.events.length - 1) seek(0);
    $("rpPlay").textContent = "Pause"; $("rpPlay").setAttribute("aria-label", "Pause");
    rp.timer = setInterval(function () { seek(rp.at + 1); }, 1600 / Number($("rpSpeed").value || 1));
  }
  function pause() {
    if (rp.timer) clearInterval(rp.timer);
    rp.timer = null;
    $("rpPlay").textContent = "Play"; $("rpPlay").setAttribute("aria-label", "Play");
  }

  function windowName(w) {
    if (w.name === "five_hour" || w.windowMinutes === 300) return "5-hour limit";
    if (w.name === "seven_day" || w.windowMinutes === 10080) return "weekly limit";
    return String(w.name).replace(/_/g, " ") + " limit";
  }
  // What runs an agent, when the server didn't say: "Claude Code", "Codex", or the provider's name.
  function toolOf(a, r) {
    if (a === "claude") return "Claude Code";
    if (a === "codex") return "Codex";
    var c = ((r && r.agents) || {})[a] || {};
    return c.provider ? String(c.provider).charAt(0).toUpperCase() + String(c.provider).slice(1) : a;
  }
  // The 5-hour limit is the one you run into first in a day, so it is the number shown while it's live. The others come after it,
  // and the fullest of them keeps its warning colour.
  function sessionFirst(v) {
    if (!v || !v.session) return v;
    var is5 = function (w) { return w.name === "five_hour" || w.windowMinutes === 300; };
    var first = v.windows.filter(is5), rest = v.windows.filter(function (w) { return !is5(w); });
    return Object.assign({}, v, v.session, { windows: first.concat(rest), restLevel: v.windows[0] === rest[0] ? v.level : "ok" });
  }
  // A desk's usage in a few words: its share of the plan's limit, or what a paid API key cost.
  function usageWords(st) {
    if (st.percent != null) return Math.round(st.percent) + "% of " + (st.percentOf || "budget") + " used";
    if (st.billing === "api") return "$" + (st.usd || 0).toFixed(2) + " this run";
    if (st.billing === "local") return "runs on this computer";
    return null;
  }
  function nameOf(v) { return v.name || label(v.agent); }
  function isPlan(v) { return (v.billing || (v.agent === "claude" || v.agent === "codex" ? "plan" : "api")) === "plan"; }
  // Members on a Claude or ChatGPT plan show how much of the plan is used; cost is only for members on a paid API key.
  function renderStats(views, inRun) {
    var plan = views.filter(isPlan).map(sessionFirst), paid = views.filter(function (v) { return v.billing === "api"; });
    var known = plan.filter(function (v) { return v.percent != null; }).sort(function (a, b) { return b.percent - a.percent; });
    $("plan-box").hidden = !plan.length;
    if (known[0]) {
      var top = known[0];
      $("plan-used").textContent = Math.round(top.percent) + "%";
      $("plan-what").textContent = nameOf(top) + " · " + (top.basis === "plan" ? top.label : "your budget") + " used";
    } else {
      $("plan-used").textContent = "\u2013";
      $("plan-what").textContent = "plan use not reported yet";
    }
    $("cost-box").hidden = !(inRun && paid.length);
    var usd = paid.reduce(function (n, v) { return n + (v.usd || 0); }, 0);
    $("api-cost").textContent = "$" + usd.toFixed(2);
    $("cost-what").textContent = "API cost · " + paid.map(nameOf).join(", ");
  }
  var BASIS = { plan: "plan limit", budget: "your budget", cost: "paid API key", none: "no limit data" };
  function renderUsage(views, empty) {
    if (!views.length) { $("usage").innerHTML = '<div class="note">' + esc(empty || "") + "</div>"; return; }
    $("usage").innerHTML = views.map(sessionFirst).map(function (v) {
      var pct = v.percent == null ? null : Math.round(v.percent * 10) / 10;
      var tokens = (v.tokens || 0).toLocaleString() + " tokens";
      var badge, big, what, others = "";
      if (v.billing === "api" && v.basis !== "budget") {
        badge = "paid API key";
        big = "$" + (v.usd || 0).toFixed(2);
        what = v.steps ? "this run · " + tokens : "Shows what this member costs once it works in a run.";
      } else if (v.billing === "local") {
        badge = "on this computer";
        big = null;
        what = "Nothing to pay" + (v.steps ? " · " + tokens + " this run" : "");
      } else {
        badge = v.basis === "plan" ? (v.plan || "plan") : BASIS[v.basis] || v.basis;
        big = pct == null ? null : pct + "%";
        if (pct == null) what = "No percentage yet";
        else if (v.basis === "plan") what = "of the " + v.label + " used" + (v.resetsAt ? " · resets " + timeOf(v.resetsAt) : "");
        else what = "of " + v.label + " used" + (v.billing === "api" ? " · $" + (v.usd || 0).toFixed(2) + " this run" : "");
        others = (v.windows || []).slice(1).map(function (w, i) {
          var words = esc(Math.round(w.usedPercent) + "% of the " + windowName(w));
          return !i && (v.restLevel === "warn" || v.restLevel === "high") ? '<b class="' + v.restLevel + '">' + words + "</b>" : words;
        }).join(" · ");
      }
      // A bar only means something against a limit: the plan's, or a budget you set.
      var byCost = v.billing === "api" && v.basis !== "budget";
      var bar = !byCost && v.billing !== "local";
      return '<div class="meter ' + esc(byCost ? "ok" : v.level) + '">' +
        '<div class="top"><span class="who ' + esc(v.agent) + '"><b>' + esc(nameOf(v)) + '</b> <span class="basis">' + esc(badge) + "</span></span>" +
        '<span class="pct' + (byCost ? " usd" : "") + '">' + (big == null ? "\u2013" : esc(big)) + "</span></div>" +
        (bar ? '<div class="bar" role="progressbar" aria-label="' + esc(nameOf(v) + " usage") + '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + (pct == null ? 0 : esc(pct)) + '"><div class="fill" style="width:' + (pct == null ? 0 : Math.min(100, pct)) + '%"></div></div>' : "") +
        '<div class="what">' + esc(what) + (others ? " · " + others : "") + "</div>" +
        (v.note ? '<div class="note">' + esc(v.note) + "</div>" : "") +
        "</div>";
    }).join("");
  }

  function short(n) { return n >= 1000000 ? Math.round(n / 100000) / 10 + "m" : n >= 1000 ? Math.round(n / 1000) + "k" : String(Math.round(n)); }
  // Each step's tokens in the order they ran. The big number counts them by price, which is closer to what a plan counts.
  function renderSpent(uses) {
    $("spent-box").hidden = !uses.length;
    if (!uses.length) return;
    var sum = uses.reduce(function (n, u) { return n + u.use.weighted; }, 0);
    $("spent-sum").textContent = "What each step used: " + short(sum) + " by cost";
    $("spent").innerHTML = uses.map(function (u) {
      var k = u.use, five = u.limits && u.limits.five_hour;
      var all = k.fresh + k.saved5m + k.saved1h + k.read + k.output;
      var what = [u.job, u.model, k.turns ? k.turns + (k.turns === 1 ? " turn" : " turns") : "", k.start ? (u.resumed ? "went on from " : "started at ") + short(k.start) : "", short(all) + " tokens",
        five ? "5-hour limit " + Math.round(five.from) + "% to " + Math.round(five.to) + "%" : ""].filter(Boolean).join(" · ");
      return "<li><b>" + esc(u.name) + '</b><span class="n">' + esc(short(k.weighted)) + '</span><div class="what">' + esc(what) + "</div></li>";
    }).join("");
  }

  function feedItem(e) {
    var t = "<time>" + esc(timeOf(e.at)) + "</time>";
    if (e.type === "run.started") return "<li>" + t + "Task started: " + esc(e.task) + "</li>";
    if (e.type === "run.resumed") return "<li>" + t + "Picked the task back up</li>";
    if (e.type === "handoff") return "<li>" + t + '<span class="who ' + esc(e.from) + '">' + esc(e._fromName || label(e.from)) + "</span> handed the work to " +
      '<span class="who ' + esc(e.to) + '">' + esc(e._toName || label(e.to)) + "</span>: " + esc(e.note) + "</li>";
    if (e.type === "swap" && e.toName) return "<li>" + t + esc(e.reason) + "</li>";
    if (e.type === "swap") return "<li>" + t + esc(label(e.from)) + (e.early ? " is close to its limit (" + esc(e.reason) + "), so " : " is out of usage, so ") + esc(label(e.to)) + " takes over</li>";
    if (e.type === "budget") return "<li>" + t + esc(e.note) + "</li>";
    if (e.type === "qa.started") return "<li>" + t + "QA " + (e.command === "browser" ? "is testing the app " : e.what === "tests" ? "is running the tests: " : "is starting the app to check its page: ") + (e.command === "browser" ? "in the browser" : "<code>" + esc(e.command) + "</code>") + "</li>";
    if (e.type === "qa.finished") return "<li" + (e.passed === false ? ' class="bad"' : "") + ">" + t + "QA: " + esc(String(e.note || "").split(String.fromCharCode(96)).join("")) + "</li>";
    if (e.type === "usage.warning") return "<li>" + t + '<span class="who ' + esc(e.agent) + '">' + esc(label(e.agent)) + "</span> has used <b>" + esc(e.percent) + "%</b> of " + (/^your /.test(e.label) ? "" : "the ") + esc(e.label) + "</li>";
    if (e.type === "retry" && e.wait != null) return "<li>" + t + esc(e.name || label(e.agent, e.worker)) + " ran into a passing problem (" + esc(e.reason) + "), so it tries again in " + esc(e.wait) + "s (try " + esc(e.attempt) + " of " + esc(e.of) + ")</li>";
    if (e.type === "retry") return "<li>" + t + esc(label(e.agent, e.worker)) + "'s answer was malformed; asked again</li>";
    if (e.type === "split") return "<li>" + t + '<span class="who ' + esc(e.agent) + '">' + esc(label(e.agent)) + "</span> split " + esc(e.phase) + " into " + e.parts.length + " parts: " +
      e.parts.map(function (p) { return esc(label(p.agent || e.agent, p.worker)) + " takes " + esc(p.title); }).join(", ") + "</li>";
    if (e.type === "plans.merged") return "<li>" + t + (e.failed ? esc(e.name) + " couldn't merge the plans (" + esc(e.failed) + "), so its own plan stands" : esc(e.name) + " merged the plans by " + e.from.map(esc).join(", ")) + "</li>";
    if (e.type === "plans.ready") return "<li>" + t + e.names.length + " plans are ready to pick from: " + e.names.map(esc).join(", ") + "</li>";
    if (e.type === "plan.picked") return "<li>" + t + "You picked the plan by " + esc(e.name) + "</li>";
    if (e.type === "helper.dropped") return "<li>" + t + esc(label(e.agent, e.worker)) + " stopped (" + esc(e.reason) + ")</li>";
    if (e.type === "parts.merged") return "<li>" + t + "Parts joined: " + e.applied.length + " applied cleanly" + (e.left.length ? ", " + esc(label(e.agent)) + " joins " + e.left.map(esc).join(", ") + " by hand" : "") + "</li>";
    if (e.type === "step.finished") {
      var f = (e.findings || []).map(function (x) {
        return '<div class="finding"><span class="sev ' + esc(x.severity) + '">' + (x.severity === "person" ? "for you to check" : esc(x.severity)) + "</span> " + (x.file ? "<code>" + esc(x.file) + "</code> " : "") + esc(x.note) + "</div>";
      }).join("");
      return "<li>" + t + '<span class="who ' + esc(e.agent) + '">' + esc(label(e.agent, e.worker)) + "</span> " + esc(e.part ? "built " + e.part : stepDone(e.role, e.phase)) + ": " + esc(e.summary) + (e.subagents ? " (used " + e.subagents + " helper" + (e.subagents === 1 ? "" : "s") + ")" : "") + f + "</li>";
    }
    if (e.type === "memory.saved") return "<li>" + t + '<span class="who ' + esc(e.agent) + '">' + esc(e.name || label(e.agent, e.worker)) + "</span> saved to the brain: " +
      [(e.lessons || []).length ? (e.lessons.length === 1 ? "a lesson, " : "lessons, ") + e.lessons.map(esc).join("; ") : "",
       (e.decisions || []).length ? (e.decisions.length === 1 ? "a decision, " : "decisions, ") + e.decisions.map(esc).join("; ") : ""].filter(Boolean).join(". Also ") + "</li>";
    if (e.type === "memory.synced") return "<li>" + t + "Shared memory copied into " + e.files.map(esc).join(" and ") + "</li>";
    if (e.type === "run.finished") return "<li>" + t + "<b>Run " + esc(e.status) + "</b>" + (e.reason ? ": " + esc(appWords(e.reason)) : "") + "</li>";
    return "";
  }

  function clip(t, n) { t = String(t || ""); return t.length > n ? t.slice(0, n - 1) + "…" : t; }

  var runsList = [], shownRuns = "";
  function refreshList() {
    return fetch("api/runs").then(function (r) { return r.json(); }).then(function (runs) {
      runsList = runs;
      var sel = $("runs"); sel.hidden = runs.length < 2;
      var current = selected || (runs[0] && runs[0].id);
      // The menu's button keeps its own name: the work on screen is written out beside it, and ticked in the list.
      var html = '<option value="" selected hidden>Earlier work</option>' + runs.map(function (r) {
        return '<option value="' + esc(r.id) + '">' + (r.id === current ? "\u2713 " : "") + esc(String(r.task).split("\n")[0]) + " (" + esc(r.status) + ")</option>";
      }).join("");
      if (html !== shownRuns) { shownRuns = html; sel.innerHTML = html; }
      return current;
    });
  }

  // No runs yet: the office still opens, so you can look around and design it.
  function showEmpty() {
    if (mounted) return;
    mount();
    scene.update({ agents: { claude: { state: "waiting", say: "Waiting for a task" }, codex: { state: "waiting", say: "Waiting for a task" } }, phases: [] });
    // Seat the project's own team; a project with no agents yet shows just the brain.
    fetch("api/team").then(function (r) { return r.ok ? r.json() : null; }).then(function (r) {
      if (r && !latest) seatIdle(r);
    }).catch(function () {});
    $("task").textContent = "No runs yet"; $("ticket").hidden = true;
    $("phaseTitle").textContent = "Nothing running";
    $("next").innerHTML = NEXT_IDLE;
    refreshAccountUsage();
  }
  var NEXT_IDLE = inApp ? "Ask in the chat to start a task." : "Start a run with <code>ai-connectors run \"your task\"</code>.";
  // Seats the project's team before any run, and again whenever the team changes.
  function seatIdle(r) {
    var key = JSON.stringify([r.team, r.agents, r.only]);
    if (idle && idle.key === key) return;
    idle = { agents: idleAgents(r), team: r.team, key: key };
    scene.update({ agents: idle.agents, phases: [] });
    if (designing && !$("dsRoomList").contains(document.activeElement)) renderRoomList();
    if (r.team && !r.team.members.length) $("next").textContent = inApp ? "No AI agents yet. Press + Worker in the Office menu, then ask in the chat." : "No AI agents yet. Add one on the Team page, then ask in the chat.";
    else $("next").innerHTML = NEXT_IDLE;
    refreshAccountUsage();
  }
  // Desks before any run: each member (or Claude and Codex with their helpers), and none for an AI the project doesn't use.
  function idleAgents(r) {
    var used = usedAgents(r), out = {}, wait = function (a, w) { return { state: "waiting", say: "Waiting for a task", name: label(a, w) }; };
    setTeam(r.team); buildAlias(r);
    ["claude", "codex"].forEach(function (a) {
      out[a] = wait(a, 1);
      if (used.indexOf(a) < 0) { out[a].unused = true; return; }
      for (var w = 2; w <= desksOf(a, r); w++) out[a + "#" + w] = wait(a, w);
    });
    used.forEach(function (a) {
      if (a === "claude" || a === "codex") return;
      for (var w = 1; w <= Math.max(1, desksOf(a, r)); w++) {
        var id = w > 1 ? a + "#" + w : a;
        if (alias[id]) out[alias[id]] = wait(a, w);
      }
    });
    return out;
  }
  // Plan limits belong to the account, so the panel shows the last reading even before this project's first run.
  function refreshAccountUsage() {
    fetch("api/usage").then(function (r) { return r.ok ? r.json() : null; }).then(function (views) {
      if (!views || latest) return;
      renderStats(views, false);
      renderUsage(views, "Usage shows here once the team has worked.");
    }).catch(function () {});
  }
  // Nobody can see the office (another page of the app, or a minimised window): skip the look, so an
  // idle office doesn't keep reading files. It catches up within a moment of being shown again.
  function unseen() { return document.hidden || !window.innerWidth || !window.innerHeight; }
  function tick() {
    if (unseen()) { setTimeout(tick, 1500); return; }
    refreshList().then(function (id) {
      if (!id) { showEmpty(); return; }
      return Promise.all([fetch("api/runs/" + encodeURIComponent(id)).then(function (r) { return r.ok ? r.json() : null; }), refreshOthers(id)]).then(function (got) {
        var d = got[0];
        if (!d) return;
        var first = !latest; latest = d;
        if (first) showHiring();
        if (!rp.on) render(d);
      });
    }).catch(function () {}).then(function () { setTimeout(tick, 1500); });
  }

  $("runs").addEventListener("change", function (e) {
    if (rp.on) stopReplay();
    selected = e.target.value; e.target.value = ""; lastHolder = null; deskId = null;
    history.replaceState(null, "", "?run=" + encodeURIComponent(selected));
  });
  tick();
})();
</script>
</body>
</html>
`;
