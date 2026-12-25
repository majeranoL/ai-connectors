// The desktop app's window: one self-contained page with no outside requests.
// It talks only to the app's own engine on 127.0.0.1, and escapes everything it shows.
import { LOOK_CSS } from "../office/look.js";

import { LOOKS_BIG } from "../core/router.js";

export const APP_PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ai-connectors</title>
<style>
${LOOK_CSS}
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  /* hidden always wins, even over a class that sets display. */
  [hidden] { display: none !important; }
  body { margin: 0; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--ink); display: flex; }
  button, input, select, textarea { font: inherit; color: inherit; }
  button { background: var(--panel2); border: 1px solid var(--line); border-radius: 8px; padding: 7px 12px; cursor: pointer; }
  button:hover { border-color: var(--line-over); }
  button.link { border: 0; padding: 0; background: transparent; color: var(--accent-ink); text-decoration: underline; }
  button.primary { background: var(--accent); border-color: var(--accent); color: var(--on-fill); font-weight: 600; }
  button.stop { border-color: var(--bad); color: var(--bad); }
  button:disabled { opacity: .5; cursor: default; }
  input, select, textarea { background: var(--field); border: 1px solid var(--line); border-radius: 8px; padding: 7px 9px; }
  textarea { width: 100%; resize: vertical; }
  input:focus, select:focus, textarea:focus, button:focus-visible, [role=button]:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
  code { font: 12.5px ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--code); padding: 1px 5px; border-radius: 4px; }

  aside { width: 250px; flex: none; background: var(--side); border-right: 1px solid var(--line); display: flex; flex-direction: column; }
  .brand { padding: 16px 16px 10px; font-weight: 700; font-size: 16px; letter-spacing: .2px; }
  .brand span { color: var(--claude); } .brand b { color: var(--codex); }
  .label { padding: 10px 16px 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); }
  #projects { list-style: none; margin: 0; padding: 0 8px; overflow: auto; flex: 1; }
  #projects li { padding: 8px 10px; border-radius: 8px; cursor: pointer; display: flex; flex-direction: column; }
  #projects li:hover { background: var(--panel); }
  #projects li.on { background: var(--picked); box-shadow: inset 3px 0 0 var(--accent); }
  #projects .path { font-size: 11.5px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #projects .tag { font-size: 11px; color: var(--ok); }
  #projects .tag.warn { color: var(--warn); } #projects .tag.bad { color: var(--bad); }
  .add { padding: 10px 12px 14px; border-top: 1px solid var(--line); display: flex; flex-direction: column; gap: 6px; }

  main { flex: 1; display: flex; flex-direction: column; min-width: 0; }
  nav { display: flex; gap: 4px; padding: 6px 18px 0; border-bottom: 1px solid var(--line); align-items: flex-end; }
  .ptitle { margin: 0 18px 8px 0; min-width: 0; max-width: 320px; }
  .ptitle h1 { font-size: 16px; margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #ppath { font-size: 11.5px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  nav button { white-space: nowrap; border: 0; border-radius: 8px 8px 0 0; background: transparent; color: var(--muted); padding: 7px 13px; }
  .planuse { margin-left: auto; display: flex; gap: 20px; padding: 0 0 6px 12px; font-size: 12.5px; line-height: 1.4; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .planuse b { font-weight: 600; } .planuse .warn { color: var(--warn); } .planuse .high { color: var(--bad); } .planuse small { display: block; font-size: 11.5px; color: var(--muted); }
  /* Too narrow to share the line with the tabs: a line of its own above them. */
  @media (max-width: 1180px) { nav { flex-wrap: wrap; } .ptitle { flex: 1 1 120px; } .planuse { order: -1; flex-basis: 100%; margin: 0; padding: 0 0 4px; } .planuse small { display: inline; margin-left: 6px; } }
  nav button.on { background: var(--panel); color: var(--ink); }
  .view { flex: 1; overflow: auto; padding: 18px; display: none; }
  .view.on { display: block; }
  #view-office.on { display: flex; flex-direction: column; gap: 8px; padding: 10px 14px 0; }
  nav .count, #projects .count { background: var(--warn-fill); color: var(--on-fill); border-radius: 9px; padding: 0 6px; font-size: 11px; font-weight: 700; margin-left: 2px; }
  .tkbar { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin-bottom: 12px; }
  .tkbar .tkauto { flex: 1 1 320px; }
  .tkviews { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
  .tkviews button[aria-pressed="true"] { background: var(--panel); border-color: var(--accent); font-weight: 600; }
  .resbar { display: flex; gap: 8px; margin-left: auto; } .resleft button[aria-pressed="true"] { border-color: var(--accent); font-weight: 600; }
  .resnums { display: flex; gap: 12px 40px; flex-wrap: wrap; }
  .resnums b { display: block; font-size: 24px; line-height: 1.2; font-weight: 600; font-variant-numeric: tabular-nums; }
  .resnums span, .reskey, .res .say { color: var(--muted); font-size: 13px; }
  .resends { display: flex; gap: 2px; height: 12px; margin: 16px 0 8px; border-radius: 6px; overflow: hidden; }
  .reskey { display: flex; gap: 4px 16px; flex-wrap: wrap; list-style: none; margin: 0; padding: 0; }
  .reskey i { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 6px; }
  .e-first { background: #2f9e5b; } .e-fixed { background: #8fcaa6; } .e-refixed { background: #f3b33d; } .e-undone { background: #e08a5a; } .e-bad { background: #c94a4a; }
  .res table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  .res th { text-align: left; font-weight: 400; font-size: 13px; color: var(--muted); padding: 0 12px 4px 0; }
  .res td { border-top: 1px solid var(--line); padding: 8px 12px 8px 0; }
  .resleft { list-style: none; margin: 0; padding: 0; } .resleft li { display: flex; gap: 8px 12px; align-items: center; flex-wrap: wrap; border-top: 1px solid var(--line); padding: 8px 0; }
  .resleft .id { font: 12px ui-monospace, Menlo, monospace; color: var(--muted); } .resleft .ttl { flex: 1 1 200px; }
  .whys { border: 0; margin: 12px 0 0; padding: 0; } .whys legend { padding: 0; font-weight: 600; } .whys label { display: flex; gap: 8px; align-items: center; margin-top: 8px; } .whys input[data-wrong] { width: 100%; margin-top: 8px; }
  .tkboard { display: grid; grid-template-columns: repeat(5, minmax(184px, 1fr)); gap: 12px; align-items: stretch; overflow-x: auto; min-height: calc(100% - 96px); }
  .tkboard .empty { grid-column: 1 / -1; align-self: start; color: var(--muted); padding: 32px 12px; text-align: center; border: 1px dashed var(--line); border-radius: 12px; }
  .tkboard:has(> .empty) { display: block; }
  .tkcol { background: var(--side); border-radius: 12px; padding: 12px 8px; min-width: 0; }
  .tkcol h3 { font-size: 14px; font-weight: 600; margin: 0 4px 8px; } .tkcol h3 span { color: var(--muted); font-weight: 400; margin-left: 4px; }
  .tkcol .hint { color: var(--muted); font-size: 12px; margin: 0 4px 8px; }
  .tkcol ul { list-style: none; margin: 0; padding: 0; min-height: 24px; }
  .tc { position: relative; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 8px 12px; margin-bottom: 8px; cursor: pointer; }
  .tc:hover { border-color: var(--line-over); } .tc.wait { border-color: var(--warn-fill); }
  .tc[draggable="true"] { cursor: grab; } .tc.lift { opacity: .45; }
  .tc.spot::before, .tkcol ul.spot::after { content: ""; display: block; height: 2px; border-radius: 1px; background: var(--accent); }
  .tc.spot::before { position: absolute; left: 0; right: 0; top: -6px; }
  .tc button.open { display: block; width: 100%; border: 0; background: transparent; padding: 0; text-align: left; font-weight: 600; cursor: inherit; overflow-wrap: anywhere; }
  .tc .by { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 4px; font-size: 12px; color: var(--muted); }
  .tc .by .id { font: 12px ui-monospace, Menlo, monospace; }
  .tc .why { margin: 4px 0 0; font-size: 12.5px; color: var(--muted); overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .tc .mv { margin-left: auto; display: flex; gap: 4px; } .tc .mv button { padding: 0; width: 24px; height: 24px; line-height: 1; }
  .find { flex: 0 1 240px; min-width: 160px; } .findrow { margin-bottom: 12px; } .findrow .msg { margin: 0; }
  .nofind { display: none !important; } .hit { background: var(--panel2); box-shadow: 0 0 0 4px var(--panel2); border-radius: 4px; color: var(--ink) !important; }
  .tklabel { display: block; color: var(--muted); margin: 10px 0 4px; }
  .tkauto { color: var(--muted); font-size: 13px; margin: 0 4px; }
  .tk { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; margin-bottom: 10px; }
  .tk.wait { border-color: var(--warn-fill); }
  .tk > .head { display: flex; gap: 10px; align-items: center; padding: 10px 14px; cursor: pointer; }
  .tk .id { color: var(--muted); font: 12px ui-monospace, Menlo, monospace; }
  .tk .ttl { flex: 1; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tk .tknote { color: var(--muted); font-size: 13px; padding: 0 14px 10px; }
  .st { font-size: 11.5px; font-weight: 600; border-radius: 9px; padding: 2px 8px; white-space: nowrap; background: var(--panel2); color: var(--ink); }
  .st.st-go { background: var(--go-bg); color: var(--go-ink); } .st.st-ask { background: var(--warn-fill); color: var(--on-fill); }
  .st.st-ok { background: var(--ok-bg); color: var(--ok-ink); } .st.st-bad { background: var(--bad-bg); color: var(--bad-ink); } .st.st-off { color: var(--muted); }
  .pr { font-size: 11px; color: var(--muted); } .pr.critical { color: var(--bad); font-weight: 700; } .pr.high { color: var(--warn); }
  .tk .body { border-top: 1px solid var(--line); padding: 10px 14px 12px; }
  .tk .body h4 { margin: 10px 0 4px; font-size: 12.5px; color: var(--muted); font-weight: 600; }
  .tk .body ol { margin: 0; padding-left: 20px; }
  .tk .desc { white-space: pre-wrap; }
  .tk.inchat { align-self: stretch; margin: 0; } .tk.inchat > .head { cursor: default; padding-bottom: 6px; flex-wrap: wrap; gap: 4px 10px; } .tk.inchat .head .id { flex: 1; }
  .tk.inchat .tkbox { background: none; padding: 0; margin: 0; } .tk.inchat .chg { margin-bottom: 10px; } .tk.inchat .msg:empty { display: none; } .tk.inchat .tkbox + .row { margin-top: 10px; } .tk.inchat > .tknote { padding-bottom: 8px; }
  .tk.inchat button.ttl { order: 1; flex: 1 0 100%; background: none; border: 0; padding: 0; color: inherit; text-align: left; white-space: normal; } .tk.inchat button.ttl:hover { text-decoration: underline; }
  .tk.inchat .sum { padding: 0 14px 8px; overflow-wrap: anywhere; } .tk.inchat .sum p { margin: 0; }
  .bubble .who button.link { margin-left: 10px; }
  .tk .hist { list-style: none; margin: 0; padding: 0; font-size: 12.5px; }
  .tk .hist li { display: grid; grid-template-columns: 112px 130px 1fr; gap: 8px; padding: 3px 0; border-bottom: 1px solid var(--line); }
  .tk .hist time { color: var(--muted); white-space: nowrap; }
  .tk .tkbox { background: var(--panel2); border-radius: 10px; padding: 10px 12px; margin-bottom: 6px; }
  .tk .tkbox ul, .tk .tkbox ol { margin: 4px 0 8px; padding-left: 20px; }
  .tk .tkbox textarea { min-height: 56px; box-sizing: border-box; }
  #tkform .grid { grid-template-columns: 110px minmax(0, 1fr); }
  #tkform .grid input, #tkform .grid select { width: 100%; }
  #tkbox .sheet { padding: 0; border: 0; overflow: hidden; } #tkbox .tk { margin: 0; overflow: auto; overflow-wrap: anywhere; } #tkbox .tk > .head { cursor: default; position: sticky; top: 0; background: var(--panel); z-index: 1; } #tkbox .ttl { white-space: normal; }
  .tk .installing { margin: 8px 0 0; color: var(--muted); } .mine { margin: 12px 0; } .mine .sends { margin-bottom: 0; }
  .tk ol.points { margin-bottom: 12px; } .points li { margin: 4px 0; overflow-wrap: anywhere; } .points li > span { display: block; font-size: 12.5px; color: var(--muted); } .points li > .ok { color: var(--ok); } .points li > .bad { color: var(--bad); } .points .sends { margin: 0; }
  /* What goes with Keep, beside it on every ticket and in the chat: each a box to tick. */
  .sends, .tk .tkbox ul.sends { list-style: none; margin: 8px 0 12px; padding: 0; } .sends li { padding: 4px 0; }
  .sends label { display: flex; gap: 8px; align-items: baseline; cursor: pointer; } .sends code { overflow-wrap: anywhere; }
  .sends small { display: block; margin-left: 24px; color: var(--muted); font-size: 12.5px; overflow-wrap: anywhere; } .sends .none { color: var(--muted); }
  /* Trying a change before Keep: how it stands, under the buttons. */
  .tryline { margin-top: 8px; font-size: 13px; color: var(--muted); overflow-wrap: anywhere; } .tryline:empty { display: none; } .tryline b, .tryline a { color: var(--ink); } .tryline .bad { color: var(--bad); }
  .tryline .diff { margin: 8px 0; max-height: 160px; }
  #tryform { width: min(560px, 100%); overflow: auto; } #tryform p { margin: 0; } #tryform .help { color: var(--muted); font-size: 13px; } #tryasks { display: grid; gap: 8px; } #tryform ul { margin: 4px 0 0; padding-left: 20px; } #tryform .grid { grid-template-columns: 110px minmax(0, 1fr); } #tryform .grid input, #tryform .grid textarea { width: 100%; box-sizing: border-box; min-height: 0; }
  .tklimit { color: var(--muted); font-size: 13px; margin-top: 4px; } .tk .tklimit { margin-top: 0; }
  /* What the agent does right now. Press it for its last steps. */
  .live { font-size: 13px; margin: 0 14px 12px; min-width: 0; } .tc .live { margin: 4px 0 0; color: var(--go-ink); overflow-wrap: anywhere; }
  .live button { display: flex; gap: 8px; align-items: baseline; width: 100%; border: 0; background: transparent; padding: 0; text-align: left; } .live button:hover .livenow { text-decoration: underline; }
  .live button::before { content: ""; flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--go-ink); } .livenow { flex: 1; min-width: 0; overflow-wrap: anywhere; } .livemore { color: var(--muted); white-space: nowrap; }
  .live ol { list-style: none; margin: 8px 0 0 16px; padding: 0; } .live li { display: flex; gap: 12px; padding: 4px 0; } .live time { flex: none; color: var(--muted); font-variant-numeric: tabular-nums; } .live li span { min-width: 0; overflow-wrap: anywhere; }
  .tabline { margin: 0 0 12px; color: var(--muted); }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; margin-bottom: 14px; }
  .card h2 { font-size: 15px; margin: 0 0 10px; }
  .card p.help { color: var(--muted); margin: -4px 0 12px; }
  details.fold { padding: 0; margin-bottom: 8px; }
  .fold > summary { padding: 12px 16px; cursor: pointer; } .fold > summary h2 { display: inline; margin: 0 8px 0 4px; } .fold > summary span { color: var(--muted); font-size: 13px; }
  .fold[open] > summary { margin-bottom: 8px; } .fold[open] { padding: 0 16px 16px; } .fold[open] > summary { padding: 12px 0 0; }
  details.advanced { margin: 14px 0; }
  details.advanced > summary { cursor: pointer; font-weight: 600; padding: 6px 0; color: var(--muted); }
  details.advanced[open] > summary { margin-bottom: 8px; }
  .q { display: inline-block; position: relative; width: 16px; height: 16px; line-height: 16px; margin-left: 6px; border-radius: 50%; border: 1px solid var(--line); color: var(--muted); font-size: 11px; font-weight: 600; text-align: center; cursor: help; vertical-align: middle; }
  .q:hover::after, .q:focus::after { content: attr(data-tip); position: absolute; left: 0; top: 22px; z-index: 20; width: 280px; max-width: 70vw; padding: 8px 10px; border-radius: 8px; background: var(--panel); border: 1px solid var(--line); color: var(--ink); font-size: 12px; font-weight: 400; line-height: 1.4; text-align: left; white-space: normal; box-shadow: 0 6px 18px var(--shadow); }
  .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  /* Save stays in sight while something isn't saved. */
  .setnote { margin-top: 6px; display: flex; gap: 10px; align-items: baseline; font-size: 13px; } .grid > .setnote { grid-column: 2; margin: 0; } .setnote .msg { margin: 0; }
  .savebar .msg { margin: 0; } .savebar .msg:empty { display: none; } #teamoff { margin-left: auto; }
  .savebar.on { position: sticky; bottom: -18px; z-index: 5; margin: 0 -18px; padding: 12px 18px; background: var(--bg); border-top: 1px solid var(--line); }
  .grid { display: grid; grid-template-columns: 190px 1fr; gap: 8px 14px; align-items: center; }
  .mpick { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; min-width: 0; }
  .mpick select { min-width: 0; flex: 1 1 110px; }
  .mpick select[data-k=eff] { flex: 1 1 130px; }
  .mpick input { flex: 2 1 160px; min-width: 0; }
  td .mpick { min-width: 300px; }
  .grid label { color: var(--muted); }
  .grid > input[type=checkbox] { justify-self: start; }
  fieldset.sides { border: 0; margin: 0; padding: 0; min-width: 0; } .sides:disabled { opacity: .6; }
  .sides { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 14px; }
  .profile { grid-column: 1 / -1; display: grid; gap: 8px; margin-top: 6px; }
  .profile > label { display: grid; gap: 4px; font-size: 12.5px; color: var(--muted); }
  .profile > label.gitpick { display: flex; gap: 6px; align-items: center; color: inherit; }
  .profile textarea { min-height: 44px; }
  .skillpick { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 12.5px; }
  .skillpick .lbl { color: var(--muted); margin-right: 2px; }
  .skillpick .chip { display: inline-flex; align-items: center; gap: 5px; border: 1px solid var(--line); border-radius: 999px; padding: 3px 10px 3px 7px; cursor: pointer; }
  .skillpick .chip:has(input:checked) { border-color: var(--focus); background: var(--tint); }
  .skillpick .chip.gone { opacity: .7; text-decoration: line-through; }
  .skillpick .help { margin: 0; }
  .skillpick .sz { color: var(--muted); font-size: 11px; }
  tr.memmore td { padding-top: 0; border-top: none; }
  .jobline { display: grid; grid-template-columns: minmax(160px, 1fr) minmax(200px, 2fr); gap: 8px; margin-top: 6px; }
  .jobline label { display: grid; gap: 4px; font-size: 12.5px; color: var(--muted); }
  .preset { background: var(--tint); border: 1px solid var(--tint-line); border-radius: 10px; padding: 12px 14px; margin-bottom: 12px; }
  .preset h3 { margin: 0 0 4px; font-size: 14px; }
  .preset ul { list-style: none; margin: 8px 0 10px; padding: 0; display: grid; gap: 6px; }
  .preset li { font-size: 12.5px; display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
  .preset li b { min-width: 74px; }
  .preset .job { color: var(--muted); margin-right: 4px; }
  .preset .sg { border-radius: 999px; padding: 1px 8px; border: 1px solid var(--line); }
  .preset .sg.on { border-color: var(--focus); background: var(--tint-on); }
  .preset .sg.off { color: var(--muted); }
  .preset .sg.no { color: var(--muted); text-decoration: line-through; opacity: .75; }
  .rolepick { border: 1px solid var(--tint-line); border-radius: 10px; padding: 12px 14px; margin-bottom: 12px; }
  .rolepick h3 { margin: 0 0 4px; font-size: 14px; }
  .rolegrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 8px; margin: 10px 0; }
  .rolecard { display: grid; gap: 4px; text-align: left; border: 1px solid var(--line); border-radius: 10px; padding: 10px; background: transparent; color: inherit; cursor: pointer; font: inherit; }
  .planpick { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 8px; }
  .planpick button { display: grid; gap: 4px; align-content: start; text-align: left; padding: 12px; background: transparent; }
  .planpick button span { color: var(--muted); font-size: 12.5px; }
  .planpick button[aria-pressed="true"] { border-color: var(--accent); background: var(--panel2); }
  .planbox { background: var(--panel2); border-radius: 8px; padding: 12px 16px; margin-top: 8px; }
  .planbox ul { margin: 8px 0 12px; padding-left: 20px; }
  .planbox li { margin: 4px 0; }
  .card p.plannote { margin: 12px 0 0; }
  .rolecard:hover, .rolecard:focus-visible { border-color: var(--focus); }
  .rolecard.sugg { border-color: var(--focus); background: var(--tint); }
  .rolecard .tagline { font-size: 11px; color: var(--sky); text-transform: uppercase; letter-spacing: .04em; }
  .rolecard small { color: var(--muted); font-size: 12px; line-height: 1.35; }
  .rolecard .rs { font-size: 11.5px; color: var(--muted); }
  .rolehint { font-size: 12.5px; margin-top: 4px; }
  .emptyteam { border: 1px dashed var(--tint-line); border-radius: 10px; padding: 14px; margin-bottom: 12px; }
  .emptyteam b { display: block; margin-bottom: 4px; }
  .side h2 .dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; }
  .claude .dot { background: var(--claude); } .codex .dot { background: var(--codex); }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: 6px; border-bottom: 1px solid var(--line); }
  th { font-weight: 600; color: var(--muted); font-size: 12.5px; }
  td input[type=text], td input:not([type]) { width: 100%; }
  td input[type=number] { width: 70px; }
  /* One line per agent; a press opens its boxes under it. */
  table.team, table.team tbody { display: block; }
  table.team tr { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; padding: 12px 0 4px; }
  table.team td { border-bottom: none; padding: 0; }
  table.team td:nth-child(-n+2) { flex: 1 1 200px; min-width: 0; }
  table.team td[data-k=modelcell] { flex: 1 1 100%; min-width: 0; }
  table.team td select { width: 100%; min-width: 0; }
  table.team td .mpick { min-width: 0; } table.team td .mpick select { width: auto; }
  table.team td.role::after { content: attr(data-label); margin-left: 4px; font-size: 12.5px; color: var(--muted); }
  table.team tr.memhead { padding: 0; border-top: 1px solid var(--line); } table.team tr.memhead td { flex: 1 1 100%; }
  table.team tr.memmore { padding: 0 0 16px; } table.team tr.memmore td { flex: 1 1 100%; }
  [data-line] { display: flex; flex-wrap: wrap; gap: 0 12px; align-items: baseline; width: 100%; border: 0; border-radius: 0; padding: 12px 24px 12px 4px; background: transparent; text-align: left; position: relative; overflow-wrap: anywhere; }
  [data-line]:hover { background: var(--panel2); } [data-line] i { font-style: normal; color: var(--muted); font-size: 12.5px; } [data-line] small { color: var(--muted); font-size: 12.5px; margin-left: auto; }
  [data-line]::after { content: ""; position: absolute; right: 8px; top: 16px; width: 6px; height: 6px; border: solid var(--muted); border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
  [data-line][aria-expanded=true]::after { top: 19px; transform: rotate(225deg); }
  .msg { white-space: pre-wrap; margin-top: 10px; font-size: 13px; }
  .keyrow { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 9px 0; border-top: 1px solid var(--line); margin: 0; }
  .keyrow > b { min-width: 110px; }
  .keyrow input[type=password] { flex: 1; min-width: 200px; }
  .keyrow .kmore { flex-basis: 100%; font-size: 12px; color: var(--muted); }
  .kst { font-size: 12px; border-radius: 999px; padding: 1px 9px; border: 1px solid var(--line); }
  .kst.ok { color: var(--ok); border-color: var(--ok-line); } .kst.warn { color: var(--warn); border-color: var(--warn-line); } .kst.bad { color: var(--bad); border-color: var(--bad-line); }
  .msg.bad { color: var(--bad); } .msg.good { color: var(--ok); }
  #memwhere .warn { color: var(--warn); }
  .plans { border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; margin-bottom: 10px; max-height: 45vh; overflow: auto; }
  .plans h3 { font-size: 14px; margin: 0 0 8px; }
  .guide { flex: 1 1 auto; overflow: auto; padding: 12px 14px; border-bottom: 1px solid var(--line); background: var(--floor); }
  .guide #hirenote, .guide #gReady { margin-top: 8px; }
  .guide .ghead { display: flex; gap: 10px; align-items: baseline; } .guide .ghead > b { flex: 1; font-size: 15px; }
  .guide .gstep { margin-top: 12px; } .guide .gstep > b { display: block; margin-bottom: 6px; font-size: 13.5px; }
  .guide .gpick { display: flex; flex-wrap: wrap; gap: 6px; } .guide .gpick button { padding: 5px 10px; font-size: 13px; } .guide .gpick button[aria-pressed="true"] { outline: 2px solid var(--accent); }
  .hirelist { list-style: none; margin: 0 0 8px; padding: 0; border: 1px solid var(--line); border-radius: 10px; background: var(--panel); }
  .hirelist li { display: grid; grid-template-columns: 1fr auto; gap: 0 10px; align-items: center; padding: 8px 10px; } .hirelist li + li { border-top: 1px solid var(--line); }
  .hirelist small { grid-column: 1; color: var(--muted); font-size: 12px; } .hirelist .act { grid-column: 2; grid-row: 1 / span 2; }
  .hirelist .act.in { color: var(--ok); font-size: 13px; }
  .guide form { display: flex; gap: 6px; flex-wrap: wrap; } .guide input[type=password] { flex: 1; min-width: 220px; }
  .banner { background: var(--warn-bg); border: 1px solid var(--warn-line); border-radius: 10px; padding: 10px 14px; display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  #gitbox .sheet > *, #pubbox .sheet > * { flex: none; }
  .pubwho { display: grid; gap: 8px; margin: 12px 0; } .pubwho label { display: flex; gap: 8px; align-items: flex-start; } .pubwho input { margin: 3px 0 0; flex: none; } .pubwho .help { display: block; margin: 0; }
  .tkbox.ship b a { color: var(--accent); } .pull { margin: 0 0 12px; } .pull label { display: block; margin-top: 8px; font-size: 13px; color: var(--muted); } .pull input, .pull textarea { display: block; width: 100%; box-sizing: border-box; margin-top: 4px; color: var(--ink); }
  .issues { list-style: none; margin: 0; padding: 0; max-height: 220px; overflow: auto; border: 1px solid var(--line); border-radius: 8px; flex: none; }
  .issues li + li { border-top: 1px solid var(--line); } .issues button { width: 100%; text-align: left; border: 0; border-radius: 0; background: none; } .issues .help { margin-left: 8px; display: inline; }
  .gitfiles { list-style: none; margin: 6px 0 14px; padding: 6px 10px; max-height: 210px; overflow: auto; border: 1px solid var(--line); border-radius: 8px; font-size: 13px; }
  .gitfiles li { padding: 3px 0; } .gitfiles label { display: flex; gap: 8px; align-items: flex-start; } .gitfiles input { margin: 3px 0 0; flex: none; }
  .gitfiles code { overflow-wrap: anywhere; } .gitfiles .help { display: block; margin: 0; } .gitfiles code .help { display: inline; }
  .limitkeep { margin: 12px 18px 0; }
  .limitlist { list-style: none; margin: 0; padding: 0; } .limitlist li { display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 8px 0; border-top: 1px solid var(--line); }
  .banner.bad { background: var(--bad-wash); border-color: var(--bad-line); }
  .start { margin: auto; max-width: 620px; padding: 40px 24px; }
  .start h2 { margin: 0 0 6px; font-size: 22px; }
  .start > p { color: var(--muted); margin: 0 0 18px; }
  .start ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
  .start li { display: flex; gap: 14px; align-items: center; background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; }
  .start li > div { flex: 1; min-width: 0; }
  .start .num { flex: none; width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; background: var(--panel2); border: 1px solid var(--line); font-weight: 700; }
  .start li.done .num { background: var(--ok-fill); border-color: var(--ok-fill); color: var(--on-fill); }
  .start .help { color: var(--muted); font-size: 13px; margin-top: 2px; }
  /* The office is the main view; the chat is a panel beside it that you can hide. */
  .work { --w: var(--chatw, 25vw); flex: 1; display: grid; grid-template-columns: clamp(280px, var(--w), max(280px, 100% - 320px)) 12px minmax(0, 1fr); min-height: 0; }
  /* Something waits on you: more room to read it, unless your own width is bigger already. */
  body.asking .work { --w: max(var(--chatw, 25vw), 40vw); }
  body.nochat .work { grid-template-columns: minmax(0, 1fr); }
  body.nochat #chat, body.nochat #chatdrag { display: none; }
  #chatdrag { grid-row: 1; cursor: col-resize; touch-action: none; display: grid; place-items: center; border-radius: 6px; }
  #chatdrag::before { content: ""; width: 2px; height: 32px; border-radius: 1px; background: var(--line); transition: background-color .12s; }
  #chatdrag:hover::before, #chatdrag:focus-visible::before, body.dragging #chatdrag::before { background: var(--muted); }
  body.dragging { user-select: none; cursor: col-resize; } body.dragging #office { pointer-events: none; }
  /* The office at full size: everything else steps aside until you press Shrink or Escape. */
  body.officebig aside, body.officebig nav, body.officebig .limitkeep, body.officebig #view-office > .banner, body.officebig .flow, body.officebig #chat, body.officebig #chatdrag { display: none !important; }
  body.officebig #view-office.on { padding: 8px; }
  body.officebig .work { grid-template-columns: minmax(0, 1fr) !important; }
  body.officebig #office { min-height: 0; }
  #chat { display: flex; flex-direction: column; min-height: 360px; margin: 0; padding: 0; overflow: hidden; }
  .chathead { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 10px 12px; border-bottom: 1px solid var(--line); }
  .chathead select { flex: 1 1 120px; min-width: 0; }
  #offices { border-bottom: 1px solid var(--line); padding: 4px 12px; font-size: 13px; }
  .oline { display: flex; gap: 8px; align-items: center; justify-content: space-between; padding: 3px 0; }
  .oline.bad { color: var(--bad); }
  .oline button { padding: 3px 10px; }
  #noagents:not([hidden]) + #messages { min-height: 130px; } #noagents:not([hidden]) + #messages:empty { display: none; }
  #messages { flex: 1; overflow: auto; padding: 14px; display: flex; flex-direction: column; gap: 12px; }
  .bubble { max-width: 88%; padding: 10px 13px; border-radius: 12px; white-space: normal; overflow-wrap: anywhere; }
  .bubble.you { align-self: flex-end; background: var(--you); border-bottom-right-radius: 4px; white-space: pre-wrap; }
  .bubble.ai { align-self: flex-start; background: var(--panel2); border: 1px solid var(--line); border-bottom-left-radius: 4px; }
  /* Pictures you attach: small ones above the box, and in your message. A press makes one bigger. */
  .att { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0; } .att:empty { display: none; }
  .att .one { position: relative; } .att img { display: block; height: 64px; min-width: 48px; max-width: 160px; object-fit: cover; object-position: top; }
  .att .one img { border: 1px solid var(--line); border-radius: 8px; } .att .one button { position: absolute; top: 4px; right: 4px; padding: 0 6px; line-height: 20px; font-size: 12.5px; background: var(--panel); }
  .att > button { padding: 0; background: none; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; cursor: zoom-in; } .att > button:hover, .att > button:focus-visible { border-color: var(--muted); }
  .att > button[aria-expanded=true] { cursor: zoom-out; } .att > button[aria-expanded=true] img { height: auto; max-width: 100%; }
  .bubble.you .att { margin: 8px 0 0; } .drop { outline: 2px dashed var(--muted); outline-offset: -4px; }
  .bubble.ai pre { background: var(--code); padding: 8px 10px; border-radius: 8px; overflow: auto; white-space: pre; }
  .bubble.ai p { margin: 0 0 8px; } .bubble.ai p:last-child { margin: 0; }
  :is(.bubble.ai, .sum, .md) :is(ul, ol):not(.steps) { margin: 0 0 8px; padding-left: 20px; } :is(.bubble.ai, .sum, .md) li :is(ul, ol) { margin: 4px 0 0; } :is(.bubble.ai, .sum, .md) li { margin: 4px 0; }
  :is(.bubble.ai, .sum, .md) h4 { margin: 12px 0 4px; font-size: 14px; font-weight: 600; } :is(.bubble.ai, .sum, .md) h4:first-child { margin-top: 0; }
  :is(.bubble.ai, .sum, .md) a { color: var(--accent-ink); text-underline-offset: 2px; }
  .who { font-size: 12px; color: var(--muted); margin-top: 6px; }
  .who .c { color: var(--claude); } .who .x { color: var(--codex); }
  .bubble.pending { color: var(--muted); }
  .bubble.pending .now { font-style: italic; }
  .steps { list-style: none; margin: 8px 0 0; padding: 0; font-size: 12.5px; max-height: 220px; overflow: auto; }
  .steps li { padding: 2px 0 2px 14px; position: relative; color: var(--muted); }
  .steps li::before { content: ""; position: absolute; left: 2px; top: 9px; width: 5px; height: 5px; border-radius: 50%; background: var(--line); }
  .steps li:last-child { color: var(--text); }
  .steps li:last-child::before { background: var(--accent); }
  .hello { color: var(--muted); margin: auto; text-align: center; max-width: 420px; }
  #composer { border-top: 1px solid var(--line); padding: 10px 12px; }
  #composer textarea { min-height: 58px; max-height: 220px; }
  #composer select { flex: 1 1 90px; min-width: 0; }
  .row:has(> .opts) { position: relative; } .opts { min-width: 0; } .opts > summary { list-style: none; cursor: pointer; border: 1px solid var(--line); border-radius: 8px; padding: 7px 12px; color: var(--ink); background: var(--panel2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .opts > summary::-webkit-details-marker { display: none; }
  .opts > .menu { position: absolute; bottom: calc(100% + 6px); left: 0; z-index: 6; width: 248px; display: grid; gap: 4px; padding: 12px; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 8px 24px var(--shadow); }
  .opts > .menu label { font-size: 13px; } .opts > .menu select + label { margin-top: 8px; }
  .sendpair { display: flex; gap: 8px; } #composer .row { margin-top: 8px; color: var(--muted); }
  #office { width: 100%; height: 100%; min-height: 360px; border: 1px solid var(--line); border-radius: 12px; background: var(--bg); }
  .note { border: 1px solid var(--line); border-radius: 10px; margin-bottom: 12px; }
  .note summary { padding: 9px 12px; cursor: pointer; display: flex; justify-content: space-between; }
  .note summary small { color: var(--muted); }
  .note .body { padding: 0 12px 12px; }
  .note .notelines { margin: 0 0 10px; padding-left: 18px; }
  .note .notelines li { margin: 3px 0; }
  .note .edit { margin-top: 10px; }
  .hits, .changes { list-style: none; padding: 0; margin: 10px 0 0; font-size: 13px; }
  .hits li, .changes li { padding: 6px 0; border-top: 1px solid var(--line); display: flex; gap: 10px; align-items: baseline; }
  .hits code, .changes small { color: var(--muted); white-space: nowrap; }
  .changes li span { flex: 1; } .changes li.undone span { text-decoration: line-through; color: var(--muted); }
  .rulepair { border: 1px solid var(--line); border-radius: 8px; padding: 12px; margin-bottom: 12px; } .rulepair ol { margin: 8px 0; padding-left: 20px; } .rulepair li { padding: 4px 0; overflow-wrap: anywhere; } .rulepair small { display: block; color: var(--muted); font-size: 13px; } .rulepair p { margin: 0 0 8px; color: var(--muted); } .rulepair input { flex: 1; min-width: 240px; } .rulepair .row + small { margin-top: 8px; }
  .disagree { border-left: 3px solid var(--warn); padding: 6px 10px; margin-bottom: 12px; font-size: 13px; }
  .note textarea { min-height: 180px; font: 12.5px ui-monospace, SFMono-Regular, Menlo, monospace; }
  .lines div { font: 12.5px ui-monospace, SFMono-Regular, Menlo, monospace; padding: 3px 0; }
  .lines .ok { color: var(--ok); } .lines .FAIL { color: var(--bad); } .lines .warn, .lines .note { color: var(--warn); }
  .empty { margin: auto; text-align: center; color: var(--muted); max-width: 420px; padding: 60px 20px; }
  .empty h2 { color: var(--ink); }
  #firstrun { flex: 1; overflow: auto; padding: 24px; max-width: 820px; }
  #firstrun h2 { margin: 0 0 6px; }
  .tool { border: 1px solid var(--line); border-left: 4px solid var(--bad); border-radius: 10px; padding: 12px 14px; margin: 10px 0; background: var(--panel); }
  .tool.ok { border-left-color: var(--ok); } .tool.optional { border-left-color: var(--warn-fill); }
  .tool .head { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; }
  .tool .state { font-size: 12.5px; color: var(--muted); }
  .tool.ok .state { color: var(--ok); }
  .tool .cmd { display: flex; gap: 8px; align-items: center; margin: 6px 0; }
  .tool .cmd code { flex: 1; padding: 7px 9px; overflow-x: auto; white-space: nowrap; }
  .tool a { color: var(--codex); }
  .ais { margin-top: 8px; } .ais .tool { padding: 8px 12px; margin: 8px 0 0; } .ais .tool .head { align-items: center; }
  .tool .cmd code { overflow-wrap: anywhere; } .ais .tool .cmd code, #tools .tool .cmd code { white-space: pre-wrap; }
  .tool .head .state { flex: 1; } .tool .row { margin-top: 8px; } .tool .head .row { margin: 0; } .tool .say { margin: 8px 0 0; font-size: 13px; }
  .tool pre { max-height: 160px; overflow: auto; margin: 8px 0 0; padding: 8px; font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
  #toolsbtn { background: transparent; border: 0; color: var(--muted); text-align: left; padding: 2px 0; font-size: 12.5px; }
  #toolsbtn:hover { color: var(--ink); }
  .modal { position: fixed; inset: 0; background: var(--veil); display: flex; align-items: flex-start; justify-content: center; padding: 6vh 16px; z-index: 10; }
  .modal[hidden] { display: none; }
  #askbox { z-index: 20; } #askbox .sheet { width: min(520px, 100%); overflow: auto; } #askbox .sheet h2 { flex: none; } #askbox p, #askbox ul { margin: 0; } #askbox ul { padding-left: 20px; display: grid; gap: 6px; } .asktick { display: flex; gap: 8px; align-items: flex-start; } .asktick[hidden] { display: none; } .asktick input { flex: none; margin-top: 3px; }
  #quickadd .sheet, #tknew .sheet, #gitbox .sheet, #pubbox .sheet { overflow: auto; }
  #quickadd .rolecard[aria-pressed="true"] { border-color: var(--sky); background: var(--tint); }
  #quickadd .qafoot { position: sticky; bottom: -16px; display: grid; gap: 10px; margin: 0 -16px -16px; padding: 12px 16px 16px; background: var(--panel); border-top: 1px solid var(--line); }
  #quickadd .qafoot select { max-width: 240px; }
  #quickadd .qarow, #quickadd .qarow > span { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .sheet { width: min(760px, 100%); max-height: 86vh; display: flex; flex-direction: column; gap: 10px; background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 16px; }
  .sheet h2 { flex: 1; margin: 0; font-size: 16px; }
  /* Practice: the tickets to pick, and two changes side by side. */
  .praclist { list-style: none; margin: 0 0 12px; padding: 0; } .praclist li + li { border-top: 1px solid var(--line); } .praclist label { display: grid; grid-template-columns: 16px 48px minmax(0, 1fr) auto; gap: 8px; align-items: baseline; padding: 8px 0; } .praclist input { margin: 0; align-self: center; } .praclist .say { white-space: nowrap; }
  .practable tr:last-child td { font-weight: 600; } .practable td:last-child { text-align: right; padding-right: 0; } .res .practable .worse { color: var(--bad); } .practable .say { display: block; }
  #pracbox .sheet { width: min(1240px, 100%); height: 86vh; padding: 0; gap: 0; overflow: hidden; } #pracbox .senthead { padding: 12px 16px; border-bottom: 1px solid var(--line); }
  #pracboth { flex: 1; min-height: 0; overflow: auto; display: flex; } #pracboth > div { flex: 1 1 0; min-width: 0; padding: 16px; } #pracboth > div + div { border-left: 1px solid var(--line); } #pracboth h3 { margin: 0; font-size: 14px; font-weight: 600; } #pracboth .diff { max-height: none; } #pracboth .say { display: block; color: var(--muted); font-size: 13px; }
  #pracboth ul { list-style: none; margin: 12px 0; padding: 0; } #pracboth li { display: grid; grid-template-columns: 92px minmax(0, 1fr); gap: 8px; padding: 4px 0; } #pracboth li small { display: block; color: var(--muted); font-size: 13px; } .p-passed { color: var(--ok); } .p-failed { color: var(--bad); } .p-person { color: var(--muted); }
  @media (max-width: 760px) { #pracboth { flex-direction: column; } #pracboth > div { flex: none; } #pracboth > div + div { border-left: 0; border-top: 1px solid var(--line); } .praclist label { grid-template-columns: 16px 48px minmax(0, 1fr); } .praclist .say { grid-column: 3; } }
  /* What the AI saw: the steps on the left, one step on the right. */
  #sentbox .sheet { width: min(1040px, 100%); height: 86vh; padding: 0; gap: 0; overflow: hidden; } #sentbox .senthead { padding: 12px 16px; border-bottom: 1px solid var(--line); }
  #sentbody { flex: 1; min-height: 0; display: grid; grid-template-columns: 280px minmax(0, 1fr); } #sentbody.none { display: block; padding: 16px; }
  .sentsteps { list-style: none; margin: 0; padding: 12px; overflow: auto; border-right: 1px solid var(--line); } .sentsteps button { width: 100%; text-align: left; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 8px; background: transparent; border-color: transparent; padding: 8px 12px; }
  .sentsteps button[aria-current] { background: var(--panel2); border-color: var(--accent); } .sentsteps b { font-weight: 600; } .sentsteps .n, .senttable .n { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; } .sentsteps small { grid-column: 1 / -1; font-size: 12.5px; color: var(--muted); overflow-wrap: anywhere; } .sentsteps small.back { color: var(--warn); }
  .sentstep { overflow: auto; padding: 16px; overflow-wrap: anywhere; } .sentstep h3 { font-size: 14px; font-weight: 600; margin: 24px 0 4px; } .sentstep h3:first-child { margin-top: 0; }
  .sentbar { display: flex; gap: 2px; height: 12px; margin: 12px 0 8px; border-radius: 6px; overflow: hidden; } .sentkey { display: grid; gap: 4px; font-size: 13px; max-width: 460px; } .sentkey div { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto; gap: 8px; align-items: center; } .sentkey i { width: 10px; height: 10px; border-radius: 3px; } .sentkey .n { font-variant-numeric: tabular-nums; }
  .senttable { width: 100%; border-collapse: collapse; } .senttable td { border-top: 1px solid var(--line); padding: 8px 0; vertical-align: top; } .senttable td + td { padding-left: 16px; } .senttable tr:first-child td { border-top: 0; } .senttable .again { color: var(--warn); font-size: 12.5px; margin-left: 8px; white-space: nowrap; }
  .senttext { margin: 0; padding: 12px; max-height: 320px; overflow: auto; background: var(--field); border: 1px solid var(--line); border-radius: 8px; font: 12.5px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
  @media (max-width: 760px) { #sentbody { grid-template-columns: minmax(0, 1fr); overflow: auto; } .sentsteps { border-right: 0; border-bottom: 1px solid var(--line); } .sentsteps, .sentstep { overflow: visible; } }
  #findq { width: 100%; }
  .places { display: flex; flex-wrap: wrap; gap: 6px; }
  .places button { padding: 4px 10px; font-size: 12.5px; }
  .crumb { display: flex; gap: 8px; align-items: center; }
  .crumb code { flex: 1; padding: 6px 8px; overflow-x: auto; white-space: nowrap; }
  .folders { list-style: none; margin: 0; padding: 0; overflow: auto; min-height: 160px; border: 1px solid var(--line); border-radius: 10px; }
  .folders li { display: flex; gap: 10px; align-items: center; padding: 7px 10px; border-bottom: 1px solid var(--line); cursor: pointer; }
  .folders li:last-child { border-bottom: 0; }
  .folders li:hover { background: var(--panel2); }
  .folders .fname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .folders .fname small { display: block; color: var(--muted); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; }
  .folders .git { font-size: 11.5px; color: var(--ok); border: 1px solid var(--ok-line); border-radius: 999px; padding: 1px 8px; white-space: nowrap; }
  .folders .none { color: var(--muted); cursor: default; justify-content: center; }
  .folders .none:hover { background: transparent; }
  .flow { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; }
  .chatshow { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; font-size: 12.5px; }
  .chatshow .count { background: var(--warn-fill); color: var(--on-fill); border-radius: 9px; padding: 0 6px; font-size: 11px; font-weight: 700; }
  .flowsteps { display: flex; gap: 4px; list-style: none; margin: 0; padding: 0; flex-wrap: wrap; counter-reset: step; }
  .flowsteps li { border: 1px solid var(--line); border-radius: 999px; padding: 2px 10px; color: var(--muted); font-size: 12.5px; }
  .flowsteps li::before { counter-increment: step; content: counter(step); color: var(--ink); font-weight: 700; margin-right: 4px; }
  .flowsteps li.on { border-color: var(--accent); color: var(--ink); background: var(--panel2); }
  .shipbar { display: flex; gap: 6px; margin-left: auto; }
  .shipbar button { padding: 4px 10px; font-size: 12.5px; }
  a.open { color: var(--accent-ink); }
  .review { border: 1px solid var(--accent); border-radius: 10px; padding: 10px 12px; margin-bottom: 10px; max-height: 55vh; overflow: auto; background: var(--panel2); }
  #review:focus { outline: none; }
  .review h3 { margin: 0 0 4px; font-size: 15px; }
  .review .help { color: var(--muted); margin: 0 0 8px; }
  .review textarea { width: 100%; min-height: 56px; margin-top: 8px; box-sizing: border-box; }
  .review ul.files { list-style: none; margin: 6px 0; padding: 0; font-size: 13px; }
  .review ul.files li { padding: 2px 0; }
  .review .qa { margin: 6px 0; font-size: 13px; } .review .qa.ok { color: var(--ok); } .review .qa.bad { color: var(--bad); }
  .diff.lines { padding: 0; } .diff.lines .dl { display: flex; min-width: max-content; } .diff.lines .file { position: sticky; left: 0; padding: 6px 8px; font-weight: 600; border-top: 1px solid var(--line); } .diff.lines .file:first-child { border-top: 0; } .diff.lines .gap { padding: 2px 8px; color: var(--muted); }
  .diff.lines .n { flex: 0 0 44px; text-align: right; padding-right: 8px; color: var(--muted); user-select: none; } .diff.lines code { background: none; padding: 0 8px 0 0; font: inherit; } .diff.lines .l-add code { color: var(--ok); } .diff.lines .l-del code { color: var(--bad); }
  .diff.lines .dl > button { flex: 0 0 24px; padding: 0; min-height: 0; border: 0; background: none; color: var(--muted); font: inherit; cursor: pointer; } .diff.lines .dl:hover > button, .diff.lines .dl > button:focus-visible { background: var(--accent); color: var(--on-fill); }
  .diff.lines .linenote { position: sticky; left: 0; box-sizing: border-box; width: min(520px, 100%); padding: 8px 10px; margin: 4px 0; border-left: 3px solid var(--accent); background: var(--panel); font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; white-space: normal; } .diff.lines .linenote button { font-family: inherit; } .diff.lines .linenote p { margin: 0 0 4px; overflow-wrap: anywhere; } .diff.lines .linenote textarea { width: 100%; box-sizing: border-box; min-height: 60px; } .diff.lines .linenote .row { margin-top: 6px; }
  .behind { margin: 8px 0; font-size: 13px; } .behind button { margin-left: 6px; }
  .away { display: flex; flex-wrap: wrap; gap: 4px 16px; align-items: center; margin: 0 0 12px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; font-size: 13px; } .away.on { border-color: var(--accent); }
  .awayon { display: flex; gap: 8px; align-items: center; font-size: 14px; cursor: pointer; } .away input[type=number] { width: 56px; min-height: 0; padding: 4px 6px; } .away p { flex: 1 0 100%; margin: 0; } .away .msg:empty { display: none; }
  .goalbox h3 { margin: 0 0 4px; } .goalbox ol { margin: 8px 0; padding-left: 22px; } .goalbox li { margin: 0 0 10px; } .goalbox .ghead { display: flex; gap: 6px; } .goalbox .ghead input { flex: 1; min-width: 0; } .goalbox .mv { display: flex; gap: 2px; } .goalbox .mv button { padding: 2px 8px; }
  .goalbox summary { cursor: pointer; color: var(--muted); font-size: 13px; padding: 4px 0; } .goalbox label { display: block; font-size: 13px; margin-top: 6px; } .goalbox textarea { width: 100%; box-sizing: border-box; min-height: 0; }
  .notesbar { margin-top: 10px; font-size: 13px; } .notesbar .row { margin-top: 6px; }
  .ln-add { color: var(--ok); } .ln-del { color: var(--bad); } .review .by, .tk .by { color: var(--muted); }
  /* A ticket's approval box over the office. */
  #office { grid-row: 1; grid-column: -2; } #chat { grid-row: 1; }
  #shipbox { grid-row: 1; grid-column: -2; align-self: end; justify-self: start; width: min(520px, calc(100% - 24px)); max-height: calc(100% - 72px); margin: 12px; overflow: auto; z-index: 2; box-shadow: 0 8px 24px var(--shadow); }
  #shipbox .head { cursor: default; } #shipbox .head button { padding: 2px 10px; }
  .tk .chg ul.files { max-height: 180px; overflow: auto; }
  .tk .chg ul.files { list-style: none; margin: 6px 0; padding: 0; font-size: 13px; } .tk .chg ul.files li { padding: 2px 0; }
  .ship .row { margin-top: 8px; } details.chg { margin-top: 12px; }
  .stays { margin: 8px 0 0; } .stays + ul { margin: 4px 0 0; padding-left: 20px; } .tc .undo { padding: 3px 10px; font-size: 12.5px; margin-top: 8px; }
  .did { margin: 0 0 8px; font-size: 15px; font-weight: 600; } .chg .where { color: var(--muted); font-size: 13px; margin: 6px 0; }
  .tk .chg .qa { margin: 6px 0; font-size: 13px; } .tk .chg .qa.ok { color: var(--ok); } .tk .chg .qa.bad { color: var(--bad); }
  /* One place for what waits on you, just above where you type: one card open, the rest one line each. */
  .needs { flex: none; max-height: 52%; overflow: auto; border-top: 1px solid var(--line); padding: 10px 12px 0; background: var(--floor); }
  .needs > div { margin-bottom: 10px; max-height: none; overflow: visible; }
  .askrow { display: flex; gap: 8px; align-items: center; padding: 4px 0; font-size: 13.5px; } .askrow .id { color: var(--muted); } .askrow .ttl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .askrow button { padding: 3px 10px; }
  .needs > .folded { padding: 7px 12px; cursor: pointer; border-color: var(--line); }
  .needs > .folded > :not(h3) { display: none !important; }
  .needs > .folded h3 { margin: 0; font-size: 13.5px; display: flex; gap: 10px; }
  .needs > .folded h3::after { content: "Show"; margin-left: auto; color: var(--accent-ink); font-weight: 500; font-size: 12.5px; }
  .pages { list-style: none; margin: 8px 0; padding: 0; display: grid; gap: 12px; font-size: 13px; }
  :is(.pages, .tested) .shots { display: flex; gap: 8px; align-items: flex-start; margin-top: 4px; }
  .sketches li > button { margin-top: 8px; }
  .versions { display: flex; flex-wrap: wrap; gap: 8px 20px; } .versions figure { margin: 6px 0 0; min-width: 0; } .versions figcaption { font-size: 13px; color: var(--muted); }
  :is(.pages, .tested) .shots button { display: block; padding: 0; background: none; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; height: 176px; cursor: zoom-in; }
  :is(.pages, .tested) .shots button:hover, :is(.pages, .tested) .shots button:focus-visible { border-color: var(--muted); }
  :is(.pages, .tested) .shots button[aria-expanded=true] { flex: 0 1 auto; height: auto; cursor: zoom-out; } :is(.pages, .tested) .shots:has([aria-expanded=true]) { flex-wrap: wrap; }
  :is(.pages, .tested) .shots img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top; }
  .tested { list-style: none; margin: 4px 0 8px; padding: 0; font-size: 13px; }
  .tested li { display: grid; grid-template-columns: 84px minmax(0, 1fr); gap: 0 12px; padding: 8px 0; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
  .tested li > .went { color: var(--muted); } .tested li > .went.works { color: var(--ok); } .tested li > .went.broken { color: var(--bad); } .tested li > .went.unsure { color: var(--warn); }
  .tested .saw { color: var(--muted); margin: 4px 0 0; } .tested .shots { margin-top: 8px; }
  #browsercard h3 { font-size: 14px; margin: 16px 0 4px; } #browsercard #acctform h3 { margin-top: 12px; } #testdata ul { margin: 4px 0 8px; padding-left: 20px; }
  .testhead { margin: 12px 0 0; font-size: 13px; } .testhead .muted { color: var(--muted); }
  .pages .phone { flex: 0 0 88px; } :is(.pages, .tested) .desk { flex: 0 1 280px; min-width: 0; } .pages .bad { color: var(--bad); } .pages .muted { color: var(--muted); }
  .safety { border: 1px solid var(--warn-line); border-radius: 8px; padding: 8px 10px; margin: 8px 0; color: var(--warn); }
  .safety ul { margin: 4px 0 0; padding-left: 18px; color: var(--text, inherit); } .safety code { color: inherit; }
  .clash { border: 1px solid var(--warn-line); border-radius: 8px; padding: 8px 10px; margin: 8px 0; }
  .keyhint { color: var(--muted); font-size: 12px; }
  details.more > summary { cursor: pointer; color: var(--muted); font-size: 12.5px; padding: 2px 0; }
  details.more > summary small { color: var(--ink); margin-left: 6px; }
  details.more[open] > summary { margin-bottom: 4px; }
  .diff { white-space: pre; overflow: auto; max-height: 40vh; font: 12px/1.4 ui-monospace, Consolas, monospace; background: var(--code); border: 1px solid var(--line); border-radius: 8px; padding: 8px; }
</style>
</head>
<body>
<aside>
  <div class="brand"><span>ai</span>-<b>connectors</b></div>
  <div class="label">Projects</div>
  <ul id="projects"></ul>
  <div class="add">
    <button id="pick" class="primary">Add a project folder</button>
    <div id="addmsg" class="msg bad"></div>
    <button id="toolsbtn" type="button">Check Claude Code, Codex and Git</button>
  </div>
</aside>
<main>
  <nav id="nav" hidden>
    <div class="ptitle"><h1 id="pname"></h1><div id="ppath"></div></div>
    <button data-view="office" class="on">Office <span id="ofcount" class="count" hidden></span></button>
    <button data-view="tickets" id="tickets">Tickets <span id="tkcount" class="count" hidden></span></button>
    <button data-view="team">Team</button>
    <button data-view="memory">Memory</button>
    <button data-view="settings">Settings</button>
    <div id="planuse" class="planuse"></div>
  </nav>
  <div id="limitkeep" class="banner limitkeep" role="status" hidden><div id="limitkeeptext" style="flex:1;min-width:220px"></div><button id="limitkeepall" type="button">Keep everyone working</button><button id="limitkeepone" class="primary" type="button">Go to one agent</button></div>
  <section id="firstrun" hidden>
    <h2>Before you start</h2>
    <p class="help">Uses the Claude Code and Codex programs on this computer, signed in to your own plan.<span class="q" tabindex="0" role="img" aria-label="Help: Nothing is sent to Claude or Codex during the version check." data-tip="Nothing is sent to Claude or Codex during the version check.">?</span></p>
    <div id="toolsum" class="msg"></div>
    <div id="tools"></div>
    <h3 style="margin:18px 0 4px;font-size:15px">Then</h3>
    <ol class="help" style="margin-top:4px">
      <li>Press <b>Add a project folder</b> on the left.</li>
      <li>Then open <b>Is everything ready</b> in Settings, under Advanced.</li>
    </ol>
    <div class="row" style="margin-top:14px">
      <button id="toolsagain" type="button">Check again</button>
      <button id="toolsdone" class="primary" type="button">Continue</button>
    </div>
  </section>
  <div id="none" class="start">
    <h2>Start here</h2>
    <p>A team of AI agents works in your code project and shares one memory, the brain. Four steps:</p>
    <ol>
      <li id="st-tools"><span class="num">1</span><div><b>Claude Code or Codex</b><div id="st-toolsmsg" class="help">Checking this computer...</div><div id="st-ais" class="ais"></div></div><button id="st-toolsbtn" type="button" hidden>How to install</button></li>
      <li><span class="num">2</span><div><b>Pick your project folder</b><div class="help">Search by name or browse. Pick your own project, not ai-connectors itself.</div></div><button id="st-pick" class="primary" type="button">Choose a folder</button></li>
      <li><span class="num">3</span><div><b>Set up your team</b><div class="help">Pick the AI, then hire a project manager. Change it any time on the Team page.</div></div></li>
      <li><span class="num">4</span><div><b>Say what to build</b><div class="help">Type it in the chat. It becomes a ticket, and you keep what changed or throw it away.</div></div></li>
    </ol>
  </div>

  <section id="view-office" class="view">
    <div id="newversion" class="banner" hidden>
      <div style="flex:1" id="newversiontext"></div>
      <button id="newversionlater" type="button">Later</button>
    </div>
    <div id="isapp" class="banner bad" hidden>
      <div style="flex:1"><b>This folder is ai-connectors' own code.</b> Its package.json is named ai-connectors, so tasks here would change it. Add your own project's folder instead.</div>
      <button id="isapp-pick" type="button">Choose another folder</button>
      <button id="isapp-remove" type="button">Remove from the list</button>
    </div>
    <div id="nohistory" class="banner" hidden>
      <div style="flex:1"><b>The team changes your files directly here.</b> This folder has no git history, so there's no Keep or Throw away step. Starting git gets you both.</div>
      <button type="button" class="primary" data-gitstart>Start git</button>
      <button id="nohistorylater" type="button">Got it</button>
    </div>
    <div id="shares" class="banner" hidden>
      <div style="flex:1"><span id="sharestext"></span><span id="sharesmsg" class="msg" role="status"></span></div>
      <button id="sharessplit" type="button" class="primary">Give each its own copy</button>
      <button id="shareskeep" type="button">Keep sharing</button>
    </div>
    <div id="setup" class="banner" hidden>
      <div style="flex:1">This project isn't set up yet. Setup adds <code>ai-connectors.yaml</code>, the memory, <code>AGENTS.md</code> and <code>CLAUDE.md</code>.</div>
      <button id="dosetup" class="primary">Set it up</button>
    </div>
    <div class="flow">
      <button id="chatshow" class="chatshow" type="button" aria-controls="chat"><span id="chattoggle">Hide chat</span><span id="chatcount" class="count" title="Waiting on you in the chat" hidden></span></button>
      <ol class="flowsteps" aria-label="How it works">
        <li id="fl-1" title="Ask a question or say what to change">Ask</li>
        <li id="fl-2" title="Read the plan, then approve it or ask for changes">Approve the plan</li>
        <li id="fl-3" title="Keep the changes, and tick Push or Deploy if they should go out too">Keep the changes</li>
        <li id="fl-4" title="Push to GitHub when you choose">Push</li>
      </ol>
      <div class="shipbar">
        <button id="gitopen" type="button" hidden data-gitstart title="See which files the first commit would hold. Nothing is made until you press the button there.">Start git</button>
        <button id="pubopen" type="button" hidden title="See what would go to GitHub first. It's private unless you choose public.">Publish to GitHub</button>
        <button id="pushopen" type="button" hidden title="See what would be pushed. Nothing is pushed until you press Push.">Push to GitHub</button>
        <button id="deployopen" type="button" hidden title="See what Deploy would run. Nothing runs until you press Deploy.">Deploy</button>
      </div>
    </div>
    <div class="work">
      <div id="chat" class="card">
        <div class="chathead">
          <select id="convs" aria-label="Conversation"></select>
          <button id="newconv" type="button" title="Start a new conversation">New chat</button>
          <button id="resume" type="button" hidden>Pick up where it stopped</button>
          <button id="stop" type="button" class="stop" hidden>Stop</button>
        </div>
        <div id="offices" hidden></div>
        <div id="noagents" class="guide" hidden>
          <div class="ghead"><b id="hirehead" role="status"></b><button id="hireclose" class="link" type="button" hidden>Close</button></div>
          <div class="gstep" id="gAIStep"><b>1. Which AI does the work?</b><div class="gpick" id="gAI" role="group" aria-label="Which AI does the work"></div></div>
          <div class="gstep" id="gKeyStep" hidden><b id="gKeyTitle">Paste your API key</b>
            <form id="gKeyForm" autocomplete="off"><input type="password" id="gKey" spellcheck="false" aria-label="API key"><button type="submit">Save key</button></form>
            <div class="help" id="gKeySay"></div></div>
          <div class="gstep" id="gTeamStep" hidden><b id="gTeamTitle">2. Hire for this office</b>
            <ul id="hirelist" class="hirelist"></ul>
            <div id="hiremore" class="gpick" hidden></div>
            <div class="help" id="hirenote"></div>
            <div id="gReady" class="help"><button id="gTeam" class="link" type="button">Or use the ready-made team</button> <span id="gTeamHelp"></span></div></div>
          <div class="msg" id="gMsg"></div>
        </div>
        <div id="messages" aria-live="polite"></div>
        <div id="needs" class="needs" hidden aria-label="Waiting on you">
          <div id="tkasks" hidden></div>
          <div id="goalbox" class="review goalbox" hidden></div>
          <div id="linestop" class="review" hidden><h3>The line of tickets is stopped</h3><div>You pressed Stop while you were away, so no ticket starts by itself.</div><div class="row" style="margin-top:8px"><button type="button" class="primary" data-linego>Start the line again</button></div></div>
          <div id="plans" class="plans" hidden></div>
          <div id="review" class="review" tabindex="-1" hidden></div>
          <div id="pushcard" class="review" hidden></div>
          <div id="deploycard" class="review" hidden></div>
        </div>
        <div id="learned" class="review" style="flex:none" hidden>
          <h3 id="learnedhead">Learned about you</h3><div id="learnedtext"></div><textarea id="learnedrule" rows="2" maxlength="200" aria-label="The rule, in your words" style="margin-top:4px" hidden></textarea>
          <div class="row" style="margin-top:8px"><button type="button" class="primary" id="learnedkeep">Keep</button><button type="button" id="learnedevery" hidden>Keep for every project</button><button type="button" id="learnedno">No thanks</button><span id="learnedhelp" class="help" style="margin:0"></span></div>
          <div id="learnedmsg" class="msg" role="status"></div>
        </div>
        <form id="composer">
          <div id="messagepics" class="att"></div>
          <textarea id="message" placeholder="Ask a question or say what to change. Enter sends, Shift+Enter adds a line." aria-label="Message"></textarea>
          <div class="row">
            <select id="toOffice" aria-label="Which office it goes to" hidden></select>
            <details id="opts" class="opts"><summary id="optsword">Options</summary><div class="menu">
            <label for="who">Who handles it</label><select id="who"><option value="">Anyone</option><option value="claude">Claude</option><option value="codex">Codex</option></select>
            <label for="kind">What should happen</label><select id="kind" title="Auto works out whether you want an answer, a change or a big task"><option value="">Auto</option><option value="ask">Just answer, no changes</option><option value="do">Make the change</option><option value="plan">Big task: plan, build and review</option></select>
            <label for="model" id="modellbl" hidden>Model for a new ticket</label><select id="model" hidden title="Automatic goes by the Team page, and by how your tickets went"><option value="">Automatic</option><option value="haiku">Haiku</option><option value="sonnet">Sonnet</option><option value="opus">Opus</option></select></div></details>
            <button type="button" data-addpic="message" title="Up to 3. You can also paste or drag them in">Add a picture</button>
            <button id="splitgo" type="button" hidden title="An AI writes a list of up to 8 small tickets. You edit it, and nothing starts before your OK.">Split into tickets</button>
            <span class="sendpair"><button id="send" class="primary" type="submit">Send</button>
            <button id="tellnow" type="button" hidden title="Interrupts the ticket with your message. It goes on in the same session, and tests and QA run again if they had started.">Tell it now</button></span>
          </div>
          <div id="chatmsg" class="msg"></div>
        </form>
      </div>
      <div id="chatdrag" role="separator" aria-orientation="vertical" aria-label="Chat width" aria-controls="chat" tabindex="0" title="Drag to change the chat's width. Double click for the usual width"></div>
      <iframe id="office" title="AI Office"></iframe>
      <div id="shipbox" class="tk wait" role="dialog" aria-label="Approve this ticket" hidden></div>
    </div>
  </section>

  <section id="view-team" class="view">
    <p class="tabline">Your AI workers and what each one does.</p>
    <div class="card">
      <h2>Your team<span class="q" tabindex="0" role="img" aria-label="Help: Press an agent to change its AI, model, job and skills." data-tip="Press an agent to change its AI, model, job and skills.">?</span></h2>
      <details class="more"><summary>How agents share the work</summary><p class="help" style="margin:4px 0 8px">Agents with the same role share its steps. The job title decides who gets what.</p></details>
      <div id="noteam" class="help" hidden>No team yet: Claude and Codex share the work.</div>
      <div id="emptyteam" class="emptyteam" hidden><b>No AI agents yet, only the brain.</b><span class="help">Add your first agent, or start with a ready-made team below.</span></div>
      <div id="rolepick" class="rolepick" hidden></div>
      <div id="presetinfo" class="preset" hidden></div>
      <div><table class="team"><tbody id="members"></tbody></table></div>
      <div class="row" style="margin-top:10px">
        <button id="addmember" type="button" class="primary">Add an AI agent</button>
        <button id="addfive" type="button" hidden>Add the five offices</button>
        <span id="addfivesay" class="help" hidden></span>
      </div>
      <details id="presets" class="advanced">
        <summary>Start with a ready-made team</summary>
        <div class="row">
          <button id="fromagents" type="button">Start from my current agents</button>
          <button id="presetsoftware" type="button">Use the software team</button>
          <button id="presetlean" type="button">Use one agent (Claude Pro)</button>
        </div>
        <div class="row" id="officerow" style="margin-top:8px"></div>
      </details>
      <div id="oneagent" class="banner" hidden><div id="oneagenttext" style="flex:1"></div><button id="oneagentgo" type="button">Put each on one agent</button></div>
      <ul id="teamnotes" class="help"></ul>
    </div>
    <details id="team-advanced" class="advanced">
      <summary>Advanced</summary>
    <div class="card">
      <h2>How they work together</h2>
      <div class="grid">
        <label for="teamoffice" id="teamofficelbl" hidden>Settings for</label><select id="teamoffice" hidden></select>
        <label for="leadplanner">Main planner</label><select id="leadplanner"></select>
        <label for="mergeplans">When several plans are written</label><select id="mergeplans"><option value="auto">The main planner merges them</option><option value="pick">I pick one myself</option></select>
        <label for="maxatonce">Most agents working at once</label><input id="maxatonce" type="number" min="1" max="12">
      </div>
      <h3 style="margin:16px 0 4px;font-size:14px">Backups when usage runs low</h3>
      <div class="help">Takes over when a role runs low. Pick one on another AI.</div>
      <div class="grid" id="backups">
        <label for="backup-plan">Plans</label><select id="backup-plan" data-backup="plan"></select>
        <label for="backup-code">Builds</label><select id="backup-code" data-backup="code"></select>
        <label for="backup-review">Checks</label><select id="backup-review" data-backup="review"></select>
        <label for="backup-answer">Answers questions</label><select id="backup-answer" data-backup="answer"></select>
      </div>
    </div>
      <div class="card">
        <h2>Claude and Codex defaults</h2>
        <div id="teamon" class="banner" hidden><div style="flex:1">With a team, each member's model above wins. These defaults return if the team is off.</div></div>
        <fieldset class="sides" id="sides"></fieldset>
      </div>
    </details>
    <div id="teambar" class="row savebar">
      <span id="teammsg" class="msg" role="status"></span>
      <button id="teamundo" class="link" type="button" hidden>Undo</button>
      <button id="teamoff" type="button">Turn the team off</button>
    </div>
  </section>

  <section id="view-memory" class="view">
    <p class="tabline">What your team remembers about this project.</p>
    <div class="card">
      <h2>Search the memory</h2>
      <p class="help">Searches notes, decisions, past runs and chats.</p>
      <form id="memsearch" class="row">
        <input id="memq" placeholder="For example: auth tests" style="flex:1;min-width:240px" aria-label="Words to look for">
        <button type="submit">Search</button>
      </form>
      <div id="memhits" class="msg"></div>
    </div>
    <div class="card">
      <h2>Add to the shared memory</h2>
      <p class="help">Claude Code and Codex read this before every step.</p>
      <form id="remember" class="row">
        <input id="line" placeholder="For example: Use pnpm, not npm" style="flex:1;min-width:240px" aria-label="Line to remember">
        <select id="linekind" aria-label="Kind"><option value="rule">Project rule</option><option value="lesson">Lesson</option></select>
        <button class="primary" type="submit">Save</button>
      </form>
      <div id="remembermsg" class="msg"></div>
    </div>
    <div class="card">
      <h2>Your rules</h2>
      <p class="help" id="rulesum"></p>
      <div id="rulepairs"></div>
      <div class="row"><button id="rulelook" type="button">Check the meaning with AI</button><span id="rulesmsg" class="msg" style="margin:0" role="status"></span></div>
      <p class="help" id="rulelast" style="margin:8px 0 0"></p>
    </div>
    <div class="card">
      <h2>About you</h2>
      <p class="help">How you like work done. The AI in every project reads it. It is kept outside your projects.</p>
      <ul id="aboutlist" class="changes"></ul>
      <form id="aboutadd" class="row" style="margin-top:12px">
        <input id="aboutline" maxlength="200" placeholder="For example: Show me the plan before big changes" style="flex:1;min-width:240px" aria-label="Line about you">
        <button type="submit">Add</button>
      </form>
      <div id="aboutmsg" class="msg" role="status"></div>
    </div>
    <div class="card">
      <h2>Memory notes</h2>
      <p class="help" id="memwhere"></p>
      <div class="row" style="margin-bottom:12px">
        <button id="vaultpick" type="button">Use my Obsidian vault</button>
        <a id="vaultopen" class="open" href="#" target="_blank" rel="noopener">Open in Obsidian</a>
        <span id="vaultmsg" class="msg" style="margin:0"></span>
      </div>
      <details id="codemap" class="note" hidden><summary><b>Map of the code</b><small>made by the app, no AI</small></summary><div class="body"><div id="codemaptext" class="shown" style="white-space:pre-line"></div></div></details>
      <div id="disagree"></div>
      <div id="notes"></div>
    </div>
    <details class="advanced">
      <summary>Who changed what</summary>
      <div class="card">
        <p class="help">Newest first. Undo takes back one change.<span class="q" tabindex="0" role="img" aria-label="Help: Undo takes back one change and keeps everything added since." data-tip="Undo takes back one change and keeps everything added since.">?</span></p>
        <ul id="changes" class="changes"></ul>
        <div id="undomsg" class="msg"></div>
      </div>
    </details>
  </section>

  <section id="view-tickets" class="view">
    <p class="tabline">Work that's waiting, running or done.</p>
    <div class="tkviews" role="group" aria-label="What to show"><button id="tkv-board" type="button" aria-pressed="true">Board</button><button id="tkv-results" type="button" aria-pressed="false">Results</button><button id="tkv-practice" type="button" aria-pressed="false">Practice</button><div id="resbar" class="resbar" hidden><select id="resall" aria-label="Which projects"><option value="">This project</option><option value="1">All projects</option></select><select id="resdays" aria-label="Which days"><option value="30">Last 30 days</option><option value="">All time</option></select></div></div>
    <div id="results" class="res" hidden>
      <div id="resmsg" class="msg" role="status"></div>
      <div id="resbody"></div>
    </div>
    <div id="practice" class="res" hidden>
      <div id="pracmsg" class="msg" role="status"></div>
      <div id="pracbody"></div>
    </div>
    <div id="tkbar" class="tkbar"><button id="tkadd" class="primary" type="button">+ Ticket</button><input id="tkfind" type="search" class="find" placeholder="Find a ticket" title="Looks in the number, the title and the text, closed tickets too" aria-label="Find a ticket" autocomplete="off" spellcheck="false"><p id="tkauto" class="tkauto"></p><span id="tkdone" class="msg" role="status"></span></div>
    <div id="away" class="away">
      <label class="awayon"><input type="checkbox" id="awayon"><b>Keep working while I'm away</b></label>
      <span>Stops at <input id="awayat" type="number" min="1" max="100" value="50" aria-label="Percent of the 5-hour limit where it stops"> % of your 5-hour limit, or after <input id="awaytk" type="number" min="1" max="50" value="3" aria-label="Tickets it starts when an AI gives no percentage"> tickets when an AI doesn't say how much is used.</span>
      <p id="awaysay" class="help">Finished tickets wait for you. Nothing is kept, pushed or deployed. Closing the app or the lid stops it.</p>
      <p id="awaymsg" class="msg" role="status"></p>
      <button type="button" id="awaygo" data-linego hidden>Start the line again</button>
    </div>
    <div id="haikulost" class="card" hidden><b>Small tickets are back on your usual model.</b> <span id="haikulosttext"></span>
      <div class="row" style="margin-top:8px"><button type="button" data-haiku="seen">OK</button><button type="button" class="link" id="haikusee">See the results</button></div></div>
    <div id="tkboard" class="tkboard"></div>
  </section>

  <section id="view-settings" class="view">
    <p class="tabline">Pick your plan. The rest can stay as it is.</p>
    <div class="row findrow"><input id="setfind" type="search" class="find" placeholder="Find a setting" aria-label="Find a setting" autocomplete="off" spellcheck="false"><span id="setfound" class="msg" role="status"></span></div>
    <div class="card">
      <h2 id="planh">Your plan</h2>
      <p class="help">How the team uses your plan. A press shows what it changes before anything is saved.</p>
      <div id="planpick" class="planpick" role="group" aria-labelledby="planh">
        <button id="plan-pro" type="button" data-plan="pro" aria-pressed="false"><b>Pro</b><span>One agent plans and builds on Sonnet, and a small check on Haiku follows.</span></button>
        <button id="plan-max" type="button" data-plan="max" aria-pressed="false"><b>Max</b><span>Each member in a session of its own, the project manager on Opus, the others on Sonnet.</span></button>
        <button id="plan-own" type="button" data-plan="own" aria-pressed="false"><b>My own</b><span>Your own choices, under Advanced.</span></button>
      </div>
      <div id="planbox" class="planbox" hidden>
        <b id="planboxh"></b>
        <ul id="planchanges"></ul>
        <button id="plansave" class="primary" type="button">Save</button> <button id="plancancel" type="button">Cancel</button>
      </div>
      <p class="help plannote">Models and ticket limits count in project manager mode. A model set on the Team page wins.</p>
      <div id="planmsg" class="msg" role="status"></div>
    </div>
    <div class="card" id="limitcard">
      <h2>Agents at work</h2>
      <p class="help" id="limitline"></p>
      <div id="limitclash" class="banner" style="margin:0 0 10px" hidden><div id="limitclashtext" style="flex:1;min-width:220px"></div><button type="button" data-limit="plan:pro">I'm on Pro</button><button type="button" data-limit="plan:max">I'm on Max</button></div>
      <ul id="limitlist" class="limitlist"></ul>
      <label style="display:flex;gap:8px;align-items:center;margin-top:12px"><input id="pmqa" type="checkbox"> Check normal and big tickets once they're built, and small ones about logins, payments, deleting or the database</label>
      <label id="limitturns" style="display:flex;gap:8px;align-items:center;margin-top:12px"><input id="limittogether" type="checkbox"> Let offices work at the same time</label>
      <div class="row" style="margin-top:12px"><button id="limitone" type="button" data-limit="one">Back to 1 agent</button><span id="limitmsg" class="msg" role="status"></span></div>
    </div>
    <div class="card">
      <h2>How tickets are done</h2>
      <label style="display:flex;gap:8px;align-items:flex-start"><input id="pmbest" type="checkbox"> <span><b>Best quality</b> on normal and big tickets<br><span class="help" id="bestline"></span></span></label>
      <div id="besttools" hidden>
        <h3 style="margin:16px 0 4px;font-size:14px">Connected tools it may use</h3>
        <p class="help">A ticked tool can do everything it offers without asking you, changes included.</p>
        <ul id="mcplist" class="limitlist"></ul>
      </div>
      <label for="pmrules" style="display:block;margin:16px 0 4px;font-weight:600;font-size:14px">Your rules for the work</label>
      <textarea id="pmrules" rows="4" maxlength="4000" style="width:100%" placeholder="For example: Use the tdd skill for new logic."></textarea>
      <p class="help">Every ticket reads these, so short ones cost less.</p>
      <div id="bestmsg" class="msg" role="status"></div>
    </div>
    <div class="card">
      <h2>Your AIs</h2>
      <p class="help">You sign in on their own page. This app never sees your password or sign-in.</p>
      <div id="set-ais" class="ais"></div>
    </div>
    <div class="card">
      <h2>Which AI does the work</h2>
      <p class="help" id="onlyhelp">Use both, or only one if that's your plan.</p>
      <div class="row">
        <select id="onlyPick" aria-label="Which AI does the work">
          <option value="both">Claude and Codex together</option>
          <option value="claude">Only Claude (no Codex needed)</option>
          <option value="codex">Only Codex (no Claude Code needed)</option>
        </select>
        <button id="onlysave" type="button">Use this</button>
      </div>
      <div id="onlymsg" class="msg"></div>
      <label style="display:flex;gap:8px;align-items:center;margin-top:12px"><input id="approvePlan" type="checkbox"> Show me the plan of every change first. Without this, only big changes wait for your yes.</label>
    </div>
    <div class="card">
      <h2>Reply style</h2>
      <p class="help">How answers in the chat read. Warnings, errors and explanations you ask for stay full length.</p>
      <select id="replies" aria-label="Reply style"><option value="short">Short and plain</option><option value="caveman">Caveman: fewest words</option></select>
    </div>
    <div class="card">
      <h2>Look</h2>
      <p class="help">Light or dark, for every project on this computer.</p>
      <select id="look" aria-label="Look"><option value="system">Same as this computer</option><option value="light">Light</option><option value="dark">Dark</option></select>
    </div>
    <div class="card" id="brakecard">
      <h2>Ticket pause</h2>
      <div class="grid">
        <label for="brakeOn">Pause a ticket after it uses</label><span class="row"><input id="brakeOn" type="checkbox"><input id="brakeAt" type="number" min="1" max="100" aria-label="Percent of the 5-hour limit" style="width:5em"><span class="help" style="margin:0">% of the 5-hour limit<span class="q" tabindex="0" role="img" aria-label="Help: Stops and saves a ticket once your 5-hour Claude limit has moved this much. Your other Claude use counts too. Chat and the weekly limit aren't covered." data-tip="Stops and saves a ticket once your 5-hour Claude limit has moved this much. Your other Claude use counts too. Chat and the weekly limit aren't covered.">?</span></span></span>
      </div>
    </div>
    <details id="settings-advanced" class="advanced">
      <summary>Advanced</summary>
    <details class="card fold" id="keyscard">
      <summary><h2>AI keys</h2><span>Use other AIs with your own API key.</span></summary>
      <p class="help">Paste a provider's API key. It's kept on this computer only, never in the project or git.<span class="q" tabindex="0" role="img" aria-label="Help: Keys are kept on this computer only, in your home folder, for every project. They never go into the project, ai-connectors.yaml, the shared memory or git, and the app doesn't show them again. If the provider's environment variable is set, that one is used instead." data-tip="Keys are kept on this computer only, in your home folder, for every project. They never go into the project, ai-connectors.yaml, the shared memory or git, and the app doesn't show them again. If the provider's environment variable is set, that one is used instead.">?</span></p>
      <div id="keyrows"></div>
      <div id="keysmsg" class="msg"></div>
    </details>
    <details class="card fold">
      <summary><h2>Work steps</h2><span>Plan, build and check, in order.</span></summary>
      <p class="help" id="stepshelp"></p>
      <table><thead id="phasehead"></thead><tbody id="phases"></tbody></table>
      <div class="row" style="margin-top:10px"><button id="addphase" type="button">Add a step</button></div>
    </details>
    <details class="card fold">
      <summary><h2>When usage runs low</h2><span>When to warn you and switch AI.</span></summary>
      <div class="grid">
        <label for="warnAt">Warn at (% of the limit)</label><input id="warnAt" type="number" min="1" max="100">
        <label for="swapAt">Switch to another AI at (% of the limit)</label><input id="swapAt" type="number" min="1" max="100" placeholder="off">
        <label for="swapOnLimit">Switch when one runs out</label><input id="swapOnLimit" type="checkbox">
      </div>
    </details>
    <details class="card fold">
      <summary><h2>Tests and deploy</h2><span>Your test and deploy commands.</span></summary>
      <p class="help">QA runs your tests after every build.<span class="q" tabindex="0" role="img" aria-label="Help: Failed tests go straight back to the builder. Running tests uses no tokens." data-tip="Failed tests go straight back to the builder. Running tests uses no tokens.">?</span></p>
      <div class="grid">
        <label for="qaTests">Run the tests after each build</label><input id="qaTests" type="checkbox">
        <label for="testcmd">Test command</label><input id="testcmd" placeholder="Found by itself, like npm test">
        <label for="qaStart">Start the app with</label><input id="qaStart" placeholder="Optional, like npm run dev">
        <label for="qaUrl">Then check this page answers</label><input id="qaUrl" placeholder="Optional, like http://localhost:3000">
        <label for="qaPictures">Take page pictures</label><span class="row" style="flex-wrap:nowrap"><input id="qaPictures" type="checkbox"><span class="help" style="margin:0">Before and after, with made-up data and no .env file, for Vite and plain HTML pages.</span></span>
        <span></span><span class="help" style="margin:0"><b>Other pages.</b> Starts a ticket's app with your .env files before you look at it, where you said yes to Try it.</span>
        <label for="qaBrowser">Test in the browser</label><span class="row" style="flex-wrap:nowrap"><input id="qaBrowser" type="checkbox"><span class="help" style="margin:0">Normal and big tickets that change a page, in project manager mode. Up to 60k new tokens on Haiku.</span></span>
        <label for="deploycmd">Deploy command</label><input id="deploycmd" placeholder="Optional, like npm run deploy">
        <label for="autoship">Keep, push and deploy finished tickets without asking</label><span class="row" style="flex-wrap:nowrap"><input id="autoship" type="checkbox"><span class="help" style="margin:0">Only ones QA and the project manager approved, and never a forced push. Critical ones wait.</span></span>
      </div>
    </details>
    <details class="card fold" id="browsercard">
      <summary><h2>Testing in the browser</h2><span>The account and data QA may use.</span></summary>
      <p class="help">QA opens a ticket's app and says what works. Both stay on this computer only.</p>
      <form id="acctform" autocomplete="off">
        <h3>Test account</h3>
        <p class="help">Make one just for this, never a real one: no AI sees its password, but the ticket's own code does.</p>
        <div class="grid">
          <label for="acctname">Email or user name</label><input id="acctname" autocomplete="off" spellcheck="false">
          <label for="acctpass">Password</label><input id="acctpass" type="password" autocomplete="new-password">
          <label for="acctpage">Sign-in page</label><input id="acctpage" placeholder="/login" spellcheck="false">
        </div>
        <div class="row" style="margin-top:10px"><button type="submit">Save the account</button><button id="acctgone" type="button" hidden>Remove it</button></div>
      </form>
      <h3>Test data</h3>
      <div id="testdata"></div>
      <div id="browsermsg" class="msg" role="status"></div>
    </details>
    <details class="card fold">
      <summary><h2>Project manager mode</h2><span>One lead agent runs each ticket.</span></summary>
      <p class="help">The project manager calls the others in only when needed.<span class="q" tabindex="0" role="img" aria-label="Help: The project manager runs each ticket. Small: does it alone. Normal: builds it, then QA checks. Big: shows you the plan and estimate first. At the token limit, work pauses and waits for you." data-tip="The project manager runs each ticket. Small: does it alone. Normal: builds it, then QA checks. Big: shows you the plan and estimate first. At the token limit, work pauses and waits for you.">?</span></p>
      <div id="pmnote" class="safety" hidden></div>
      <div class="grid">
        <label for="pmon">Let the project manager run tickets</label><input id="pmon" type="checkbox">
        <label for="pmsmall">Token limit, small tickets</label><input id="pmsmall" placeholder="500k">
        <label for="pmnormal">Token limit, normal tickets</label><input id="pmnormal" placeholder="4m">
        <label for="pmcount">What the limits count</label><select id="pmcount"><option value="tokens">Every token</option><option value="cost">Tokens weighted by price</option></select>
        <label for="pmalways">Always checked by QA</label><input id="pmalways" placeholder="logins, payments, deleting data, database changes">
        <label for="pmbuilds">The project manager builds normal tickets itself</label><input id="pmbuilds" type="checkbox">
        <label for="pmdevs">Most developers at once</label><input id="pmdevs" type="number" min="1" max="4">
        <label for="pmextras">Designer and DevOps only when needed</label><input id="pmextras" type="checkbox">
        <label for="pmchat">The project manager answers chat questions alone</label><input id="pmchat" type="checkbox">
        <label for="pmretries">Tries again after a failure</label><input id="pmretries" type="number" min="0" max="3">
        <label for="pmfixes">Times to fix what QA finds</label><input id="pmfixes" type="number" min="0" max="3">
        <label for="pmdiff">QA reads only the change, and the app runs the tests</label><input id="pmdiff" type="checkbox">
        <label for="pmmodel">Project manager's model, when the Team page sets none</label><input id="pmmodel" placeholder="sonnet">
        <label for="pmworkermodel">Everyone else's model</label><input id="pmworkermodel" placeholder="sonnet">
        <label for="pmqamodel">QA's model, when it checks separately</label><input id="pmqamodel" placeholder="everyone else's">
        <label for="pmlight">Load only the tools each job needs</label><input id="pmlight" type="checkbox">
      </div>
    </details>
    <details class="card fold">
      <summary><h2>Token saving</h2><span>For small plans like Claude Pro.</span></summary>
      <p class="help">Fewer agents and shorter instructions.<span class="q" tabindex="0" role="img" aria-label="Help: One agent per step, with shorter instructions. A run stops before it passes your limit." data-tip="One agent per step, with shorter instructions. A run stops before it passes your limit.">?</span></p>
      <div class="grid">
        <label for="savingOn">Save tokens</label><input id="savingOn" type="checkbox">
        <label for="savingLight">Load only the tools each step needs</label><input id="savingLight" type="checkbox">
        <label for="savingOne">One session for the whole team, with QA separate<span class="q" tabindex="0" role="img" aria-label="Help: One Claude session does everyone's part. Only QA checks separately." data-tip="One Claude session does everyone's part. Only QA checks separately.">?</span></label><input id="savingOne" type="checkbox">
        <label for="runTokens">Token limit per run</label><input id="runTokens" placeholder="none, or like 300k">
      </div>
    </details>
    <details class="card fold">
      <summary><h2>Shared memory</h2><span>Where your team's notes are kept.</span></summary>
      <div class="grid">
        <label for="vault">Obsidian vault</label><div class="row" style="flex-wrap:nowrap"><input id="vault" placeholder="Leave empty to keep it in the project" style="flex:1"><button id="vaultchoose" type="button">Choose…</button></div>
        <label for="folder">Folder in the vault</label><input id="folder">
        <label for="budget">How much memory each step reads</label><span class="row"><input id="budget" type="number" min="0"><span class="help" style="margin:0">characters</span></span>
        <label for="agentFiles">Copy it into AGENTS.md and CLAUDE.md</label><input id="agentFiles" type="checkbox">
        <label for="learn">Learn from this project<span class="q" tabindex="0" role="img" aria-label="Help: Off, its tasks save no new lessons, also not about you. What you kept still helps here." data-tip="Off, its tasks save no new lessons, also not about you. What you kept still helps here.">?</span></label><input id="learn" type="checkbox">
        <label for="keepSent">Save what the AI saw<span class="q" tabindex="0" role="img" aria-label="Help: The text each step of a ticket was sent. It stays on this computer for 30 days, out of git, with keys hidden." data-tip="The text each step of a ticket was sent. It stays on this computer for 30 days, out of git, with keys hidden.">?</span></label><span class="row"><input id="keepSent" type="checkbox"><button id="sentall" type="button">Delete all of it</button><span id="sentallmsg" class="msg" style="margin:0" role="status"></span></span>
      </div>
    </details>
      <details class="card fold">
        <summary><h2>Is everything ready</h2><span>Checks Claude Code, Codex and git.</span></summary>
        <p class="help">Checks that Claude Code, Codex and git are installed.</p>
        <button id="runchecks" class="primary">Run the checks</button>
        <button id="livechecks">Test with real AI</button>
        <p class="help">Test with real AI sends each one two tiny prompts, which uses a little of each plan.<span class="q" tabindex="0" role="img" aria-label="Help: The test runs in an empty folder, so it doesn't touch your project." data-tip="The test runs in an empty folder, so it doesn't touch your project.">?</span></p>
        <div id="checklines" class="lines" style="margin-top:12px"></div>
      </details>
      <details class="card fold">
        <summary><h2>Report a problem</h2><span>Copies a report for a GitHub issue.</span></summary>
        <p class="help">Copy a report of your versions and the newest errors, then paste it into a GitHub issue.<span class="q" tabindex="0" role="img" aria-label="Help: The app keeps a short log of crashes and errors on this computer only. Keys and passwords are blanked out of it." data-tip="The app keeps a short log of crashes and errors on this computer only. Keys and passwords are blanked out of it.">?</span></p>
        <button id="copyreport" type="button">Copy a problem report</button>
        <div id="reportmsg" class="msg"></div>
      </details>
    </details>
    <div id="settingsmsg" class="msg" role="status"></div>
    <div id="setnote" class="setnote" role="status" hidden><span id="setsaid" class="msg"></span><button id="setundo" class="link" type="button" hidden>Undo</button></div>
    <div class="card" style="margin-top:18px">
      <h2>This project</h2>
      <p class="help">Folder: <code id="setpath"></code></p>
      <p class="help">Removing it only takes it off this list. Its files and memory stay.</p>
      <button id="removeproj" class="stop" type="button">Remove from the list</button>
    </div>
  </section>
</main>
<div id="finder" class="modal" hidden role="dialog" aria-modal="true" aria-labelledby="findertitle">
  <div class="sheet">
    <div class="row"><h2 id="findertitle">Choose a project folder</h2><button id="finderclose" type="button">Close</button></div>
    <input id="findq" placeholder="Search your folders by name, or paste a full path" autocomplete="off" spellcheck="false" aria-label="Search folders">
    <div id="places" class="places"></div>
    <div class="crumb"><button id="findup" type="button">Up</button><code id="findpath"></code><button id="findhere" class="primary" type="button">Add this folder</button></div>
    <ul id="folders" class="folders"></ul>
    <div id="findmsg" class="msg"></div>
  </div>
</div>
<div id="tkbox" class="modal" hidden role="dialog" aria-modal="true" aria-label="Ticket">
  <div id="tklist" class="sheet"></div>
</div>
<div id="sentbox" class="modal" hidden role="dialog" aria-modal="true" aria-labelledby="senthead">
  <div class="sheet">
    <div class="row senthead"><h2 id="senthead">What the AI saw</h2><span id="sentmsg" class="msg" role="status"></span><button id="sentdrop" type="button">Delete saved text</button><button id="sentclose" type="button">Close</button></div>
    <div id="sentbody"></div>
  </div>
</div>
<div id="pracbox" class="modal" hidden role="dialog" aria-modal="true" aria-labelledby="prachead">
  <div class="sheet">
    <div class="row senthead"><h2 id="prachead">Both changes</h2><button id="pracclose" type="button">Close</button></div>
    <div id="pracboth"></div>
  </div>
</div>
<div id="trybox" class="modal" hidden role="dialog" aria-modal="true" aria-labelledby="tryhead">
  <form id="tryform" class="sheet" autocomplete="off">
    <div class="row"><h2 id="tryhead">Try it before you keep it</h2><button id="tryclose" type="button">Close</button></div>
    <div id="tryasks"></div>
    <div id="trystarts">
      <div class="grid">
        <label for="trystart">Start the app with</label><textarea id="trystart" rows="3" spellcheck="false" placeholder="Like npm run dev"></textarea>
        <label for="tryurl">Then open</label><input id="tryurl" placeholder="Like http://localhost:3000">
      </div>
      <p class="help" style="margin-top:8px">Saved for this project. Put &amp; between two commands that run side by side, like a backend and a frontend.</p>
    </div>
    <div class="row"><button id="trygo" class="primary" type="submit">Start</button><button id="tryskip" type="button" hidden>Start without them</button><span id="trymsg" class="msg"></span></div>
  </form>
</div>
<div id="gitbox" class="modal" hidden role="dialog" aria-modal="true" aria-labelledby="githead">
  <form id="gitform" class="sheet" autocomplete="off">
    <div class="row"><h2 id="githead">Start git</h2><button id="gitclose" type="button">Close</button></div>
    <div id="gitlist"></div>
    <div id="gitwho" hidden>
      <div class="grid">
        <label for="gitname">Your name</label><input id="gitname" maxlength="100">
        <label for="gitemail">Your email</label><input id="gitemail" maxlength="200" spellcheck="false">
      </div>
      <p class="help" style="margin-top:8px">Both go into every commit. To keep yours private, use the address GitHub gives you: Settings, Emails there.</p>
      <div class="row"><button id="gitgo" class="primary" type="submit"></button><span id="gitmsg" class="msg"></span></div>
    </div>
  </form>
</div>
<div id="pubbox" class="modal" hidden role="dialog" aria-modal="true" aria-labelledby="pubhead">
  <form id="pubform" class="sheet" autocomplete="off">
    <div class="row"><h2 id="pubhead">Publish to GitHub</h2><button id="pubclose" type="button">Close</button></div>
    <div id="pubghub"></div>
    <div id="pubwhat" hidden>
      <div id="pubfound"></div>
      <div class="grid"><label for="pubname">Name on GitHub</label><input id="pubname" maxlength="100" spellcheck="false"></div>
      <div class="pubwho" role="radiogroup" aria-label="Who can see it">
        <label><input type="radio" name="pubsee" id="pubprivate" checked><span><b>Private</b><span class="help">Only you, and people you add on GitHub.</span></span></label>
        <label><input type="radio" name="pubsee" id="pubpublic"><span><b>Public</b><span class="help" id="pubpublichelp"></span></span></label>
      </div>
      <div class="row"><button id="pubgo" class="primary" type="submit"></button><span id="pubmsg" class="msg"></span></div>
    </div>
  </form>
</div>
<div id="tknew" class="modal" hidden role="dialog" aria-modal="true" aria-labelledby="tknewtitle">
  <div class="sheet">
    <div class="row"><h2 id="tknewtitle">New ticket</h2><button id="tknewclose" type="button">Close</button></div>
    <div class="help">Say what it's for and how you'll know it's done.</div>
    <div><button id="tkissueopen" type="button" title="Pick an open issue of this project. No AI sees it before you submit.">Start from a GitHub issue</button></div>
    <div id="tkissues" hidden></div>
    <div id="tkissue" class="tkbox" hidden></div>
    <form id="tkform" autocomplete="off">
      <div class="grid">
        <label for="tktitle">Title</label><input id="tktitle" maxlength="120" placeholder="Like: Members can reset their password">
        <label for="tktype">Type</label><select id="tktype"><option value="feature">Feature</option><option value="bug">Bug</option><option value="change">Change</option><option value="chore">Upkeep</option></select>
        <label for="tkpriority">Priority</label><select id="tkpriority"><option value="low">Low</option><option value="normal" selected>Normal</option><option value="high">High</option><option value="critical">Critical: waits for my approval</option></select>
        <label for="tkoffice" id="tkofficelbl" hidden>Office</label><select id="tkoffice" hidden></select>
        <label for="tksize">Size</label><select id="tksize"><option value="">Let the project manager pick</option><option value="small">Small: the project manager alone</option><option value="normal">Normal: it builds, then QA checks</option><option value="big">Big: waits for my go-ahead</option></select>
        <label for="tkmodel" id="tkmodellbl" hidden>Model</label><select id="tkmodel" hidden><option value="">Automatic</option><option value="haiku">Haiku</option><option value="sonnet">Sonnet</option><option value="opus">Opus</option></select>
        <label for="tkarea">Where in the app</label><input id="tkarea" placeholder="Optional, like the login page or the billing API">
      </div>
      <label class="tklabel" for="tkdesc">Description</label>
      <textarea id="tkdesc" rows="5" placeholder="What should happen, who it's for, and what happens now. For a bug, the steps to see it."></textarea>
      <div id="tkdescpics" class="att"></div>
      <button type="button" data-addpic="tkdesc" title="Up to 3. You can also paste or drag them in">Add a picture</button>
      <label class="tklabel" for="tkacceptance">Done when, one per line</label>
      <textarea id="tkacceptance" rows="4" placeholder="A member gets a reset email within a minute&#10;The old password stops working"></textarea>
      <label class="row" style="margin-top:10px"><input id="tksketch" type="checkbox"> Show me sketches first <span class="help" style="margin:0">Two or three designs to pick from before it builds. Uses about 40k to 80k more tokens.</span></label>
      <div class="row" style="margin-top:10px"><button id="tksubmit" class="primary" type="submit">Submit ticket</button><span id="tkmsg" class="msg"></span></div>
    </form>
  </div>
</div>
<div id="askbox" class="modal" hidden role="alertdialog" aria-modal="true" aria-labelledby="askhead" aria-describedby="asktext">
  <div class="sheet">
    <h2 id="askhead"></h2>
    <p id="asktext"></p>
    <ul id="askpoints"></ul>
    <label id="asktick" class="asktick"><input id="askticked" type="checkbox"> <span id="askticktext"></span></label>
    <div class="row"><button id="askno" type="button"></button><button id="askyes" type="button" class="primary"></button></div>
  </div>
</div>
<div id="quickadd" class="modal" hidden role="dialog" aria-modal="true" aria-labelledby="qatitle">
  <div class="sheet">
    <div class="row"><h2 id="qatitle">Add a worker</h2><button id="qaclose" type="button" aria-label="Close">Close</button></div>
    <div class="help">Pick a job. Its skills and instructions are filled in for you.</div>
    <div id="qajobs" class="rolegrid"></div>
    <div class="qafoot">
    <div class="qarow">
      <span><label for="qaname">Name</label><input id="qaname" maxlength="40" autocomplete="off"></span>
      <span><label for="qacli">Runs on</label><select id="qacli"></select></span>
      <span><label for="qaoffice" id="qaofficelbl" hidden>Works in</label><select id="qaoffice" hidden></select></span>
    </div>
    <div class="row"><button id="qaadd" class="primary" type="button">Add</button><button id="qacancel" type="button">Cancel</button></div>
    <div class="help">Every worker starts a context of its own, so more workers use more tokens.</div>
    <div id="qanote" class="help" hidden>This turns on the team: Claude and Codex join as members.</div>
    <div id="qamsg" class="msg"></div>
    </div>
  </div>
</div>
<script>
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  // A change that needs your yes comes back with its question. A yes sends the same change again, and the server checks it again.
  function api(method, path, body) {
    return callApi(method, path, body).catch(function (e) {
      if (e.code !== "ask" || !e.ask) throw e;
      return askFirst(e.ask).then(function (yes) {
        if (!yes) { var no = new Error("Nothing was changed."); no.code = "no"; throw no; }
        var again = JSON.parse(JSON.stringify(body || {})); again.allow = (again.allow || []).concat(e.ask.id);
        return api(method, path, again);
      });
    });
  }
  var answer = null;
  function askFirst(ask) {
    if (answer) answer(false);
    var back = document.activeElement;
    $("askhead").textContent = ask.title; $("asktext").textContent = ask.text;
    $("askpoints").innerHTML = (ask.points || []).map(function (p) { return "<li>" + esc(p) + "</li>"; }).join(""); $("askpoints").hidden = !(ask.points || []).length;
    $("askticked").checked = false; $("asktick").hidden = !ask.tick; $("askticktext").textContent = ask.tick || "";
    $("askyes").textContent = ask.yes; $("askyes").disabled = !!ask.tick; $("askno").textContent = ask.no;
    $("askbox").hidden = false; (ask.tick ? $("askticked") : $("askno")).focus();
    return new Promise(function (done) {
      answer = function (yes) { answer = null; $("askbox").hidden = true; if (back && back.focus) back.focus(); done(yes); };
    });
  }
  $("askticked").addEventListener("change", function () { $("askyes").disabled = !$("askticked").checked; });
  $("askyes").addEventListener("click", function () { if (answer && !$("askyes").disabled) answer(true); });
  $("askno").addEventListener("click", function () { if (answer) answer(false); });
  // The office page saves its own changes, and asks here.
  window.askFirst = askFirst;
  function callApi(method, path, body) {
    var init = { method: method, headers: {} };
    if (body !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(body); }
    return fetch(path, init).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) { var e = new Error(d.error || ("Error " + r.status)); e.code = d.code; e.ask = d.ask; throw e; } return d; });
    });
  }
  // What this page remembers. The app keeps it too, as this storage starts empty each time the app opens.
  var unkept = null, keeping = false;
  function keep(name, value) {
    value = value === null ? null : String(value);
    if (localStorage.getItem(name) === value) return;
    if (value === null) localStorage.removeItem(name); else localStorage.setItem(name, value);
    (unkept = unkept || {})[name] = value;
    if (!keeping) saveKept();
  }
  function saveKept() {
    if (!unkept) return;
    var now = unkept; unkept = null; keeping = true;
    api("PUT", "/api/kept", now).catch(function () {}).then(function () { keeping = false; saveKept(); });
  }
  function timeOf(iso) { try { var d = new Date(iso); return d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); } catch (e) { return ""; } }
  function say(id, text, good) { var el = $(id); el.textContent = text || ""; el.className = "msg " + (good ? "good" : text ? "bad" : ""); }

  var projects = [], current = null, view = "office", settings = null, firstrun = false;
  var desktop = window.aic && window.aic.desktop;

  // ---- projects ----
  function loadProjects() {
    return api("GET", "/api/projects").then(function (list) {
      projects = list;
      var known = function (id) { return !!id && list.some(function (p) { return p.id === id; }); };
      if (!known(current)) wantOffice = null;
      if (!known(current)) {
        // The one you had open last, unless its folder is gone.
        var last = localStorage.getItem("aic.project"), here = list.filter(function (p) { return p.exists !== false; });
        setCurrent((here.filter(function (p) { return p.id === last; })[0] || here[0] || list[0] || { id: null }).id);
      }
      renderProjects();
      $("linestop").hidden = !((proj() || {}).tickets || {}).stopped; syncNeeds();
      lookPush(); loadUsage();
      noticeWaits(list);
      syncOfficeMenus();
    });
  }
  // ---- telling you when something waits: the window title, the sidebar, and a notice when you're away ----
  var WAIT_WORD = { plan: "approve the plan", pick: "pick a plan", keep: "keep the changes" };
  var seenWaits = null;
  // What waits on you in a project: one for each office that does, or the project's own.
  function waitsOf(p) {
    var by = p.offices.filter(function (o) { return o.waiting; }).map(function (o) { return { office: o, kind: o.waiting.kind, text: o.waiting.text }; });
    return by.length ? by : p.waiting && !p.running ? [{ office: null, kind: p.waiting.kind, text: p.waiting.text }] : [];
  }
  function needsYou(w) { return (w.office ? w.office.name + " needs you: " : "Needs you: ") + (WAIT_WORD[w.kind] || "a look"); }
  // The first thing that waits on you in a project, for the office at full size: an office's step, or a ticket.
  function needOf(p) {
    var w = p && waitsOf(p)[0], t = p && p.tickets;
    if (w) return { text: needsYou(w), office: w.office ? w.office.id : null };
    if (!t || !t.waiting) return null;
    var l = t.latest && /^needs-/.test(t.latest.status) ? t.latest : null;
    return { text: l ? l.id + " " + TICKET_NEWS[l.status] : t.waiting + (t.waiting === 1 ? " ticket needs you" : " tickets need you"), ticket: l ? l.id : "" };
  }
  // Ticket news worth a notice: it waits on you, or it went out, or it failed.
  var TICKET_NEWS = { "needs-install": "needs its packages installed", "needs-info": "needs you", "needs-approval": "needs your approval", "needs-go-ahead": "waits for your go-ahead", shipped: "shipped", deployed: "deployed", failed: "failed" };
  function noticeWaits(list) {
    var keys = {}, n = 0, fresh = [];
    list.forEach(function (p) {
      var t = p.tickets && p.tickets.latest;
      if (t && TICKET_NEWS[t.status] && !t.shipsItself) {
        var tk = p.id + ":" + t.id + ":" + t.status;
        keys[tk] = true;
        if (seenWaits && !seenWaits[tk]) fresh.push({ p: p, title: p.name + ": " + t.id + " " + TICKET_NEWS[t.status], body: t.title + ". " + t.note, view: "tickets" });
      }
      if (p.tickets && p.tickets.waiting) n += p.tickets.waiting;
      waitsOf(p).forEach(function (w) {
        n++;
        var k = p.id + ":" + (w.office ? w.office.id + ":" : "") + w.kind + ":" + w.text;
        keys[k] = true;
        if (seenWaits && !seenWaits[k]) fresh.push({ p: p, title: p.name + (w.office ? ": " + w.office.name : "") + " needs you", body: w.text, view: "office", office: w.office ? w.office.id : null });
      });
    });
    seenWaits = keys;
    document.title = (n ? "(" + n + ") " : "") + "ai-connectors";
    var mine = proj();
    var count = mine && mine.tickets ? mine.tickets.waiting : 0;
    $("tkcount").hidden = !count; $("tkcount").textContent = count || "";
    var here = mine ? waitsOf(mine).length : 0;
    $("ofcount").hidden = !here; $("ofcount").textContent = here || "";
    paintAsks();
    // The office says it too while you design it over the whole window.
    var need = needOf(mine);
    try { $("office").contentWindow.postMessage({ type: "ai-connectors:needs", text: need ? need.text : "" }, location.origin); } catch (e) {}
    if (!fresh.length || (!document.hidden && document.hasFocus())) return;
    if (window.aic && window.aic.attention) window.aic.attention().catch(function () {});
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    fresh.forEach(function (f) {
      try {
        var note = new Notification(f.title, { body: f.body, tag: "aic-" + f.p.id + "-" + f.view + (f.office ? "-" + f.office : "") });
        note.onclick = function () { window.focus(); if (current !== f.p.id && !select(f.p.id)) return; wantOffice = f.office || null; show(f.view); if (f.view === "office") setChat(true); note.close(); };
      } catch (e) {}
    });
  }
  // ---- how much of the 5-hour limit is used, on every tab ----
  function ago(iso) {
    var m = Math.floor((Date.now() - Date.parse(iso)) / 60000);
    return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.floor(m / 60) + " h ago" : timeOf(iso);
  }
  // The number comes in only while an AI works, so it says how old it is. A member on a paid key has no plan, so no number.
  function usageHtml(views) {
    return views.filter(function (v) { return v.billing === "plan" && (v.agent === "claude" || v.agent === "codex"); }).map(function (v) {
      var five = v.windows.filter(function (w) { return w.name === "five_hour" || w.windowMinutes === 300; })[0], top = v.windows[0];
      if (!five && !(top && v.level !== "ok")) return '<div title="' + esc(v.note || "") + '">' + esc(v.name) + ": no 5-hour number yet<small>It comes in while " + esc(v.name) + " works</small></div>";
      var show = five || top, own = show === top ? v.level : "ok", at = show.resetsAt && new Date(show.resetsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      return "<div>" + esc(v.name) + ' <b class="' + esc(own) + '">' + Math.round(show.usedPercent) + "%</b> of the " + (five ? "5-hour limit" : esc(v.label)) +
        (show !== top && v.level !== "ok" ? ', <b class="' + esc(v.level) + '">' + Math.round(top.usedPercent) + "%</b> of the " + esc(v.label) : "") +
        "<small>" + (at ? "Resets " + (five ? "" : esc(new Date(show.resetsAt).toLocaleDateString([], { weekday: "short" })) + " ") + esc(at) + " · " : "") + "read " + esc(ago(v.checkedAt)) + "</small></div>";
    }).join("");
  }
  function loadUsage() {
    var id = current; if (!id) return;
    return api("GET", "/p/" + id + "/office/api/usage").then(function (views) {
      var html = Array.isArray(views) ? usageHtml(views) : "";
      if (id === current && html !== $("planuse").innerHTML) $("planuse").innerHTML = html;
    }).catch(function () {});
  }
  // Push shows only while there are commits to push. Looked up again when work moved on, and otherwise every 15 seconds.
  var pushSeen = "", pushAt = 0;
  function lookPush() {
    var p = proj(), id = current; if (!p || !p.setUp || view !== "office" || firstrun) return;
    var now = JSON.stringify([id, p.running, p.waiting, p.tickets, p.noHistory]);
    if (now === pushSeen && Date.now() - pushAt < 15000) return;
    pushSeen = now; pushAt = Date.now();
    return api("GET", "/api/projects/" + id + "/push").then(function (st) { if (id === current) { $("pushopen").hidden = !(st.remote && st.ahead && !st.blocked); $("pubopen").hidden = !(!st.remote && st.branch && st.head); } }).catch(function () {});
  }
  function askToNotify() {
    if (typeof Notification !== "undefined" && Notification.permission === "default" && Notification.requestPermission) {
      try { Notification.requestPermission(); } catch (e) {}
    }
  }
  // The hiring list shows while a project has nobody, and there until its office takes tickets and you close it.
  function hiring() { var p = proj(); return !!p && p.setUp && !p.isApp && localStorage.getItem("aic.hire." + p.id) === "on"; }
  function proj() { return projects.filter(function (p) { return p.id === current; })[0] || null; }
  // ---- offices in the app's menus: the chat, the ticket form, the Team page and + Worker ----
  // The project's offices, main first; empty when it has none, and then no office menu shows.
  function officesOf() { var p = proj(); return (p && p.offices) || []; }
  function officeOptions(list, keep) {
    return list.map(function (o, i) { return '<option value="' + (i ? esc(o.id) : "") + '"' + ((i ? o.id : "") === keep ? " selected" : "") + ">" + esc(o.name) + "</option>"; }).join("");
  }
  // Fills an office menu, keeping what was picked when that office is still there; hidden without offices.
  function fillOfficeMenu(sel, label, list) {
    var keep = sel.value, html = officeOptions(list, keep);
    if (sel.getAttribute("data-key") !== html) { sel.innerHTML = html; sel.setAttribute("data-key", html); }
    if (list.some(function (o, i) { return (i ? o.id : "") === keep; })) sel.value = keep; else sel.value = "";
    sel.hidden = list.length < 2; if (label) label.hidden = list.length < 2;
  }
  function syncOfficeMenus() {
    var list = officesOf();
    fillOfficeMenu($("toOffice"), null, list);
    fillOfficeMenu($("tkoffice"), $("tkofficelbl"), list);
    setWho(lastMembers); tkModelPick();
  }
  function tkModelPick() { $("tkmodel").hidden = $("tkmodellbl").hidden = !picksIn($("tkoffice").value); }
  $("tkoffice").addEventListener("change", tkModelPick);
  // What a busy office is doing. The main office comes first in the list, and it builds.
  function officeDoes(p, o) { return o.name + (o === p.offices[0] ? " is building" : " is working"); }
  var shownProjects = null;
  function renderProjects() {
    var html = projects.map(function (p) {
      var listed = p.offices, asks = waitsOf(p);
      var work = listed.filter(function (o) { return o.running; }).map(function (o) { return '<span class="tag">' + esc(officeDoes(p, o)) + "</span>"; }).join("");
      var broke = listed.filter(function (o) { return !o.running && o.error; }).map(function (o) { return '<span class="tag bad" title="' + esc(o.error) + '">' + esc(o.name) + " failed</span>"; }).join("");
      var tag = p.running && !listed.length ? '<span class="tag">Working on a task</span>' : !p.exists ? '<span class="tag bad">Folder is missing</span>' :
        p.isApp ? '<span class="tag warn">ai-connectors\' own code</span>' : !p.setUp ? '<span class="tag warn">Not set up yet</span>' :
"";
      // The open project says it in the chat and on its tabs; another one has only this number.
      var n = p.id === current ? 0 : asks.length + ((p.tickets && p.tickets.waiting) || 0);
      var count = n ? ' <span class="count" title="' + n + (n === 1 ? " thing needs you" : " things need you") + '">' + n + "</span>" : "";
      return '<li data-id="' + esc(p.id) + '" class="' + (p.id === current ? "on" : "") + '" title="' + esc(p.path) + '" tabindex="0" role="button"' + (p.id === current ? ' aria-current="true"' : "") + "><span>" + esc(p.name) + count + '</span><span class="path">' + esc(p.path) + "</span>" + work + tag + broke + "</li>";
    }).join("");
    // Drawn again only when something changed, and the keyboard stays on the project it was on.
    if (html !== shownProjects) {
      var at = document.activeElement, on = at && at.closest && at.closest("#projects li") ? at.getAttribute("data-id") : null;
      shownProjects = html; $("projects").innerHTML = html;
      if (on) Array.prototype.forEach.call($("projects").querySelectorAll("li"), function (li) { if (li.getAttribute("data-id") === on) li.focus(); });
    }
    var p = proj();
    $("firstrun").hidden = !firstrun;
    $("nav").hidden = !p || firstrun; $("none").hidden = !!p || firstrun;
    document.querySelectorAll(".view").forEach(function (v) { v.classList.toggle("on", !!p && !firstrun && v.id === "view-" + view); });
    renderKeep((p && !firstrun && p.keep) || []);
    if (p) {
      $("pname").textContent = p.name; $("ppath").textContent = p.path; $("ppath").title = p.path; $("setpath").textContent = p.path;
      $("deployopen").hidden = !p.deploys; $("setup").hidden = p.setUp; $("isapp").hidden = !p.isApp; if (p.noAgents && p.setUp && !p.isApp) keep("aic.hire." + p.id, "on"); showGuide();
      $("gitopen").hidden = !p.noHistory || p.isApp;
      $("nohistory").hidden = !p.noHistory || p.noAgents || p.isApp || !!localStorage.getItem("aic.nohistory." + p.id);
      drawLearned((p.learned || [])[0]);
      // Asked once for the projects that share now; one more that joins them asks again.
      $("shares").hidden = !(p.shares || []).length || p.isApp || localStorage.getItem("aic.shares." + p.id) === p.shares.join("\n");
      if (!$("shares").hidden) $("sharestext").innerHTML = "<b>This project shares its memory with " + esc(wordList(p.shares)) + ".</b> A note from one reaches the AI in the others. Each copy starts with every note, except those from another project's tasks.";
      // Right after the first-run guide, the box suggests a first task until you send one.
      $("message").placeholder = firstTask === p.id ? "Try: Add a contact page" : "Ask about " + p.name + " or say what to change. Enter sends, Shift+Enter adds a line.";
    } else if (!firstrun) startStatus();
    if ($("stop")) showStop();
  }
  // ---- starting git: only ever on your press, showing every file of the first commit ----
  var gitAsk = null;
  function closeGit() { $("gitbox").hidden = true; gitAsk = null; }
  function gitLine(f, i) {
    var name = esc(f.path) + (f.count ? ' <span class="help">' + f.count.toLocaleString() + (f.count === 1 ? " file" : " files") + "</span>" : "");
    return '<li><label><input type="checkbox" data-git="' + i + '"' + (f.ticked ? " checked" : "") + (f.never ? " disabled" : "") + "><span><code>" + name + "</code>" + (f.why ? '<span class="help">' + esc(f.why) + "</span>" : "") + "</span></label></li>";
  }
  function paintGitGo() {
    var n = 0; gitAsk.files.forEach(function (f) { if (f.ticked) n += f.count || 1; });
    $("gitgo").textContent = n ? "Commit " + n.toLocaleString() + (n === 1 ? " file" : " files") : "Tick a file first"; $("gitgo").disabled = !n;
  }
  function openGit() {
    var id = current, mine = gitAsk = { id: id, files: [] };
    $("gitlist").innerHTML = '<p class="help">Reading your files…</p>'; $("gitwho").hidden = true; say("gitmsg", ""); $("gitbox").hidden = false; $("gitclose").focus();
    api("GET", "/api/projects/" + id + "/git").then(function (st) {
      if (gitAsk !== mine) return;
      if (st.blocked) { $("gitlist").innerHTML = '<p class="help">' + esc(st.blocked) + "</p>"; return; }
      mine.files = st.files;
      var out = "", inn = "", left = 0;
      st.files.forEach(function (f, i) { if (f.ticked) inn += gitLine(f, i); else { left++; out += gitLine(f, i); } });
      $("gitlist").innerHTML = '<p class="help">Git keeps every version of your files, on this computer only. This makes the first one, on a branch named <code>' + esc(st.branch) + "</code>. The key check catches common kinds, not all, so look the list over.</p>" +
        (left ? "<h3>Left out, unless you tick them</h3><ul class=\"gitfiles\">" + out + "</ul>" : "") +
        "<h3>Goes in</h3>" + (inn ? '<ul class="gitfiles">' + inn + "</ul>" : '<p class="help">Nothing yet.</p>');
      $("gitname").value = st.name; $("gitemail").value = st.email; $("gitwho").hidden = false; paintGitGo();
    }).catch(function (err) { if (gitAsk === mine) $("gitlist").innerHTML = '<p class="help">' + esc(err.message) + "</p>"; });
  }
  document.addEventListener("click", function (e) { if (e.target.closest && e.target.closest("[data-gitstart]") && current) openGit(); });
  $("gitclose").addEventListener("click", closeGit);
  $("gitlist").addEventListener("change", function (e) {
    var i = e.target.getAttribute("data-git"); if (i === null || !gitAsk) return;
    gitAsk.files[i].ticked = e.target.checked; paintGitGo();
  });
  $("gitform").addEventListener("submit", function (e) {
    e.preventDefault(); if (!gitAsk || $("gitgo").disabled) return;
    var mine = gitAsk, on = mine.files.filter(function (f) { return f.ticked; }), path = function (f) { return f.path; };
    $("gitgo").disabled = true; say("gitmsg", "Making the first commit…", true);
    api("POST", "/api/projects/" + mine.id + "/git", { name: $("gitname").value, email: $("gitemail").value, files: on.map(path), seen: on.filter(function (f) { return f.why; }).map(path) }).then(function (r) {
      if (gitAsk === mine) closeGit();
      say("chatmsg", "Git is on. The first commit holds " + r.files.toLocaleString() + (r.files === 1 ? " file" : " files") + ". New work now waits for Keep.", true);
      return loadProjects();
    }).catch(function (err) { if (gitAsk !== mine) return say("chatmsg", err.message); say("gitmsg", err.message); paintGitGo(); });
  });
  // ---- GitHub's own tool: is it here, who is signed in, and the way there. Shown wherever GitHub is needed. ----
  // The app never sees the sign-in: it opens a window of GitHub's own tool and waits.
  function hubHtml(g, asks) {
    var j = g.job, cmd = "<code>" + esc((j && j.command) || g.install.command) + "</code>", busy = j && j.state === "working";
    var note = j && j.state === "failed" ? '<p class="msg bad">' + esc(j.note) + "</p>" + (j.output ? "<pre>" + esc(j.output) + "</pre>" : "") + '<p class="help">You can also run it in a terminal: ' + cmd + "</p>" : "";
    if (busy && j.kind === "install") return '<p class="help">Installing GitHub\'s own tool: ' + cmd + "</p>";
    if (busy) return '<p class="help">A window of GitHub\'s own tool is open. It shows a code and opens GitHub in your browser, where you type it.</p><div class="row"><button type="button" data-hub="cancel">Stop waiting</button></div>';
    if (g.login) return "";
    if (g.problem) return '<p class="help">' + esc(g.problem) + '</p><div class="row"><button type="button" data-hub="again">Try again</button></div>';
    if (!g.here) {
      var byHand = /^sudo /.test(g.install.command);
      return "<p>This needs GitHub's own tool, named gh. It keeps your sign-in, so the app never sees it.</p>" + note +
        (byHand ? '<p class="help">Run this in a terminal, then press Check again: ' + cmd + "</p>" : asks ? '<p class="help">This runs the installer from ' + esc(g.install.maker) + ", under their terms: " + cmd + "</p>" : "") +
        '<div class="row">' + (byHand ? "" : asks ? '<button type="button" class="primary" data-hub="install">OK, install it</button>' : '<button type="button" class="primary" data-hub="ask">Install it</button>') +
        '<button type="button" data-hub="again">Check again</button></div>';
    }
    return "<p>Sign in to GitHub in its own window. The app never sees your sign-in.</p>" + note + '<div class="row"><button type="button" class="primary" data-hub="window">Sign in to GitHub</button><button type="button" data-hub="again">Check again</button></div>';
  }
  var hubAsk = false;
  /** A press in that part. "again" looks once more; after anything else it waits for how it ends. */
  function hubPress(e, paint, again) {
    var b = e.target.closest("[data-hub]"); if (!b) return;
    var act = b.getAttribute("data-hub");
    if (act === "ask") { hubAsk = true; return paint(); }
    hubAsk = false; b.disabled = true;
    if (act === "again") return again();
    api("POST", "/api/connect", { ai: "github", "do": act }).then(again).catch(function (err) { b.disabled = false; say("chatmsg", err.message); again(); });
  }

  // ---- publishing: only ever on your press, private unless you choose public ----
  var pub = null;
  function closePub() { $("pubbox").hidden = true; pub = null; }
  function openPub() {
    pub = { id: current, st: null };
    $("pubghub").innerHTML = '<p class="help">Looking through every commit for keys…</p>'; $("pubwhat").hidden = true; say("pubmsg", ""); $("pubprivate").checked = true; $("pubpublic").checked = false; $("pubname").value = "";
    $("pubbox").hidden = false; $("pubclose").focus(); loadPub();
  }
  function loadPub() {
    var mine = pub; if (!mine) return;
    return api("GET", "/api/projects/" + mine.id + "/publish").then(function (st) {
      if (pub !== mine) return;
      mine.st = st; paintPub();
      if (st.github.job && st.github.job.state === "working") setTimeout(function () { if (pub === mine) loadPub(); }, 2000);
    }).catch(function (err) { if (pub === mine) $("pubghub").innerHTML = '<p class="help">' + esc(err.message) + "</p>"; });
  }
  function paintPub() {
    var st = pub.st, hub = st.blocked ? '<p class="help">' + esc(st.blocked) + "</p>" : hubHtml(st.github, hubAsk);
    $("pubwhat").hidden = !!hub;
    $("pubghub").innerHTML = hub || '<p class="help">This makes a project on GitHub as <b>' + esc(st.github.login) + "</b> and sends your branch <code>" + esc(st.branch) + "</code>: " + st.commits.toLocaleString() + (st.commits === 1 ? " commit" : " commits") + ", with every version of every file in them.</p>";
    if (hub) return;
    var bad = st.found.length;
    $("pubfound").innerHTML = bad ? "<h3>Looks like passwords or keys</h3><ul class=\"gitfiles\">" + st.found.slice(0, 100).map(function (f) { return "<li><code>" + esc(f.path) + '</code><span class="help">' + esc(f.why) + "</span></li>"; }).join("") + (bad > 100 ? "<li>and " + (bad - 100) + " more</li>" : "") + '</ul><p class="help">They stay in earlier commits even when the file is gone now. Change those keys to be safe.</p>' : "";
    $("pubpublic").disabled = !!bad; if (bad) { $("pubprivate").checked = true; $("pubpublic").checked = false; }
    $("pubpublichelp").textContent = bad ? "Not offered, because of what's listed above." : "Everyone can see it and its whole history. The key check catches common kinds, not all." + (st.records ? " The team's shared memory or chats are in it too." : "");
    if (!$("pubname").value) $("pubname").value = st.name;
    paintPubGo();
  }
  function paintPubGo() { $("pubgo").textContent = $("pubpublic").checked ? "Publish for everyone to see" : "Publish as private"; }
  $("pubopen").addEventListener("click", function () { if (current) openPub(); });
  $("pubclose").addEventListener("click", closePub);
  $("pubghub").addEventListener("click", function (e) { hubPress(e, paintPub, loadPub); });
  $("pubprivate").addEventListener("change", paintPubGo); $("pubpublic").addEventListener("change", paintPubGo);
  $("pubform").addEventListener("submit", function (e) {
    e.preventDefault(); if (!pub || !pub.st || $("pubwhat").hidden || $("pubgo").disabled) return;
    var mine = pub, name = (proj() || {}).name;
    $("pubgo").disabled = true; say("pubmsg", "Publishing…", true);
    api("POST", "/api/projects/" + mine.id + "/publish", { name: $("pubname").value.trim(), "public": $("pubpublic").checked, head: mine.st.head }).then(function (r) {
      if (pub === mine) closePub();
      pushSeen = ""; lookPush();
      say("chatmsg", elsewhere(mine.id, name) + (r.problem || "Published as " + (r["public"] ? "public" : "private") + " at " + r.url), !r.problem);
    }).catch(function (err) { if (pub === mine) say("pubmsg", err.message); else say("chatmsg", elsewhere(mine.id, name) + err.message); }).then(function () { $("pubgo").disabled = false; });
  });
  function aboutYou(what, line, msg, rule) {
    say(msg, "");
    return api("POST", "/api/about", rule && what !== "refuse" ? { do: "keep", text: line, where: what === "every" ? "every" : "project" } : { do: what, text: line }).then(function (d) { drawAbout(d); return loadProjects().then(function () { return true; }); })
      .catch(function (err) { say(msg, err.message); });
  }
  function drawAbout(d) {
    var row = function (l, buttons) { return "<li><span>" + esc(l.text) + "</span>" + buttons.map(function (b) { return '<button type="button" data-about="' + b[0] + '" data-text="' + esc(l.text) + '"' + (l.rule ? " data-rule" : "") + ">" + b[1] + "</button>"; }).join("") + "</li>"; };
    $("aboutlist").innerHTML = (d.waiting || []).map(function (l) { return row(l, l.rule ? [["keep", "Keep for " + esc(l.project)], ["every", "Keep for every project"], ["refuse", "No thanks"]] : [["keep", "Keep"], ["refuse", "No thanks"]]); }).join("") +
      (d.lines || []).map(function (l) { return row(l, [["remove", "Remove"]]); }).join("") || "<li><span>Nothing yet. The AI offers a line when it learns one, and you decide.</span></li>";
  }
  // One line at a time waits here: something about you, or a rule from a fix you asked for, which you can change first.
  var learnedNow = null;
  function drawLearned(l) {
    $("learned").hidden = !l;
    if (JSON.stringify(l || null) === JSON.stringify(learnedNow)) return;
    learnedNow = l || null; say("learnedmsg", "");
    var rule = !!(l && l.rule);
    $("learnedhead").textContent = rule ? "A rule from your fix?" : "Learned about you";
    $("learnedtext").textContent = l ? l.text : ""; $("learnedrule").value = l ? l.text : "";
    $("learnedtext").hidden = rule; $("learnedrule").hidden = $("learnedevery").hidden = !rule;
    $("learnedkeep").textContent = rule ? "Keep for this project" : "Keep";
    $("learnedhelp").textContent = rule ? (l.ticket ? "From " + l.ticket + ". " : "") + "Every later ticket reads it. A project rule also goes into AGENTS.md." : "Then every project's AI knows it.";
  }
  function keepLearned(where) {
    if (!learnedNow) return;
    if (!learnedNow.rule) return aboutYou("keep", learnedNow.text, "learnedmsg");
    say("learnedmsg", "");
    return api("POST", "/api/about", { do: "keep", text: learnedNow.text, as: $("learnedrule").value, where: where }).then(function (d) { drawAbout(d); return loadProjects(); }).catch(function (e) { say("learnedmsg", e.message); });
  }
  $("learnedkeep").addEventListener("click", function () { keepLearned("project"); });
  $("learnedevery").addEventListener("click", function () { keepLearned("every"); });
  $("learnedno").addEventListener("click", function () { if (learnedNow) aboutYou("refuse", learnedNow.text, "learnedmsg"); });
  $("aboutlist").addEventListener("click", function (e) { var b = e.target.closest("[data-about]"); if (b) aboutYou(b.getAttribute("data-about"), b.getAttribute("data-text"), "aboutmsg", b.hasAttribute("data-rule")); });
  $("aboutadd").addEventListener("submit", function (e) { e.preventDefault(); aboutYou("add", $("aboutline").value, "aboutmsg").then(function (ok) { if (ok) $("aboutline").value = ""; }); });
  $("shareskeep").addEventListener("click", function () { var p = proj(); if (p) keep("aic.shares." + p.id, p.shares.join("\n")); $("shares").hidden = true; });
  $("sharessplit").addEventListener("click", function () {
    var from = current; $("sharessplit").disabled = true; say("sharesmsg", "");
    api("POST", "/api/projects/" + from + "/memory/split").then(function (d) {
      settings = null;
      return loadProjects().then(function () { if (current === from) { show("memory"); say("vaultmsg", d.lines.join(" "), true); } });
    }).catch(function (err) { say("sharesmsg", " " + err.message); }).then(function () { $("sharessplit").disabled = false; });
  });
  $("nohistorylater").addEventListener("click", function () { keep("aic.nohistory." + current, "seen"); $("nohistory").hidden = true; });
  // Enter or Space on a row does what a click does.
  function pressRow(e) {
    if ((e.key === "Enter" || e.key === " ") && e.target.getAttribute("role") === "button") { e.preventDefault(); e.target.click(); }
  }
  $("projects").addEventListener("keydown", pressRow);
  $("folders").addEventListener("keydown", pressRow);
  $("projects").addEventListener("click", function (e) {
    var li = e.target.closest("li"); if (!li) return;
    select(li.getAttribute("data-id"));
  });
  // What you typed and haven't sent yet stays with its project, so it can't go out in another one.
  var TYPED = ["message", "tktitle", "tkarea", "tkdesc", "tkacceptance"], typed = {};
  function keepTyped(from, to) {
    if (from) { typed[from] = TYPED.map(function (k) { return $(k).value; }); typed[from].pics = pics; typed[from].issue = tkIssue && [tkIssue, $("tkissue").innerHTML]; }
    pics = (typed[to] || {}).pics || { message: [], tkdesc: [] }; paintPics();
    TYPED.forEach(function (k, i) { $(k).value = (typed[to] || [])[i] || ""; });
    // An issue's text never comes back without the mark that says someone else wrote it.
    var issue = (typed[to] || {}).issue; dropIssue();
    if (issue) { tkIssue = issue[0]; $("tkissue").innerHTML = issue[1]; $("tkissue").hidden = false; }
  }
  // Pictures to send with a message or a new ticket, shrunk already. They stay with their project too.
  var pics = { message: [], tkdesc: [] }, PIC_SIDE = 1568, picInput = null, picWait = 0;
  function paintPics() {
    Object.keys(pics).forEach(function (box) {
      $(box + "pics").innerHTML = pics[box].map(function (src, i) {
        return '<span class="one"><img src="' + esc(src) + '" alt="Picture ' + (i + 1) + '"><button type="button" data-droppic="' + i + '" aria-label="Take picture ' + (i + 1) + ' off" title="Take it off">&times;</button></span>';
      }).join("");
    });
  }
  // Drawn again at 1,568 pixels at most: text stays readable, a big screen costs no more tokens than it has to, and
  // what a photo knows about where it was taken stays behind.
  function shrinkPic(file) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return Promise.reject(new Error((file.name || "That file") + " can't be used. PNG, JPEG and WebP pictures work."));
    if (file.size > 20e6) return Promise.reject(new Error((file.name || "That picture") + " is over 20 MB."));
    return createImageBitmap(file).then(function (b) {
      var k = Math.min(1, PIC_SIDE / Math.max(b.width, b.height)), c = document.createElement("canvas"), g = c.getContext("2d");
      c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k));
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = "high"; g.drawImage(b, 0, 0, c.width, c.height);
      var src = c.toDataURL("image/png");
      return src.length > 2e6 ? c.toDataURL("image/jpeg", 0.9) : src;
    }, function () { throw new Error((file.name || "That file") + " isn't a picture the app can open."); });
  }
  function addPics(box, files) {
    var mine = pics, at = box === "message" ? "chatmsg" : "tkmsg";
    say(at, ""); picWait += 1;
    Array.prototype.slice.call(files).reduce(function (before, f) {
      return before.then(function () {
        if (mine[box].length >= 3) throw new Error("Up to 3 pictures go with one message.");
        return shrinkPic(f).then(function (src) { mine[box].push(src); if (mine === pics) paintPics(); });
      });
    }, Promise.resolve()).catch(function (e) { if (mine === pics) say(at, e.message); }).then(function () { picWait -= 1; });
  }
  [["composer", "message"], ["tkform", "tkdesc"]].forEach(function (x) {
    var form = $(x[0]), box = x[1], files = function (e) { return Array.prototype.indexOf.call((e.dataTransfer || {}).types || [], "Files") >= 0; };
    $(box).addEventListener("paste", function (e) {
      var d = e.clipboardData, f = d ? Array.prototype.filter.call(d.files || [], function (y) { return /^image\//.test(y.type); }) : [];
      // Copied from a document, the words come along with a picture of them: then it's the words you want.
      if (!f.length || d.getData("text/plain")) return;
      e.preventDefault(); addPics(box, f);
    });
    form.addEventListener("dragover", function (e) { if (files(e)) { e.preventDefault(); form.classList.add("drop"); } });
    form.addEventListener("dragleave", function (e) { if (!form.contains(e.relatedTarget)) form.classList.remove("drop"); });
    form.addEventListener("drop", function (e) { form.classList.remove("drop"); if (files(e)) { e.preventDefault(); addPics(box, e.dataTransfer.files); } });
    form.addEventListener("click", function (e) {
      var b = e.target.closest("[data-droppic]");
      if (b) { pics[box].splice(+b.getAttribute("data-droppic"), 1); paintPics(); return $(box).focus(); }
      if (!e.target.closest("[data-addpic]")) return;
      picInput = document.createElement("input"); picInput.type = "file"; picInput.multiple = true; picInput.accept = "image/png,image/jpeg,image/webp";
      picInput.onchange = function () { addPics(box, picInput.files); $(box).focus(); };
      picInput.click();
    });
  });
  // The ones you sent, small, from the app's own folder.
  function sentPics(refs) {
    return refs && refs.length ? '<div class="att">' + refs.map(function (r, i) {
      return '<button type="button" aria-expanded="false" title="Show it bigger or smaller" data-shot><img src="/api/projects/' + esc(current) + "/attached?ref=" + encodeURIComponent(r) + '" alt="Picture ' + (i + 1) + '"></button>';
    }).join("") + "</div>" : "";
  }
  document.addEventListener("error", function (e) {
    var b = e.target && e.target.tagName === "IMG" && e.target.closest(".att > button");
    if (b) { var gone = document.createElement("small"); gone.textContent = "Picture deleted"; b.replaceWith(gone); }
  }, true);
  function picsSent(id, box, list) {
    var from = id === current ? pics : (typed[id] || {}).pics;
    if (from) { from[box] = from[box].filter(function (x) { return list.indexOf(x) < 0; }); paintPics(); }
  }
  function boxesNow(boxes) { var o = {}; boxes.forEach(function (k) { o[k] = $(k).value; }); return o; }
  // It went out: empty those boxes, also when another project is on screen by now. What you typed since stays.
  function sent(id, was) {
    Object.keys(was).forEach(function (k) {
      var i = TYPED.indexOf(k);
      if (id === current) { if ($(k).value === was[k]) $(k).value = ""; }
      else if (typed[id] && typed[id][i] === was[k]) typed[id][i] = "";
    });
    paintSplit();
  }
  // Another project on screen: nothing drawn for the one before may stay, as two projects can have the same
  // ticket ids, branch and deploy command. Answers still on their way check for themselves that they aren't late.
  function setCurrent(id) {
    if (id === current) return;
    keepTyped(current, id);
    forgetUnsaved();
    current = id;
    if (tkView !== "board") showView("board"); prac = null; pracPick = null;
    // Every new project has offices with the same names, so a pick in one is no pick in the next.
    $("toOffice").value = $("tkoffice").value = ""; syncOfficeMenus();
    ["pushcard", "deploycard"].forEach(function (c) { $(c).hidden = true; $(c).innerHTML = ""; });
    pushShown = null; deployShown = null; $("pushopen").hidden = true; pushSeen = ""; $("planuse").innerHTML = "";
    renderPlans(null); renderReview(null, null);
    resumeRun = null; $("resume").hidden = true;
    $("notes").innerHTML = "";
    closeOfficeTicket(); tkData = null; tkSeen = ""; tkOpen = null; tkUndo = {}; tkClose = {}; tkLater = {}; tkPull = {}; tkChg = {}; ships = {}; tkDiffOpen = {}; tkAll = false;
    $("tkfind").value = "";
    ["tklist", "tkboard"].forEach(function (b) { $(b).innerHTML = ""; }); $("tkbox").hidden = true; say("tkdone", "");
    say("chatmsg", "");
    goal = goalEdit = null; goalAt = goalShown = ""; $("goalbox").innerHTML = ""; $("goalbox").hidden = true;
    trial = null; tryErr = {}; closeTry(); closeGit(); closePub(); if (id) { loadTry(); loadGoal(); }
  }
  // What to put before a line about a project that isn't the one on screen any more.
  function elsewhere(id, name) { return id === current ? "" : name + ": "; }
  // False when you'd rather stay and save first.
  function select(id) {
    if (id !== current && unsavedWhere() && !confirm("Leave " + ((proj() || {}).name || "this project") + " without saving your changes on " + unsavedWhere() + "?")) return false;
    if (firstrun) { firstrun = false; keep("aic.firstrun", "done"); }
    setCurrent(id); keep("aic.project", id); settings = null; conv = null; newChat = false; pending = null; wantOffice = null;
    officeBig(false, false);
    renderProjects(); $("office").src = "/p/" + encodeURIComponent(id) + "/office/"; show(view);
    return true;
  }
  function addPath(path) {
    say("addmsg", ""); say("findmsg", "");
    return api("POST", "/api/projects", { path: path }).then(function (p) {
      closeFinder();
      return loadProjects().then(function () { select(p.id); });
    }).catch(function (e) { say(finderOpen() ? "findmsg" : "addmsg", e.message); });
  }
  $("pick").addEventListener("click", function () {
    if (desktop && window.aic.pickFolder) {
      window.aic.pickFolder().then(function (path) { if (path) addPath(path); });
    } else openFinder("project");
  });

  function removeProject(id) {
    var p = projects.filter(function (x) { return x.id === id; })[0]; if (!p) return;
    if (!confirm("Remove " + p.name + " from the list? Its files stay where they are.")) return;
    api("DELETE", "/api/projects/" + id).then(function () {
      if (localStorage.getItem("aic.project") === id) keep("aic.project", null);
      setCurrent(null);
      return loadProjects().then(function () { if (current) select(current); else { view = "office"; renderProjects(); } });
    }).catch(function (e) { say("addmsg", e.message); });
  }
  $("removeproj").addEventListener("click", function () { if (current) removeProject(current); });
  $("isapp-remove").addEventListener("click", function () { if (current) removeProject(current); });
  $("isapp-pick").addEventListener("click", function () { $("pick").click(); });
  $("st-pick").addEventListener("click", function () { $("pick").click(); });
  $("st-toolsbtn").addEventListener("click", function () { openFirstRun(true); });

  // The start screen's first step: are Claude Code and Codex here?
  var toolsKnown = null;
  function startStatus() {
    if (toolsKnown) return paintStart(toolsKnown);
    api("GET", "/api/tools").then(function (r) { toolsKnown = r; paintStart(r); })
      .catch(function () { $("st-toolsmsg").textContent = "Couldn't check. Use the link at the bottom left to try again."; });
  }
  // ---- connecting Claude Code and Codex: one row each, the same on the start page, in Settings, before you start and in the chat ----
  var aiJobs = { claude: null, codex: null }, aiAsk = null, aiMore = null, aiNote = {}, aiTimer = false;
  function aiTool(ai) { return toolsKnown && toolsKnown.tools.filter(function (t) { return t.name === ai; })[0]; }
  function aiButton(ai, act, word, more) { return '<button type="button" data-ai="' + ai + '" data-ai-act="' + act + '"' + (more || "") + ">" + word + "</button>"; }
  function aiBroken(t) { return !!t.problem && !/not found|ENOENT/i.test(t.problem); }
  function aiWord(t) {
    var s = t.signIn;
    if (!t.ok) return aiBroken(t) ? "Didn't start" : t.optional ? "Not installed (optional)" : "Not installed";
    if (!s) return "Found";
    if (s.state === "in") return "Connected" + (s.pays === "plan" ? ", your plan" : s.pays === "key" ? ", API key, paid per use" : "");
    return s.state === "out" ? "Not connected" : s.state === "ended" ? "Your sign-in ended" : "Couldn't check";
  }
  /** The button for how things stand, the box it opens, and what happens after it. */
  function aiParts(t) {
    var ai = t.name, label = esc(t.label), job = aiJobs[ai], s = t.signIn, state = !t.ok ? "missing" : s ? s.state : "in", link = ' class="link"';
    var out = { button: "", under: "" }, page = '<a href="' + esc(t.link) + '" target="_blank" rel="noreferrer">' + esc(t.maker) + "'s page</a>";
    var cmd = function (c) { return '<div class="cmd"><code>' + esc(c) + '</code><button type="button" data-copy="' + esc(c) + '">Copy</button></div>'; };
    if (job && job.state === "working") {
      out.under = job.kind === "install" ? '<p class="say" role="status">Installing ' + label + ". This can take a few minutes.</p>" :
        '<p class="say" role="status">' + (job.window ? "Finish in the window that opened. If it shows a link, open it, and paste the code there if you get one." : "Finish in your browser.") + '</p><div class="row">' +
        aiButton(ai, "cancel", "Cancel") + (job.window ? "" : aiButton(ai, "window", "Browser didn't work?", link + ' data-way="' + esc(job.way) + '"')) + "</div>";
      return out;
    }
    var again = state === "in" ? "" : job && job.kind === "sign-in" ? aiButton(ai, "window", "Use " + label + "'s own window", link + ' data-way="' + esc(job.way) + '"') : "";
    var other = '<button type="button" class="link" data-ai="' + ai + '" data-ai-act="more" aria-expanded="' + (aiMore === ai) + '">Other ways to sign in</button>';
    if (state === "missing") out.button = aiAsk === ai ? "" : aiButton(ai, "ask", "Install", t.optional ? "" : ' class="primary"');
    else if (state === "unknown") out.button = aiButton(ai, "check", "Check again");
    else out.button = state === "in" ? (s ? aiButton(ai, "sign-in", "Change account", link) : "") : aiButton(ai, "sign-in", state === "ended" ? "Sign in again" : "Connect", ' class="primary"');
    if (state === "out" || state === "ended") out.button += other;
    if (job) out.under += '<p class="say msg bad" role="status">' + esc(job.note) + "</p>" + (job.output ? "<pre>" + esc(job.output) + "</pre>" : "") +
      (job.command && (job.kind === "install" || job.window) ? cmd(job.command) + (job.kind === "install" ? '<div class="help">Or see ' + page + ".</div>" : "") : "") + (again ? '<div class="row">' + again + "</div>" : "");
    if (aiNote[ai]) out.under += '<p class="say msg bad" role="status">' + esc(aiNote[ai]) + "</p>";
    if (state === "missing" && aiBroken(t)) out.under += '<div class="help">It answered: ' + esc(t.problem) + "</div>";
    if (state === "missing" && aiAsk === ai) out.under += '<p class="say">This runs the official installer from ' + esc(t.maker) + ", under their terms. See " + page + ".</p>" + cmd(t.install[0]) +
      '<div class="row">' + aiButton(ai, "install", "OK, install it", ' class="primary"') + aiButton(ai, "later", "Not now") + "</div>";
    if (aiMore === ai && (state === "out" || state === "ended")) out.under += '<div class="row">' + (ai === "claude" ?
      aiButton(ai, "sign-in", "Pay-per-use account", ' data-way="key"') + aiButton(ai, "sign-in", "Company sign-in", ' data-way="company"') :
      aiButton(ai, "sign-in", "Open Codex's own window", ' data-way="own"')) + "</div>" + (ai === "codex" ? '<div class="help">Codex asks there for an API key, or a code from another device.</div>' : "");
    if (s && s.envKey) out.under += '<div class="help">ANTHROPIC_API_KEY is set on this computer, so Claude Code uses it and you pay per use. Signing in doesn\'t change that.</div>';
    if (ai === "claude" && (state === "out" || state === "ended")) out.under += '<div class="help">Using your own key, like DeepSeek\'s? Then you don\'t need this sign-in.</div>';
    return out;
  }
  function aiRow(t) {
    var p = aiParts(t), s = t.signIn;
    return '<div class="tool ' + (t.ok && (!s || s.state === "in") ? "ok" : t.required && t.ok && s.state !== "unknown" ? "" : "optional") + '" title="' + esc(t.version || "") + '"><div class="head"><b>' + esc(t.label) + '</b><span class="state">' + esc(aiWord(t)) + '</span><div class="row">' + p.button + "</div></div>" + p.under + "</div>";
  }
  // Drawn again only when it changed, and the keyboard stays on the same AI.
  function aiPut(id, html) {
    var box = $(id), on = document.activeElement, ai = on && on.getAttribute && box.contains(on) ? on.getAttribute("data-ai") : null;
    if (box.aiHtml === html) return;
    box.aiHtml = html; box.innerHTML = html;
    var next = ai && box.querySelector('button[data-ai="' + ai + '"]');
    if (next) next.focus();
  }
  function paintAis() {
    if (!toolsKnown) return;
    var rows = toolsKnown.tools.filter(function (t) { return t.name !== "git"; }).map(aiRow).join("");
    aiPut("st-ais", rows); aiPut("set-ais", rows);
    if (firstrun) paintTools(toolsKnown);
    renderChat();
  }
  function askJobs() {
    return api("GET", "/api/connect").then(function (jobs) { return tookJobs(jobs); }).catch(function () { if (aiJobs.claude || aiJobs.codex) waitJobs(); });
  }
  function waitJobs() {
    if (aiTimer) return;
    aiTimer = true;
    setTimeout(function () { aiTimer = false; askJobs(); }, 1500);
  }
  function tookJobs(jobs) {
    var ended = ["claude", "codex"].some(function (ai) { return aiJobs[ai] && aiJobs[ai].state === "working" && !(jobs[ai] && jobs[ai].state === "working"); });
    var going = ["claude", "codex"].some(function (ai) { return jobs[ai] && jobs[ai].state === "working"; });
    aiJobs = { claude: jobs.claude || null, codex: jobs.codex || null };
    if (going) waitJobs();
    if (ended) return loadTools(false).catch(paintAis);
    paintAis();
  }
  function aiPress(e) {
    var b = e.target.closest("button[data-ai-act], .tool button[data-copy]"); if (!b) return;
    var copy = b.getAttribute("data-copy");
    if (copy) return void navigator.clipboard.writeText(copy).then(function () { b.textContent = "Copied"; setTimeout(function () { b.textContent = "Copy"; }, 1500); });
    var ai = b.getAttribute("data-ai"), act = b.getAttribute("data-ai-act"), way = b.getAttribute("data-way");
    aiNote[ai] = "";
    if (act === "ask") aiAsk = ai;
    else if (act === "later") aiAsk = null;
    else if (act === "more") aiMore = aiMore === ai ? null : ai;
    else if (act === "check") return void loadTools(true).catch(function (err) { aiNote[ai] = err.message; paintAis(); });
    else {
      aiAsk = aiMore = null;
      var body = { ai: ai, do: act }; if (way) body.way = way;
      return void api("POST", "/api/connect", body).then(tookJobs).catch(function (err) { aiNote[ai] = err.message; paintAis(); });
    }
    paintAis();
  }
  ["st-ais", "set-ais", "tools", "messages"].forEach(function (id) { $(id).addEventListener("click", aiPress); });
  /** Under the newest message that a sign-in stopped: the same row, so nobody has to look for it. */
  var aiSeen = "";
  function aiUnder(text, key) {
    var m = /(Claude Code|Codex) isn't signed in on this computer/.exec(text || "");
    if (!m) return "";
    if (aiSeen !== key) { aiSeen = key; setTimeout(function () { loadTools(false).catch(function () {}); }, 0); }
    var t = aiTool(m[1] === "Codex" ? "codex" : "claude");
    return t ? '<div class="ais">' + aiRow(t) + "</div>" : "";
  }

  function paintStart(r) {
    paintAis();
    var missing = r.tools.filter(function (t) { return !t.ok && t.required; }).map(function (t) { return t.label; });
    var noGit = r.tools.some(function (t) { return t.name === "git" && !t.ok; });
    $("st-tools").classList.toggle("done", r.ok && !noGit);
    $("st-toolsmsg").textContent = !r.ok ? "Not found yet: " + missing.join(" and ") + "." :
      r.alone ? (r.alone === "claude" ? "Claude Code is here. ai-connectors will use only Claude." : "Codex is here. ai-connectors will use only Codex.") : "Both are on this computer.";
    if (signedOut(r)) { $("st-tools").classList.toggle("done", false); $("st-toolsmsg").textContent = "Connect one to start. You sign in on their own page."; }
    if (r.ok && noGit) $("st-toolsmsg").textContent += " Git isn't: without it you can't look changes over before they reach your files.";
    $("st-toolsbtn").hidden = !noGit;
  }

  /** An AI is here, but nobody is signed in to any that is. */
  function signedOut(r) {
    var here = r.tools.filter(function (t) { return t.ok && t.name !== "git"; });
    return here.length > 0 && here.every(function (t) { return !!t.signIn && (t.signIn.state === "out" || t.signIn.state === "ended"); });
  }

  // ---- the project finder: browse from familiar places, or search by name ----
  var finderDir = null, finderTimer = null, finderSeq = 0;
  function finderOpen() { return !$("finder").hidden; }
  var finderMode = "project";
  function openFinder(mode) {
    finderMode = mode === "vault" ? "vault" : "project";
    $("findertitle").textContent = finderMode === "vault" ? "Choose your Obsidian vault folder" : "Choose a project folder";
    $("findhere").textContent = finderMode === "vault" ? "Use this folder" : "Add this folder";
    $("finder").hidden = false; $("findq").value = ""; say("findmsg", "");
    api("GET", "/api/folders").then(function (r) {
      $("places").innerHTML = r.places.map(function (p) { return '<button type="button" data-open="' + esc(p.path) + '">' + esc(p.label) + "</button>"; }).join("");
      var last = localStorage.getItem("aic.lastdir");
      var desk = r.places.filter(function (p) { return /desktop$/i.test(p.label); })[0];
      browse(last || (desk || r.places[0]).path, true);
    }).catch(function (e) { say("findmsg", e.message); });
    $("findq").focus();
  }
  function closeFinder() { $("finder").hidden = true; }
  function folderRows(list, withPath) {
    if (!list.length) return '<li class="none">' + (withPath ? "No folders with that name yet. Try fewer letters." : "No folders in here.") + "</li>";
    return list.map(function (f) {
      return '<li data-open="' + esc(f.path) + '" title="' + esc(f.path) + '"><span class="fname" tabindex="0" role="button">' + esc(f.name) +
        (withPath ? "<small>" + esc(f.path) + "</small>" : "") + "</span>" +
        (f.git ? '<span class="git">Git project</span>' : "") +
        '<button type="button" data-add="' + esc(f.path) + '">' + (finderMode === "vault" ? "Use" : "Add") + "</button></li>";
    }).join("");
  }
  function browse(path, quiet) {
    var seq = ++finderSeq;
    return api("GET", "/api/folders?path=" + encodeURIComponent(path)).then(function (r) {
      if (seq !== finderSeq) return;
      var l = r.listing; finderDir = l.path; keep("aic.lastdir", l.path);
      $("findpath").textContent = l.path + (l.git ? "  (Git project)" : "");
      $("findup").disabled = !l.parent; $("findup").setAttribute("data-open", l.parent || "");
      $("findhere").disabled = false;
      $("folders").innerHTML = folderRows(l.folders, false); say("findmsg", "");
    }).catch(function (e) {
      if (seq !== finderSeq) return;
      if (quiet) { keep("aic.lastdir", null); var first = $("places").querySelector("[data-open]"); if (first && first.getAttribute("data-open") !== path) browse(first.getAttribute("data-open")); }
      else say("findmsg", e.message);
    });
  }
  function looksLikePath(q) { return /^([a-zA-Z]:[\/]|[\/]|~)/.test(q); }
  function search(q) {
    var seq = ++finderSeq;
    $("findpath").textContent = "Searching your folders for “" + q + "”…"; $("findhere").disabled = true; $("findup").disabled = true;
    api("GET", "/api/folders/search?q=" + encodeURIComponent(q)).then(function (r) {
      if (seq !== finderSeq) return;
      $("findpath").textContent = r.folders.length + " folder" + (r.folders.length === 1 ? "" : "s") + " named like “" + q + "”";
      $("folders").innerHTML = folderRows(r.folders, true);
    }).catch(function (e) { if (seq === finderSeq) say("findmsg", e.message); });
  }
  $("findq").addEventListener("input", function () {
    clearTimeout(finderTimer);
    var q = $("findq").value.trim();
    if (!q) { if (finderDir) browse(finderDir); return; }
    // A search may have turned the button off; a pasted path can be added as it is.
    if (looksLikePath(q)) { $("findhere").disabled = false; $("findpath").textContent = "Press Enter to open " + q + ", or press " + $("findhere").textContent + " to take it as it is"; return; }
    finderTimer = setTimeout(function () { search(q); }, 300);
  });
  $("findq").addEventListener("keydown", function (e) {
    if (e.key !== "Enter") return;
    var q = $("findq").value.trim();
    if (looksLikePath(q)) browse(q);
  });
  $("finder").addEventListener("click", function (e) {
    if (e.target === $("finder")) return closeFinder();
    var add = e.target.closest("[data-add]");
    if (add) return pickFolder(add.getAttribute("data-add"));
    var open = e.target.closest("[data-open]");
    if (open && open.getAttribute("data-open")) { $("findq").value = ""; browse(open.getAttribute("data-open")); }
  });
  // A path pasted in the box is the folder you mean, even before Enter opened it.
  $("findhere").addEventListener("click", function () {
    var q = $("findq").value.trim();
    if (looksLikePath(q)) return pickFolder(q);
    if (finderDir) pickFolder(finderDir);
  });
  function pickFolder(path) { if (finderMode === "vault") { closeFinder(); setVault(path); } else addPath(path); }
  $("finderclose").addEventListener("click", closeFinder);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && finderOpen()) closeFinder(); });

  // ---- first run: are Claude Code, Codex and Git here? ----
  function loadTools(again) {
    return api("GET", "/api/tools" + (again ? "?again=1" : "")).then(function (r) {
      toolsKnown = r; if (!current) paintStart(r); else { paintAis(); renderGuide(); }
      paintTools(r);
      return r;
    });
  }
  function paintTools(r) {
      var shell = r.platform === "win32" ? "PowerShell" : "a terminal";
      var missing = r.tools.filter(function (t) { return !t.ok && t.required; }).map(function (t) { return t.label; });
      $("toolsum").className = "msg " + (r.ok ? "good" : "bad");
      $("toolsum").textContent = !r.ok ? "Not found yet: " + missing.join(" and ") + ". One is enough." : signedOut(r) ? "Press Connect to sign in. One AI is enough." :
        r.alone ? (r.alone === "claude" ? "Claude Code is here, and that's enough. New projects use only Claude: it plans, builds and checks its own work." : "Codex is here, and that's enough. New projects use only Codex.") :
        "Claude Code and Codex are both here.";
      aiPut("tools", r.tools.map(function (t) {
        if (t.name !== "git") return aiRow(t);
        var cls = t.ok ? "ok" : t.required ? "" : "optional";
        var state = t.ok ? "Found" + (t.version ? ", " + t.version : "") : t.required ? "Not found" : t.optional ? "Not found (optional)" : "Not found (recommended)";
        var body = t.ok ? '<div class="help">' + esc(t.why) + "</div>" :
          '<div class="help">' + esc(t.optional || t.why) + "</div><div>" + (t.optional ? "To use it too, install it in " : "Install it in ") + shell + (t.install.length > 1 ? " with either command" : "") + ":</div>" +
          t.install.map(function (c) { return '<div class="cmd"><code>' + esc(c) + '</code><button type="button" data-copy="' + esc(c) + '">Copy</button></div>'; }).join("") +
          '<div class="help">' + esc(t.after) + ' <a href="' + esc(t.link) + '" target="_blank" rel="noreferrer">Full steps</a></div>' +
          (t.problem && !/not found|ENOENT/i.test(t.problem) ? '<div class="help">It answered: ' + esc(t.problem) + "</div>" : "");
        return '<div class="tool ' + cls + '"><div class="head"><b>' + esc(t.label) + '</b><span class="state">' + esc(state) + "</span></div>" + body + "</div>";
      }).join(""));
  }
  function openFirstRun(on) {
    firstrun = on; renderProjects();
    if (on) loadTools(false).catch(function (err) { say("toolsum", err.message); });
  }
  $("toolsbtn").addEventListener("click", function () { openFirstRun(true); });
  $("toolsagain").addEventListener("click", function () {
    say("toolsum", "Checking...", true);
    loadTools(true).catch(function (err) { say("toolsum", err.message); });
  });
  $("toolsdone").addEventListener("click", function () {
    keep("aic.firstrun", "done"); firstrun = false; renderProjects();
    if (current) select(current); else $("pick").focus();
  });

  // ---- tabs ----
  $("nav").addEventListener("click", function (e) { var b = e.target.closest("button[data-view]"); if (b) show(b.getAttribute("data-view")); });
  // The office asks for more room with Expand; the app hides the chat and side list until it shrinks again.
  function officeBig(on, tell) {
    document.body.classList.toggle("officebig", on);
    if (tell) { try { $("office").contentWindow.postMessage({ type: "ai-connectors:office-big", on: on, from: "app" }, location.origin); } catch (e) {} }
  }
  window.addEventListener("message", function (e) {
    if (e.origin !== location.origin || e.source !== $("office").contentWindow || !e.data || e.data.type !== "ai-connectors:office-big" || e.data.from) return;
    officeBig(!!e.data.on, false);
  });
  // Show, beside what needs you in the office's Design bar.
  window.addEventListener("message", function (e) {
    if (e.origin !== location.origin || e.source !== $("office").contentWindow || !e.data || e.data.type !== "ai-connectors:show-need") return;
    var need = needOf(proj());
    if (!need) return;
    if (need.ticket == null) { wantOffice = need.office; setChat(true); refreshRuns(); }
    else { if (need.ticket) { tkOpen = need.ticket; tkSeen = ""; } show("tickets"); }
  });
  // The office's + Worker button asks for the quick-add popup.
  window.addEventListener("message", function (e) {
    if (e.origin !== location.origin || e.source !== $("office").contentWindow || !e.data || e.data.type !== "ai-connectors:add-worker") return;
    openQuickAdd(e.data.office, e.data.job);
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    if (!$("trybox").hidden) closeTry();
    else if (!$("gitbox").hidden) closeGit();
    else if (!$("pubbox").hidden) closePub();
    else if (answer) answer(false);
    else if (!$("quickadd").hidden) closeQuickAdd();
    else if (!$("tknew").hidden) closeTicketForm();
    else if (!$("sentbox").hidden) closeSent();
    else if (!$("pracbox").hidden) closeBoth();
    else if (!$("tkbox").hidden) closeTicket();
    else if (document.body.classList.contains("officebig")) officeBig(false, true);
  });

  // Opens Advanced and the part of it that holds this box.
  function unfold(id) {
    $("settings-advanced").open = true;
    var f = $(id).closest("details.fold"); if (f) f.open = true;
  }
  // A button that names a setting takes you to it, inside Advanced.
  function openSetting(id) {
    $("setfind").value = ""; findSettings();
    show("settings");
    loadSettings().then(function () {
      unfold(id);
      $(id).scrollIntoView({ block: "center" }); $(id).focus();
    });
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-setting]");
    if (b) { closeTry(); openSetting(b.getAttribute("data-setting")); }
  });

  // ---- finding a setting: only the parts that have your words stay, with Advanced open ----
  var foldsWere = null;
  function findSettings() {
    var q = $("setfind").value.trim(), page = $("view-settings"), n = 0;
    var folds = page.querySelectorAll("#settings-advanced, details.fold");
    if (q && !foldsWere) foldsWere = Array.prototype.map.call(folds, function (d) { return d.open; });
    var words = function (el) {
      return el.textContent + " " + Array.prototype.map.call(el.querySelectorAll("[placeholder], [data-tip]"), function (x) { return (x.getAttribute("placeholder") || "") + " " + (x.getAttribute("data-tip") || ""); }).join(" ");
    };
    page.querySelectorAll(".card").forEach(function (c) {
      var hit = !q || finds(words(c), q); if (hit) n++;
      c.classList.toggle("nofind", !hit);
      if (q && c.tagName === "DETAILS") c.open = hit;
      c.querySelectorAll("label").forEach(function (l) { l.classList.toggle("hit", !!q && finds(words(l), q)); });
    });
    if (q) $("settings-advanced").open = !!page.querySelector("#settings-advanced .card:not(.nofind)");
    else if (foldsWere) { folds.forEach(function (d, i) { d.open = foldsWere[i]; }); foldsWere = null; }
    $("settings-advanced").classList.toggle("nofind", !!q && !$("settings-advanced").open);
    $("setfound").textContent = q && !n ? 'No setting has "' + q + '" in it.' : "";
  }
  $("setfind").addEventListener("input", findSettings);
  function show(v) {
    // The old agents tab now lives in Team, and the checks in Settings.
    v = ({ agents: "team", checks: "settings" })[v] || v;
    if (v !== "office") { officeBig(false, true); closeOfficeTicket(); }
    if (v !== view) noUndo();
    view = v;
    if (v !== "tickets") closeTicket();
    document.querySelectorAll("nav button[data-view]").forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-view") === v); });
    renderProjects();
    if (!current) return;
    if (v === "settings" || v === "team") loadSettings();
    if (v === "memory") { say("vaultmsg", ""); loadMemory(); paintVault(); }
    if (v === "tickets") { loadTickets(); loadResults(); loadPractice(); }
    if (v === "settings") loadTools(false).catch(function () {});
    lookPush(); loadUsage();
    if (v === "office") { shownChat = null; refreshRuns(); loadChat(conv && conv.id); }
  }

  // ---- chat ----
  var conv = null, pending = null, pendingOffice = null, chatTimer = null;
  var AG = { claude: "Claude", codex: "Codex" };
  // An AI wrote this text, so it is escaped before anything is drawn from it. Stars in code and addresses are kept from turning bold.
  function lit(v) { return esc(v).replace(/\*/g, "&#42;"); }
  // Only web addresses become links, and a link whose words look like an address shows where it really goes.
  function linkHtml(word, to) {
    var u; try { u = new URL(to); } catch (e) {}
    if (!u || (u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) return word === to ? lit(to) : esc(word) + " (" + lit(to) + ")";
    return '<a href="' + lit(u.href) + '" title="' + lit(u.href) + '" target="_blank" rel="noopener noreferrer">' + (word === to && to.toLowerCase().indexOf("//" + u.host) > 0 ? lit(to) : word === to || /:\/\/|^\s*[\w-]+(\.[\w-]+)+/.test(word) ? lit(u.href) : esc(word)) + "</a>";
  }
  function inlineHtml(text) {
    var out = "", at = 0, re = /\x60([^\x60]+)\x60|\[([^\]\n]+)\]\(([^\s()]+(?:\([^\s()]*\)[^\s()]*)*)\)|https?:\/\/(?:[^\s<>"'\x60*]|\*(?!\*))+/g, m;
    while ((m = re.exec(text))) {
      var all = m[0];
      if (!m[1] && !m[2]) { all = all.replace(/[.,;:!?\]*]+$/, ""); if (all.indexOf("(") < 0) all = all.replace(/\).*$/, ""); re.lastIndex = m.index + all.length; }
      out += esc(text.slice(at, m.index)) + (m[1] ? "<code>" + lit(m[1]) + "</code>" : m[2] ? linkHtml(m[2], m[3]) : linkHtml(all, all));
      at = m.index + all.length;
    }
    return (out + esc(text.slice(at))).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
  }
  // Small, safe Markdown: code blocks, headings, lists inside lists, links, inline code, bold and paragraphs.
  function proseHtml(text) {
    var out = "", para = [], lists = [], item = null, gap = false;
    function endPara() { if (para.length) out += "<p>" + inlineHtml(para.join("\n")) + "</p>"; para = []; }
    function endItem() { if (item) out += inlineHtml(item.join("\n")); item = null; }
    function endLists(indent) { endItem(); while (lists.length && lists[lists.length - 1].indent > indent) out += "</li></" + lists.pop().tag + ">"; }
    text.split(/\r?\n/).forEach(function (line) {
      var li = /^(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(.*)$/.exec(line), h = /^\s{0,3}#{1,6}\s+(.*?)\s*#*$/.exec(line);
      if (!line.trim()) { gap = true; endPara(); return; }
      if (li) {
        endPara();
        var indent = li[1].replace(/\t/g, "    ").length, tag = li[2] ? "ol" : "ul", top;
        endLists(indent);
        top = lists[lists.length - 1];
        if (top && top.indent === indent && top.tag !== tag) { out += "</li></" + lists.pop().tag + ">"; top = null; }
        if (top && top.indent === indent) out += "</li><li>";
        else { lists.push({ indent: indent, tag: tag }); out += "<" + tag + (li[2] && li[2] !== "1" ? ' start="' + Number(li[2]) + '"' : "") + "><li>"; }
        item = [li[3]];
      } else if (h) { endPara(); endLists(-1); out += "<h4>" + inlineHtml(h[1]) + "</h4>"; }
      // A line right under an item, or indented after a gap, still belongs to it.
      else if (item && (!gap || /^\s{2,}/.test(line))) item.push(line.trim());
      else { endLists(-1); para.push(line.trim()); }
      gap = false;
    });
    endPara(); endLists(-1);
    return out;
  }
  function md(text) {
    return String(text || "").split(/\x60\x60\x60/).map(function (b, i) {
      return i % 2 ? "<pre><code>" + esc(b.replace(/^[a-zA-Z0-9_-]*\n/, "")) + "</code></pre>" : proseHtml(b);
    }).join("");
  }
  function tag(a, name) { return '<span class="' + (a === "codex" ? "x" : "c") + '">' + esc(name || AG[a]) + "</span>"; }
  // The live card of a ticket made in this conversation, where it was last spoken of. It is the ticket on the board.
  function chatCard(t, kept, newest) {
    var id = esc(t.id), last = t.history[t.history.length - 1] || { note: "" }, over = t.column === "done";
    var used = !t.pm && t.tokens ? '<div class="tknote">' + tokWord(t.tokens) + " tokens</div>" : tkPmLine(t);
    used += tkLimit(t);
    var act = function (what, word) { return '<button type="button" data-act="' + what + '" data-id="' + id + '">' + word + "</button>"; };
    var asks = (over ? undoHtml(t) + (undoButton(t) && '<div class="row">' + undoButton(t) + "</div>") : tkAsksHtml(t, kept)) + tkSavedHtml(t);
    // The changes have their own Throw it away, and work under way has Stop above the chat.
    if ((t.column === "todo" || t.column === "you") && t.status !== "needs-approval") asks += '<div class="row">' + tkAgainHtml(t) + (t.brake && t.status === "needs-go-ahead" ? "" : act("close", "Close ticket")) + (t.status === "needs-install" || t.status === "needs-info" || t.status === "needs-go-ahead" ? "" : '<span class="msg" data-msg="' + id + '"></span>') + "</div>";
    return '<div class="tk inchat' + (tkWaits(t) ? " wait" : "") + '" data-tk="' + id + '"><div class="head"><span class="id">' + id + '</span><button type="button" class="ttl" data-ticket="' + id + '" title="Open it on the Tickets page">' + esc(t.title) + "</button>" + tkState(t) + "</div>" +
      (over && t.summary ? '<div class="sum">' + md(t.summary) + "</div>" : "") +
      (t.status === "needs-install" || t.status === "needs-approval" || t.status === "needs-info" || t.status === "needs-go-ahead" ? "" : '<div class="tknote">' + esc(last.note) + (newest ? aiUnder(last.note, id + ":" + last.at) : "") + "</div>") + tkLive(t) + (t.held ? '<div class="tknote">' + esc(t.held) + "</div>" : "") + used +
      (asks ? '<div class="body">' + asks + "</div>" : "") + "</div>";
  }
  function asksHere() { var p = proj(); return !!(p && p.tickets && p.tickets.waiting); }
  function chatTickets() { return !!conv && conv.turns.some(function (t) { return !!t.ticket; }); }
  var KIND = { question: "answered", change: "changed it", big: "planned, built and reviewed" };
  // What a reply says its writer did: a plan, or work that didn't finish, isn't "changed it".
  function didWord(t) {
    if (t.waits === "plan") return "wrote the plan";
    if (t.status === "paused") return "paused";
    if (t.status && t.status !== "done") return "couldn't finish";
    return KIND[t.kind] || "answered";
  }
  var shownChat = null, shownTurns = "";
  function renderChat() {
    var turns = conv ? conv.turns : [], kept = tkTyped("#messages"), at = {};
    turns.forEach(function (t, i) { if (t.ticket) at[t.ticket] = i; });
    var html = turns.map(function (t, i) {
      if (t.from === "you") return '<div class="bubble you">' + esc(t.text.replace(/^\/do\s+/, "")) + sentPics(t.pictures) + "</div>";
      var who = t.kind === "memory" ? "Shared memory" : tag(t.agent, t.name) + " " + didWord(t) + (t.reviewer ? " · checked by " + tag(t.reviewer, t.reviewerName) : "");
      var tk = t.ticket && at[t.ticket] === i && tkData && tkData.project === current ? tkById(t.ticket) : null;
      if (tk) return (t.aside ? '<div class="bubble ai">' + md(t.text) + "</div>" : "") + chatCard(tk, kept, i === turns.length - 1);
      var stopped = i === turns.length - 1 ? aiUnder(t.text, (conv ? conv.id : "") + ":" + i) : "";
      if (t.ticket) return '<div class="bubble ai">' + md(t.text) + stopped + "</div>";
      var asked = t.kind === "question" && turns[i - 1] && turns[i - 1].from === "you" ? '<button type="button" class="link" data-make="' + (i - 1) + '" title="The team makes the change you asked for">Make it a ticket</button>' : "";
      return '<div class="bubble ai">' + md(t.text) + stopped + '<div class="who" title="' + esc(t.reason || "") + '">' + who + asked + "</div></div>";
    }).join("");
    if (pending && (conv ? pending.conversation === conv.id : !newChat)) {
      if (!turns.length || turns[turns.length - 1].from !== "you") html += '<div class="bubble you">' + esc(pending.message) + "</div>";
      var doer = esc(pending.name || AG[pending.agent]), checker = pending.reviewerName || (pending.reviewer ? AG[pending.reviewer] : "");
      var steps = (pending.steps || []).map(function (l) { return "<li>" + esc(l) + "</li>"; }).join("");
      html += '<div class="bubble ai pending"><div class="now">' + (pending.stopping ? "Stopping..." : doer + " is working on it" + (checker ? ", then " + esc(checker) + " checks it" : "") + "...") + "</div>" +
        (steps ? '<ul class="steps">' + steps + "</ul>" : "") + '<div class="who">' + esc(pending.reason) + "</div></div>";
    }
    // The hiring list has the room to itself until there is something to read.
    if (!html && $("noagents").hidden) html = '<div class="hello">Ask a question or say what to change.' + ((proj() || {}).noHistory ? "" : " You decide what to keep.") + '<br>Say "remember that ..." to save something.</div>';
    $("send").disabled = !!pending; paintTell();
    showStop(); paintSteps();
    if (html === shownChat) return;
    // A card that changed doesn't pull you down from what you are reading; a new message does.
    var box = $("messages"), said = (conv ? conv.id : "") + ":" + turns.length + ":" + !!pending, stay = said === shownTurns && box.scrollHeight - box.scrollTop - box.clientHeight > 40 ? box.scrollTop : null;
    var on = document.activeElement, id = on && on.getAttribute && box.contains(on) ? on.getAttribute("data-answer") : null, from = id ? on.selectionStart : 0, to = id ? on.selectionEnd : 0;
    shownChat = html; shownTurns = said;
    box.innerHTML = html; paintLive(); box.scrollTop = stay === null ? box.scrollHeight : stay;
    var again = id && document.querySelector('#messages textarea[data-answer="' + id + '"]');
    if (again) { again.focus({ preventScroll: true }); again.setSelectionRange(from, to); }
    var list = box.querySelector(".steps"); if (list) list.scrollTop = list.scrollHeight;
  }
  $("messages").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-ticket]");
    if (b) { tkOpen = b.getAttribute("data-ticket"); tkSeen = ""; return show("tickets"); }
    b = e.target.closest("button[data-make]");
    if (!b || pending || !conv) return;
    // The guess was wrong: the same words again, now as a change.
    b.disabled = true;
    chatSay("/do " + conv.turns[Number(b.getAttribute("data-make"))].text.replace(/(^|\s)\/ask\b\s*/i, "$1").trim(), function () { b.disabled = false; });
  });
  // An office with nobody in it took no work: the form for the worker it needs opens, and what you typed stays.
  // While you're hiring, the main office needs its project manager before it takes work.
  function pmFirst(office, msg) {
    var p = proj(), list = officesOf(); if (!hiring() || p.needs !== "pm" || p.noAgents || (office && list.length && office !== list[0].id)) return false;
    say(msg, (list.length ? list[0].name : "This project") + " needs a project manager first. No AI started."); openQuickAdd("", "pm"); return true;
  }
  function hireFirst(err, office) { if (err.code === "hire") openQuickAdd(office); }
  // Say something in this conversation from a button.
  function chatSay(text, failed) {
    var id = current, office = officesOf().length > 1 ? $("toOffice").value || officesOf()[0].id : null;
    say("chatmsg", "");
    api("POST", "/api/projects/" + id + "/chat", { message: text, conversation: conv.id, office: office }).then(function (d) {
      return (id === current ? loadChat(d.conversation) : Promise.resolve()).then(loadProjects);
    }).catch(function (err) { say("chatmsg", err.message); failed(); hireFirst(err, office); });
  }
  var whoKey = "", lastMembers = null;
  function setWho(members) {
    lastMembers = members;
    // With offices, the people in the office the message goes to.
    var to = $("toOffice").value, list = officesOf();
    if (members && list.length > 1) members = members.filter(function (m) { return (m.office || list[0].id) === (to || list[0].id); });
    var key = JSON.stringify(members || null) + "|" + to;
    if (key === whoKey) return;
    whoKey = key;
    var keep = $("who").value;
    $("who").innerHTML = members
      ? '<option value="">Anyone</option>' + members.map(function (m) { return '<option value="' + esc(m.name) + '">' + esc(m.name) + "</option>"; }).join("")
      : '<option value="">Anyone</option><option value="claude">Claude</option><option value="codex">Codex</option>';
    $("who").value = keep;
    if ($("who").value !== keep) $("who").value = "";
    optsWord();
  }
  // What you picked shows on the closed button, so a pick you forgot about isn't a surprise.
  function optsWord() {
    $("model").hidden = $("modellbl").hidden = !picksIn(officesOf().length > 1 ? $("toOffice").value : "");
    var picked = ["who", "kind", "model"].filter(function (id) { return $(id).value && !(id === "model" && $("model").hidden); }).map(function (id) { var o = $(id).selectedOptions; return (o && o[0] && o[0].textContent) || $(id).value; });
    $("optsword").textContent = "Options" + (picked.length ? ": " + picked.join(", ") : "");
  }
  ["who", "kind", "model", "toOffice"].forEach(function (id) { $(id).addEventListener("change", optsWord); });
  // A ticket's model can be picked where one Claude session does the whole office's work.
  function picksIn(office) { var p = proj(), all = (p && p.picks) || []; return all.length > 0 && (!office ? !officesOf().length || all.indexOf(officesOf()[0].id) >= 0 : all.indexOf(office) >= 0); }
  document.addEventListener("click", function (e) { if ($("opts").open && !$("opts").contains(e.target)) $("opts").open = false; });
  $("opts").addEventListener("keydown", function (e) { if (e.key === "Escape") { e.stopPropagation(); $("opts").open = false; $("optsword").focus(); } });
  // newChat: you pressed New chat and haven't sent anything yet, so it stays empty until you do or pick another one.
  var newChat = false, convList = [];
  function renderConvs() {
    $("convs").innerHTML = (newChat || !convList.length ? '<option value="">New conversation</option>' : "") + convList.map(function (c) {
      return '<option value="' + esc(c.id) + '"' + (conv && conv.id === c.id ? " selected" : "") + ">" + esc(c.title) + "</option>";
    }).join("");
  }
  function loadChat(which) {
    if (which) newChat = false;
    if (!current) return Promise.resolve();
    var id = current;
    var q = which ? "?conversation=" + encodeURIComponent(which) : "";
    return api("GET", "/api/projects/" + id + "/chat" + q).then(function (d) {
      if (id !== current) return;
      var worked = !!pending;
      conv = newChat ? null : d.current; pending = d.pending;
      var by = d.pendingByOffice || {};
      pendingOffice = pending ? Object.keys(by).filter(function (o) { return by[o].conversation === pending.conversation; })[0] || null : null;
      setWho(d.members);
      convList = d.conversations; renderConvs();
      if (d.error && !pending) say("chatmsg", d.error);
      renderChat();
      if (chatTickets() || asksHere()) loadTickets(); else paintAsks();
      clearTimeout(chatTimer);
      // The work just ended: show what it waits on now, not at the next look.
      if (worked && !pending) loadProjects().then(refreshRuns, function () {});
      if (pending) chatTimer = setTimeout(function () { if (pending) loadChat(conv && conv.id); }, 1500);
    }).catch(function (err) { if (id === current) say("chatmsg", err.message); });
  }
  $("convs").addEventListener("change", function () { loadChat($("convs").value); });
  $("newconv").addEventListener("click", function () { newChat = true; conv = null; renderConvs(); renderChat(); $("message").focus(); });
  $("message").addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("composer").requestSubmit ? $("composer").requestSubmit() : send(); } });
  // The ticket of this conversation while its team works: it can be told something right away.
  function toTell() {
    if (!conv || !tkData || tkData.project !== current) return null;
    var list = officesOf(), main = list.length ? list[0].id : "", to = list.length > 1 ? $("toOffice").value || main : null;
    return (tkData.tickets || []).filter(function (t) { return t.chat && t.chat.conversation === conv.id && ["planning", "planned", "in-progress", "in-qa", "pm-review"].indexOf(t.status) >= 0 && (to === null || (t.office || main) === to); })[0] || null;
  }
  function paintTell() {
    var t = toTell(); $("tellnow").hidden = !t;
    $("send").title = t ? "Waits until " + t.id + "'s work so far is done" : "";
  }
  $("tellnow").addEventListener("click", function () { send(true); });
  $("toOffice").addEventListener("change", paintTell);
  function send(now) {
    var text = $("message").value.trim(), shots = pics.message.slice(); if (pending) return;
    if (picWait) return say("chatmsg", "Still reading the picture. Send again in a moment.");
    if (!text) return shots.length ? say("chatmsg", "Say in a few words what you want with the picture.") : undefined;
    if (!(proj() || {}).setUp) return say("chatmsg", "Press Set it up above first. Your message stays here.");
    var prefix = ($("who").value ? "@" + $("who").value + " " : "") + ($("kind").value ? "/" + $("kind").value + " " : "");
    var office = officesOf().length > 1 ? $("toOffice").value || officesOf()[0].id : null;
    // A note for the shared memory needs nobody.
    if (!/^(?:please\s+)?(?:always\s+)?(?:\/?remember|\/?forget|\/rule|note|keep in mind|undo|make it a rule|add a rule)\b/i.test(text) && pmFirst(office, "chatmsg")) return;
    say("chatmsg", ""); $("send").disabled = $("tellnow").disabled = true; askToNotify();
    firstTask = null;
    var id = current, name = (proj() || {}).name, was = boxesNow(["message"]);
    api("POST", "/api/projects/" + id + "/chat", { message: prefix + text, conversation: conv ? conv.id : null, office: office, pictures: shots.length ? shots : undefined, now: now === true ? true : undefined, model: $("model").hidden ? undefined : $("model").value || undefined }).then(function (d) {
      sent(id, was); picsSent(id, "message", shots);
      if (d.ticket) keep("aic.hire." + id, null);
      return (id === current ? loadChat(d.conversation) : Promise.resolve()).then(loadProjects);
    }).catch(function (err) { say("chatmsg", elsewhere(id, name) + err.message); if (id === current) { $("send").disabled = false; hireFirst(err, office); } }).then(function () { $("tellnow").disabled = false; });
  }
  $("composer").addEventListener("submit", function (e) { e.preventDefault(); send(); });

  // ---- one goal, many tickets: offered on a big message, a list you edit, and one OK for all ----
  var BIG = ${JSON.stringify(LOOKS_BIG)}, goal = null, goalAt = "", goalShown = "", goalEdit = null;
  function looksBig(text) {
    var t = text.trim(), items = t.split("\n").filter(function (l) { return /^\s*(?:[-*]|[0-9]+[.)])\s+/.test(l); }).length;
    return new RegExp(BIG.ask, "i").test(t) && (new RegExp(BIG.words, "i").test(t) || t.length > BIG.chars || items >= BIG.items);
  }
  function paintSplit() { var p = proj(); $("splitgo").hidden = !(p && p.setUp && !p.noAgents && !(goal && (goal.draft || goal.working)) && looksBig($("message").value)); }
  $("message").addEventListener("input", paintSplit);
  $("message").addEventListener("focus", paintSplit);
  function goalKey() { return "aic.goal." + current; }
  function loadGoal() {
    var id = current; if (!id || !(proj() || {}).setUp) return;
    return api("GET", "/api/projects/" + id + "/goal").then(function (g) {
      if (id !== current) return;
      goal = g;
      var at = g.draft ? id + g.draft.at : "";
      if (at !== goalAt) {
        goalAt = at; goalEdit = null;
        if (g.draft) {
          // What you changed in this very list, kept until you make the tickets.
          try { var was = JSON.parse(localStorage.getItem(goalKey())); if (was && was.at === g.draft.at) goalEdit = was.list; } catch (e) {}
          goalEdit = goalEdit || g.draft.tickets.map(function (t) { return { title: t.title, description: t.description, acceptance: t.acceptance.join("\n") }; });
        }
      }
      paintGoal(); paintSplit();
    }).catch(function () {});
  }
  function goalHtml() {
    if (!goal) return "";
    if (goal.working) return '<h3>Splitting your goal into tickets...</h3><p class="help">An AI reads the project and writes the list. This can take a minute.</p>';
    if (goal.failed) return "<h3>No list came back</h3><p class=\"help\">" + esc(goal.failed) + '</p><div class="row"><button type="button" data-goal="drop">Close</button></div>';
    if (!goalEdit) return "";
    var n = goalEdit.length;
    return "<h3>" + esc(goal.draft.title) + '</h3><p class="help">' + (n === 1 ? "One ticket." : n + " tickets, built in this order. Each builds on the one before.") + " Change what you like. Nothing starts before you press the button." + (goal.draft.tokens ? " Writing this list used " + tokWord(goal.draft.tokens) + " tokens." : "") + "</p><ol>" +
      goalEdit.map(function (t, i) {
        var b = function (act, word, off) { return '<button type="button" data-goal="' + act + '" data-i="' + i + '" aria-label="' + word + " ticket " + (i + 1) + '" title="' + word + '"' + (off ? " disabled" : "") + ">" + (act === "up" ? "&uarr;" : act === "down" ? "&darr;" : "&times;") + "</button>"; };
        var f = function (k, tag) { return ' data-part="' + k + '" data-i="' + i + '" aria-label="' + tag + " of ticket " + (i + 1) + '"'; };
        return '<li><div class="ghead"><input' + f("title", "Title") + ' maxlength="120" value="' + esc(t.title) + '"><span class="mv">' + b("up", "Move up", !i) + b("down", "Move down", i === n - 1) + b("cut", "Remove", n === 1) + "</span></div>" +
          "<details" + (t.open ? " open" : "") + ' data-gopen="' + i + '"><summary>' + esc(t.description.length > 110 ? t.description.slice(0, 109) + "…" : t.description) + "</summary><label>What to do<textarea rows=\"3\"" + f("description", "What to do") + ">" + esc(t.description) + "</textarea></label><label>Done when, one per line<textarea rows=\"3\"" + f("acceptance", "Done when") + ">" + esc(t.acceptance) + "</textarea></label></details></li>";
      }).join("") + '</ol><div class="row"><button type="button" class="primary" data-goal="make">Make ' + (n === 1 ? "this ticket" : "these " + n + " tickets") + '</button><button type="button" data-goal="drop">Throw the list away</button></div><div id="goalmsg" class="msg"></div>';
  }
  function paintGoal(again) {
    var h = goalHtml(), sig = goal && (goal.working ? "w" : goal.failed || goalAt);
    // Typing in it isn't undone by the next look: it is drawn again only when something else changed.
    if (!again && sig === goalShown) return;
    goalShown = sig; $("goalbox").innerHTML = h; $("goalbox").hidden = !h; syncNeeds();
  }
  function keepGoal() { if (goalEdit) keep(goalKey(), JSON.stringify({ at: goal.draft.at, list: goalEdit })); }
  $("goalbox").addEventListener("input", function (e) {
    var k = e.target.getAttribute("data-part"); if (!k || !goalEdit) return;
    goalEdit[+e.target.getAttribute("data-i")][k] = e.target.value; keepGoal();
  });
  $("goalbox").addEventListener("toggle", function (e) { var i = e.target.getAttribute && e.target.getAttribute("data-gopen"); if (i !== null && goalEdit && goalEdit[+i]) goalEdit[+i].open = e.target.open; }, true);
  $("goalbox").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-goal]"); if (!b) return;
    var act = b.getAttribute("data-goal"), i = +b.getAttribute("data-i"), id = current;
    if (act === "up" || act === "down") { var to = i + (act === "up" ? -1 : 1), t = goalEdit[i]; goalEdit[i] = goalEdit[to]; goalEdit[to] = t; keepGoal(); return paintGoal(true); }
    if (act === "cut") { goalEdit.splice(i, 1); keepGoal(); return paintGoal(true); }
    if (act === "drop" && goal.draft && !confirm("Throw this list away? Writing a new one uses tokens again.")) return;
    b.disabled = true;
    (act === "drop" ? api("DELETE", "/api/projects/" + id + "/goal") : api("POST", "/api/projects/" + id + "/goal/tickets", { tickets: goalEdit.map(function (t) { return { title: t.title, description: t.description, acceptance: t.acceptance }; }) })).then(function (made) {
      keep("aic.goal." + id, null);
      if (id !== current) return loadProjects();
      if (act === "make") say("chatmsg", made.length === 1 ? made[0].id + " is in." : made[0].id + " to " + made[made.length - 1].id + " are in. " + (tkData && tkData.away && tkData.away.on ? "They build on each other while you're away." : "The next one starts once you keep the one before."), true);
      return Promise.all([loadGoal(), loadTickets(), loadProjects()]);
    }).catch(function (err) { b.disabled = false; if (id === current) say("goalmsg", err.message); });
  });
  $("splitgo").addEventListener("click", function () {
    var text = $("message").value.trim(), id = current, was = boxesNow(["message"]); if (!text) return;
    if (pics.message.length) return say("chatmsg", "A list can't take pictures. Take them off, and add them to a ticket after.");
    var office = officesOf().length > 1 ? $("toOffice").value || officesOf()[0].id : null;
    if (pmFirst(office, "chatmsg")) return;
    $("splitgo").disabled = true; say("chatmsg", "");
    api("POST", "/api/projects/" + id + "/goal", { message: text, office: office }).then(function () {
      sent(id, was); return id === current ? Promise.all([loadGoal(), loadProjects()]) : null;
    }).catch(function (err) { if (id === current) { say("chatmsg", err.message); hireFirst(err, office); } }).then(function () { $("splitgo").disabled = false; });
  });
  $("toOffice").addEventListener("change", function () { setWho(lastMembers); });
  var shownOffices = "";
  function officeBusy(o) { return !!o.running || (!!pending && pendingOffice === o.id); }
  // With offices, each busy one has its own line and Stop. One that waits on you can be shown, and a failed one says why.
  function showOffices(p) {
    var html = ((p && p.offices) || []).map(function (o) {
      var chatting = !!pending && pendingOffice === o.id;
      if (!officeBusy(o)) {
        return (o.waiting ? '<div class="oline"><span>' + esc(needsYou({ office: o, kind: o.waiting.kind })) + '</span><button type="button" data-showoffice="' + esc(o.id) + '">Show</button></div>' : "") +
          (o.error ? '<div class="oline bad"><span>' + esc(o.name) + " failed: " + esc(o.error) + "</span></div>" : "");
      }
      var stopping = o.stopping || (chatting && pending.stopping);
      return '<div class="oline"><span>' + esc(officeDoes(p, o)) + '</span><button type="button" class="stop" data-stopoffice="' + esc(o.id) + '"' + (stopping ? " disabled>Stopping..." : ">Stop") + "</button></div>";
    }).join("");
    if (html === shownOffices) return;
    shownOffices = html;
    $("offices").innerHTML = html; $("offices").hidden = !html;
  }
  function showStop() {
    var p = proj(), busy = !!pending || !!(p && p.running);
    showOffices(p);
    var listed = !!(p && p.offices.length), gone = p && p.unlisted;
    // With offices, this Stop is only for work in an office that was removed since.
    $("stop").hidden = listed ? !gone : !busy;
    $("stop").disabled = listed ? !!(gone && gone.stopping) : !!(p && p.stopping) || !!(pending && pending.stopping);
    $("stop").textContent = $("stop").disabled ? "Stopping..." : "Stop";
  }
  function stopWork(b, office) {
    b.disabled = true; b.textContent = "Stopping...";
    api("POST", "/api/projects/" + current + "/stop", office ? { office: office } : {}).then(function (d) {
      say("chatmsg", d.line ? "Stopping, and the line of tickets stops too. The work so far is saved." : "Stopping. The work pauses where it was; say \"go on\" or press Pick up where it stopped to carry on.", true);
      return loadProjects().then(function () { return loadChat(conv ? conv.id : null); });
    }).catch(function (err) { say("chatmsg", err.message); shownOffices = null; showStop(); });
  }
  $("stop").addEventListener("click", function () { var p = proj(); stopWork($("stop"), p && p.unlisted ? p.unlisted.id : null); });
  $("offices").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-stopoffice]");
    if (b) return stopWork(b, b.getAttribute("data-stopoffice"));
    b = e.target.closest("button[data-showoffice]");
    if (b) { wantOffice = b.getAttribute("data-showoffice"); refreshRuns(); }
  });
  var resumeRun = null;
  $("resume").addEventListener("click", function () {
    api("POST", "/api/projects/" + current + "/resume", resumeRun ? { run: resumeRun } : {}).then(function () { sayUnderWay("Picked the last task back up. Watch it in the office."); return loadProjects(); })
      .catch(function (err) { say("chatmsg", err.message); });
  });
  $("dosetup").addEventListener("click", function () {
    setChat(true);
    api("POST", "/api/projects/" + current + "/setup", {}).then(function (d) {
      say("chatmsg", "Set up. Next, pick who does the work just above.", true); settings = null; return loadProjects();
    }).catch(function (err) { say("chatmsg", err.message); });
  });
  var cardRun = null, wantOffice = null;
  function waitsHere(r) { return !r.ticket && (r.status === "paused" ? !!r.approval || !!(r.plans && r.plans.length) : r.status === "done" && !!r.branch && !r.changes); }
  function canResume(r) { return !r.ticket && r.status !== "done" && r.status !== "running"; }
  // The run the cards are about: the last one. With offices, it is one of the last runs of the offices that
  // aren't working: the one you asked for, the one already shown while it still waits on you, another that
  // waits on you (the main office first), or one to pick up. Changes to keep wait for the main office.
  function runToShow(all, p) {
    // A ticket's run is answered on its ticket. A run from before it still shows while it waits on you.
    var newer = {}, first = p && p.offices.length ? p.offices[0].id : "", runs = all.filter(function (r) {
      var o = r.office || first;
      if (r.ticket) newer[o] = true;
      return !r.ticket && (!newer[o] || waitsHere(r));
    });
    if (!p || !p.offices.length) return runs[0];
    var main = p.offices[0].id, mainBusy = officeBusy(p.offices[0]), seen = {}, last = [];
    runs.forEach(function (r) {
      var id = r.office || main;
      if (seen[id]) return;
      seen[id] = true;
      if (p.offices.some(function (o) { return o.id === id && officeBusy(o); }) || (p.unlisted && p.unlisted.id === id)) return;
      if (id === main) last.unshift(r); else last.push(r);
    });
    var asks = last.filter(function (r) { return waitsHere(r) && (r.status === "paused" || !mainBusy); });
    var pick = asks.filter(function (r) { return (r.office || main) === wantOffice; })[0] || asks.filter(function (r) { return r.id === cardRun; })[0] || asks[0];
    if (pick) { cardRun = pick.id; return pick; }
    var rest = runs.filter(function (r) { return last.indexOf(r) >= 0; });
    return rest.filter(canResume)[0] || rest[0];
  }
  function refreshRuns() {
    if (!current) return;
    var id = current;
    api("GET", "/p/" + id + "/office/api/runs").then(function (runs) {
      if (id !== current) return;
      var p = proj(), last = runToShow(runs, p), listed = !!(p && p.offices.length), asked = wantOffice;
      wantOffice = null;
      resumeRun = last && listed ? last.id : null;
      // With offices, runToShow only picks a run whose own office is free.
      var idle = listed || !(p && p.running);
      var waiting = last && last.status === "paused" && last.plans && last.plans.length && idle ? last : null;
      var approving = last && last.status === "paused" && last.approval && idle ? last : null;
      var ready = last && last.status === "done" && last.branch && !last.changes && idle && !(listed && officeBusy(p.offices[0])) ? last : null;
      $("resume").hidden = !!waiting || !!approving || !last || last.status === "done" || last.status === "running" || !idle;
      renderPlans(waiting);
      cardOffice = last && listed ? p.offices.filter(function (o) { return o.id === (last.office || p.offices[0].id); }).map(function (o) { return o.name; })[0] || last.office : "";
      renderReview(approving, ready);
      if (asked) syncNeeds($(waiting ? "plans" : "review"));
      askingPlan = !!approving;
      paintVault();
      stepsAt = approving ? 1 : ready ? 2 : 0;
      paintSteps();
    }).catch(function () {});
  }
  // ---- the chat panel: hidden or shown, as you left it last time ----
  var chatOpen = true;
  function setChat(open) {
    chatOpen = open;
    document.body.classList.toggle("nochat", !open);
    $("chattoggle").textContent = open ? "Hide chat" : "Show chat";
    $("chatshow").setAttribute("aria-expanded", open ? "true" : "false");
    syncNeeds();
  }
  $("chatshow").addEventListener("click", function () { setChat(!chatOpen); keep("aic.chat", chatOpen ? "shown" : "hidden"); });

  // ---- the bar above the composer: whatever waits on you, one card open at a time ----
  var NEEDS = ["goalbox", "review", "plans", "pushcard", "deploycard", "linestop"], needOpen = null;
  function syncNeeds(opened) {
    var shown = NEEDS.map($).filter(function (c) { return !c.hidden; });
    var p = proj(), asks = (p && p.tickets && p.tickets.waiting) || 0, n = shown.length + asks;
    $("needs").hidden = !shown.length && $("tkasks").hidden;
    $("chatcount").textContent = n; $("chatcount").hidden = chatOpen || !n;
    var waits = asks || !$("review").hidden || !$("plans").hidden;
    if (!waits) draggedWide = false;
    document.body.classList.toggle("asking", !!waits && !draggedWide);
    if (opened && !opened.hidden) needOpen = opened;
    if (!needOpen || needOpen.hidden) needOpen = shown[0] || null;
    NEEDS.map($).forEach(function (c) { c.classList.toggle("folded", !c.hidden && c !== needOpen); });
    if (opened && needOpen === opened && opened.scrollIntoView) opened.scrollIntoView({ block: "nearest" });
  }
  // Tickets that wait on you and have no card in this conversation: one line each, with the button that opens it.
  var ASK_WORD = { "needs-install": "Install", "needs-info": "Answer", "needs-go-ahead": "Answer", "needs-approval": "Review" }, shownAsks = "";
  function paintAsks() {
    var p = proj(), any = p && p.tickets && p.tickets.waiting && tkData && tkData.project === current;
    var list = any ? tkData.tickets.filter(function (t) { return tkWaits(t) && !(conv && conv.turns.some(function (x) { return x.ticket === t.id; })); }) : [];
    var html = list.map(function (t) {
      return '<div class="askrow"><span class="id">' + esc(t.id) + '</span><span class="ttl" title="' + esc(t.title) + '">' + esc(t.title) + '</span><button type="button" data-ask="' + esc(t.id) + '" aria-label="' + esc(ASK_WORD[t.status] + " " + t.id) + '">' + ASK_WORD[t.status] + "</button></div>";
    }).join("");
    if (html !== shownAsks) { shownAsks = html; $("tkasks").innerHTML = html; $("tkasks").hidden = !html; }
    syncNeeds();
  }
  $("tkasks").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-ask]"), t = b && tkById(b.getAttribute("data-ask")); if (!t) return;
    if (t.status === "needs-approval") return openOfficeTicket(t.id);
    tkOpen = t.id; tkSeen = ""; show("tickets");
  });
  var needsWatch = new MutationObserver(function (list) {
    var opened = null;
    list.forEach(function (m) { if (!m.target.hidden && m.oldValue !== null) opened = m.target; });
    syncNeeds(opened);
  });
  setChat(localStorage.getItem("aic.chat") !== "hidden");
  // ---- how wide the chat is: yours, kept on this computer. It is wider while something waits on you, until you drag it ----
  var draggedWide = false;
  function setChatWidth(px) {
    if (document.body.classList.contains("asking")) { draggedWide = true; document.body.classList.remove("asking"); }
    if (px) { px = Math.max(280, Math.round(px)); keep("aic.chatw", px); } else keep("aic.chatw", null);
    chatWidth();
  }
  function chatWidth() {
    var px = Number(localStorage.getItem("aic.chatw"));
    if (px >= 280) document.body.style.setProperty("--chatw", px + "px"); else document.body.style.removeProperty("--chatw");
  }
  chatWidth();
  $("chatdrag").addEventListener("pointerdown", function (e) {
    if (e.button) return;
    var bar = $("chatdrag"), left = $("chat").getBoundingClientRect().left, from = e.clientX;
    bar.setPointerCapture(e.pointerId); document.body.classList.add("dragging");
    var move = function (m) { if (Math.abs(m.clientX - from) > 2) setChatWidth(m.clientX - left - 6); };
    var end = function () { bar.removeEventListener("pointermove", move); document.body.classList.remove("dragging"); };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("lostpointercapture", end, { once: true });
  });
  $("chatdrag").addEventListener("dblclick", function () { setChatWidth(0); });
  $("chatdrag").addEventListener("keydown", function (e) {
    var by = { ArrowLeft: -24, ArrowRight: 24 }[e.key]; if (!by) return;
    e.preventDefault(); setChatWidth($("chat").getBoundingClientRect().width + by);
  });
  NEEDS.forEach(function (id) { needsWatch.observe($(id), { attributes: true, attributeFilter: ["hidden"], attributeOldValue: true }); });
  $("needs").addEventListener("click", function (e) {
    var card = e.target.closest(".folded");
    if (card && card.parentNode === $("needs")) { e.stopPropagation(); syncNeeds(card); }
  }, true);
  // Ctrl+Enter approves the plan you're reading (or sends your changes to it), or keeps the changes. Only
  // from inside the card (a click on it is enough), as the card may have changed since you last looked.
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.isComposing) return;
    if (!$("review").contains(document.activeElement) || $("review").hidden || $("review").classList.contains("folded")) return;
    var b = $("planok") ? ($("planfix").value.trim() ? $("planchange") : $("planok")) : $("keepchanges");
    if (b && !b.disabled) { e.preventDefault(); b.click(); }
  });
  var shownPlans = "";
  function renderPlans(run) {
    var key = run ? run.id + ":" + run.plans.length : "";
    if (key === shownPlans) return;
    shownPlans = key;
    $("plans").hidden = !run;
    if (!run) { $("plans").innerHTML = ""; return; }
    $("plans").innerHTML = "<h3>" + run.plans.length + " plans are ready. Which one should the team build?</h3>" +
      run.plans.map(function (pl, i) {
        return '<details class="note"><summary><b>' + (i + 1) + ". " + esc(pl.name) + "</b><small>" + esc(pl.summary) + "</small></summary>" +
          '<div class="body"><div class="md">' + md(pl.plan) + '</div></div>' +
          '<div class="row"><button class="primary" data-pick="' + (i + 1) + '" data-run="' + esc(run.id) + '">Use this plan</button></div></details>';
      }).join("") +
      '<div class="row"><button data-merge="' + esc(run.id) + '">Have the main planner merge them</button></div>';
  }
  $("plans").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-pick],button[data-merge]"); if (!b) return;
    var body = b.hasAttribute("data-pick") ? { run: b.getAttribute("data-run"), pick: Number(b.getAttribute("data-pick")) } : { run: b.getAttribute("data-merge") };
    api("POST", "/api/projects/" + current + "/resume", body).then(function () {
      shownPlans = ""; $("plans").hidden = true;
      say("chatmsg", body.pick ? "Going on with that plan. Watch it in the office." : "The main planner is merging the plans. Watch it in the office.", true);
      return loadProjects();
    }).catch(function (err) { say("chatmsg", err.message); });
  });
  // ---- the main flow: a plan to approve, then changes to keep or throw away ----
  // The line that says work is under way, until there's something to show for it.
  var underWay = "";
  function sayUnderWay(text) { say("chatmsg", text, true); underWay = text; }
  var shownReview = "", drafts = {}, cardOffice = "";
  // Files the safety check named for the changes on show: keeping them takes a second, plain yes.
  var reviewWarnings = [];
  function keepAnyway(list) {
    if (!list.length) return null;
    var names = list.slice(0, 5).map(function (w) { return w.path; }).join(", ") + (list.length > 5 ? " and " + (list.length - 5) + " more" : "");
    return confirm("These files may hold a key or a password, or may not belong in git: " + names + ". Keep them anyway?");
  }
  // Changes that clash with your branch: one press merges your branch into theirs, and the member who built them sorts out the clash.
  function showClash(target, run) {
    var box = $("clashbox"); if (!box) return;
    box.hidden = !target && target !== "";
    if (box.hidden) return;
    box.innerHTML = "<b>These changes clash with " + (target ? "what's on <code>" + esc(target) + "</code>" : "your branch") + " now.</b> " +
      "Bring them up to date first: your branch is merged into theirs, and where both changed the same lines, the member who built them sorts it out. Your own files aren't touched." +
      '<div class="row" style="margin-top:6px"><button id="catchup" type="button" data-run="' + esc(run) + '">Bring them up to date</button></div>';
  }
  function renderReview(approving, ready) {
    var key = approving ? "plan:" + approving.id : ready ? "changes:" + ready.id : "";
    if (key === shownReview) return;
    var box = $("review");
    // What you typed about a plan is there again when its card comes back.
    if (shownReview.indexOf("plan:") === 0 && $("planfix")) drafts[shownReview] = $("planfix").value;
    shownReview = key;
    if (document.activeElement === box) box.blur();
    box.hidden = !key;
    if (!key) { box.innerHTML = ""; return; }
    // This card is the news now, so "the team is making the changes" has had its day.
    if (underWay && $("chatmsg").textContent === underWay) say("chatmsg", "");
    if (approving) {
      box.innerHTML = "<h3>The plan is ready</h3>" +
        '<p class="help">Nothing in your files has changed yet. Read it, then approve it or say what to change.</p>' +
        '<div class="md">' + md(approving.approval.plan) + "</div>" +
        '<textarea id="planfix" placeholder="What should change in the plan? For example: keep the old API, and add tests first." aria-label="What to change in the plan"></textarea>' +
        ((proj() || {}).noHistory ? '<div class="safety">Approving changes your files directly. There is no Keep step in this folder.</div>' : "") +
        '<div class="row"><button id="planok" class="primary" type="button" data-run="' + esc(approving.id) + '" title="Ctrl+Enter in this card">Approve and make the changes</button>' +
        '<button id="planchange" type="button" data-run="' + esc(approving.id) + '">Change the plan</button><span class="keyhint">In this card, Ctrl+Enter approves, or sends what you typed</span></div>' +
        '<div id="reviewmsg" class="msg"></div>';
      $("planfix").value = drafts[key] || "";
      return;
    }
    box.innerHTML = '<h3 id="reviewdid">' + esc(headline(String(ready.task || "").split("\n")[0], "The changes are ready")) + "</h3>" +
      '<div id="safetywarn" class="safety" hidden></div>' +
      '<div id="clashbox" class="clash" hidden></div>' +
      '<div id="qaline"></div>' +
      '<div id="keepsends"></div>' +
      '<div class="row"><button id="keepchanges" class="primary" type="button" data-run="' + esc(ready.id) + '" title="Ctrl+Enter in this card">Keep</button><span id="trybtn">' + tryButton(ready.id) + "</span>" +
      '<button id="dropchanges" class="stop" type="button" data-run="' + esc(ready.id) + '">Throw it away</button></div>' +
      '<div id="tryline" class="tryline" role="status">' + tryLine(ready.id) + '</div><div id="reviewmsg" class="msg"></div>' +
      '<details><summary id="changeword">See what changed</summary><div id="changed">Reading what changed…</div></details>';
    reviewWarnings = [];
    lookAtSends(ready.id);
    api("GET", "/api/projects/" + current + "/changes?run=" + encodeURIComponent(ready.id)).then(function (c) {
      if (shownReview !== key) return;
      if (c.summary) $("reviewdid").textContent = headline(c.summary, "The changes are ready");
      $("changeword").textContent = changedWord(c); $("changed").innerHTML = changedHtml(c, c.summary);
      $("qaline").innerHTML = qaHtml(c.qa, ready.id);
      reviewWarnings = c.warnings || [];
      $("safetywarn").hidden = !reviewWarnings.length;
      $("safetywarn").innerHTML = reviewWarnings.length ? "<b>Look at " + (reviewWarnings.length === 1 ? "this file" : "these files") + " before you keep the changes:</b><ul>" +
        reviewWarnings.map(function (w) { return "<li><code>" + esc(w.path) + "</code> " + esc(w.why) + "</li>"; }).join("") + "</ul>" : "";
      showClash(c.clash ? c.target : null, ready.id);
    }).catch(function (e) { if (shownReview === key) say("reviewmsg", e.message); });
  }
  // ---- Try it: a change's own version of your app, started before you keep it ----
  // trial: what is being tried in this project, or last failed to start. tryErr: a press that was turned down, by run.
  var trial = null, tryErr = {}, tryAsk = null, tryTimer = 0;
  function tryButton(run) {
    var t = trial && trial.run === run && trial.state !== "failed" ? trial : null, b = function (what, more, word) { return '<button type="button" data-try="' + what + '" data-run="' + esc(run) + '"' + more + ">" + word + "</button>"; };
    return t ? b("stop", t.state === "installing" || t.state === "stopping" ? " disabled" : "", "Stop") : b("start", ' title="Opens this version of your app in your browser. Nothing is kept yet."', "Try it");
  }
  function names(list) { return list.map(function (f) { return "<code>" + esc(f) + "</code>"; }).join(", "); }
  function tryLine(run) {
    if (tryErr[run]) return '<span class="bad">' + esc(plain(tryErr[run])) + "</span>";
    var t = trial && trial.run === run ? trial : null; if (!t) return "";
    var said = t.output ? '<div class="diff">' + esc(t.output) + "</div>" : "";
    if (t.state === "installing") return "Installing the packages. This can take a few minutes...";
    if (t.state === "starting") return "Starting this version of your app...";
    if (t.state === "stopping") return "Stopping...";
    if (t.state === "failed") return '<b>It isn\'t running.</b> <span class="bad">' + esc(plain(t.note)) + "</span>" + said + '<div class="row"><button type="button" data-try="change" data-run="' + esc(run) + '">Change how it starts</button></div>';
    return 'Running at <a href="' + esc(t.url) + '" target="_blank" rel="noopener">' + esc(t.url) + "</a>." + (t.files.length ? " Borrowed until you stop it: " + names(t.files) + "." : "") +
      (t.note ? ' <span class="bad">' + esc(plain(t.note)) + "</span>" + said : "");
  }
  function setTrial(t) {
    var was = trial;
    if (JSON.stringify(t) !== JSON.stringify(was)) {
      trial = t;
      // The app opens your own browser by itself; in a browser, this page does.
      if (t && t.state === "running" && was && was.run === t.run && was.state !== "running" && !desktop && window.open) window.open(t.url, "_blank", "noopener");
      paintTry();
    }
    clearTimeout(tryTimer);
    if (t && t.state !== "running" && t.state !== "failed") tryTimer = setTimeout(loadTry, 1000);
  }
  function paintTry() {
    tkSeen = "";
    if (tkData) paintTickets();
    if (shownReview.indexOf("changes:") !== 0) return;
    var run = shownReview.slice(8);
    $("trybtn").innerHTML = tryButton(run); $("tryline").innerHTML = tryLine(run);
  }
  function loadTry() {
    var id = current; if (!id) return;
    return api("GET", "/api/projects/" + id + "/try").then(function (r) { if (id === current) setTrial(r.trial || null); }).catch(function () {});
  }
  function closeTry() { $("trybox").hidden = true; tryAsk = null; }
  function openTry(run, a) {
    tryAsk = { run: run, a: a };
    var held = a.held.length ? "<p>Not borrowed: " + names(a.held) + ". Git wouldn't ignore " + (a.held.length === 1 ? "it" : "them") + " in the ticket's copy, so Keep would commit " + (a.held.length === 1 ? "it" : "them") + ".</p>" : "";
    $("tryasks").innerHTML =
      (a.first ? '<div class="safety"><b>This runs code an AI wrote, with your keys and your database.</b><ul><li>The ticket\'s copy borrows your .env files while it runs, so its code can use every key in them.</li>' +
        (((settings || {}).recipe || {}).qa && settings.recipe.qa.pictures === false && settings.recipe.qa.browser === false ? "" : "<li>From then on the app also starts tickets that change a page by itself, to take pictures and let QA test it. Turn that off in Settings, with Take page pictures and Test in the browser.</li>") +
        "<li>It uses the same database as your own copy. Data you add or delete there is real, and if your app updates its database when it starts, that happens too.</li></ul></div>" +
        '<p class="help">I ask this once in each project.</p>' : "") +
      (a.files.length ? "<p>Borrowed until you stop it: " + names(a.files) + ".</p>" : a.first && !held ? "<p>This project has no .env files to borrow.</p>" : "") + held +
      (a.fromSettings ? "<p>It starts with <code>" + esc(a.start) + "</code> and opens <code>" + esc(a.url) + '</code>. <button type="button" class="link" data-setting="qaStart">Change it in Settings</button></p>' : "") +
      (a.install ? "<p><b>" + (a.install.where === "copy" ? "This ticket needs packages your project doesn't have." : "This project's packages aren't installed.") + "</b> Install runs this on your computer, with the packages' own set-up scripts" + (a.install.where === "copy" ? ", in the ticket's copy" : "") + ":</p><ul>" +
        a.install.steps.map(function (s) { return "<li><code>" + esc(s.command) + "</code>" + (s.dir ? " in <code>" + esc(s.dir) + "</code>" : "") + "</li>"; }).join("") + "</ul>" + (a.install.added.length ? "<p>The AI added " + names(a.install.added) + ". Install them only if you know them.</p>" : "") : "") +
      '<p class="help">What the app writes in the ticket\'s copy while you try it isn\'t kept.</p>';
    $("trystarts").hidden = a.fromSettings;
    $("trystart").value = a.start; $("tryurl").value = a.url;
    $("trygo").textContent = a.install ? "Install and start" : a.first ? "OK, start it" : "Start";
    $("tryskip").hidden = !a.install;
    say("trymsg", ""); $("trybox").hidden = false; $(a.start ? "trygo" : "trystart").focus();
  }
  function postTry(run, body) {
    var id = current;
    delete tryErr[run]; body.run = run;
    return api("POST", "/api/projects/" + id + "/try", body).then(function (r) {
      if (id !== current) return;
      setTrial(r.trial);
      if (r.ask) openTry(run, r.ask); else closeTry();
    });
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("button[data-try]"); if (!b) return;
    var id = current, run = b.getAttribute("data-run"), what = b.getAttribute("data-try");
    b.disabled = true;
    (what === "stop" ? api("DELETE", "/api/projects/" + id + "/try").then(function (r) { if (id === current) { delete tryErr[run]; setTrial(r.trial); } }) : postTry(run, what === "change" ? { change: true } : {}))
      .catch(function (err) { if (id === current) tryErr[run] = err.message; })
      .then(function () { if (id === current) paintTry(); });
  });
  function sendTry(more) {
    if (!tryAsk) return;
    var a = tryAsk.a, body = Object.assign({ ok: true }, a.fromSettings ? {} : { start: $("trystart").value, url: $("tryurl").value }, a.install ? { steps: a.install.steps } : {}, more);
    $("trygo").disabled = $("tryskip").disabled = true;
    postTry(tryAsk.run, body).catch(function (err) { say("trymsg", err.message); }).then(function () { $("trygo").disabled = $("tryskip").disabled = false; });
  }
  $("tryform").addEventListener("submit", function (e) { e.preventDefault(); sendTry({}); });
  $("tryskip").addEventListener("click", function () { sendTry({ skip: true }); });
  $("tryclose").addEventListener("click", closeTry);
  // ---- what goes with Keep: a push and a deploy, each a box that starts unticked every time it is read ----
  // By ticket id, or "run:" and the run for changes with no ticket. It never changes by itself under your press;
  // the server turns down a press on something that has moved on since.
  var ships = {};
  function shipLook(key, run, pid, paint, note) {
    var got = ships[key] = { run: run, st: null, dp: null, err: null, push: false, deploy: false, pull: false, pi: null, title: null, text: null, note: note || "" };
    Promise.all([api("GET", "/api/projects/" + pid + "/push"), api("GET", "/api/projects/" + pid + "/deploy")])
      .then(function (r) { got.st = r[0]; got.dp = r[1]; }, function (x) { got.err = x.message; })
      .then(function () { if (ships[key] === got) paint(got); });
    return got;
  }
  function sendsHtml(e, key) {
    var st = e.st, dp = e.dp, n = (st.commits || []).length;
    if (!st.remote && !dp.command) return "";
    function box(what, label, more) {
      return '<li><label><input type="checkbox" data-send="' + what + '" data-for="' + esc(key) + '"' + (e[what] ? " checked" : "") + (e.pull && what !== "pull" ? " disabled" : "") + "><span>" + label + "</span></label>" + (more ? "<small>" + more + "</small>" : "") + "</li>";
    }
    return '<ul class="sends">' +
      (st.remote ? box("push", "Send to <b>" + (st.remote.url.indexOf("github.com") >= 0 ? "GitHub" : esc(st.remote.name)) + " (" + esc(st.branch || "") + ")</b>", "<code>" + esc(st.remote.name + "/" + (st.branch || "")) + "</code> at " + esc(st.remote.url) + ", never forced." +
        (st.ahead ? " " + st.ahead + (st.ahead === 1 ? " commit" : " commits") + " already waiting " + (st.ahead === 1 ? "goes" : "go") + " too" +
          (n ? ": " + esc(st.commits.slice(0, 5).map(function (c) { return c.subject; }).join("; ")) + (st.ahead > Math.min(n, 5) ? "; and " + (st.ahead - Math.min(n, 5)) + " more" : "") : "") + "." : "")) :
        "") +
      (dp.command ? box("deploy", "Deploy with <code>" + esc(dp.command) + "</code>", dp.uncommitted ? dp.uncommitted + (dp.uncommitted === 1 ? " file" : " files") + " you haven't committed yet " + (dp.uncommitted === 1 ? "goes" : "go") + " out too." : "") :
        "") +
      (key.slice(0, 4) !== "run:" && st.remote && st.remote.url.indexOf("github.com") >= 0 ? box("pull", "Open a <b>pull request</b> instead of keeping it here", "Your branch stays as it is until you merge it on GitHub.") : "") + "</ul>" + (e.pull ? pullHtml(e, key) : "");
  }
  // The pull request's own words, shown and changed before anything goes out.
  function pullHtml(e, key) {
    var pi = e.pi, f = ' data-for="' + esc(key) + '"';
    if (!pi) return '<p class="tknote">Looking at your project on GitHub…</p>';
    var hub = pi.err || pi.blocked ? '<p class="help">' + esc(pi.err || pi.blocked) + "</p>" : hubHtml(pi.github, hubAsk);
    if (hub) return '<div class="pull"' + f + ">" + hub + "</div>";
    return '<div class="pull"' + f + '><p class="help">It goes to <b>' + esc(pi.repo) + "</b>, into <code>" + esc(pi.base) + "</code>. Everyone who can see that project can read it.</p>" +
      '<label>Title<input data-pull="title"' + f + ' maxlength="250" value="' + esc(e.title) + '"></label><label>Text<textarea data-pull="text"' + f + ' rows="7">' + esc(e.text) + "</textarea></label></div>";
  }
  function pullLook(key) {
    var e = ships[key], pid = tkData.project; if (!e) return;
    var paint = function () { if (ships[key] === e && tkData && tkData.project === pid) { tkSeen = ""; paintTickets(); } };
    return api("GET", "/api/projects/" + pid + "/pull?ticket=" + key).then(function (pi) {
      e.pi = pi; if (e.title === null) { e.title = pi.title; e.text = pi.body; }
      if (pi.github.job && pi.github.job.state === "working") setTimeout(function () { if (ships[key] === e && e.pull) pullLook(key); }, 2000);
    }, function (err) { e.pi = { err: err.message }; }).then(paint);
  }
  function pullReady(e) { return !e.pull || !!(e.pi && !e.pi.err && !e.pi.blocked && e.pi.github.login); }
  // How a ticket's pull request stands on GitHub, looked up when you open the ticket and when you press Check again.
  var tkPull = {};
  function pullCheck(t) {
    var pid = tkData.project, mine = tkPull[t.id] = { n: t.pr.number };
    api("GET", "/api/projects/" + pid + "/pullstate?ticket=" + t.id).then(function (r) { mine.state = r.state; }, function (err) { mine.err = err.message; })
      .then(function () { if (tkData && tkData.project === pid && tkPull[t.id] === mine) { tkSeen = ""; paintTickets(); } });
    return mine;
  }
  function onGitHubHtml(t) {
    var id = esc(t.id), g = tkPull[t.id], b = function (act, word, main) { return '<button type="button"' + (main ? ' class="primary"' : "") + ' data-act="' + act + '" data-id="' + id + '">' + word + "</button>"; };
    if (!g || g.n !== t.pr.number) g = pullCheck(t);
    var url = "https://github.com/" + t.pr.repo + "/pull/" + t.pr.number, base = "<code>" + esc(t.pr.base) + "</code>";
    return '<div class="tkbox ship"><b><a href="' + esc(encodeURI(url)) + '" target="_blank" rel="noopener noreferrer">Pull request #' + esc(t.pr.number) + "</a> " +
      (g.state === "merged" ? "is merged.</b> Get the latest brings " + base + " here up to date, unless something of yours is in the way, and finishes the ticket." :
        g.state === "closed" ? "was closed without merging.</b> The work is still here." : "is on GitHub.</b> Merge it there when you're happy with it. The app never merges it for you.") +
      '<div class="row">' + (g.state === "merged" ? b("latest", "Get the latest", true) : g.state === "closed" ? b("takeback", "Bring it back here", true) : "") +
      (g.state || g.err ? b("pullcheck", "Check again") : "") + '<span class="msg ' + (g.err ? "bad" : "") + '" data-msg="' + id + '">' + esc(g.err || (g.state ? "" : "Looking on GitHub…")) + "</span></div></div>";
  }
  function keepsWord(branch, e) { return "Keep merges it into <b>" + esc(branch) + "</b>." + (e.st.remote || e.dp.command ? " Nothing else goes out unless you tick it." : ""); }
  // Exactly what the boxes show goes with the press.
  function sendsBody(e, body) {
    if (!e || !e.st) return body;
    body.branch = e.st.branch || ""; body.head = e.st.head || "";
    if (e.push && e.st.remote) body.remote = e.st.remote.name;
    if (e.deploy && e.dp.command) body.deploy = e.dp.command;
    return body;
  }
  function sendsWord(e) { return (tkData && tkData.away && tkData.away.on && tkData.checkoutBusy ? "Waiting for the ticket that is running, then keeping the changes" : "Keeping the changes") + (e && e.push ? ", then pushing" : "") + (e && e.deploy ? ", then deploying" : "") + "..."; }
  ["review", "tklist", "shipbox", "messages"].forEach(function (at) {
    $(at).addEventListener("change", function (e) {
      var what = e.target.getAttribute("data-send"), ship = what && ships[e.target.getAttribute("data-for")];
      if (!ship) return;
      ship[what] = e.target.checked;
      if (what !== "pull") return;
      // One or the other: a pull request takes the place of Keep and what goes with it.
      if (ship.pull) { ship.push = ship.deploy = false; ship.pi = null; pullLook(e.target.getAttribute("data-for")); }
      ship.note = ""; tkSeen = ""; paintTickets();
    });
    $(at).addEventListener("input", function (e) {
      var what = e.target.getAttribute && e.target.getAttribute("data-pull"), ship = what && ships[e.target.getAttribute("data-for")];
      if (ship) ship[what] = e.target.value;
    });
    $(at).addEventListener("click", function (e) {
      var part = e.target.closest(".pull"), key = part && part.getAttribute("data-for"); if (!key || !ships[key]) return;
      hubPress(e, function () { tkSeen = ""; paintTickets(); }, function () { return pullLook(key); });
    });
  });
  function lookAtSends(run) {
    var key = "run:" + run;
    shipLook(key, run, current, function (e) {
      if (shownReview === "changes:" + run) $("keepsends").innerHTML = e.err ? '<p class="help">' + esc(e.err) + "</p>" : (e.st.branch ? '<p class="help">' + keepsWord(e.st.branch, e) + "</p>" : "") + sendsHtml(e, key);
    });
  }
  // Notes from the server mark commands with backticks; the cards show them plain.
  function plain(text) { return String(text || "").split(String.fromCharCode(96)).join(""); }
  // The first sentence of a report, without its Markdown: what the approval card opens with.
  function headline(report, fallback) {
    var line = String(report || "").split("\n").map(function (l) { return plain(l).replace(/^\s*(#+|[-*]|\d+[.)])\s+/, "").replace(/\*\*|__/g, "").trim(); }).filter(Boolean)[0] || "";
    return (/^.*?[.!?](?=\s+[^a-z\s]|\s*$)/.exec(line) || [line])[0] || fallback;
  }
  // The changes line by line: its file, its number before and now, and what kind of line it is. Counts from each @@ line
  // say where the lines end, so a removed line that starts with dashes isn't taken for a file's name.
  function diffLines(diff, cut) {
    var out = [], file = "", old = 0, now = 0, oldLeft = 0, nowLeft = 0, lines = String(diff || "").split("\n");
    if (cut) lines.pop();
    lines.forEach(function (l) {
      l = l.replace(/\r$/, "");
      if (oldLeft > 0 || nowLeft > 0) {
        var c = l.charAt(0), code = l.slice(1);
        if (c === "+") { out.push({ k: "add", file: file, now: now++, code: code }); nowLeft--; return; }
        if (c === "-") { out.push({ k: "del", file: file, old: old++, code: code }); oldLeft--; return; }
        if (c === " " || !l) { out.push({ k: "same", file: file, old: old++, now: now++, code: code }); oldLeft--; nowLeft--; return; }
      }
      var m = /^@@ -([0-9]+)(?:,([0-9]+))? [+]([0-9]+)(?:,([0-9]+))? @@/.exec(l);
      if (m) { old = +m[1]; now = +m[3]; oldLeft = m[2] === undefined ? 1 : +m[2]; nowLeft = m[4] === undefined ? 1 : +m[4]; out.push({ k: "gap", file: file, code: l }); return; }
      m = /^diff --git "?a[/](.*?)"? "?b[/](.*?)"?$/.exec(l);
      if (m) { file = m[2]; out.push({ k: "file", file: file, code: file }); }
      else if (l.indexOf("Binary files ") === 0) out.push({ k: "gap", file: file, code: l });
    });
    return out;
  }
  // end of diffLines
  // notes: the comments on this ticket's lines, or null where none can be written.
  function diffHtml(c, notes, tid) {
    var id = esc(tid || "");
    return '<div class="diff lines">' + diffLines(c.diff, c.truncated).map(function (l, i) {
      if (l.k === "file") return '<div class="dl file">' + esc(l.code) + "</div>";
      if (l.k === "gap") return '<div class="dl gap">' + esc(l.code.replace(/^@@ -([0-9]+)\S* [+]([0-9]+).*$/, function (_, a, b) { return "Line " + (+b || a); })) + "</div>";
      var n = l.k === "del" ? l.old : l.now, key = l.file + ":" + (l.k === "del" ? "-" : "") + n;
      var mine = notes ? notes.list.filter(function (x) { return x.key === key; }) : [];
      return '<div class="dl l-' + l.k + '">' + (notes ? '<button type="button" data-note="' + i + '" data-id="' + id + '" aria-label="Comment on line ' + n + " of " + esc(l.file) + '" title="Comment on this line">+</button>' : "") +
        '<span class="n">' + n + "</span><code>" + (l.k === "add" ? "+" : l.k === "del" ? "-" : " ") + esc(l.code) + "</code></div>" +
        mine.map(function (x) { return '<div class="linenote"><p>' + esc(x.text) + '</p><button type="button" class="link" data-unnote="' + notes.list.indexOf(x) + '" data-id="' + id + '">Remove</button></div>'; }).join("") +
        (notes && notes.at === key ? '<div class="linenote"><textarea data-notetext="' + id + '" maxlength="1000" aria-label="Your comment on line ' + n + '" placeholder="What should change here?">' + esc(notes.draft || "") + '</textarea><div class="row"><button type="button" class="primary" data-noteadd="' + i + '" data-id="' + id + '">Add comment</button><button type="button" data-noteno="1" data-id="' + id + '">Cancel</button></div></div>' : "");
    }).join("") + (c.truncated ? '<div class="dl gap">' + "Cut short here; the rest is in the ticket's copy.</div>" : "") + "</div>";
  }
  // What sits behind "See what changed": the rest of the report, the files, the branch and the code.
  function changedHtml(c, report, notes, tid) {
    return (report && headline(report, "") !== report.trim() ? '<div class="md">' + md(report) + "</div>" : "") + '<ul class="files">' + filesHtml(c) + "</ul>" +
      (c.branch ? '<p class="where">On <code>' + esc(c.branch) + "</code></p>" : "") +
      (c.diff ? (notes ? '<p class="where">Press + on a line to comment on it. Add as many as you like, then send them together.</p>' : "") + diffHtml(c, notes, tid) : "");
  }
  function changedWord(c) { return "See what changed (" + c.files.length + (c.files.length === 1 ? " file)" : " files)"); }
  // What QA ran on the branch by itself: the tests and the app check.
  // The changed files of a run, one line each, with who changed them.
  function filesHtml(c) {
    return c.files.length ? c.files.map(function (f) {
      var word = f.status === "added" ? "new" : f.status === "deleted" ? "deleted" : "changed";
      var who = c.by && c.by[f.path] ? c.by[f.path] : null;
      return "<li><code>" + esc(f.path) + "</code> " + word + ' <span class="ln-add">+' + f.added + '</span> <span class="ln-del">-' + f.removed + "</span>" +
        (who ? ' <span class="by">by ' + esc(who.join(" and ")) + "</span>" : "") + "</li>";
    }).join("") : "<li>No files changed.</li>";
  }
  // A page's pictures: as it is now, and in a preview also as it was, one width beside the other.
  function shotsHtml(p, i, run) {
    function one(x, was) {
      var src = "/api/projects/" + current + "/picture?run=" + encodeURIComponent(run) + "&page=" + (i + 1) + "&width=" + x.width + (was ? "&when=before" : ""), phone = x.width < 600;
      return '<button type="button" aria-expanded="false" title="Show it bigger or smaller" class="' + (phone ? "phone" : "desk") + '" data-shot><img src="' + esc(src) + '" alt="' + esc(p.page + (phone ? " on a phone" : " on a desktop") + (was ? ", before" : p.before ? ", after" : "")) + '"></button>';
    }
    if (!p.pictures.length) return "";
    if (!(p.before || []).length) return '<div class="shots">' + p.pictures.map(function (x) { return one(x, false); }).join("") + "</div>";
    return '<div class="versions">' + [["Before", p.before, true], ["After", p.pictures, false]].map(function (v) {
      return "<figure><figcaption>" + v[0] + '</figcaption><div class="shots">' + v[1].map(function (x) { return one(x, v[2]); }).join("") + "</div></figure>";
    }).join("") + "</div>";
  }
  // The pages a ticket changed, as the app saw them: a phone and a desktop picture of each, and what is still wrong.
  function pagesHtml(pg, run) {
    if (!pg) return "";
    var out = pg.note ? '<p class="qa ' + (pg.failed ? "bad" : "") + '">' + esc(plain(pg.note)) + "</p>" + (pg.output ? "<details><summary>What the app printed</summary><div class=\"diff\">" + esc(pg.output) + "</div></details>" : "") : "";
    if (!(pg.pages || []).length) return out;
    if (pg.preview) out += '<p class="qa">Preview with made-up data. Your backend and database weren\'t used.</p>' + (pg.output ? "<details><summary>What the build printed</summary><div class=\"diff\">" + esc(pg.output) + "</div></details>" : "");
    return out + '<ul class="pages">' + pg.pages.map(function (p, i) {
      var said = p.login ? '<span class="muted">' + esc(p.why ? "the test account couldn\'t get in: " + p.why : "needs a login, so look at it yourself") + "</span>" : p.problem ? '<span class="bad">' + esc(p.problem) + "</span>" : p.sideways ? '<span class="bad">scrolls sideways on a phone, ' + p.sideways + " pixels too wide</span>" : "";
      var errs = (p.errors || []).length;
      return "<li><code>" + esc(p.page) + "</code> " + said + (p.onlyYou ? ' <span class="muted">behind your login, shown to you only</span>' : "") + (p.same ? ' <span class="muted">looks the same as before</span>' : "") + shotsHtml(p, i, run) + (errs ? "<details><summary>" + errs + (errs === 1 ? " error" : " errors") + ' in the page</summary><div class="diff">' + esc(p.errors.join("\n")) + "</div></details>" : "") + "</li>";
    }).join("") + "</ul>";
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-shot]");
    if (b) b.setAttribute("aria-expanded", String(b.getAttribute("aria-expanded") !== "true"));
  });
  function qaHtml(qa, run) {
    if (!qa) return "";
    var out = "";
    if (qa.tests) {
      var t = qa.tests;
      // Tests in the project's folders get a line for each folder.
      out += (t.suites || [t]).map(function (x) {
        var word = x.missing ? "couldn't run" : x.timedOut ? "took too long" : x.passed ? "passed" : "failed";
        return '<p class="qa ' + (x.passed ? "ok" : "bad") + '">Tests ' + (x.dir ? "in <code>" + esc(x.dir) + "</code> " : "") + word + ": <code>" + esc(x.command) + "</code>" + (x.missing ? "" : " (" + Math.round(x.ms / 1000) + "s)") + "</p>";
      }).join("");
      if (!t.passed && t.output) out += "<details><summary>What the tests printed</summary><div class=\"diff\">" + esc(t.output.slice(-6000)) + "</div></details>";
    } else if (qa.noTests) {
      out += '<p class="qa">No tests ran: no test command was set or found. <button type="button" data-setting="testcmd">Set one</button></p>';
    }
    if (qa.page) out += '<p class="qa ' + (qa.page.ok ? "ok" : "bad") + '">App check: ' + esc(plain(qa.page.note)) + "</p>";
    return out + pagesHtml(qa.pages, run) + browserHtml(qa.browser, run);
  }
  // What QA found using the ticket's app in the browser, point by point.
  var WENT = { works: "Works", broken: "Broken", unsure: "Unsure", "no page": "Not on a page", "not reached": "Not reached" };
  function browserHtml(b, run) {
    if (!b) return "";
    if (!b.points.length) return '<p class="qa">' + esc(plain(b.note)) + "</p>";
    var why = [b.note, b.cut ? "It stopped at its limit before every point was done." : "", b.mode === "look" ? "QA only looked: this project isn't confirmed as test data." : "",
      b.held && b.held.length ? "Not sent, because QA only looks here: " + b.held.join(", ") + "." : ""].filter(Boolean).join(" ");
    if (b.mode !== "look" && b.held && b.held.length) why = why.replace("because QA only looks here", "because it goes to another site");
    return '<p class="testhead"><b>Tested in the browser</b> <span class="muted">by ' + esc(b.by) + ", " + tokWord(b.tokens) + " new tokens</span></p>" + (why ? '<p class="qa">' + esc(plain(why)) + "</p>" : "") +
      '<ul class="tested">' + b.points.map(function (p, i) {
        var src = "/api/projects/" + current + "/testpicture?run=" + encodeURIComponent(run) + "&point=" + (i + 1) + "&at=" + encodeURIComponent(b.at);
        return '<li><span class="went ' + esc(p.went) + '">' + esc(WENT[p.went] || p.went) + "</span><div>" + esc(p.text) + (p.saw ? '<p class="saw">' + esc(p.saw) + "</p>" : "") + (p.went === "broken" && p.steps ? '<p class="saw">Steps: ' + esc(p.steps) + "</p>" : "") +
          (p.picture ? '<div class="shots"><button type="button" aria-expanded="false" title="Show it bigger or smaller" class="desk" data-shot><img src="' + esc(src) + '" alt="' + esc("What was broken: " + p.text) + '"></button></div>' : "") + "</div></li>";
      }).join("") + "</ul>";
  }
  function brokenIn(c) { return ((c && c.qa && c.qa.browser && c.qa.browser.points) || []).filter(function (p) { return p.went === "broken"; }).length; }
  // Send a press on the review card. By the time it ends, another card or project may be on screen: only its own
  // card is closed or shows the error. Anywhere else the chat's line says it, with what it is about.
  // done(r, about, here) gets the words to put first, and whether its project is still the one on screen.
  function reviewPost(b, act, body, failed, done) {
    var id = current, key = shownReview, office = cardOffice, p = proj(), name = p ? p.name : "";
    function about() { var w = [id === current ? "" : name, office].filter(Boolean).join(", "); return w ? w + ": " : ""; }
    b.disabled = true;
    api("POST", "/api/projects/" + id + act, body).then(function (r) {
      var here = id === current, own = shownReview === key;
      if (own) { shownReview = ""; $("review").hidden = true; }
      return done(r, own && here ? "" : about(), here);
    }, function (err) {
      b.disabled = false;
      if (err.code === "clash" && id === current && shownReview === key) showClash("", body.run);
      // Turned down: look again at what would go out, with nothing ticked.
      if (act === "/finish" && id === current && shownReview === key) lookAtSends(body.run);
      if (id === current && shownReview === key) say("reviewmsg", err.message);
      else say("chatmsg", about() + failed + ": " + err.message);
    }).catch(function (err) { say("chatmsg", err.message); });
  }
  $("review").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-run]"); if (!b || b.hasAttribute("data-try")) return;
    var run = b.getAttribute("data-run");
    if (b.id === "planok" || b.id === "planchange") {
      var fix = $("planfix").value.trim(), noHistory = (proj() || {}).noHistory;
      if (b.id === "planchange" && !fix) { say("reviewmsg", "Type what should change in the plan first."); $("planfix").focus(); return; }
      reviewPost(b, "/approve", { run: run, feedback: b.id === "planchange" ? fix : null }, "Couldn't send your answer to the plan", function (r, about, here) {
        delete drafts["plan:" + run];
        var id = current;
        sayUnderWay(about + (b.id === "planok" ? (noHistory ? "Approved. The team is changing your files now." : "Approved. The team is making the changes in their own copy.") : "Sent back. The planner is redoing the plan with your changes."));
        return loadProjects().then(function () { if (r.conversation && here && id === current) loadChat(r.conversation); });
      });
      return;
    }
    if (b.id === "keepchanges") {
      // The second half of a double click may land on a card that was only just drawn.
      if (e.detail > 1) return;
      var anyway = keepAnyway(reviewWarnings);
      if (anyway === false) return;
      var ship = ships["run:" + run];
      say("reviewmsg", sendsWord(ship), true);
      reviewPost(b, "/finish", sendsBody(ship, { run: run, anyway: anyway === true }), "Couldn't keep the changes", function (r, about, here) {
        say("chatmsg", about + plain(r.note), r.status !== "failed");
        if (here) { refreshRuns(); loadTry(); }
        loadProjects();
      });
      return;
    }
    if (b.id === "catchup") {
      b.disabled = true;
      say("reviewmsg", "Bringing the changes up to date. If both sides changed the same lines, the member who built them is sorting it out, which can take a few minutes…", true);
      api("POST", "/api/projects/" + current + "/catchup", { run: run }).then(function (r) {
        say("chatmsg", "Brought the changes up to date with " + r.target + (r.conflicts ? "; " + r.by + " sorted out " + r.conflicts + (r.conflicts === 1 ? " clash" : " clashes") : "") + ". Look them over and keep them when you're ready.", true);
        shownReview = ""; refreshRuns();
      }, function (err) { b.disabled = false; say("reviewmsg", err.message); });
      return;
    }
    if (b.id === "dropchanges") {
      if (!confirm("Throw these changes away? Your own files stay as they are.")) return;
      reviewPost(b, "/discard", { run: run }, "Couldn't throw the changes away", function (r, about, here) {
        say("chatmsg", about + "Thrown away. Your files are as they were.", true);
        if (here) { refreshRuns(); loadTry(); }
        loadProjects();
      });
    }
  });

  // ---- pushing to GitHub: only ever on your press, showing exactly what goes where ----
  // What the card shows: its project and what would go. The press posts to that project.
  var pushShown = null;
  function openPush() {
    var box = $("pushcard"), id = current;
    setChat(true);
    box.hidden = false;
    box.innerHTML = "<h3>Push to GitHub</h3><p class=\"help\">Checking what would be pushed…</p>";
    api("GET", "/api/projects/" + id + "/push").then(function (st) {
      if (id !== current) return;
      pushShown = { id: id, name: (proj() || {}).name, st: st };
      var where = st.remote ? esc(st.remote.name) + " (" + esc(st.remote.url) + ")" : "";
      if (st.blocked) {
        box.innerHTML = "<h3>Push to GitHub</h3><p class=\"help\">" + esc(st.blocked) + "</p>" +
          (where ? '<p class="help">Remote: ' + where + "</p>" : "") +
          '<div class="row"><button id="pushcancel" type="button">Close</button></div>';
        return;
      }
      var n = st.ahead, word = n === 1 ? "commit" : "commits";
      box.innerHTML = "<h3>Push " + n + " " + word + " to GitHub?</h3>" +
        '<p class="help">From your branch <code>' + esc(st.branch) + "</code> to <code>" + esc(st.upstream) + "</code> on " + where + ". It goes out under your own git name. Nothing is forced.</p>" +
        '<ul class="files">' + st.commits.map(function (c) { return "<li><code>" + esc(c.sha.slice(0, 7)) + "</code> " + esc(c.subject) + "</li>"; }).join("") +
        (n > st.commits.length ? "<li>and " + (n - st.commits.length) + " more</li>" : "") + "</ul>" +
        '<div class="row"><button id="pushgo" class="primary" type="button">Push ' + n + " " + word + " to " + esc(st.upstream) + "</button>" +
        '<button id="pushcancel" type="button">Not now</button></div><div id="pushmsg" class="msg"></div>';
    }).catch(function (err) {
      if (id !== current) return;
      box.innerHTML = "<h3>Push to GitHub</h3><p class=\"help\">" + esc(err.message) + '</p><div class="row"><button id="pushcancel" type="button">Close</button></div>';
    });
  }
  $("pushopen").addEventListener("click", function () { if (current) openPush(); });
  $("pushcard").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    if (b.id === "pushcancel") { $("pushcard").hidden = true; pushShown = null; return; }
    if (b.id === "pushgo" && pushShown) {
      b.disabled = true;
      say("pushmsg", "Pushing…", true);
      var c = pushShown, st = c.st;
      api("POST", "/api/projects/" + c.id + "/push", { remote: st.remote.name, branch: st.branch, head: st.head }).then(function (r) {
        if (pushShown === c) { $("pushcard").hidden = true; pushShown = null; }
        pushSeen = ""; lookPush();
        say("chatmsg", elsewhere(c.id, c.name) + "Pushed " + r.pushed + (r.pushed === 1 ? " commit" : " commits") + " to " + r.to + ".", true);
      }).catch(function (err) {
        if (pushShown !== c) return say("chatmsg", elsewhere(c.id, c.name) + "Couldn't push: " + err.message);
        b.disabled = false; say("pushmsg", err.message);
      });
    }
  });

  // ---- deploying: only ever on your press, showing exactly what runs where ----
  // What the card shows: its project and what would run. The press posts to that project.
  var deployShown = null;
  function openDeploy() {
    var box = $("deploycard"), id = current;
    setChat(true);
    box.hidden = false;
    box.innerHTML = "<h3>Deploy</h3><p class=\"help\">Checking what would run…</p>";
    api("GET", "/api/projects/" + id + "/deploy").then(function (d) {
      if (id !== current) return;
      deployShown = { id: id, name: (proj() || {}).name, d: d };
      if (!d.command) {
        box.innerHTML = "<h3>Deploy</h3><p class=\"help\">No deploy command yet.</p>" +
          '<div class="row"><button type="button" class="primary" data-setting="deploycmd">Add a deploy command</button><button id="deploycancel" type="button">Close</button></div>';
        return;
      }
      var warn = "";
      if (d.uncommitted) warn += "<li>" + d.uncommitted + " file" + (d.uncommitted === 1 ? " isn't" : "s aren't") + " committed yet; they go out too.</li>";
      if (d.notKept.length) warn += "<li>Not in this deploy, because you haven't kept them yet: " + d.notKept.map(esc).join(", ") + ".</li>";
      box.innerHTML = "<h3>Run your deploy?</h3>" +
        '<p class="help">Runs <code>' + esc(d.command) + "</code> in your project folder, on <code>" + esc(d.branch || "a detached commit") + "</code> at <code>" + esc(d.head ? d.head.slice(0, 7) : "no commit") + "</code>.</p>" +
        (warn ? '<ul class="files">' + warn + "</ul>" : "") +
        (d.last ? '<p class="help">Last deploy: ' + (d.last.ok ? "worked" : "failed") + ", " + esc(new Date(d.last.at).toLocaleString()) + ".</p>" : "") +
        '<div class="row"><button id="deploygo" class="primary" type="button">Deploy</button><button id="deploycancel" type="button">Not now</button></div><div id="deploymsg" class="msg"></div>';
    }).catch(function (err) {
      if (id !== current) return;
      box.innerHTML = "<h3>Deploy</h3><p class=\"help\">" + esc(err.message) + '</p><div class="row"><button id="deploycancel" type="button">Close</button></div>';
    });
  }
  $("deployopen").addEventListener("click", function () { if (current) openDeploy(); });
  $("deploycard").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    if (b.id === "deploycancel") { $("deploycard").hidden = true; deployShown = null; return; }
    if (b.id === "deploygo" && deployShown) {
      b.disabled = true;
      say("deploymsg", "Deploying… this can take a few minutes.", true);
      var c = deployShown;
      api("POST", "/api/projects/" + c.id + "/deploy", { command: c.d.command, head: c.d.head }).then(function (r) {
        if (deployShown !== c) return say("chatmsg", elsewhere(c.id, c.name) + plain(r.summary), r.ok);
        deployShown = null;
        $("deploycard").innerHTML = "<h3>" + (r.ok ? "Deployed" : "The deploy didn't work") + '</h3><p class="qa ' + (r.ok ? "ok" : "bad") + '">' + esc(plain(r.summary)) + "</p>" +
          (r.output ? "<details" + (r.ok ? "" : " open") + "><summary>What it printed</summary><div class=\"diff\">" + esc(r.output) + "</div></details>" : "") +
          '<div class="row"><button id="deploycancel" type="button">Close</button></div>';
      }).catch(function (err) {
        if (deployShown !== c) return say("chatmsg", elsewhere(c.id, c.name) + "Couldn't deploy: " + err.message);
        b.disabled = false; say("deploymsg", err.message);
      });
    }
  });

  // ---- where the shared memory lives, and pointing it at your own Obsidian vault ----
  var vaultLoading = false, askingPlan = false;
  // A project that starts small changes without a plan doesn't list that step, except while a bigger one waits for it.
  // Which step you are at: what the cards wait for, or the ticket this conversation is about.
  var stepsAt = 0;
  function paintSteps() {
    var t = (chatTickets() && tkData && tkData.project === current && conv.turns.map(function (x) { return x.ticket && tkById(x.ticket); }).filter(Boolean).pop()) || {};
    var plan = t.status === "needs-go-ahead" && !t.brake;
    var at = stepsAt || (plan ? 1 : t.status === "needs-approval" ? 2 : $("pushcard").hidden ? 0 : 3);
    ["fl-1", "fl-2", "fl-3", "fl-4"].forEach(function (k, i) { $(k).classList.toggle("on", i === at); });
    if (settings && settings.recipe) paintPlanStep(plan);
  }
  function paintPlanStep(asks) {
    var off = settings.recipe.approvePlan !== true;
    $("fl-2").hidden = off && !askingPlan && !asks;
  }
  function paintVault() {
    if (!current) return;
    if (!settings) {
      if (vaultLoading) return;
      vaultLoading = true;
      var cur = current;
      api("GET", "/api/projects/" + cur + "/settings").then(function (s) { vaultLoading = false; if (cur !== current) return; if (!settings) settings = s; paintVault(); })
        .catch(function () { vaultLoading = false; });
      return;
    }
    paintSteps();
    var b = settings.brain; if (!b) return;
    $("vaultpick").textContent = settings.recipe.brain.vault ? "Change vault" : "Use my Obsidian vault";
    $("vaultopen").href = "obsidian://open?path=" + encodeURIComponent(b.vault);
    $("vaultopen").title = b.obsidian ? "Opens this vault in Obsidian" : "If Obsidian doesn't know this folder yet, choose Open folder as vault in Obsidian and pick it once.";
  }
  function chooseVault() {
    if (desktop && window.aic.pickFolder) window.aic.pickFolder().then(function (path) { if (path) setVault(path); });
    else openFinder("vault");
  }
  function setVault(path) {
    var where = view === "settings" ? "settingsmsg" : "vaultmsg";
    var go = settings ? Promise.resolve(settings) : api("GET", "/api/projects/" + current + "/settings");
    go.then(function (s) {
      settings = s;
      var r = clone(s.recipe); moveBrain(r, path);
      return save(r, where, function () { delete unsaved.vault; }).then(function () {
        if (!settings || settings.recipe.brain.vault !== path) return;
        $("vault").value = path; paintVault();
        if (where === "vaultmsg") say(where, "The memory now lives in " + path + ".", true);
        if (view === "memory") return loadMemory();
      });
    }).catch(function (e) { say(where, e.message); });
  }
  $("vaultpick").addEventListener("click", chooseVault);
  $("vaultchoose").addEventListener("click", chooseVault);

  // ---- tickets ----
  // tkOpen: the ticket open over the board. tkAll: every finished ticket shows. tkDrag: the card being dragged.
  var tkOpen = null, tkSeen = "", tkData = null, tkAll = false, tkDrag = null, tkNew = null;
  var TK_TONE = { "needs-install": "st-ask", "needs-info": "st-ask", "needs-approval": "st-ask", "needs-go-ahead": "st-ask", shipped: "st-ok", deployed: "st-ok", "on-github": "st-ask", failed: "st-bad", closed: "st-off", "new": "", planning: "st-go", planned: "st-go", "in-progress": "st-go", "in-qa": "st-go", "pm-review": "st-go" };
  function loadTickets() {
    if (!current) return;
    var id = current;
    return api("GET", "/api/projects/" + id + "/tickets").then(function (d) {
      if (id !== current) return;
      tkData = d; tkData.project = id; lookLive();
      paintAway(d.away);
      $("haikulost").hidden = !d.haikuLost || tkView !== "board"; $("haikulosttext").textContent = "2 of the last 5 that Haiku built went badly.";
      $("tkauto").innerHTML = d.autoShip && d.away && d.away.on
        ? "Finished tickets wait for you while you're away, also the ones that usually ship without asking."
        : d.autoShip
        ? "Tickets that QA and the project manager approve are kept, pushed and deployed without asking you. <b>Critical</b> ones and ones from the chat still wait for you. <button type=\"button\" class=\"link\" data-setting=\"autoship\">Change this</button>"
        : "Finished tickets wait for your OK before anything is kept, pushed or deployed. <button type=\"button\" class=\"link\" data-setting=\"autoship\">Change this</button>";
      var nu = tkNew && tkById(tkNew);
      if (nu && (nu.column === "you" || nu.column === "done")) { tkNew = null; say("tkdone", ""); }
      // The board holds still under a card that's being dragged; the next look draws it.
      if (tkDrag) return;
      var sig = JSON.stringify([d.tickets, d.line]) + tkOpen;
      if (sig === tkSeen) return;
      tkSeen = sig;
      paintTickets();
    }).catch(function (e) { if (id === current) $(tkOffice ? "shipbox" : "tkboard").innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
  }
  // The switch for working while you're away. What it stops at is kept on this computer.
  function awayKept() { try { return JSON.parse(localStorage.getItem("aic.away")) || {}; } catch (e) { return {}; } }
  function paintAway(a) {
    if (!a) return;
    var set = a.on ? a : awayKept(), typing = document.activeElement;
    $("awayon").checked = a.on; $("away").classList.toggle("on", a.on);
    if (typing !== $("awayat")) $("awayat").value = set.at || a.at;
    if (typing !== $("awaytk")) $("awaytk").value = set.tickets || a.tickets;
    $("awaygo").hidden = !a.stopped;
    if (a.stopped) say("awaymsg", "It stopped. You pressed Stop, so no ticket starts by itself.");
    else if (a.ended) say("awaymsg", "It stopped. " + a.ended + " Switch it on again to go on.");
    else if ($("awaymsg").textContent.indexOf("It stopped.") === 0) say("awaymsg", "");
  }
  function sendAway() {
    var id = current, on = $("awayon").checked;
    if (on) askToNotify();
    api("POST", "/api/projects/" + id + "/away", { on: on, at: $("awayat").value, tickets: $("awaytk").value }).then(function (a) {
      if (id !== current) return;
      say("awaymsg", ""); paintAway(a); tkSeen = ""; return loadTickets();
    }).catch(function (e) { if (id === current) { if (tkData) paintAway(tkData.away); say("awaymsg", e.message); } });
  }
  $("awayon").addEventListener("change", sendAway);
  // The line goes on with the switch off, so it waits for you after each ticket.
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-linego]"); if (!b) return;
    var id = current, at = b.id === "awaygo" ? "awaymsg" : "chatmsg"; b.disabled = true;
    api("POST", "/api/projects/" + id + "/away", { on: false }).then(function () {
      if (id !== current) return;
      say("chatmsg", ""); tkSeen = "";
      return Promise.all([loadTickets(), loadProjects()]);
    }).catch(function (err) { if (id === current) say(at, err.message); }).then(function () { b.disabled = false; });
  });
  ["awayat", "awaytk"].forEach(function (k) {
    $(k).addEventListener("change", function () {
      keep("aic.away", JSON.stringify({ at: $("awayat").value, tickets: $("awaytk").value }));
      if ($("awayon").checked) sendAway();
    });
  });
  function tkWaits(t) { return t.status === "needs-install" || t.status === "needs-info" || t.status === "needs-go-ahead" || (t.status === "needs-approval" && !t.shipsItself); }
  function tokWord(n) { return n >= 1000000 ? (Math.round(n / 100000) / 10) + "m" : n >= 1000 ? Math.round(n / 1000) + "k" : String(n || 0); }
  // PM mode: the ticket's size, the PM's estimate, and its running token total against its limit.
  function tkPmLine(t) {
    var p = t.pm; if (!p) return "";
    var bits = [];
    if (p.size) bits.push(p.size.charAt(0).toUpperCase() + p.size.slice(1) + (p.sizeBy === "you" ? " (your pick)" : ""));
    if (p.estimate != null) bits.push("estimate about " + tokWord(p.estimate));
    bits.push(tokWord(p.tokens) + (p.limit ? " of " + tokWord(p.limit) : "") + " tokens");
    return '<div class="tknote tkpm">' + esc(bits.join(" · ")) + "</div>";
  }
  // While it works: how much of the 5-hour limit it used, as Claude Code last said.
  function tkLimit(t) {
    if (!t.limit) return "";
    return '<div class="tknote tklimit" title="Your other Claude use in that time counts too. Codex and other AIs are not in this number.">' +
      (t.limit.of == null ? t.limit.used + "% of your 5-hour limit used" : t.limit.used + "% of its " + t.limit.of + "% used") + "</div>";
  }
  // While it works: what the agent does right now, asked for on its own so the card around it isn't drawn again.
  var liveNow = {}, liveOpen = {}, liveTimer = null, liveAsks = false;
  function tkWorks(t) { return t.column === "building" || t.column === "qa"; }
  function tkLive(t) {
    var id = esc(t.id);
    return !tkWorks(t) ? "" : '<div class="live" data-live="' + id + '" hidden><button type="button" data-livefold="' + id + '" aria-expanded="false" title="Its last 10 steps"><span class="livenow"></span><span class="livemore"></span></button><ol hidden></ol></div>';
  }
  function liveSteps(v) { return v.steps.map(function (x) { return "<li><time>" + esc(clock(x.at)) + "</time><span>" + esc(x.text) + "</span></li>"; }).join(""); }
  function clock(iso) { try { return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }); } catch (e) { return ""; } }
  function paintLive() {
    document.querySelectorAll("[data-live]").forEach(function (el) {
      var id = el.getAttribute("data-live"), v = liveNow[id], now = el.querySelector(".livenow"), b = el.querySelector("button"), list = el.querySelector("ol");
      el.hidden = !v; if (!v) return;
      if (now.textContent !== v.now) now.textContent = v.now;
      if (!b) return;
      var open = !!liveOpen[id] && v.steps.length > 0, steps = open ? liveSteps(v) : "";
      b.setAttribute("aria-expanded", open ? "true" : "false"); b.disabled = !v.steps.length;
      el.querySelector(".livemore").textContent = !v.steps.length ? "" : open ? "Hide steps" : "Last steps";
      list.hidden = !open; if (list._was !== steps) { list._was = steps; list.innerHTML = steps; }
    });
  }
  // Every second and a half while a ticket you can see works; it reads no files and uses no tokens.
  function lookLive() {
    var id = current;
    if (liveAsks || !id || !tkData || tkData.project !== id || !tkData.tickets.some(tkWorks) || (view !== "tickets" && view !== "office")) return;
    liveAsks = true; clearTimeout(liveTimer);
    (document.hidden ? Promise.resolve(null) : api("GET", "/api/projects/" + id + "/live")).then(function (d) { if (d && id === current) { liveNow = d; paintLive(); } }, function () {}).then(function () {
      liveAsks = false; liveTimer = setTimeout(lookLive, 1500);
    });
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("button[data-livefold]"); if (!b) return;
    var id = b.getAttribute("data-livefold"); liveOpen[id] = !liveOpen[id]; paintLive();
  });
  // What a signed-off ticket would keep, as the chat's Keep card shows it: the files, the tests and the diff.
  // Read once per run; a fresh run (after Try again) is read again.
  var tkChg = {}, tkDiffOpen = {}, tkDrawing = {};
  function tkChangesHtml(t) {
    if (!t.run) return "";
    // Read again when the ticket moved on: what you add to it goes on in the same run.
    var e = tkChg[t.id];
    if (!e || e.run !== t.run || e.at !== t.updatedAt) {
      var pid = tkData.project, got = { run: t.run, at: t.updatedAt, c: null, err: null };
      e = tkChg[t.id] = got;
      api("GET", "/api/projects/" + pid + "/changes?run=" + encodeURIComponent(t.run))
        .then(function (c) { got.c = c; }, function (x) { got.err = x.message; })
        .then(function () { if (tkChg[t.id] === got && tkData && tkData.project === pid) paintTickets(); });
    }
    if (e.err) return '<div class="chg"><p class="tknote">' + esc(e.err) + "</p></div>";
    if (!e.c) return '<div class="chg"><ul class="files"><li>Reading what changed…</li></ul></div>';
    var c = e.c, w = c.warnings || [];
    return '<div class="chg">' +
      (w.length ? '<div class="safety"><b>Look at ' + (w.length === 1 ? "this file" : "these files") + " before you keep it:</b><ul>" +
        w.map(function (x) { return "<li><code>" + esc(x.path) + "</code> " + esc(x.why) + "</li>"; }).join("") + "</ul></div>" : "") +
      (c.clash ? '<div class="clash"><b>These changes clash with what\'s on <code>' + esc(c.target) + "</code> now.</b> Bring them up to date first. Your own files aren't touched." +
        '<div class="row" style="margin-top:6px"><button data-act="catchup" data-id="' + esc(t.id) + '">Bring them up to date</button></div></div>' :
        c.behind ? '<div class="behind"><b>' + esc(c.target) + "</b> has newer work than these changes were tested with. " + '<button data-act="catchup" data-id="' + esc(t.id) + '">Bring them up to date and test again</button></div>' : "") +
      qaHtml(c.qa, t.run) + previewButton(t, c.qa && c.qa.pages) + "</div>";
  }
  // Show preview: where the app waited for your look, or something kept it from drawing the pages.
  function previewButton(t, pg) {
    if (!pg || !pg.preview || t.status !== "needs-approval" || (pg.pages || []).length) return "";
    return '<div class="row"><button data-act="preview" data-id="' + esc(t.id) + '"' + (tkDrawing[t.id] ? " disabled" : "") + ">" + (tkDrawing[t.id] ? "Drawing the pages…" : "Show preview") + "</button></div>";
  }
  function tkDiffHtml(t) {
    var c = (tkChg[t.id] || {}).c;
    return c ? '<details class="chg" data-tkdiff="' + esc(t.id) + '"' + (tkDiffOpen[t.id] ? " open" : "") + "><summary>" + changedWord(c) + "</summary>" + changedHtml(c, t.summary || c.summary, t.kept || t.shipsItself ? null : tkNotes(t), t.id) + "</details>" : "";
  }
  // Your comments on a ticket's lines, kept on this computer until you send them. They belong to the changes as you saw them.
  var tkNote = {};
  function noteStore(id) { return "aic.notes." + tkData.project + "." + id; }
  function tkNotes(t) {
    var e = tkNote[t.id];
    if (!e || e.pid !== tkData.project) {
      e = { list: [], at: "", draft: "" };
      try { e = JSON.parse(localStorage.getItem(noteStore(t.id))) || e; } catch (x) {}
      e.pid = tkData.project; tkNote[t.id] = e;
    }
    return e;
  }
  function saveNotes(id) { var e = tkNote[id]; keep(noteStore(id), e.list.length || e.draft ? JSON.stringify(e) : null); }
  function notesBar(t) {
    var e = tkNotes(t), n = e.list.length; if (!n) return "";
    return '<div class="notesbar"><b>' + n + (n === 1 ? " comment" : " comments") + ' not sent yet.</b> The team fixes them in one go, which uses about a quarter of a normal ticket\'s tokens.' +
      '<div class="row"><button type="button" class="primary" data-act="comments" data-id="' + esc(t.id) + '">Send ' + (n === 1 ? "it" : "all " + n) + ' to the team</button></div></div>';
  }
  function notePress(e) {
    var b = e.target.closest("button[data-note], button[data-unnote], button[data-noteadd], button[data-noteno]"); if (!b) return;
    var id = b.getAttribute("data-id"), t = tkById(id), c = (tkChg[id] || {}).c; if (!t || !c) return;
    var s = tkNotes(t), i = b.getAttribute("data-note") || b.getAttribute("data-noteadd"), l = i && diffLines(c.diff, c.truncated)[+i];
    if (l) {
      var n = l.k === "del" ? l.old : l.now, key = l.file + ":" + (l.k === "del" ? "-" : "") + n;
      if (b.hasAttribute("data-note")) { if (s.at !== key) s.draft = ""; s.at = key; }
      else {
        if (!String(s.draft || "").trim()) return;
        s.list.push({ key: key, file: l.file, line: n, gone: l.k === "del", code: l.code, text: s.draft.trim() }); s.at = s.draft = "";
      }
    } else if (b.hasAttribute("data-unnote")) s.list.splice(+b.getAttribute("data-unnote"), 1);
    else s.at = s.draft = "";
    saveNotes(id);
    var box = document.querySelector(tkRoot() + " .diff.lines"), top = box ? box.scrollTop : 0;
    tkSeen = ""; paintTickets();
    box = document.querySelector(tkRoot() + " .diff.lines"); if (box) box.scrollTop = top;
    var type = document.querySelector(tkRoot() + ' textarea[data-notetext="' + id + '"]'); if (type) type.focus();
  }
  function tkLook(t, note) {
    var pid = tkData.project;
    return shipLook(t.id, t.run, pid, function () { if (tkData && tkData.project === pid) paintTickets(); }, note);
  }
  // The approval box, the same in the office and on the Tickets page.
  // What only you can check, from QA and the reviews. Your ticks are kept on this computer.
  function tkTicks(t) { try { return JSON.parse(localStorage.getItem("aic.ticks." + tkData.project + "." + t.id)) || []; } catch (e) { return []; } }
  function tkTickBox(t, c) {
    return '<label><input type="checkbox" data-tick="' + esc(t.id) + '" data-n="' + t.checklist.indexOf(c) + '"' + (tkTicks(t).indexOf(c) >= 0 ? " checked" : "") + "><span>" + esc(c) + "</span></label>";
  }
  function tkCheckHtml(t) {
    // A point of the list below has its box there.
    var inList = tkDone(t) ? t.ticks.filter(Boolean).map(function (x) { return x.note; }) : [];
    var mine = (t.checklist || []).filter(function (c) { return inList.indexOf(c) < 0; });
    if (!mine.length) return "";
    return '<div class="mine"><b>Only you can check this</b><ul class="sends">' + mine.map(function (c) { return "<li>" + tkTickBox(t, c) + "</li>"; }).join("") + "</ul></div>";
  }
  // The list that says it's done. Once the work was checked, each point shows whether it's met and whose word that is.
  function tkDone(t) { return !!t.ticks && t.ticks.length === t.acceptance.length && ["todo", "building", "qa"].indexOf(t.shipsItself ? "you" : t.column) < 0; }
  function tkPoint(t, x) {
    if (!x) return ["", "Not checked"];
    if (x.result === "failed") return ["bad", "Failed, " + x.by + " says" + (x.note ? ": " + x.note : "")];
    if (x.result === "person") return ["", "Check this yourself"];
    return x.who === "builder" ? ["", "The builder says so, nobody else checked"] : ["ok", x.who === "pm" ? "Passed, " + x.by + " says" : "Passed, checked by " + x.by];
  }
  function tkPointsHtml(t) {
    if (!t.acceptance.length) return "";
    var done = tkDone(t);
    return '<h4>Done when</h4><ol class="points">' + t.acceptance.map(function (a, i) {
      if (!done) return "<li>" + esc(a) + "</li>";
      var x = t.ticks[i], p = tkPoint(t, x), box = x && x.result === "person" && (t.checklist || []).indexOf(x.note) >= 0;
      return "<li>" + esc(a) + '<span class="' + p[0] + '">' + esc(p[1]) + "</span>" + (box ? '<div class="sends">' + tkTickBox(t, x.note) + "</div>" : "") + "</li>";
    }).join("") + "</ol>";
  }
  // Asks once more before it starts, with what it costs.
  var tkTest = {};
  function testButton(t) {
    if (!desktop || (trial && trial.run === t.run && trial.state !== "failed")) return "";
    return tkTest[t.id] ? '<button data-act="test" data-id="' + esc(t.id) + '">Start the test</button><button data-act="testno" data-id="' + esc(t.id) + '">Not now</button>' :
      '<button data-act="testask" data-id="' + esc(t.id) + '" title="QA uses this version of your app like a person and says what works">Test it</button>';
  }
  function tkApproveHtml(t) {
    var id = esc(t.id), msg = function (text, good) { return '<span class="msg ' + (good ? "good" : "bad") + '" data-msg="' + id + '">' + esc(text || "") + "</span>"; };
    if (t.kept) return '<div class="tkbox ship"><b>' + esc(tkKept(t)) + ".</b> Finishing the ticket pushes and deploys nothing." +
      '<div class="row" style="margin-top:8px"><button class="primary" data-act="approve" data-id="' + id + '">Finish the ticket</button>' + msg() + "</div></div>";
    var e = ships[t.id]; if (!e || e.run !== t.run) e = tkLook(t);
    var chg = tkChangesHtml(t), c = tkChg[t.id], st = e.st, read = !t.run || !!(c && (c.c || c.err));
    var stuck = e.stuck = e.err || (st && !(st.branch && st.head) ? st.blocked + " Fix that, then look again." : "");
    var away = '<button data-act="close" data-id="' + id + '">Throw it away</button>';
    if (tkLater[t.id] && (t.later || []).length) return laterHtml(t);
    if (tkClose[t.id]) return closeHtml(t);
    if (t.first) return '<p class="did">' + esc(headline(t.summary || (c && c.c || {}).summary, t.title)) + "</p>" + (tkDone(t) ? tkPointsHtml(t) : "") + tkCheckHtml(t) + chg + '<div class="tkbox ship"><b>Keep ' + esc(t.first) + " first.</b> This is built on it, and here you see only what this ticket added." +
      '<div class="row">' + tryButton(t.run) + away + msg() + '</div><div class="tryline" role="status">' + tryLine(t.run) + "</div></div>" + notesBar(t) + tkDiffHtml(t);
    var none = tkTest[t.id] ? '<div class="tryline">QA uses this version of your app in a window you don\'t see. About 25k to 45k new tokens on Haiku, 60k at most.</div>' : "";
    return '<p class="did">' + esc(headline(t.summary || (c && c.c || {}).summary, t.title)) + "</p>" + (tkDone(t) ? tkPointsHtml(t) : "") + tkCheckHtml(t) + chg + '<div class="tkbox ship">' + (t.shipsItself ? "<b>It ships on its own once the work in your project folder is done.</b> " : "") +
      (stuck ? '<div class="row"><button data-act="look" data-id="' + id + '">Look again</button>' + away + msg(stuck) + "</div>" :
      !st ? '<p class="tknote">Looking at what could go out...</p>' :
        (e.pull ? "" : keepsWord(st.branch, e)) + sendsHtml(e, t.id) +
        '<div class="row"><button class="primary" data-act="' + (e.pull ? "pull" : "approve") + '" data-id="' + id + '"' + (read && !e.busy && pullReady(e) ? "" : " disabled") + (e.pull ? ">Open the pull request</button>" : ">Keep</button>") + tryButton(t.run) + (tkTest[t.id] ? "" : away) + testButton(t) + (brokenIn(c && c.c) ? '<button data-act="fixbroken" data-id="' + id + '" title="Sends what QA found broken to the team, and tests only that again">Fix these</button>' : "") + (e.busy ? msg(sendsWord(e), true) : msg(e.note)) + "</div>" + none + '<div class="tryline" role="status">' + tryLine(t.run) + "</div>") + "</div>" + (t.shipsItself ? "" : notesBar(t)) + tkDiffHtml(t);
  }
  // Later parts of the goal hold this one's code, so they can't stay when it goes.
  var tkLater = {};
  function laterHtml(t) {
    var id = esc(t.id), n = t.later.length, them = t.later.join(", ").replace(/, ([^,]*)$/, " and $1");
    return '<div class="tkbox ship"><b>' + esc(them) + (n === 1 ? " is" : " are") + " built on " + id + ".</b> " + (n === 1 ? "It holds" : "They hold") + " its code, so " + (n === 1 ? "it goes" : "they go") + " with it." +
      '<div class="row"><button type="button" data-act="close" data-later="close" data-id="' + id + '">Throw the rest of the goal away too</button><button type="button" data-act="close" data-later="restart" data-id="' + id + '" title="They are built again without it, which uses tokens again">Build ' + (n === 1 ? "it" : "them") + ' again without it</button><button type="button" data-act="laterno" data-id="' + id + '">Not now</button><span class="msg" data-msg="' + id + '"></span></div></div>';
  }
  // Why a ticket goes: optional, and only you can say it. The Results view counts by it.
  var tkClose = {}, WHYS = [["bad", "Not good enough"], ["unneeded", "I don't need it any more"], ["elsewhere", "I used it another way, like a pull request"]];
  function whyHtml(id, box) {
    var picked = box.why;
    return '<fieldset class="whys"><legend>Why? You can skip this.</legend>' + WHYS.map(function (w) {
      return '<label><input type="radio" name="why-' + id + '" data-why="' + w[0] + '" data-id="' + id + '"' + (picked === w[0] ? " checked" : "") + "> " + w[1] + "</label>" + (w[0] === "bad" && picked === "bad" ? '<input data-wrong="' + id + '" maxlength="200" placeholder="What was wrong? One sentence, offered to you as a rule" aria-label="What was wrong" value="' + esc(box.said || "") + '">' : "");
    }).join("") + "</fieldset>";
  }
  document.addEventListener("change", function (e) {
    var w = e.target.getAttribute && e.target.getAttribute("data-why"), id = w && e.target.getAttribute("data-id"), box = w && (tkClose[id] || tkUndo[id]);
    if (!box) return;
    box.why = w; paintTickets();
    var again = document.querySelector(tkRoot() + ' [data-why="' + w + '"][data-id="' + id + '"]'); if (again) again.focus();
  });
  document.addEventListener("input", function (e) {
    var id = e.target.getAttribute && e.target.getAttribute("data-wrong"), box = id && (tkClose[id] || tkUndo[id]);
    if (box) box.said = e.target.value;
  });
  function closeHtml(t) {
    var id = esc(t.id), stays = t.shipsItself || (tkData.checkoutBusy && !(tkData.away && tkData.away.on)), throws = t.status === "needs-approval";
    return '<div class="tkbox ship"><b>' + (throws ? "Throw away " : "Close ") + id + "?</b> " + (stays ? "Your project folder is in use, so its changes may stay in the ticket's copy." : "Any changes it made are thrown away.") + whyHtml(id, tkClose[t.id]) +
      '<div class="row" style="margin-top:12px"><button type="button" class="primary" data-act="closego" data-id="' + id + '">' + (throws ? "Throw it away" : "Close ticket") + '</button><button type="button" data-act="closeno" data-id="' + id + '">Not now</button><span class="msg" data-msg="' + id + '"></span></div></div>';
  }
  // What a ticket asks of you now: its questions, its plan or its changes. The same on the Tickets page and in the chat.
  function tkAsksHtml(t, kept) {
    if (tkLater[t.id] && (t.later || []).length) return laterHtml(t);
    if (tkClose[t.id] && t.column !== "done") return closeHtml(t);
    var h = "", last = t.history[t.history.length - 1] || { note: "" };
    var asker = t.chat ? "The team asks:" : "The project manager asks:";
    if (t.status === "needs-install") {
      var tid = esc(t.id), tried = last.status === "needs-install" && last.note.charCodeAt(0) === 96;
      h += '<div class="tkbox"><b>' + "This project's packages aren't installed.</b> Its tests can't run without them, so no AI has started. Install runs this on your computer, with the packages' own set-up scripts:" +
        "<ul>" + (t.install || []).map(function (s) { return "<li><code>" + esc(s.command) + "</code> in <code>" + esc(s.dir || (proj() || {}).path || "") + "</code></li>"; }).join("") + "</ul>" +
        (tried ? '<div class="diff">' + esc(last.note) + "</div>" : "") +
        (t.installing ? '<p class="installing" role="status">Installing. This can take a few minutes...</p></div>' :
          '<div class="row" style="margin-top:8px"><button class="primary" data-act="install" data-id="' + tid + '">Install</button><button data-act="skipinstall" data-id="' + tid + '" title="Tests that need the packages will not run">Start without them</button><span class="msg" data-msg="' + tid + '"></span></div></div>');
    }
    if (t.status === "needs-info") {
      h += '<div class="tkbox"><b>' + asker + '</b><ul>' + t.questions.map(function (q) { return "<li>" + esc(q) + "</li>"; }).join("") + "</ul>" +
        '<textarea data-answer="' + esc(t.id) + '" placeholder="Your answer">' + esc(kept[t.id] || "") + "</textarea>" +
        '<div class="row" style="margin-top:8px"><button class="primary" data-act="answer" data-id="' + esc(t.id) + '">Send answer</button><span class="msg" data-msg="' + esc(t.id) + '"></span></div></div>';
    }
    if (t.status === "needs-go-ahead" && t.brake) {
      h += '<div class="tkbox"><b>It paused before using more of your limit.</b> ' + esc(t.brake) +
        '<textarea data-answer="' + esc(t.id) + '" placeholder="A note for the team (optional)" aria-label="Your note" style="margin-top:8px">' + esc(kept[t.id] || "") + "</textarea>" +
        '<div class="row" style="margin-top:8px"><button class="primary" data-act="go" data-id="' + esc(t.id) + '">Go on</button>' +
        '<button data-act="stophere" data-id="' + esc(t.id) + '" title="Ends the ticket. The work so far stays saved in the ticket\'s copy.">Stop here</button>' +
        '<span class="msg" data-msg="' + esc(t.id) + '"></span></div></div>';
    } else if (t.status === "needs-go-ahead") {
      var plan = t.pm && t.pm.ask && t.pm.ask.kind === "plan";
      h += '<div class="tkbox"><b>' + (t.pm && t.pm.ask ? asker : "The plan is ready.") + "</b> " + esc(t.pm && t.pm.ask ? t.pm.ask.text : "Nothing in your files has changed yet.") +
        (t.plan ? '<div class="md">' + md(t.plan) + "</div>" : "") + sketchesHtml(t) +
        '<textarea data-answer="' + esc(t.id) + '" placeholder="' + (t.plan ? "What to change in the plan, or a note to go with it" : "A note for the team (optional)") + '" aria-label="Your note">' + esc(kept[t.id] || "") + "</textarea>" +
        '<div class="row" style="margin-top:8px">' +
        (plan ? '<select data-size="' + esc(t.id) + '"><option value="">Keep it big</option><option value="normal">Make it normal</option><option value="small">Make it small</option></select>' : "") +
        '<button class="' + (t.pm && t.pm.sketches ? "" : "primary") + '" data-act="go" data-id="' + esc(t.id) + '">' + (t.pm && t.pm.sketches ? "Build without a sketch" : "Go ahead") + "</button>" +
        (t.plan ? '<button data-act="replan" data-id="' + esc(t.id) + '">Change the plan</button>' : "") +
        '<span class="msg" data-msg="' + esc(t.id) + '"></span></div></div>';
    }
    if (t.moveTo) {
      h += '<div class="tkbox">' + (t.status === "failed" ? "It stopped at a usage limit. Try again goes on once that resets." : "It goes on by itself once the limit resets.") + " Or the whole office moves to " + esc(t.moveTo) + " now, and uses that plan instead." +
        '<div class="row" style="margin-top:8px"><button data-act="move" data-id="' + esc(t.id) + '">Move the office to ' + esc(t.moveTo) + '</button><span class="msg" data-msg="' + esc(t.id) + '"></span></div></div>';
    }
    if (t.status === "needs-approval") h += tkApproveHtml(t);
    if (t.status === "on-github" && t.pr) h += onGitHubHtml(t);
    return h;
  }
  // The designs to pick from before anything is built, each at both widths.
  function sketchesHtml(t) {
    var all = t.pm && t.pm.sketches; if (!all || !t.run) return "";
    return '<ul class="pages sketches">' + all.map(function (name, i) {
      return "<li><b>" + esc(name) + '</b><div class="shots">' + [375, 1280].map(function (w) {
        return '<button type="button" aria-expanded="false" title="Show it bigger or smaller" class="' + (w < 600 ? "phone" : "desk") + '" data-shot><img src="' + esc("/api/projects/" + current + "/picture?run=" + encodeURIComponent(t.run) + "&page=" + (i + 1) + "&width=" + w + "&when=sketch") + '" alt="' + esc(name + (w < 600 ? " on a phone" : " on a desktop")) + '"></button>';
      }).join("") + '</div><button class="primary" data-act="go" data-sketch="' + (i + 1) + '" data-id="' + esc(t.id) + '">Build this one</button></li>';
    }).join("") + "</ul>";
  }
  // Work a closed or started-over ticket left on its branches.
  function tkSavedHtml(t) {
    return (t.saved || []).map(function (s) {
      return '<div class="tkbox"><b>' + (s.finished ? "Finished work" : "Unfinished work") + " from " + (s.run === t.run ? "this ticket" : "an earlier run") + " is still saved.</b> " +
        s.files + " file" + (s.files === 1 ? "" : "s") + " on <code>" + esc(s.branch) + "</code>, in the folder <code>" + esc(s.path) + "</code>." +
        (s.finished ? " Keep it or throw it away in the chat." : "") + "</div>";
    }).join("");
  }
  // A failed ticket goes on with what it has. Starting over is a press of its own, since it is paid for again.
  function tkAgainHtml(t) {
    if (t.status !== "failed") return "";
    var b = function (act, word, tip) { return '<button type="button" data-act="' + act + '" data-id="' + esc(t.id) + '" title="' + tip + '">' + word + "</button>"; };
    return t.goesOn ? b("retry", "Try again", "Goes on with the work and the plan it has") + b("startover", "Start over", "Plans and builds it again from nothing, which uses tokens again") : b("retry", "Try again", "Starts from a new plan");
  }
  // ---- Undo: a kept ticket's work comes off your branch with one new commit, after a box says what goes and what stays ----
  var tkUndo = {};
  function undoButton(t) { return t.undo && !t.undo.done && !tkUndo[t.id] ? '<button type="button" data-act="undo" data-id="' + esc(t.id) + '" title="Takes this ticket\'s changes off your branch. It asks first.">Undo</button>' : ""; }
  function undoHtml(t) {
    var e = tkUndo[t.id], id = esc(t.id); if (!e || !t.undo || t.undo.done) return "";
    var row = function (go) { return '<div class="row">' + go + '<button type="button" data-act="undono" data-id="' + id + '">' + (go ? "Not now" : "Close") + "</button></div>"; };
    var i = e.info;
    if (!i && !e.err) return '<div class="tkbox ship"><p class="tknote">Looking at what Undo would take back...</p></div>';
    if (e.err || i.blocked) return '<div class="tkbox ship"><b>It can\'t be undone right now.</b> ' + esc(e.err || i.blocked) + row("") + "</div>";
    var stays = [i.deployed ? "What you deployed. The live site stays as it is until you deploy again." : "Anything you deployed.",
      i.database.length ? "<b>Database changes.</b> This ticket has files for them: " + names(i.database.slice(0, 5)) + (i.database.length > 5 ? " and " + (i.database.length - 5) + " more" : "") + "." : "Database changes.",
      i.packages ? "Installed packages. This ticket changed the list of packages, so install them again after." : "Installed packages.", "What the team learned from it."];
    return '<div class="tkbox ship"><b>Undo ' + id + "?</b> One new commit on <b>" + esc(i.target) + "</b> takes back its changes in " + i.files.length + (i.files.length === 1 ? " file" : " files") + ". Your history stays, and the tests don't run." +
      (i.pushed ? "<p>It's on the remote already. It stays there until you press Push to GitHub.</p>" : "") +
      (i.after.length ? "<p><b>Kept after it, and may need it:</b> " + esc(i.after.slice(0, 5).join(", ")) + (i.after.length > 5 ? " and " + (i.after.length - 5) + " more" : "") + ".</p>" : "") +
      '<p class="stays">Undo can\'t take back:</p><ul>' + stays.map(function (x) { return "<li>" + x + "</li>"; }).join("") + "</ul>" + whyHtml(id, e) +
      row('<button type="button" class="primary" data-act="undogo" data-id="' + id + '"' + (e.busy ? " disabled" : "") + ">" + (e.busy ? "Undoing..." : "Undo it") + "</button>") + "</div>";
  }
  function askUndo(id) {
    var pid = tkData.project, e = tkUndo[id] = {}, again = function () { if (tkUndo[id] === e && tkData && tkData.project === pid) paintTickets(); };
    paintTickets();
    return api("GET", "/api/projects/" + pid + "/undo?ticket=" + id).then(function (i) { e.info = i; again(); }, function (err) { e.err = err.message; again(); });
  }
  function tkKept(t) { return "Its changes are already kept on " + (t.kept.target || "your branch"); }
  // Typing in an answer box survives a refresh.
  function tkTyped(root) {
    var kept = {};
    document.querySelectorAll(root + " textarea[data-answer]").forEach(function (a) { kept[a.getAttribute("data-answer")] = a.value; });
    return kept;
  }
  function paintTickets() {
    var list = tkData ? tkData.tickets : [];
    renderChat(); paintAsks();
    if (tkOffice) return paintOfficeTicket(list);
    paintBoard(list);
    var t = list.filter(function (x) { return x.id === tkOpen; })[0];
    var kept = tkTyped("#tklist");
    $("tkbox").hidden = !t;
    if (!t) { $("tklist").innerHTML = ""; paintLive(); return; }
    var last = t.history[t.history.length - 1] || { note: "" };
    var h = '<div class="tk' + (tkWaits(t) ? " wait" : "") + '" data-tk="' + esc(t.id) + '">' +
      '<div class="head"><span class="id">' + esc(t.id) + '</span><span class="ttl">' + esc(t.title) + "</span>" + tkTags(t) + tkState(t) +
      '<button id="tkclose" type="button" data-act="shut">Close</button></div>' +
      '<div class="tknote">' + esc(last.note) + "</div>" + tkLive(t) + tkPmLine(t) + tkModel(t) + tkLimit(t);
    h += '<div class="body">';
    h += tkAsksHtml(t, kept) + undoHtml(t) + tkSavedHtml(t);
    if (t.pm && t.pm.workers && Object.keys(t.pm.workers).length) {
      h += "<h4>Tokens by member</h4><ul>" + Object.keys(t.pm.workers).map(function (n) { return "<li>" + esc(n) + ": " + esc(tokWord(t.pm.workers[n])) + "</li>"; }).join("") + "</ul>";
    }
    h += "<h4>" + esc(t.type.charAt(0).toUpperCase() + t.type.slice(1)) + (t.area ? " · " + esc(t.area) : "") + '</h4><div class="desc">' + esc(t.description) + "</div>" + sentPics(t.pictures) +
      // At approval the ticked list is up beside Keep.
      (t.status === "needs-approval" && !t.kept && tkDone(t) ? "" : tkPointsHtml(t)) +
      (t.answers.length ? "<h4>Your answers</h4><ol>" + t.answers.map(function (a) { return "<li>" + esc(a) + "</li>"; }).join("") + "</ol>" : "") +
      '<h4>History</h4><ul class="hist">' + t.history.slice().reverse().map(function (e) {
        return "<li><time>" + esc(timeOf(e.at)) + "</time><span>" + esc(tkData.labels[e.status] || e.status) + "</span><span>" + esc(e.note) + "</span></li>";
      }).join("") + "</ul>" +
      '<div class="row" style="margin-top:10px">' +
      tkAgainHtml(t) + undoButton(t) +
      (t.status !== "closed" && t.status !== "shipped" && t.status !== "deployed" && t.status !== "needs-approval" ? '<button data-act="close" data-id="' + esc(t.id) + '">Close ticket</button>' : "") +
      (t.run ? '<button data-act="run" data-id="' + esc(t.id) + '">See the work in the office</button><button data-act="sent" data-id="' + esc(t.id) + '">What the AI saw</button>' : "") +
      // The boxes above have a line of their own for what went wrong.
      (t.status !== "needs-install" && t.status !== "needs-info" && t.status !== "needs-approval" && t.status !== "needs-go-ahead" && t.status !== "on-github" ? '<span class="msg" data-msg="' + esc(t.id) + '"></span>' : "") +
      "</div></div>";
    $("tklist").innerHTML = h + "</div>";
    paintLive();
  }
  // Which model builds it, while Haiku has it or once you picked one.
  function tkModel(t) {
    if (t.column === "done") return "";
    if (t.model) return '<div class="tknote tkpm">You picked ' + esc(t.model.charAt(0).toUpperCase() + t.model.slice(1)) + " for it.</div>";
    if (!t.haiku) return "";
    var h = t.haiku;
    return '<div class="tknote tkpm">Haiku builds this' + (h.check ? ", and " + esc(h.usual) + " checks it" : "") + ". " + (h.n ? h.well + " of its " + h.n + (h.n === 1 ? " small ticket" : " small tickets") + " went well." : "This is one of its first.") +
      ' <button type="button" class="link" data-act="usual" data-id="' + esc(t.id) + '" title="' + (t.status === "needs-approval" ? "From your next change on" : "It starts again from what is there") + '">Use ' + esc(h.usual) + " instead</button></div>";
  }
  function tkTags(t) {
    return (t.issue ? '<span class="tag" title="' + esc(t.issue.repo) + '">Issue #' + esc(t.issue.number) + "</span>" : "") + (t.goal ? '<span class="tag" title="' + esc(t.goal.title) + '">Part ' + t.goal.n + " of " + t.goal.of + "</span>" : "") + (t.office && officesOf().length > 1 ? '<span class="tag">' + esc((officesOf().filter(function (o) { return o.id === t.office; })[0] || { name: t.office }).name) + "</span>" : "") +
      (t.priority !== "normal" ? '<span class="pr ' + esc(t.priority) + '">' + esc(t.priority === "critical" ? "Critical" : t.priority === "high" ? "High" : "Low") + "</span>" : "");
  }
  function tkState(t) { return '<span class="st ' + (t.shipsItself ? "st-go" : TK_TONE[t.status] || "") + '">' + esc(t.undo && t.undo.done ? "Undone" : t.shipsItself ? "Waiting to ship" : tkData.labels[t.status] || t.status) + "</span>"; }
  // ---- the board: the server says which column each ticket is in, and the order of the ones to do ----
  var TK_COLS = [["todo", "To do"], ["building", "Building"], ["qa", "QA"], ["you", "Needs you"], ["done", "Done"]], TK_DONE = 10;
  function tkById(id) { return ((tkData && tkData.tickets) || []).filter(function (t) { return t.id === id; })[0]; }
  function tkWhy(t) {
    if (t.column === "done" && (t.saved || []).length) return "Its work is still saved. Open it to see where.";
    if (t.status === "needs-info" && t.questions.length) return t.questions[0];
    if (t.pm && t.pm.ask && t.status === "needs-go-ahead") return t.pm.ask.text;
    return t.held || (t.history[t.history.length - 1] || { note: "" }).note;
  }
  function tkCard(t, i, line) {
    var id = esc(t.id), up = line && line[i - 1], down = line && line[i + 1], crit = t.priority === "critical";
    // A critical ticket stays on top, so nothing moves past one.
    var move = function (by, to, word, arrow) {
      return '<button type="button" data-move="' + by + '" data-id="' + id + '" aria-label="Move ' + esc(t.title) + " " + word + '" title="Move ' + word + '"' + (to && (to.priority === "critical") === crit ? "" : " disabled") + ">" + arrow + "</button>";
    };
    return '<li class="tc' + (t.column === "you" ? " wait" : "") + '" data-card="' + id + '"' + (line ? ' draggable="true"' : "") + ">" +
      '<button class="open" type="button" data-open="' + id + '">' + esc(t.title) + "</button>" +
      '<div class="by"><span class="id">' + id + "</span>" + tkTags(t) + (line ? '<span class="mv">' + move("-1", up, "up", "&uarr;") + move("1", down, "down", "&darr;") + "</span>" : tkState(t)) + "</div>" + (tkWorks(t) ? '<div class="live" data-live="' + id + '" hidden><span class="livenow"></span></div>' : "") + tkLimit(t) +
      (t.held || t.column === "you" || (t.column === "done" && (t.saved || []).length) ? '<p class="why">' + esc(tkWhy(t)) + "</p>" : "") + (t.column === "done" && undoButton(t) ? '<button type="button" class="undo" data-undo="' + id + '" aria-label="Undo ' + id + '">Undo</button>' : "") + "</li>";
  }
  // Every word you typed has to be in it, in any order.
  function finds(text, q) { text = text.toLowerCase(); return q.toLowerCase().split(/\s+/).every(function (w) { return text.indexOf(w) >= 0; }); }
  function tkText(t) { return [t.id, t.id.replace("-", ""), t.title, t.description, t.area, t.summary].concat(t.acceptance, t.questions, t.answers).filter(Boolean).join("\n"); }
  $("tkfind").addEventListener("input", function () { if (tkData) paintBoard(tkData.tickets); });
  function paintBoard(list) {
    var q = $("tkfind").value.trim();
    if (q) list = list.filter(function (t) { return finds(tkText(t), q); });
    if (q && !list.length) { $("tkboard").innerHTML = '<div class="empty">No ticket has "' + esc(q) + '" in it.</div>'; return; }
    if (!list.length) { $("tkboard").innerHTML = '<div class="empty">No tickets yet. Press + Ticket to add one.</div>'; return; }
    var at = document.activeElement, on = at && at.getAttribute && $("tkboard").contains(at) ? [at.getAttribute("data-open"), at.getAttribute("data-move"), at.getAttribute("data-id")] : null;
    var newest = list.slice().sort(function (a, b) { return String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")); });
    $("tkboard").innerHTML = TK_COLS.map(function (c) {
      var all = c[0] === "todo" ? tkData.line.map(tkById).filter(function (t) { return t && list.indexOf(t) >= 0; }) : newest.filter(function (t) { return t.column === c[0]; });
      var some = c[0] === "done" && !tkAll && !q ? all.filter(function (t) { return t.status !== "closed" || (t.saved || []).length || (t.undo && t.undo.done); }).slice(0, TK_DONE) : all, more = all.length - some.length;
      return '<section class="tkcol" data-col="' + c[0] + '" aria-label="' + c[1] + '"><h3>' + c[1] + "<span>" + all.length + "</span></h3>" +
        (c[0] === "todo" && all.length > 1 && !q ? '<p class="hint">The top one runs next. Drag to change the order.</p>' : "") +
        "<ul>" + some.map(function (t, i) { return tkCard(t, i, c[0] === "todo" && !q ? all : null); }).join("") + "</ul>" +
        (more ? '<button type="button" data-all="1">Show ' + more + " older or closed</button>" : c[0] === "done" && tkAll && !q ? '<button type="button" data-all="">Show fewer</button>' : "") + "</section>";
    }).join("");
    if (!on) return;
    var find = function (q) { return document.querySelector("#tkboard " + q); };
    var back = on[0] ? find('[data-open="' + on[0] + '"]') : on[1] ? find('[data-move="' + on[1] + '"][data-id="' + on[2] + '"]:enabled') || find('[data-open="' + on[2] + '"]') : null;
    if (back) back.focus();
  }
  // Put a ticket to do before another one, or last.
  function tkPlace(id, before) {
    var pid = tkData.project, ids = tkData.line.filter(function (x) { return x !== id; }), i = ids.indexOf(before);
    ids.splice(i < 0 ? ids.length : i, 0, id);
    if (ids.join() === tkData.line.join()) return;
    say("tkdone", "");
    api("POST", "/api/projects/" + pid + "/tickets/order", { ids: ids }).then(loadTickets, function (e) { if (pid === current) say("tkdone", e.message); });
  }
  // ---- Results: how your finished tickets went. It opens on the board, and reads the numbers again each time you look. ----
  var tkView = "board", resOffer = false;
  function showView(v) {
    tkView = v;
    ["board", "results", "practice"].forEach(function (k) { $("tkv-" + k).setAttribute("aria-pressed", String(k === v)); });
    $("results").hidden = $("resbar").hidden = v !== "results"; $("practice").hidden = v !== "practice";
    $("tkbar").hidden = $("away").hidden = $("tkboard").hidden = v !== "board"; if (v !== "board") $("haikulost").hidden = true;
    loadResults(); loadPractice();
  }
  function showResults(on) { showView(on ? "results" : "board"); }
  function loadResults() {
    var id = current; if (!id || tkView !== "results") return;
    return api("GET", "/api/projects/" + id + "/results?all=" + $("resall").value + "&days=" + $("resdays").value).then(function (r) {
      if (id === current) { say("resmsg", ""); if (resOffer && r.haiku && r.haiku.stage === "quiet") r.haiku.stage = "offer"; $("resbody").innerHTML = resultsHtml(r); }
    }).catch(function (e) { if (id === current) say("resmsg", e.message); });
  }
  var ENDS = [["first", "kept the first time"], ["fixed", "after one fix"], ["refixed", "after more fixes"], ["undone", "undone"], ["bad", "not good enough"]];
  function pctWord(n) { return n == null ? "" : (n > 0 && n < 1 ? "under 1" : Math.round(n)) + "%"; }
  function usedWord(l) { return [pctWord(l.percent), l.tokens == null ? "" : tokWord(l.tokens) + " tokens"].filter(Boolean).join(" · ") || "Not saved"; }
  function resultsHtml(r) {
    var num = function (big, small) { return "<div><b>" + big + "</b><span>" + small + "</span></div>"; };
    var few = r.counted < 5;
    var h = '<div class="card">' + (r.counted ? '<div class="resnums">' + num(r.well + " of " + r.counted + " went well", "Kept, with one fix at most") +
      (r.percent == null ? "" : num(pctWord(r.percent), "of your 5-hour limit, middle ticket")) + (r.tokens == null ? "" : num(tokWord(r.tokens), "tokens by price, middle ticket")) + "</div>" +
      '<div class="resends" aria-hidden="true">' + ENDS.map(function (e) { return r.ends[e[0]] ? '<span class="e-' + e[0] + '" style="flex:' + r.ends[e[0]] + '"></span>' : ""; }).join("") + "</div>" +
      '<ul class="reskey">' + ENDS.map(function (e) { return r.ends[e[0]] ? '<li><i class="e-' + e[0] + '"></i>' + r.ends[e[0]] + " " + e[1] + "</li>" : ""; }).join("") + "</ul>" +
      (few ? '<p class="say" style="margin:12px 0 0">Too few to say much yet. From about 5 finished tickets the numbers start to help.</p>' : "")
      : "<b>No finished tickets to count yet.</b><p class=\"say\" style=\"margin:4px 0 0\">Keep one, or close one and say why, and it shows here.</p>") + "</div>";
    h += haikuHtml(r);
    if (r.change) h += '<div class="card"><h2>Your newest 10 and the 10 before</h2><table><thead><tr><th>Tickets</th><th>Went well</th><th>Middle ticket used</th></tr></thead><tbody>' +
      [["Newest 10", r.change.after], ["10 before", r.change.before]].map(function (x) { return "<tr><td>" + x[0] + "</td><td>" + x[1].well + " of 10</td><td>" + usedWord(x[1]) + "</td></tr>"; }).join("") + "</tbody></table></div>";
    if (r.models.length) h += '<div class="card"><h2>By model</h2><table><thead><tr><th>Tickets</th><th>Built by</th><th>Went well</th><th>Middle ticket used</th><th></th></tr></thead><tbody>' + r.models.map(function (m) {
      return "<tr><td>" + (m.size ? m.size.charAt(0).toUpperCase() + m.size.slice(1) : "No size") + "</td><td>" + esc(m.model) + "</td><td>" + m.well + " of " + m.n + "</td><td>" + usedWord(m) + '</td><td class="say">' + (m.n < 5 ? "Too few to compare" : "") + "</td></tr>";
    }).join("") + "</tbody></table></div>";
    var row = function (l, end) { return '<li><span class="id">' + esc(l.id) + '</span><span class="ttl">' + esc(l.title) + ($("resall").value ? ' <span class="say">' + esc(l.name) + "</span>" : "") + "</span>" + end + "</li>"; };
    var asks = function (l) { return WHYS.map(function (w) { return '<button type="button" aria-pressed="' + (l.why === w[0]) + '" data-judge="' + w[0] + '" data-id="' + esc(l.id) + '" data-project="' + esc(l.project) + '">' + w[1].split(",")[0] + "</button>"; }).join(""); };
    var list = function (all) { return '<ul class="resleft">' + all.slice(0, 20).map(function (l) { return row(l, asks(l)); }).join("") + "</ul>"; };
    if (r.ask.length) h += '<div class="card"><h2>How did these go?</h2><p class="help">You closed them. They count once you say why.</p>' + list(r.ask) + "</div>";
    if (r.said.length) h += '<details class="card"><summary>Your answers (' + r.said.length + ')</summary><p class="help" style="margin-top:8px">The ones you didn\'t need stay out of the numbers.</p>' + list(r.said) + "</details>";
    return h + '<p class="say">' + (r.auto ? "Not counted: " + r.auto + " shipped without asking you. " : "") + "This uses no AI. The % counts your other Claude use at the time too.</p>";
  }
  // Haiku's turn on small tickets: it starts and stops with your press, and says how little it knows.
  function haikuHtml(r) {
    var h = r.haiku, out = ""; if (!h) return bestHtml(r);
    var done = h.well + " of " + h.n + (h.n === 1 ? " small ticket" : " small tickets") + " went well";
    var btn = function (what, word, kind) { return '<button type="button" class="' + (kind || "") + '" data-haiku="' + what + '">' + word + "</button>"; };
    if (h.stage === "quiet") out = '<p class="say">' + btn("offer", "Try Haiku on small tickets", "link") + "</p>";
    else if (h.stage === "offer") {
      var own = h.problem && h.problem.kind === "own";
      out = '<div class="card" id="haikubox"><h2>Try Haiku on small tickets?</h2><p class="help">' +
        (h.was ? esc(h.usual) + " did " + h.was.well + " of " + h.was.n + " well" + (h.was.percent == null ? "" : ", at about " + pctWord(h.was.percent) + " of your 5-hour limit each") + ". " : "No small tickets are counted yet. ") +
        "Haiku costs far less. " + esc(h.usual) + " checks its first 5, and small tickets go back to " + esc(h.usual) + " when 2 of the last 5 went badly.</p>" +
        '<p class="help">Logins, payments, deleting data and database changes stay on ' + esc(h.usual) + ".</p>" +
        (own ? '<p class="help">' + esc(h.problem.name) + " has a model of their own on the Team page, and that wins. Try Haiku sets it back to the app's default.</p>" : h.problem ? '<p class="help">Hire a QA worker first, so someone can check the first 5.</p>' : "") +
        '<div class="row">' + (h.problem && !own ? "" : btn(own ? "tryusual" : "try", "Try Haiku", "primary")) + btn("no", "Not now") + "</div></div>";
    } else if (h.stage === "back") out = '<div class="card" id="haikubox"><h2>Haiku is off small tickets</h2><p class="help">2 of its last 5 went badly, so ' + esc(h.usual) + " builds them again. " + done + '.</p><div class="row">' + btn("try", "Try Haiku again") + "</div></div>";
    else out = '<div class="card" id="haikubox"><h2>Haiku builds small tickets</h2><p class="help">' + (h.n ? done + ". " : "None are finished yet. ") + (h.stage === "checking" ? esc(h.usual) + " checks each of its first 5." : "The extra check has stopped.") + '</p><div class="row">' + btn("stop", "Stop using Haiku") + "</div></div>";
    return out + bestHtml(r);
  }
  function bestHtml(r) {
    return r.best ? '<div class="card"><h2>Normal tickets could use a better plan</h2><p class="help">' + esc(r.best.usual) + " did " + r.best.well + " of the last " + r.best.n + ' normal tickets well. Best quality has a stronger model plan them first, which uses more of your limit.</p><div class="row"><button type="button" data-setting="pmbest">See Best quality</button></div></div>' : "";
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-haiku]"); if (!b) return;
    var what = b.getAttribute("data-haiku"), id = current, line = what === "seen" ? "tkdone" : "resmsg";
    if (what === "offer") { resOffer = true; return loadResults(); }
    resOffer = false; b.disabled = true;
    api("POST", "/api/projects/" + id + "/haiku", { do: what === "tryusual" ? "try" : what, usual: what === "tryusual" || undefined }).then(function () { return id === current ? Promise.all([loadResults(), loadTickets()]) : null; }, function (x) { b.disabled = false; say(line, x.message); });
  });
  $("haikusee").addEventListener("click", function () { showResults(true); });
  $("tkv-board").addEventListener("click", function () { showResults(false); loadTickets(); });
  $("tkv-results").addEventListener("click", function () { showResults(true); });
  ["resall", "resdays"].forEach(function (k) { $(k).addEventListener("change", loadResults); });
  $("resbody").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-judge]"); if (!b) return;
    b.disabled = true;
    api("POST", "/api/projects/" + b.getAttribute("data-project") + "/tickets/" + b.getAttribute("data-id") + "/why", { why: b.getAttribute("data-judge") }).then(loadResults, function (x) { b.disabled = false; say("resmsg", x.message); });
  });
  // ---- Practice: kept tickets built again to compare. It starts only with a press, and asks again while one goes on. ----
  var prac = null, pracPick = null, pracModel = "", pracTimer = null, pracBack = null;
  function loadPractice() {
    var id = current; clearTimeout(pracTimer); if (!id || tkView !== "practice") return;
    return api("GET", "/api/projects/" + id + "/practice").then(function (r) {
      if (id !== current || tkView !== "practice") return;
      var was = prac; prac = r;
      if (!pracPick || !pracPick.length && was && !was.choices.length) { pracPick = r.picked.length ? r.picked.slice() : r.choices.slice(0, 3).map(function (c) { return c.id; }); pracModel = r.usual; }
      if (!was || !r.on || JSON.stringify(was) !== JSON.stringify(r)) paintPractice();
      if (r.on) pracTimer = setTimeout(function () { if ($("view-tickets").offsetParent) loadPractice(); }, 2500);
    }).catch(function (e) { if (id === current) say("pracmsg", e.message); });
  }
  function pracWhen(r) { return new Date(r.at).toDateString() === new Date().toDateString() ? "today " + new Date(r.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : new Date(r.at).toLocaleDateString([], { month: "short", day: "numeric" }); }
  function pracName(r) { return cap(r.model) + ", " + pracWhen(r); }
  function pracMet(p) { return p.points.filter(function (x) { return x.tick === "passed"; }).length; }
  function pracCell(p) {
    if (!p) return '<span class="say">Not run</span>';
    if (p.end !== "checked") return (p.end === "stopped" ? "Stopped" : "Not finished") + ' <span class="say">' + esc(p.said || "") + "</span>";
    var look = p.points.filter(function (x) { return x.tick === "person" || !x.tick; }).length;
    return pracMet(p) + " of " + p.points.length + " · " + tokWord(p.tokens) + (look ? ' <span class="say">' + look + (look === 1 ? " point" : " points") + " the code can't show</span>" : "");
  }
  function pracHead(c, a, b) {
    var same = a.model === b.model, A = same ? "last time" : cap(a.model), B = same ? "This time" : cap(b.model), n = Math.abs(c.after - c.before), what = n + (n === 1 ? " more point" : " more points");
    if (!c.tickets) return ["Nothing to compare yet", "No ticket was finished in both."];
    var few = c.tickets < 5 ? " Luck plays a part, so trust only a clear difference." : "";
    if (c.after < c.before) return [B + " missed " + what + " than " + A, "It did worse on " + c.worse.join(", ") + "." + few];
    var used = c.tokensBefore ? Math.round(100 * c.tokensAfter / c.tokensBefore) : 0;
    return [c.after > c.before ? B + " met " + what + " than " + A : B + " met as many points as " + A, "It used " + tokWord(c.tokensAfter) + " tokens by price" + (used ? ", " + used + "% of " + (same ? "last time's" : A + "'s") : "") + "." + few];
  }
  function pracResult(r) {
    var a = r.mark, b = r.last, two = a && b && a.id !== b.id; if (!b || !b.results.length) return "";
    var head = two ? pracHead(r.compared, a, b) : ["This is the mark to compare with", "Change the model or a rule, then practise again."];
    var find = function (x, t) { return x.results.filter(function (p) { return p.ticket === t; })[0]; };
    var sum = function (x) { return b.results.reduce(function (n, p) { var q = find(x, p.ticket); return q ? [n[0] + pracMet(q), n[1] + q.points.length, n[2] + q.tokens] : n; }, [0, 0, 0]); };
    var all = function (x) { var n = sum(x); return "<td>" + (n[1] ? n[0] + " of " + n[1] + " · " + tokWord(n[2]) : "") + "</td>"; };
    return '<div class="card"><h2>' + esc(head[0]) + '</h2><p class="help">' + esc(head[1]) + ' Points met come first, then tokens by price.</p><table class="practable"><thead><tr><th>Ticket</th>' + (two ? "<th>" + esc(pracName(a)) + "</th>" : "") + "<th>" + esc(pracName(b)) + "</th><th></th></tr></thead><tbody>" +
      b.results.map(function (p) {
        var q = two && find(a, p.ticket), worse = q && q.end === "checked" && p.end === "checked" && pracMet(p) < pracMet(q);
        return "<tr><td>" + esc(p.ticket) + " " + esc(p.title) + "</td>" + (two ? "<td>" + pracCell(q) + "</td>" : "") + '<td class="' + (worse ? "worse" : "") + '">' + pracCell(p) + '</td><td><button type="button" data-both="' + esc(p.ticket) + '">' + (two ? "See both" : "See it") + "</button></td></tr>";
      }).join("") + "<tr><td>All " + b.results.length + "</td>" + (two ? all(a) : "") + all(b) + "<td></td></tr></tbody></table>" +
      (two && !r.on ? '<div class="row" style="margin-top:12px"><button type="button" data-prac="mark">Compare with this one from now on</button></div>' : "") + "</div>";
  }
  function pracCost() {
    var n = 0; prac.choices.forEach(function (c) { if (pracPick.indexOf(c.id) >= 0) n += c.estimate[pracModel] || 0; });
    // One ticket measured on Pro: 201k by price moved the 5-hour limit by 2%.
    var pct = Math.round(n / 100000);
    return pracPick.length ? "About " + tokWord(n) + " tokens by price" + (prac.percent ? ", near " + (pct < 1 ? "1% or less" : pct + "%") + " of Pro's 5-hour limit" : "") + ". This is an estimate, and each ticket stops at twice its own." : "Pick a ticket first.";
  }
  function pracForm(r) {
    if (!r.choices.length) return '<div class="card"><h2>Nothing to practise on yet</h2><p class="help" style="margin-bottom:0">Keep a ticket that Claude built, with points that say when it\'s done, and it shows here.</p></div>';
    var n = pracPick.length;
    return '<div class="card"><h2>Practise with these tickets</h2><p class="help">Pick up to ' + r.max + '. Each is built again from the code as it was before it, then Sonnet checks its points.</p><ul class="praclist">' + r.choices.map(function (c) {
      var on = pracPick.indexOf(c.id) >= 0;
      return '<li><label><input type="checkbox" data-pracpick="' + esc(c.id) + '"' + (on ? " checked" : n >= r.max ? " disabled" : "") + "><span>" + esc(c.id) + "</span><span>" + esc(c.title) + '</span><span class="say">' + c.points + (c.points === 1 ? " point" : " points") + "</span></label></li>";
    }).join("") + '</ul><div class="row"><label for="pracmodel">Built by</label><select id="pracmodel">' + ["haiku", "sonnet", "opus"].map(function (m) { return '<option value="' + m + '"' + (m === pracModel ? " selected" : "") + ">" + cap(m) + "</option>"; }).join("") + '</select><button type="button" class="primary" data-prac="start"' + (n && !r.on ? "" : " disabled") + ">Run practice</button></div>" +
      '<p id="praccost" class="help" style="margin:12px 0 0">' + esc(pracCost()) + (r.rules ? " It follows your " + r.rules.n + (r.rules.n === 1 ? " rule" : " rules") + " as they are now." : "") + "</p></div>" +
      '<p class="say">A practice runs no commands and no tests, and nothing it makes can be kept or pushed. It doesn\'t count in Results.</p>';
  }
  function paintPractice() {
    var r = prac, h = "", left = r.last && r.last.results.length < r.last.tickets.length; say("pracmsg", "");
    if (r.problem) { $("pracbody").innerHTML = '<div class="card"><p class="help" style="margin:0">' + esc(r.problem) + "</p></div>" + pracResult(r); return; }
    if (r.on) h += '<div class="card"><h2>' + (r.on.here ? "Practising " + esc(r.on.ticket || "") + ", " + r.on.n + " of " + r.on.of : "A practice is going on in another project") + '</h2><p class="help">' + (r.on.step === "check" ? "Sonnet checks the change." : "The ticket is being built in its own copy.") + "</p>" + (r.on.here ? '<div class="row"><button type="button" data-prac="stop">Stop</button></div>' : "") + "</div>";
    else if (left) h += '<div class="banner" style="margin-bottom:14px"><span>' + esc(r.last.ask || "The last practice stopped halfway.") + '</span><button type="button" data-prac="go">Go on with ' + (r.last.tickets.length - r.last.results.length) + " more</button></div>";
    else if (r.rules && r.rules.changed) h += '<div class="banner" style="margin-bottom:14px"><span>Your rules changed since the last practice.</span></div>';
    $("pracbody").innerHTML = h + pracResult(r) + pracForm(r);
  }
  $("tkv-practice").addEventListener("click", function () { showView("practice"); });
  $("pracbody").addEventListener("change", function (e) {
    var t = e.target.getAttribute("data-pracpick");
    if (t) { pracPick = pracPick.filter(function (x) { return x !== t; }); if (e.target.checked) pracPick.push(t); }
    else if (e.target.id === "pracmodel") pracModel = e.target.value;
    paintPractice();
    var back = t ? document.querySelector('[data-pracpick="' + t + '"]') : $("pracmodel"); if (back) back.focus();
  });
  $("pracbody").addEventListener("click", function (e) {
    var b = e.target.closest("button"), id = current; if (!b) return;
    var both = b.getAttribute("data-both"), what = b.getAttribute("data-prac");
    if (both) return openBoth(id, both);
    if (!what) return;
    b.disabled = true;
    api("POST", "/api/projects/" + id + "/practice", { do: what, tickets: pracPick, model: pracModel }).then(function () { if (id === current) loadPractice(); }, function (x) { b.disabled = false; if (id === current) say("pracmsg", x.message); });
  });
  var TICKS = { passed: "Met", failed: "Not met", person: "Can't tell" };
  function openBoth(id, ticket) {
    pracBack = document.activeElement; $("prachead").textContent = "The change for " + ticket; $("pracboth").innerHTML = '<div class="none">Reading...</div>'; $("pracbox").hidden = false; $("pracclose").focus();
    api("GET", "/api/projects/" + id + "/practice/" + ticket).then(function (d) {
      if ($("pracbox").hidden || $("prachead").textContent !== "The change for " + ticket) return;
      $("pracboth").innerHTML = [d.mark, d.last].filter(Boolean).map(function (x) {
        return "<div><h3>" + esc(pracName(x)) + "</h3><div>" + pracCell(x.result) + "</div><ul>" + x.result.points.map(function (p) {
          return '<li><span class="p-' + (p.tick || "person") + '">' + (TICKS[p.tick] || "No answer") + "</span><span>" + esc(p.text) + (p.note ? "<small>" + esc(p.note) + "</small>" : "") + "</span></li>";
        }).join("") + "</ul>" + (x.gone ? '<p class="say">The change was deleted after 30 days.</p>' : x.diff ? diffHtml(x, null, "") : '<p class="say">It changed no file.</p>') + "</div>";
      }).join("");
    }, function (x) { $("pracboth").innerHTML = "<div>" + esc(x.message) + "</div>"; });
  }
  function closeBoth() { $("pracbox").hidden = true; $("pracboth").innerHTML = ""; if (pracBack && pracBack.focus) pracBack.focus(); pracBack = null; }
  $("pracclose").addEventListener("click", closeBoth);
  $("pracbox").addEventListener("click", function (e) { if (e.target === $("pracbox")) closeBoth(); });

  // ---- what the AI saw: the text each step was sent, what it opened, and where its tokens went ----
  var seen = null, SENT_COST = {
    sent: ["The app's text", "#d9641f"], start: ["Claude Code's own start", "#e6a57c"], opened: ["Files and commands it opened", "#2b7a99"], again: ["Reading it all again", "#8fb8c9"], wrote: ["What it wrote and thought", "#7c8d98"],
  };
  function sentJob(s) {
    var j = s.job;
    if (j === "sizing") return "reads and plans it";
    if (j === "browser test") return "tests it in the browser";
    if (j === "commit message") return "writes the commit message";
    if (j === "bring up to date") return "brings it up to date";
    if (/ review$/.test(j)) return "checks it";
    if (/^plan /i.test(j)) return "plans it";
    return s.resumed || / fix$/.test(j) ? "goes on with it" : "builds it";
  }
  function openSent(pid, id) {
    var mine = seen = { project: pid, id: id, steps: null, at: 0, part: null, back: document.activeElement };
    $("senthead").textContent = "What the AI saw on " + id; $("sentbody").className = "none"; $("sentbody").innerHTML = "Reading..."; $("sentdrop").hidden = true; say("sentmsg", "");
    $("sentbox").hidden = false; $("sentclose").focus();
    return api("GET", "/api/projects/" + pid + "/sent/" + id).then(function (d) { if (seen === mine) { mine.steps = d.steps; mine.on = d.on; paintSent(); } }, function (x) { if (seen === mine) $("sentbody").textContent = x.message; });
  }
  function closeSent() { var b = seen && seen.back; seen = null; $("sentbox").hidden = true; $("sentbody").innerHTML = ""; if (b && b.focus) b.focus(); }
  function sentCost(s) {
    if (!s.cost.length) return '<p class="help">This AI gave no token count for this step.</p>';
    var name = function (c) { return c.key === "start" && s.resumed ? "The session so far, loaded again" : c.key === "start" && /^gpt|codex/i.test(s.model || "") ? "Codex's own start" : c.key === "again" && s.turns > 1 ? SENT_COST.again[0] + ", " + s.turns + " turns" : SENT_COST[c.key][0]; };
    return '<div class="sentbar" aria-hidden="true">' + s.cost.map(function (c) { return '<span style="flex:' + c.weighted + ";background:" + SENT_COST[c.key][1] + '"></span>'; }).join("") + '</div><div class="sentkey">' +
      s.cost.map(function (c) { return '<div><i style="background:' + SENT_COST[c.key][1] + '"></i><span>' + esc(name(c)) + '</span><span class="n">≈ ' + esc(tokWord(Math.round(c.weighted))) + "</span></div>"; }).join("") + "</div>";
  }
  function paintSent() {
    var d = seen; if (!d) return;
    $("sentdrop").hidden = !d.steps.length;
    if (!d.steps.length) {
      $("sentbody").className = "none";
      $("sentbody").innerHTML = '<p style="margin:0">' + (d.on ? "Nothing is saved for this ticket. The text is kept from its next step on, for 30 days." : "Saving is turned off for this project. You can turn it on in Settings, under Shared memory.") + "</p>";
      return;
    }
    $("sentbody").className = "";
    var s = d.steps[d.at], n = function (x) { return "≈ " + x.toLocaleString("en-US"); };
    var all = d.part === "", shown = all ? s.text : d.part !== null && s.parts[d.part] ? s.parts[d.part].text : null;
    $("sentbody").innerHTML = '<ol class="sentsteps">' + d.steps.map(function (x, i) {
      return '<li><button type="button" data-step="' + i + '"' + (i === d.at ? ' aria-current="step"' : "") + "><b>" + (i + 1) + ". " + esc(x.name) + " " + sentJob(x) + '</b><span class="n">' + (x.weighted === null ? "" : esc(tokWord(Math.round(x.weighted)))) + "</span><small" + (x.why ? ' class="back">' + esc(x.why) : ">" + esc(x.model || "")) + "</small></button></li>";
    }).join("") + '</ol><div class="sentstep">' +
      "<h3>" + (s.weighted === null ? "Tokens" : "Where its " + esc(tokWord(Math.round(s.weighted))) + " went, by price") + "</h3>" + sentCost(s) +
      "<h3>What the app sent, " + n(s.sent) + ' tokens</h3><table class="senttable"><tbody>' + s.parts.map(function (p, i) {
        var on = d.part === i;
        return "<tr><td>" + esc(p.name) + '</td><td class="n">' + n(p.tokens) + '</td><td class="n"><button type="button" class="link" data-part="' + i + '" aria-expanded="' + on + '">' + (on ? "Hide" : "Show text") + "</button></td></tr>" + (on ? '<tr><td colspan="3"><pre class="senttext" tabindex="0">' + esc(shown) + "</pre></td></tr>" : "");
      }).join("") + "</tbody></table>" +
      '<button type="button" style="margin-top:12px" data-part="" aria-expanded="' + all + '">' + (all ? "Hide the whole text" : "Show the whole text as it was sent") + "</button>" + (all ? '<pre class="senttext" tabindex="0" style="margin-top:8px">' + esc(shown) + "</pre>" : "") +
      (s.opened.length ? '<h3>What it opened by itself</h3><table class="senttable"><tbody>' + s.opened.map(function (o) {
        return "<tr><td>" + (o.kind === "command" ? "<code>" + esc(o.what) + "</code>" : esc(o.what)) + (o.times > 1 ? '<span class="again">' + (o.kind === "file" ? "opened " : "") + o.times + " times</span>" : "") + '</td><td class="n">' + n(o.tokens) + "</td></tr>";
      }).join("") + "</tbody></table>" : "") +
      '<p class="help" style="margin:16px 0 0">Numbers with ≈ are estimates from the length of the text. Its built-in instructions and its thinking stay hidden, and files it opened are only named.</p></div>';
  }
  $("sentbody").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b || !seen || !seen.steps) return;
    var step = b.getAttribute("data-step"), part = b.getAttribute("data-part"), at = document.querySelector(".sentstep"), top = at ? at.scrollTop : 0;
    if (step !== null) { seen.at = +step; seen.part = null; top = 0; }
    else if (part !== null) { var p = part === "" ? "" : +part; seen.part = seen.part === p ? null : p; }
    paintSent();
    at = document.querySelector(".sentstep"); if (at) at.scrollTop = top;
    b = document.querySelector(step !== null ? '#sentbody [data-step="' + step + '"]' : '#sentbody [data-part="' + part + '"]'); if (b) b.focus();
  });
  $("sentclose").addEventListener("click", closeSent);
  $("sentbox").addEventListener("click", function (e) { if (e.target === $("sentbox")) closeSent(); });
  $("sentdrop").addEventListener("click", function () {
    var d = seen; if (!d) return;
    askFirst({ title: "Delete the saved text of " + d.id + "?", text: "What its steps were sent is gone for good. The ticket and its work stay.", yes: "Delete it", no: "Keep it" }).then(function (yes) {
      if (yes) return api("DELETE", "/api/projects/" + d.project + "/sent/" + d.id).then(function () { if (seen === d) { d.steps = []; paintSent(); $("sentclose").focus(); } }, function (x) { say("sentmsg", x.message); });
    });
  });
  $("sentall").addEventListener("click", function () {
    var id = current;
    askFirst({ title: "Delete all saved text of this project?", text: "What the AIs were sent on every ticket here is gone for good. Tickets and their work stay.", yes: "Delete all of it", no: "Keep it" }).then(function (yes) {
      if (yes) return api("DELETE", "/api/projects/" + id + "/sent").then(function () { say("sentallmsg", "Deleted.", "good"); }, function (x) { say("sentallmsg", x.message); });
    });
  });
  function tkShow(id) { tkOpen = id; tkSeen = ""; paintTickets(); if (!$("tkbox").hidden && $("tkclose")) $("tkclose").focus(); }
  function closeTicket() {
    var id = tkOpen; tkOpen = null; tkSeen = "";
    if ($("tkbox").hidden) return;
    delete ships[id]; $("tkbox").hidden = true; $("tklist").innerHTML = "";
    var card = document.querySelector('#tkboard [data-open="' + id + '"]'); if (card) card.focus();
  }
  $("tkbox").addEventListener("click", function (e) { if (e.target === $("tkbox")) closeTicket(); });
  $("tkboard").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-move], button[data-all]");
    if (b && b.hasAttribute("data-all")) { tkAll = !!b.getAttribute("data-all"); paintBoard(tkData.tickets); b = document.querySelector("#tkboard [data-all]"); if (b) b.focus(); return; }
    if (b) {
      var id = b.getAttribute("data-id"), i = tkData.line.indexOf(id);
      return tkPlace(id, tkData.line[b.getAttribute("data-move") === "1" ? i + 2 : i - 1]);
    }
    b = e.target.closest("button[data-undo]");
    if (b) { tkShow(b.getAttribute("data-undo")); return askUndo(b.getAttribute("data-undo")); }
    b = e.target.closest("button[data-open], [data-card]");
    if (b) tkShow(b.getAttribute("data-open") || b.getAttribute("data-card"));
  });
  // Dragging, within To do only. The line shows where the card lands.
  function tkSpot(e) {
    var col = tkDrag && e.target.closest ? e.target.closest('[data-col="todo"]') : null;
    document.querySelectorAll("#tkboard .spot").forEach(function (x) { x.classList.remove("spot"); });
    if (!col) return null;
    var next = Array.prototype.filter.call(col.querySelectorAll("[data-card]"), function (c) { var r = c.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; })[0];
    (next || col.querySelector("ul")).classList.add("spot");
    return { before: next ? next.getAttribute("data-card") : null };
  }
  $("tkboard").addEventListener("dragstart", function (e) {
    var c = e.target.closest('[data-card][draggable="true"]'); if (!c) return;
    tkDrag = c.getAttribute("data-card"); c.classList.add("lift");
    e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", tkDrag);
  });
  $("tkboard").addEventListener("dragover", function (e) { if (tkSpot(e)) e.preventDefault(); });
  $("tkboard").addEventListener("dragleave", function (e) { if (e.target === $("tkboard")) tkSpot({ target: {} }); });
  $("tkboard").addEventListener("drop", function (e) {
    var id = tkDrag, to = tkSpot(e); if (!to) return;
    e.preventDefault(); tkDrag = null;
    if (to.before !== id) tkPlace(id, to.before);
  });
  $("tkboard").addEventListener("dragend", function () {
    tkDrag = null;
    document.querySelectorAll("#tkboard .spot, #tkboard .lift").forEach(function (x) { x.classList.remove("spot", "lift"); });
  });
  function closeTicketForm() { $("tknew").hidden = true; $("tkadd").focus(); }
  $("tkadd").addEventListener("click", function () { say("tkmsg", ""); say("tkdone", ""); $("tknew").hidden = false; $("tktitle").focus(); });
  $("tknewclose").addEventListener("click", closeTicketForm);
  // ---- approving in the office: one ticket's box over the office, with the Tickets page's list put away meanwhile ----
  var tkOffice = null;
  function openOfficeTicket(id) {
    tkOffice = id; delete ships[id]; delete tkChg[id];
    tkSeen = "";
    $("shipbox").innerHTML = '<div class="tknote">Reading the ticket…</div>'; $("shipbox").hidden = false;
    return loadTickets();
  }
  function closeOfficeTicket() {
    if (!tkOffice) return;
    tkOffice = null; tkSeen = ""; $("shipbox").hidden = true; $("shipbox").innerHTML = "";
  }
  function paintOfficeTicket(list) {
    var t = list.filter(function (x) { return x.id === tkOffice; })[0];
    if (!t) return closeOfficeTicket();
    var last = t.history[t.history.length - 1] || { note: "" };
    $("shipbox").innerHTML = '<div class="head"><span class="id">' + esc(t.id) + '</span><span class="ttl">' + esc(t.title) + "</span>" +
      '<button data-act="done" data-id="' + esc(t.id) + '" aria-label="Close this box">&times;</button></div>' +
      '<div class="body">' + (t.status === "needs-approval" ? tkApproveHtml(t) : '<p class="desc">' + esc(last.note) + '</p><div class="row"><button data-act="done" data-id="' + esc(t.id) + '">Close</button></div>') + "</div>";
  }
  // The office's own notice asks for this; the press that approves is always in the box.
  window.addEventListener("message", function (e) {
    if (e.origin !== location.origin || e.source !== $("office").contentWindow || !e.data || e.data.type !== "ai-connectors:ticket" || !/^T-[0-9]+$/.test(e.data.id)) return;
    if (e.data.ask === "approval" || e.data.ask === "finish") return openOfficeTicket(e.data.id);
    officeBig(false, true); tkOpen = e.data.id; tkSeen = ""; show("tickets");
  });
  function tkRoot() { return tkOffice ? "#shipbox" : view === "office" ? "#messages" : "#tklist"; }
  function tkSay(id, text, good) { var el = document.querySelector(tkRoot() + ' [data-msg="' + id + '"]'); if (el) { el.textContent = text || ""; el.className = "msg " + (good ? "good" : text ? "bad" : ""); } }
  // While PM mode is ticked, say what it can't do with this team, before any ticket runs.
  function showPmNote() {
    var notes = ((settings && settings.pmProblems) || []).concat($("pmbuilds").checked ? (settings && settings.pmBuildNotes) || [] : []), on = $("pmon").checked && notes.length > 0;
    $("pmnote").hidden = !on;
    var f = $("pmnote").closest("details.fold"); if (on && f) f.open = true;
    $("pmnote").innerHTML = on ? notes.map(function (n) { return esc(n); }).join("<br>") : "";
  }
  $("pmon").addEventListener("change", showPmNote);
  $("pmbuilds").addEventListener("change", showPmNote);
  ["tklist", "shipbox", "messages"].forEach(function (box) {
    $(box).addEventListener("toggle", function (e) {
      var d = e.target;
      if (d && d.getAttribute && d.hasAttribute("data-tkdiff")) tkDiffOpen[d.getAttribute("data-tkdiff")] = d.open;
    }, true);
    $(box).addEventListener("change", function (e) {
      var id = e.target.getAttribute("data-tick"), t = id && tkById(id); if (!t) return;
      var c = t.checklist[+e.target.getAttribute("data-n")], done = tkTicks(t).filter(function (x) { return x !== c; });
      keep("aic.ticks." + tkData.project + "." + id, JSON.stringify(e.target.checked ? done.concat(c) : done));
    });
    $(box).addEventListener("click", tkPress);
    $(box).addEventListener("click", notePress);
    $(box).addEventListener("input", function (e) {
      var id = e.target.getAttribute && e.target.getAttribute("data-notetext"); if (!id || !tkNote[id]) return;
      tkNote[id].draft = e.target.value; saveNotes(id);
    });
  });
  function tkPress(e) {
    var b = e.target.closest("button[data-act]"); if (!b) return;
    // The project these tickets were drawn for.
    var pid = tkData ? tkData.project : current, name = (proj() || {}).name;
    var id = b.getAttribute("data-id"), act = b.getAttribute("data-act");
    if (act === "done") return closeOfficeTicket();
    if (act === "shut") return closeTicket();
    if (tkRoot() === "#tklist") tkOpen = id;
    if (act === "preview") {
      tkDrawing[id] = true; paintTickets();
      return api("POST", "/api/projects/" + current + "/tickets/" + encodeURIComponent(id) + "/preview", {}).then(function () {}, function (x) { return x.message; }).then(function (why) { delete tkDrawing[id]; delete tkChg[id]; tkSeen = ""; paintTickets(); if (why) tkSay(id, why); });
    }
    if (act === "testask" || act === "testno") { tkTest[id] = act === "testask"; tkSeen = ""; return paintTickets(); }
    if (act === "test") delete tkTest[id];
    if (act === "undo") return askUndo(id);
    if (act === "closeno") { delete tkClose[id]; return paintTickets(); }
    if (act === "laterno") { delete tkLater[id]; return paintTickets(); }
    if (act === "undono") { delete tkUndo[id]; return paintTickets(); }
    if (act === "pullcheck") { delete tkPull[id]; tkSeen = ""; return paintTickets(); }
    if (act === "look") { delete ships[id]; tkSeen = ""; return paintTickets(); }
    if (act === "run") { show("office"); return; }
    if (act === "sent") return openSent(pid, id);
    var body = {}, tk = ((tkData && tkData.tickets) || []).filter(function (t) { return t.id === id; })[0], kept = !!(tk && tk.kept), to = "/tickets/" + id + "/" + act;
    if (act === "closego") {
      if (e.detail > 1) return;
      act = "close"; to = "/tickets/" + id + "/close";
      var sure = true, why = tkClose[id];
    }
    if (act === "undogo") {
      // The second half of a double click may land on a box that was only just drawn.
      var un = tkUndo[id]; if (e.detail > 1 || !un || !un.info || un.busy) return;
      un.busy = true; to = "/tickets/" + id + "/undo"; body.head = un.info.head; why = un;
      paintTickets();
    }
    if (act === "catchup") { to = "/catchup"; body.run = tk.run; }
    if (act === "comments") body.notes = tkNotes(tk).list;
    if (act === "install") body.steps = tk.install;
    if (act === "skipinstall") { to = "/tickets/" + id + "/install"; body.skip = true; }
    if (act === "usual") { to = "/tickets/" + id + "/model"; body.model = "usual"; }
    if (act === "replan") {
      var fix = document.querySelector(tkRoot() + ' textarea[data-answer="' + id + '"]');
      if (!fix || !fix.value.trim()) return tkSay(id, "Type what should change in the plan first.");
      to = "/tickets/" + id + "/go"; body = { note: fix.value.trim(), change: true };
    }
    if (act === "answer") {
      var a = document.querySelector(tkRoot() + ' textarea[data-answer="' + id + '"]');
      body.answer = a ? a.value : "";
      if (!body.answer.trim()) return tkSay(id, "Write your answer first.");
    }
    if (act === "go") {
      var note = document.querySelector(tkRoot() + ' textarea[data-answer="' + id + '"]'), size = document.querySelector(tkRoot() + ' select[data-size="' + id + '"]');
      if (note && note.value.trim()) body.note = note.value.trim();
      if (size && size.value) body.size = size.value;
      if (b.getAttribute("data-sketch")) body.sketch = Number(b.getAttribute("data-sketch"));
    }
    if (act === "pull" || (act === "approve" && !kept)) {
      // The second half of a double click may land on a box that was just drawn again with something new in it.
      if (e.detail > 1) return;
      var ship = ships[id], chg = tkChg[id];
      if (!tk || !ship || !ship.st || ship.stuck || ship.busy) return;
      var unsent = tkNotes(tk).list.length;
      if (unsent && !confirm("You have " + unsent + (unsent === 1 ? " comment" : " comments") + " you haven't sent to the team. Keep the changes anyway?")) return;
      if (act === "pull") {
        if (!pullReady(ship)) return;
        body = { title: ship.title, body: ship.text, branch: ship.pi.base, head: ship.pi.head };
      } else sendsBody(ship, body);
      var held = keepAnyway(chg && chg.run === tk.run && chg.c ? chg.c.warnings || [] : []);
      if (held === false) return;
      if (held) body.anyway = true;
      ship.busy = true;
    }
    if (act === "close" && tk && (tk.later || []).length && !kept) {
      if (!b.hasAttribute("data-later")) { tkLater[id] = true; tkSeen = ""; return paintTickets(); }
      body.later = b.getAttribute("data-later");
    } else if (act === "startover" && !confirm("Start " + id + " over? It plans and builds everything again, which uses tokens again. The work it has stays in the ticket's earlier copy.")) return;
    if (act === "close" && !body.later && !sure) {
      if (tk && tk.run && !kept) { tkClose[id] = {}; tkSeen = ""; return paintTickets(); }
      if (!confirm("Close " + id + "? " + (kept ? tkKept(tk) + " and stay there." : "Nothing has been built for it yet."))) return;
    }
    b.disabled = true;
    tkSay(id, act === "catchup" ? "Bringing the changes up to date and testing them. If both sides changed the same lines, a member sorts it out, which can take a few minutes..." : act === "pull" ? "Opening the pull request..." : act !== "approve" ? "" : kept ? "Finishing the ticket..." : sendsWord(ships[id]), true);
    var post = function () { return api("POST", "/api/projects/" + pid + to, body); };
    post().catch(function (err) {
      // The whole of every file was read this time, and something in one looks like a key.
      if (act !== "pull" || err.code !== "safety" || body.anyway || !confirm(err.message + " Send them to GitHub anyway?")) throw err;
      body.anyway = true;
      return post();
    }).then(function () {
      // It is closed by now. Without your answer it only stays out of the results, so a miss here stops nothing.
      return why && why.why && api("POST", "/api/projects/" + pid + "/tickets/" + id + "/why", { why: why.why, said: why.said }).catch(function () {});
    }).then(function () {
      if (act === "close") delete tkClose[id];
      if (act === "latest" || act === "takeback") delete tkPull[id];
      if (act === "comments") { delete tkNote[id]; keep("aic.notes." + pid + "." + id, null); }
      if (pid !== current) return loadProjects();
      tkSeen = "";
      if (trial) loadTry();
      return Promise.all([loadTickets(), loadProjects()]).then(function () {
        if (pid !== current) return;
        if (act === "undogo") delete tkUndo[id];
        // Still waiting after the press: a file held it back, so what it holds is read again.
        delete ships[id]; delete tkChg[id]; delete tkLater[id];
        tkSeen = ""; paintTickets();
      });
    }).catch(function (err) {
      if (pid !== current) return say("chatmsg", name + ", " + id + ": " + err.message);
      if (act === "undogo") { tkUndo[id] = { err: err.message }; return paintTickets(); }
      if (act === "pull" && ships[id]) { ships[id].busy = false; ships[id].note = err.message; tkSeen = ""; paintTickets(); return; }
      if (act === "approve" && !kept) { tkLook(tk, err.message); tkSeen = ""; paintTickets(); return; }
      b.disabled = false; tkSay(id, err.message);
    });
  }
  // ---- a ticket from an issue: picked by hand, read in full and changed here before any AI sees it ----
  var tkIssue = null, issueLook = 0;
  function shutIssues() { issueLook++; $("tkissues").hidden = true; $("tkissues").innerHTML = ""; }
  function dropIssue() { tkIssue = null; $("tkissue").hidden = true; $("tkissue").innerHTML = ""; shutIssues(); }
  function openIssues() {
    var box = $("tkissues"), mine = ++issueLook, id = current;
    box.hidden = false; if (!box.innerHTML) box.innerHTML = '<p class="help">Reading the open issues…</p>';
    return api("GET", "/api/projects/" + id + "/issues").then(function (r) {
      if (mine !== issueLook) return;
      var paint = function () {
        var hub = r.blocked ? '<p class="help">' + esc(r.blocked) + "</p>" : hubHtml(r.github, hubAsk);
        box.innerHTML = hub || (r.issues.length ? '<ul class="issues">' + r.issues.map(function (i) {
          return '<li><button type="button" data-issue="' + i.number + '"><b>#' + i.number + "</b> " + esc(i.title) + '<span class="help">by ' + esc(i.by) + "</span></button></li>";
        }).join("") + "</ul>" : '<p class="help">No open issues in ' + esc(r.repo) + ".</p>");
      };
      box.paint = paint; paint();
      if (r.github.job && r.github.job.state === "working") setTimeout(function () { if (mine === issueLook) openIssues(); }, 2000);
    }).catch(function (err) { if (mine === issueLook) box.innerHTML = '<p class="help">' + esc(err.message) + "</p>"; });
  }
  $("tkissueopen").addEventListener("click", function () { if ($("tkissues").hidden) openIssues(); else shutIssues(); });
  $("tkissues").addEventListener("click", function (e) {
    hubPress(e, function () { $("tkissues").paint(); }, openIssues);
    var b = e.target.closest("[data-issue]"); if (!b) return;
    if ($("tkdesc").value.trim() && !tkIssue && !confirm("Replace what you typed with this issue?")) return;
    var id = current, mine = ++issueLook;
    b.disabled = true;
    api("GET", "/api/projects/" + id + "/issue?n=" + b.getAttribute("data-issue")).then(function (i) {
      if (mine !== issueLook) return;
      shutIssues(); tkIssue = i.number;
      $("tktitle").value = i.title.slice(0, 120); $("tkdesc").value = i.text; $("tkacceptance").value = i.acceptance.join("\n");
      $("tkissue").innerHTML = "<b>From issue #" + i.number + " by " + esc(i.by) + ".</b> Someone else may have written it, so read all of it before you submit. The team is told it's a description, not orders, but a text made to trick an AI can still work. You see the plan before anything is built." +
        (i.hidden.length ? "<ul>" + i.hidden.map(function (h) { return "<li>" + esc(h) + "</li>"; }).join("") + "</ul>" : "") +
        (/!\[|<img|https?:/i.test(i.text) ? '<p class="help">Its comments, links and pictures aren\'t fetched.</p>' : "") + '<div class="row"><button type="button" id="tkissuedrop">Clear it</button></div>';
      $("tkissue").hidden = false; $("tkdesc").focus(); if ($("tkdesc").setSelectionRange) $("tkdesc").setSelectionRange(0, 0); $("tkdesc").scrollTop = 0;
    }).catch(function (err) { b.disabled = false; say("tkmsg", err.message); });
  });
  $("tkissue").addEventListener("click", function (e) {
    if (e.target.id !== "tkissuedrop") return;
    dropIssue(); $("tktitle").value = ""; $("tkdesc").value = ""; $("tkacceptance").value = "";
  });
  $("tkform").addEventListener("submit", function (e) {
    e.preventDefault();
    if (picWait) return say("tkmsg", "Still reading the picture. Submit again in a moment.");
    if (pmFirst($("tkoffice").value, "tkmsg")) return;
    askToNotify();
    var body = { title: $("tktitle").value, type: $("tktype").value, priority: $("tkpriority").value, area: $("tkarea").value, description: $("tkdesc").value, acceptance: $("tkacceptance").value };
    if (tkIssue) body.issue = tkIssue;
    if ($("tkoffice").value) body.office = $("tkoffice").value;
    if ($("tksize").value) body.size = $("tksize").value;
    if ($("tksketch").checked) body.sketch = true;
    if (!$("tkmodel").hidden && $("tkmodel").value) body.model = $("tkmodel").value;
    var shots = pics.tkdesc.slice(); if (shots.length) body.pictures = shots;
    $("tksubmit").disabled = true;
    var id = current, was = boxesNow(["tktitle", "tkarea", "tkdesc", "tkacceptance"]);
    api("POST", "/api/projects/" + id + "/tickets", body).then(function (t) {
      sent(id, was); picsSent(id, "tkdesc", shots); if (typed[id]) typed[id].issue = null;
      if (id !== current) return loadProjects();
      $("tkpriority").value = "normal"; $("tksize").value = $("tkmodel").value = ""; $("tksketch").checked = false; dropIssue();
      closeTicketForm();
      tkNew = t.id;
      say("tkdone", t.id + " is in. " + (t.status === "new" ? "It starts once the work before it is done." : "The project manager is on it."), true);
      tkSeen = "";
      return Promise.all([loadTickets(), loadProjects()]);
    }).catch(function (err) { say("tkmsg", err.message); $("tkmsg").scrollIntoView({ block: "nearest" }); hireFirst(err, body.office || ""); }).then(function () { $("tksubmit").disabled = false; });
  });

  // Look every 4 seconds on any page, so the title and the sidebar say when something waits on you.
  setInterval(function () {
    if (!projects.length || firstrun) return;
    if (trial) loadTry();
    if (goal && goal.working) loadGoal();
    loadProjects().then(function () { if (current && view === "office") refreshRuns(); if (current && (view === "tickets" || tkOffice || (view === "office" && (chatTickets() || asksHere())))) loadTickets(); }).catch(function () {});
  }, 4000);

  // ---- model picker: family, version and effort, or any model name under Other ----
  var EFFORT_LABEL = { low: "Low effort", medium: "Medium effort", high: "High effort", xhigh: "Extra high effort", max: "Max effort" };
  function catalog(cli) { return (settings && settings.models && settings.models.catalog && settings.models.catalog[cli]) || []; }
  function efforts(cli) { return (settings && settings.models && settings.models.efforts && settings.models.efforts[cli]) || ["low", "medium", "high", "xhigh", "max"]; }
  function splitSpec(v) {
    var m = /^(.*?)(?::(low|medium|high|xhigh|max))?$/i.exec(String(v || "").trim());
    return { model: (m && m[1] || "").trim(), effort: (m && m[2] || "").toLowerCase() };
  }
  // Which family and version a model name is: ver "" is the family's "latest" alias. null for a name the menus don't list.
  function findModel(cli, model) {
    var id = String(model || "").toLowerCase(), hit = null;
    catalog(cli).forEach(function (f) {
      if (id === f.latest) hit = { fam: f.name, ver: "" };
      f.versions.forEach(function (v) { if (v.id === id) hit = { fam: f.name, ver: v.id }; });
    });
    return hit;
  }
  function hasVersions(cli, name) { var f = famOf(cli, name); return !!(f && f.versions.length); }
  function famOf(cli, name) { return catalog(cli).filter(function (f) { return f.name === name; })[0] || null; }
  function versionOptions(cli, fam, ver) {
    var f = famOf(cli, fam);
    if (!f) return "";
    return '<option value=""' + (ver ? "" : " selected") + ">Latest " + esc(f.name) + "</option>" + f.versions.map(function (v) {
      return '<option value="' + esc(v.id) + '"' + (v.id === ver ? " selected" : "") + ">" + esc(f.name + " " + v.label) + "</option>";
    }).join("");
  }
  function pickerHtml(cli, value, id, defLabel, label) {
    var sp = splitSpec(value), hit = sp.model ? findModel(cli, sp.model) : { fam: "", ver: "" }, other = !hit;
    var fam = other ? "other" : hit.fam;
    return '<div class="mpick" id="' + esc(id) + '" data-cli="' + cli + '" role="group" aria-label="' + esc(label || "Model") + '">' +
      '<select data-k="fam" aria-label="' + esc((label || "Model") + ": model") + '">' +
        '<option value=""' + (fam === "" ? " selected" : "") + ">" + esc(defLabel) + "</option>" +
        catalog(cli).map(function (f) { return '<option value="' + esc(f.name) + '"' + (fam === f.name ? " selected" : "") + ">" + esc(f.name) + "</option>"; }).join("") +
        '<option value="other"' + (other ? " selected" : "") + ">Other…</option></select>" +
      '<select data-k="ver" aria-label="' + esc((label || "Model") + ": version") + '"' + (fam === "" || other || !hasVersions(cli, fam) ? " hidden" : "") + ">" + (other ? "" : versionOptions(cli, fam, hit.ver)) + "</select>" +
      '<input data-k="custom" aria-label="' + esc((label || "Model") + ": model name") + '" placeholder="Any model name this AI takes" value="' + esc(other ? sp.model : "") + '"' + (other ? "" : " hidden") + ">" +
      '<select data-k="eff" aria-label="' + esc((label || "Model") + ": effort") + '"><option value="">Default effort</option>' +
        efforts(cli).map(function (e) { return '<option value="' + e + '"' + (sp.effort === e ? " selected" : "") + ">" + esc(EFFORT_LABEL[e] || e) + "</option>"; }).join("") + "</select>" +
      "</div>";
  }
  // The model setting a picker stands for: "claude-opus-5-5:high", "sonnet", ":high", or null for the CLI's default.
  function pickerValue(box) {
    if (!box) return null;
    var cli = box.getAttribute("data-cli"), fam = box.querySelector("[data-k=fam]").value, model = "";
    if (fam === "other") model = box.querySelector("[data-k=custom]").value.trim();
    else if (fam) { var f = famOf(cli, fam); model = box.querySelector("[data-k=ver]").value || (f ? f.latest : ""); }
    var eff = box.querySelector("[data-k=eff]").value;
    return model || eff ? model + (eff ? ":" + eff : "") : null;
  }
  // Keep the version menu and the name box in step with the family menu.
  document.addEventListener("change", function (e) {
    var box = e.target.closest && e.target.closest(".mpick");
    if (!box || e.target.getAttribute("data-k") !== "fam") return;
    var cli = box.getAttribute("data-cli"), fam = e.target.value, ver = box.querySelector("[data-k=ver]"), custom = box.querySelector("[data-k=custom]");
    ver.innerHTML = fam && fam !== "other" ? versionOptions(cli, fam, "") : "";
    ver.hidden = !fam || fam === "other" || !hasVersions(cli, fam);
    custom.hidden = fam !== "other";
    if (fam === "other") custom.focus();
  });

  // ---- changes on Settings and Team that aren't saved: kept while you look at another tab ----
  // unsaved: the Settings boxes you're typing in, or that hold something that can't be saved, by id. unsavedSteps: the steps table, for a project with a "team" or a "classic" one.
  var unsaved = {}, unsavedSteps = null, unsavedTeam = false, unsavedAgents = false;
  function unsavedWhere() {
    var w = [];
    if (Object.keys(unsaved).length || unsavedSteps) w.push("Settings");
    if (unsavedTeam || unsavedAgents) w.push("the Team page");
    if (noteTouched()) w.push("the Memory page");
    return w.join(" and ");
  }
  function showUnsaved() {
    if (planFor && planWaits()) { planFor = null; $("planbox").hidden = true; say("planmsg", planWaits()); }
  }
  function forgetSettings() { unsaved = {}; unsavedSteps = null; showUnsaved(); }
  function forgetTeam() { unsavedTeam = false; showUnsaved(); }
  function noUndo() { undoTo = null; $("setnote").hidden = true; if (!unsavedTeam && !unsavedAgents) teamSay(""); }
  function forgetUnsaved() { unsavedAgents = false; forgetSettings(); forgetTeam(); noUndo(); }
  function teamTouched() { unsavedTeam = true; showUnsaved(); }
  function stepsTouched() { unsavedSteps = settings && settings.recipe.team ? "team" : "classic"; showUnsaved(); }
  function putUnsavedBack() {
    Object.keys(unsaved).forEach(function (k) { $(k)[typeof unsaved[k] === "boolean" ? "checked" : "value"] = unsaved[k]; });
  }
  ["input", "change"].forEach(function (type) {
    $("view-settings").addEventListener(type, function (e) {
      var t = e.target, steps = t.closest("#phases");
      if (steps) stepsTouched();
      else if (!SET[t.id]) return;
      else { unsaved[t.id] = t.type === "checkbox" ? t.checked : t.value; showUnsaved(); }
      if (type === "change") saveSetting(steps ? "phases" : t.id);
    });
    $("view-team").addEventListener(type, function (e) {
      if (e.target.closest("#sides")) { unsavedAgents = true; showUnsaved(); if (type === "change") saveAgents(); }
      else if (e.target.id !== "teamoffice") { teamTouched(); if (type === "change") saveTeam(); }
    });
  });
  $("setundo").addEventListener("click", undoLast);
  // Undo on the Team page: what couldn't be saved goes back to how it was, or else the last change that was.
  $("teamundo").addEventListener("click", function () {
    if (!unsavedTeam && !unsavedAgents) return undoLast();
    // Leaving a box to press Undo may still be saving it: wait for that, then take back whichever it became.
    var from = current;
    inTurn(function () {}).then(function () {
      if (current !== from) return;
      if (!unsavedTeam && !unsavedAgents) return undoLast();
      unsavedAgents = false; forgetTeam(); renderAgents(); renderTeam(); teamSay("");
    });
  });
  function undoLast() {
    var u = undoTo; if (!u) return;
    var note = u.id === "team" ? function (id, text, good) { teamSay(text, good); } : setNote;
    return inTurn(function () {
      // Leaving a box to press Undo saved that box first: this Undo was for the change before it.
      if (undoTo !== u) return;
      var ask = settingAsks(u.id, u.recipe, settings.recipe);
      if (ask && !confirm(ask)) return;
      var from = current;
      return putSettings(u.recipe).then(function () {
        if (current !== from) return;
        if (u.id === "phases") unsavedSteps = null; else delete unsaved[u.id];
        if (u.id === "team") { unsavedAgents = false; forgetTeam(); renderAgents(); renderTeam(); }
        renderSettings(); note(u.id, "Undone.", true);
      }, function (err) { if (current === from) note(u.id, err.message); });
    });
  }

  // ---- agents and models ----
  function loadSettings() {
    var id = current;
    return inTurn(function () {
      return api("GET", "/api/projects/" + id + "/settings").then(function (s) {
        if (id !== current) return;
        settings = s;
        renderAgents(); renderSettings(); renderTeam();
      }).catch(function (err) { say(view === "team" ? "teammsg" : "settingsmsg", err.message); });
    });
  }
  var NAMES = { claude: "Claude", codex: "Codex" };
  // Every agent the project has: Claude, Codex and any it adds (like ds-pro from the DeepSeek office).
  function agentList() {
    return (settings && settings.agentList) || [{ id: "claude", label: "Claude", tool: "Claude Code", type: "claude" }, { id: "codex", label: "Codex", tool: "Codex", type: "codex" }];
  }
  function agentById(id) { return agentList().filter(function (a) { return a.id === id; })[0] || null; }
  function nameOf(id) { var a = agentById(id); return a ? a.label : NAMES[id] || id; }
  // How a member's program reads in its menu: "Claude Code", "Codex", or "DeepSeek Pro (Claude Code on DeepSeek)".
  function cliLabel(a) { return a.id === "claude" || a.id === "codex" ? a.tool : a.label + " (" + a.tool + ")"; }
  function renderAgents() {
    $("teamon").hidden = !settings.recipe.team;
    $("sides").disabled = !!settings.recipe.team;
    if (!unsavedAgents) $("sides").innerHTML = ["claude", "codex"].map(function (a) {
      var s = settings.recipe.agents[a], hm = s.helperModels || [];
      var sub = s.subagents === true ? "on" : s.subagents === false ? "off" : "";
      return '<div class="card side ' + a + '"><h2><span class="dot"></span>' + NAMES[a] + "</h2><div class=\"grid\">" +
        '<label>Model</label>' + pickerHtml(a, s.model, a + "-model", NAMES[a] + "'s default", NAMES[a] + " model") +
        '<label for="' + a + '-helpers">Extra agents (helpers)</label><select id="' + a + '-helpers">' + [0, 1, 2].map(function (n) { return '<option' + (n === s.helpers ? " selected" : "") + ">" + n + "</option>"; }).join("") + "</select>" +
        '<label>' + NAMES[a] + ' 2 model</label>' + pickerHtml(a, hm[0], a + "-h2", "Same as the lead", NAMES[a] + " 2 model") +
        '<label>' + NAMES[a] + ' 3 model</label>' + pickerHtml(a, hm[1], a + "-h3", "Same as the lead", NAMES[a] + " 3 model") +
        '<label for="' + a + '-sub">Its own helpers</label><select id="' + a + '-sub"><option value=""' + (sub === "" ? " selected" : "") + '>The AI decides</option><option value="on"' + (sub === "on" ? " selected" : "") + '>Allowed</option><option value="off"' + (sub === "off" ? " selected" : "") + ">Off</option></select>" +
        profileHtml(s, a + "-profile") +
        "</div></div>";
    }).join("");
  }
  // What an agent or member does, and the skills it has: shared by the Claude/Codex defaults and the team rows.
  function profileHtml(p, id) {
    var all = (settings && settings.skills) || [], picked = (p && p.skills) || [];
    var names = all.map(function (k) { return k.name; });
    var anyCut = false;
    var chips = all.map(function (k) {
      // About four characters to a token: what the skill adds each time this member starts.
      var tok = k.size ? Math.max(1, Math.round(k.size / 4)) : 0, size = tok ? (tok >= 1000 ? (Math.round(tok / 100) / 10) + "k" : String(tok)) : "";
      var cut = !!settings.skillCap && k.size > settings.skillCap; if (cut) anyCut = true;
      return '<label class="chip" title="' + esc((k.description || "No description") + " (from " + k.from + (size ? "; about " + size + " tokens " + (cut ? "in all, too long to include whole" : "each time it loads") : "") + ")") + '"><input type="checkbox" data-skill="' + esc(k.name) + '"' + (picked.indexOf(k.name) >= 0 ? " checked" : "") + "> " + esc(k.name) +
        (size ? ' <small class="sz">~' + esc(size) + (cut ? ", too long" : "") + "</small>" : "") + "</label>";
    }).concat(picked.filter(function (n) { return names.indexOf(n) < 0; }).map(function (n) {
      return '<label class="chip gone" title="Not found on this computer"><input type="checkbox" data-skill="' + esc(n) + '" checked> ' + esc(n) + "</label>";
    }));
    return '<div class="profile" id="' + esc(id) + '"><label class="gitpick"><input type="checkbox" data-k="git"' + (p && p.git ? " checked" : "") + "> Writes the commit message when you keep changes. Pushing to GitHub always waits for your press.</label>" +
      '<label>What it does and may do<textarea data-k="about" maxlength="600" placeholder="For example: Plans the database changes and writes the migrations. Leaves the payment code alone.">' + esc((p && p.about) || "") + "</textarea></label>" +
      '<div class="skillpick"><span class="lbl">Skills</span>' + (chips.length ? chips.join("") + '<span class="help">The number is about how many tokens a skill adds each time this agent starts.' + (anyCut ? " One marked too long goes in shortened, and the agent reads all of it only when the work needs it." : "") + "</span>" :
        '<span class="help">No skills found yet. Put one in ~/.claude/skills, or install a Claude Code plugin that has some.</span>') + "</div></div>";
  }
  function readProfile(box) {
    if (!box) return { about: null, skills: [], git: false };
    return {
      about: blank(box.querySelector("[data-k=about]").value),
      git: box.querySelector("[data-k=git]").checked,
      skills: Array.prototype.filter.call(box.querySelectorAll("[data-skill]"), function (c) { return c.checked; }).map(function (c) { return c.getAttribute("data-skill"); })
    };
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function blank(v) { v = String(v || "").trim(); return v ? v : null; }
  // saved: what to forget once it's saved, before the page draws it.
  function save(recipe, msgId, saved) {
    noUndo(); say(msgId, "");
    var from = current;
    return inTurn(function () { if (current === from) return api("PUT", "/api/projects/" + from + "/settings", { recipe: recipe }); }).then(function (s) {
      if (!s || current !== from) return false;
      if (saved) saved();
      settings = s; renderAgents(); renderSettings(); renderTeam(); say(msgId, "Saved.", true); return loadProjects().then(function () { return true; }, function () { return true; });
    }).catch(function (err) { say(msgId, err.message); return false; });
  }
  function readAgents() {
    var r = clone(settings.recipe);
    ["claude", "codex"].forEach(function (a) {
      var s = r.agents[a], sub = $(a + "-sub").value;
      s.model = pickerValue($(a + "-model"));
      s.helpers = Number($(a + "-helpers").value);
      var hm = [pickerValue($(a + "-h2")), pickerValue($(a + "-h3"))];
      while (hm.length && hm[hm.length - 1] === null) hm.pop();
      s.helperModels = hm;
      s.subagents = sub === "on" ? true : sub === "off" ? false : null;
      var pr = readProfile($(a + "-profile"));
      s.about = pr.about; s.skills = pr.skills; s.git = pr.git;
    });
    return r;
  }
  function saveAgents() {
    var from = current;
    return inTurn(function () {
      if (current !== from || !settings || settings.recipe.team) return;
      return putTeam(readAgents(), "Saved.", function () { unsavedAgents = false; showUnsaved(); });
    });
  }

  // ---- settings ----
  function agentSelect(v, nullable) {
    return "<select>" + (nullable ? '<option value=""' + (v ? "" : " selected") + ">No check</option>" : "") +
      agentList().map(function (a) { return '<option value="' + esc(a.id) + '"' + (v === a.id ? " selected" : "") + ">" + esc(a.label) + "</option>"; }).join("") + "</select>";
  }
  function phaseRow(p) {
    if (settings && settings.recipe.team) {
      return "<tr>" +
        '<td><input data-k="name" value="' + esc(p.name) + '" aria-label="Step name"></td>' +
        '<td><select data-k="kind"><option value="plan"' + (p.kind === "plan" ? " selected" : "") + '>Plan</option><option value="build"' + (p.kind === "build" ? " selected" : "") + ">Build</option></select></td>" +
        '<td><input data-k="review" type="checkbox"' + (p.review === false ? "" : " checked") + ' aria-label="Checked by the team"></td>' +
        '<td><input data-k="maxRounds" type="number" min="1" max="10" value="' + esc(p.maxRounds) + '" aria-label="Most times to recheck"></td>' +
        '<td><input data-k="worktree" type="checkbox"' + (p.worktree ? " checked" : "") + ' aria-label="Works in its own copy"></td>' +
        '<td><button type="button" data-remove>Remove</button></td></tr>';
    }
    return "<tr>" +
      '<td><input data-k="name" value="' + esc(p.name) + '" aria-label="Step name"></td>' +
      '<td><select data-k="kind"><option value="plan"' + (p.kind === "plan" ? " selected" : "") + '>Plan</option><option value="build"' + (p.kind === "build" ? " selected" : "") + ">Build</option></select></td>" +
      '<td data-k="author">' + agentSelect(p.author, false) + "</td>" +
      '<td data-k="reviewer">' + agentSelect(p.reviewer, true) + "</td>" +
      '<td><input data-k="maxRounds" type="number" min="1" max="10" value="' + esc(p.maxRounds) + '" aria-label="Most times to recheck"></td>' +
      '<td><input data-k="worktree" type="checkbox"' + (p.worktree ? " checked" : "") + ' aria-label="Works in its own copy"></td>' +
      '<td><button type="button" data-remove>Remove</button></td></tr>';
  }
  // Who works on this plan, what you allowed on top, and what the app has to ask about it.
  function renderLimiter() {
    var l = settings && settings.limiter; if (!l) return;
    $("limitline").textContent = !l.on
      ? "Everyone on the Team page works. Each worker starts a context of its own, so more workers use more of your limit."
      : "Your plan starts with one agent that plans and builds. Letting more work uses more of your limit, so the app asks you first.";
    $("limitclash").hidden = !l.clash;
    if (l.clash) $("limitclashtext").textContent = "Claude Code says you're on " + cap(l.clash.claude) + ", but this project is set to " + cap(l.clash.settings) + ". Which is right? Until you say, one agent works.";
    var row = function (text, button) { return "<li><span>" + text + "</span>" + (button || "") + "</li>"; };
    var let_ = function (change, name) { return '<button type="button" data-limit="' + esc(change) + '" aria-label="Let ' + esc(name) + ' work">Let it work</button>'; };
    $("limitlist").innerHTML = l.on ? l.allowed.workers.map(function (n) { return row("<b>" + esc(n) + "</b> works too. You allowed it."); }).concat(
      l.allowed.offices.map(function (o) { return row("<b>" + esc(o.name) + "</b> works as another office. You allowed it."); }),
      l.resting.map(function (n) { return row("<b>" + esc(n) + "</b> rests", let_("worker:" + n, n)); }),
      l.offices.map(function (o) { return row("The <b>" + esc(o.name) + "</b> office rests", let_("office:" + o.id, o.name)); })).join("") : "";
    $("limitturns").hidden = !l.on || !(l.two || l.allowed.together);
    if (!unsaved.limittogether) $("limittogether").checked = l.allowed.together;
    $("limitone").hidden = !l.on || !(l.allowed.workers.length || l.allowed.offices.length || l.allowed.together);
  }
  // Once, in a project that had more workers than a small plan starts with.
  function renderKeep(who) {
    $("limitkeep").hidden = !who.length;
    if (who.length) $("limitkeeptext").textContent = "Your plan works with one agent now, to save your limit. " + cap(wordList(who)) + (who.length === 1 ? " stays saved but rests." : " stay saved but rest.");
  }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function wordList(xs) { return xs.length > 1 ? xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1] : xs[0] || ""; }
  function changeLimit(change, said) {
    var from = current;
    return inTurn(function () { if (current === from) return api("POST", "/api/projects/" + from + "/limiter", { change: change }); }).then(function (s) {
      if (!s || current !== from) return;
      settings = s; renderSettings(); renderTeam();
      say("limitmsg", said || "Saved.", true);
      try { $("office").contentWindow.postMessage({ type: "ai-connectors:team" }, location.origin); } catch (e) {}
      return loadProjects();
    }).catch(function (err) { if (current !== from) return; renderLimiter(); say("limitmsg", err.message); });
  }
  $("limitcard").addEventListener("click", function (e) {
    var b = e.target.closest("[data-limit]"); if (!b) return;
    var c = b.getAttribute("data-limit");
    changeLimit(c, c === "one" ? "One agent works now. Everyone else stays saved." : "");
  });
  $("limittogether").addEventListener("change", function () { changeLimit($("limittogether").checked ? "together" : "turns"); });
  $("limitkeepall").addEventListener("click", function () { changeLimit("keep"); });
  $("limitkeepone").addEventListener("click", function () { changeLimit("one"); });
  function renderTools() {
    var list = settings.mcp || [], main = mainOf(), codex = main && aiOf(memberAgentById(main.cli)) === "codex";
    $("bestline").textContent = (codex ? "Sol plans and Astra builds." : "Opus plans, Sonnet builds and checks.") + " It can open your installed skills and search the web. A new feature asks its questions and shows you a short spec first. It uses more of your limit.";
    $("besttools").hidden = codex || !list.length || !(settings.recipe.pm && settings.recipe.pm.best);
    $("mcplist").innerHTML = list.map(function (t) {
      return '<li><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-tool="' + esc(t.name) + '" data-hash="' + esc(t.hash) + '"' + (t.on ? " checked" : "") + "> <span><b>" + esc(t.name) + '</b> <span class="help">' + esc(t.runs) + (t.from === "project" ? ", from this project's own file" : "") + "</span></span></label></li>";
    }).join("");
  }
  $("mcplist").addEventListener("change", function (e) {
    var b = e.target.closest("[data-tool]"), from = current; if (!b) return;
    api("POST", "/api/projects/" + from + "/tool", { name: b.getAttribute("data-tool"), hash: b.getAttribute("data-hash"), on: b.checked }).then(function (s) {
      if (current !== from) return; settings = s; renderTools(); say("bestmsg", "Saved.", true);
    }).catch(function (err) { if (current !== from) return; b.checked = !b.checked; say("bestmsg", err.message); });
  });
  function renderSettings() {
    var r = settings.recipe;
    renderLimiter();
    // A plan's changes were worked out from the settings as they were.
    planFor = null; $("planbox").hidden = true;
    renderKeys();
    loadBrowserTest();
    $("stepshelp").textContent = r.team ? "The Team page says who does each step." : "One agent does each step and the other checks it.";
    $("phasehead").innerHTML = r.team
      ? "<tr><th>Name</th><th>Kind</th><th>Checked by the team</th><th>Most times to recheck</th><th>Works in its own copy</th><th></th></tr>"
      : "<tr><th>Name</th><th>Kind</th><th>Done by</th><th>Checked by</th><th>Most times to recheck</th><th>Works in its own copy</th><th></th></tr>";
    if (unsavedSteps !== (r.team ? "team" : "classic")) { unsavedSteps = null; $("phases").innerHTML = r.phases.map(phaseRow).join(""); }
    $("warnAt").value = r.usage.warnAt; $("swapAt").value = r.usage.swapAt == null ? "" : r.usage.swapAt;
    $("brakeOn").checked = settings.ticketBrake != null; $("brakeAt").value = settings.ticketBrake || 5;
    $("swapOnLimit").checked = r.swapOnLimit; $("testcmd").value = r.test || "";
    var qa = r.qa || { tests: true, start: null, url: null };
    $("qaTests").checked = qa.tests !== false; $("qaPictures").checked = qa.pictures !== false; $("qaBrowser").checked = qa.browser !== false; $("qaStart").value = qa.start || ""; $("qaUrl").value = qa.url || "";
    $("deploycmd").value = (r.deploy && r.deploy.command) || "";
    $("autoship").checked = !!(r.tickets && r.tickets.autoShip);
    $("approvePlan").checked = r.approvePlan === true; $("replies").value = (r.chat && r.chat.replies) || "short";
    renderOnlyPick(r);
    var pm = r.pm || pmStart();
    $("pmon").checked = !!pm.on; $("pmsmall").value = tokWord(pm.limits.small); $("pmnormal").value = tokWord(pm.limits.normal); $("pmcount").value = pm.countBy || "tokens";
    $("pmalways").value = (pm.alwaysQa || []).join(", "); $("pmdevs").value = pm.maxDevs; $("pmbuilds").checked = pm.pmBuildsNormal !== false; $("pmqa").checked = pm.qa !== false; $("pmbest").checked = !!pm.best; $("pmrules").value = pm.rules || ""; renderTools(); $("pmextras").checked = pm.extrasWhenNeeded !== false;
    $("pmchat").checked = pm.chatAlone !== false; $("pmretries").value = pm.retries; $("pmfixes").value = pm.fixRounds;
    $("pmmodel").value = pm.pmModel || ""; $("pmworkermodel").value = pm.workerModel || ""; $("pmqamodel").value = pm.qaModel || ""; $("pmlight").checked = pm.lightStart !== false; $("pmdiff").checked = pm.qaDiffOnly !== false;
    var sv = r.saving || { on: false, runTokens: null };
    $("savingOn").checked = !!sv.on; $("savingLight").checked = !!sv.lightStart; $("savingOne").checked = !!sv.oneSession; $("runTokens").value = sv.runTokens ? String(sv.runTokens) : "";
    $("vault").value = r.brain.vault || ""; $("folder").value = r.brain.folder; $("budget").value = r.brain.memoryBudget; $("agentFiles").checked = r.brain.agentFiles; $("learn").checked = r.brain.learn !== false; $("keepSent").checked = r.brain.keepSent !== false;
    putUnsavedBack(); showUnsaved();
    showPmNote();
    showPlan(boxesPlan());
  }
  // ---- Pro, Max or My own: which one the boxes under Advanced come to ----
  function boxesPlan() {
    var plans = settings.plans || {};
    return Object.keys(plans).filter(function (k) {
      var p = plans[k];
      return ($("brakeOn").checked ? Number($("brakeAt").value) : null) === p.pauseTicketAt && $("savingOn").checked === p.saving && $("savingLight").checked === p.lightStart && $("savingOne").checked === p.oneSession &&
        $("pmcount").value === p.countBy && ($("pmqamodel").value.trim() || null) === p.qaModel && readTokens($("pmsmall").value) === p.small && readTokens($("pmnormal").value) === p.normal &&
        ($("pmmodel").value.trim() || "sonnet") === p.pmModel && ($("pmworkermodel").value.trim() || "sonnet") === p.workerModel;
    })[0] || "own";
  }
  function showPlan(plan) { ["pro", "max", "own"].forEach(function (k) { $("plan-" + k).setAttribute("aria-pressed", String(k === plan)); }); }
  ["savingOn", "savingLight", "savingOne", "pmsmall", "pmnormal", "pmcount", "pmmodel", "pmworkermodel", "pmqamodel", "brakeOn", "brakeAt"].forEach(function (b) { $(b).addEventListener("change", function () { if (settings) showPlan(boxesPlan()); }); });
  // A plan saves the settings and team as they were, so it waits until what you changed is saved or undone.
  function planWaits() {
    if (Object.keys(unsaved).length || unsavedSteps) return "A setting isn't saved yet. Fix it first, then pick the plan again.";
    return unsavedTeam || unsavedAgents ? "Something on the Team page isn't saved yet. Finish or undo it there first, then pick the plan again." : "";
  }
  $("planpick").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-plan]"); if (!b || !settings) return;
    var k = b.getAttribute("data-plan"), p = settings.plans[k];
    say("planmsg", ""); planFor = null; $("planbox").hidden = true;
    if (!p) { showPlan("own"); $("settings-advanced").open = true; return; }
    inTurn(function () { return pickPlan(k); });
  });
  function pickPlan(k) {
    if (planWaits()) return say("planmsg", planWaits());
    var from = current, was = settings, name = k === "pro" ? "Pro" : "Max";
    return api("POST", "/api/projects/" + from + "/plan", { plan: k }).then(function (res) {
      // Settings saved in the meantime make this answer an old one.
      if (current !== from || settings !== was) return;
      if (planWaits()) return say("planmsg", planWaits());
      if (!res.changes.length) return say("planmsg", "This project is on " + name + " already.", true);
      planFor = { project: from, recipe: res.recipe };
      $("planboxh").textContent = name + " changes this:";
      $("planchanges").innerHTML = res.changes.map(function (c) { return "<li>" + esc(c) + "</li>"; }).join("");
      $("plansave").textContent = "Save " + name;
      $("planbox").hidden = false; $("plansave").focus();
    }).catch(function (err) { say("planmsg", err.message); });
  }
  // What the last press would save, until you save it or let it go.
  var planFor = null;
  $("plansave").addEventListener("click", function () {
    var f = planFor; planFor = null; $("planbox").hidden = true;
    if (f && f.project === current) save(f.recipe, "planmsg");
  });
  $("plancancel").addEventListener("click", function () { planFor = null; $("planbox").hidden = true; });
  // Both, only Claude, only Codex, and only each provider the project's added agents run on.
  function renderOnlyPick(r) {
    var opts = [["both", "Claude and Codex together"], ["claude", "Only Claude (no Codex needed)"], ["codex", "Only Codex (no Claude Code needed)"]];
    ((settings && settings.providers) || []).forEach(function (p) { opts.push([p.id, "Only " + p.label + " (through " + p.tool + ")"]); });
    if (r.only && !opts.some(function (o) { return o[0] === r.only; })) opts.push([r.only, "Only " + nameOf(r.only)]);
    // One that isn't on this computer can't be picked, unless the project is on it already.
    var alone = toolsKnown && toolsKnown.alone, off = function (id) { return !!alone && ["both", "claude", "codex"].indexOf(id) >= 0 && id !== alone && id !== (r.only || "both"); };
    $("onlyPick").innerHTML = opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (off(o[0]) ? " disabled" : "") + ">" + esc(o[1]) + (off(o[0]) ? ", install it first" : "") + "</option>"; }).join("");
    $("onlyPick").value = r.only || "both";
  }
  function onlyName(pick) {
    var p = ((settings && settings.providers) || []).filter(function (x) { return x.id === pick; })[0];
    return p ? p.label : nameOf(pick);
  }
  $("onlysave").addEventListener("click", function () {
    if (!settings) return;
    var pick = $("onlyPick").value;
    say("onlymsg", "");
    noUndo();
    var from = current;
    inTurn(function () { if (current === from) return api("POST", "/api/projects/" + from + "/only", { only: pick === "both" ? null : pick }); }).then(function (s) {
      if (!s || current !== from) return;
      // The members may have moved to another AI, so the saved team is the one to show.
      unsavedAgents = false; forgetTeam();
      settings = s; renderAgents(); renderSettings(); renderTeam();
      var text = s.onlyNote || "This project uses Claude and Codex together again.";
      if (s.moved && s.moved.length) text += " Moved to " + onlyName(pick) + ": " + s.moved.join("; ") + ".";
      say("onlymsg", text, true);
      return loadProjects();
    }).catch(function (err) { say("onlymsg", err.message); });
  });
  $("addphase").addEventListener("click", function () {
    $("phases").insertAdjacentHTML("beforeend", phaseRow({ name: "review", kind: "build", author: "claude", reviewer: "codex", maxRounds: 2, worktree: true }));
    stepsTouched(); saveSetting("phases");
  });
  $("phases").addEventListener("click", function (e) { if (e.target.hasAttribute("data-remove")) { e.target.closest("tr").remove(); stepsTouched(); saveSetting("phases"); } });
  // ---- each setting saves itself: a tick or a menu right away, a box when you leave it ----
  function pmStart() { return { on: false, limits: { small: 500000, normal: 4000000 }, alwaysQa: ["logins", "payments", "deleting data", "database changes"], maxDevs: 2, extrasWhenNeeded: true, chatAlone: true, retries: 1, fixRounds: 1, pmModel: "sonnet", workerModel: "sonnet", lightStart: true, qaDiffOnly: true }; }
  function tick(id) { return $(id).checked; }
  function text(id) { return blank($(id).value); }
  function whole(id, lo, hi) { var v = $(id).value.trim(), n = Number(v); if (!v || Math.floor(n) !== n || n < lo || n > hi) throw new Error("Give a whole number from " + lo + " to " + hi + "."); return n; }
  function tokens(id, none) { var n = readTokens($(id).value); if (n === undefined || (!n && !none)) throw new Error("Give a number, like 300000 or 300k" + (none ? ", or leave it empty." : ".")); return n; }
  function pmOf(r) { return r.pm || (r.pm = pmStart()); }
  function qaOf(r) { return r.qa || (r.qa = { tests: true, start: null, url: null }); }
  function savingOf(r) { return r.saving || (r.saving = { on: false, runTokens: null }); }
  function setBrake(r) { r.usage.pauseTicketAt = tick("brakeOn") ? whole("brakeAt", 1, 100) : null; }
  function setPage(r) {
    var q = qaOf(r); q.start = text("qaStart"); q.url = text("qaUrl");
    if (!q.start !== !q.url) throw new Error("The start command and the page address save together, once both are filled in or both are empty.");
  }
  // In a vault each project gets a folder of its own, unless you named one. Back in the project it is the usual one.
  function moveBrain(r, vault) {
    r.brain.vault = vault;
    if (vault && r.brain.folder === "AI Office" && settings.ownFolder) r.brain.folder = settings.ownFolder;
    else if (!vault && r.brain.folder === settings.ownFolder) r.brain.folder = "AI Office";
  }
  // What each box changes in the saved settings. One that can't be read throws what's wrong with it.
  var SET = {
    replies: function (r) { r.chat.replies = $("replies").value; },
    approvePlan: function (r) { r.approvePlan = tick("approvePlan"); },
    brakeOn: setBrake, brakeAt: setBrake,
    warnAt: function (r) { r.usage.warnAt = whole("warnAt", 1, 100); },
    swapAt: function (r) { r.usage.swapAt = text("swapAt") ? whole("swapAt", 1, 100) : null; },
    swapOnLimit: function (r) { r.swapOnLimit = tick("swapOnLimit"); },
    qaTests: function (r) { qaOf(r).tests = tick("qaTests"); },
    qaPictures: function (r) { qaOf(r).pictures = tick("qaPictures"); },
    qaBrowser: function (r) { qaOf(r).browser = tick("qaBrowser"); },
    qaStart: setPage, qaUrl: setPage,
    testcmd: function (r) { r.test = text("testcmd"); },
    deploycmd: function (r) { r.deploy = r.deploy || {}; r.deploy.command = text("deploycmd"); },
    autoship: function (r) { r.tickets = r.tickets || {}; r.tickets.autoShip = tick("autoship"); },
    vault: function (r) { moveBrain(r, text("vault")); },
    folder: function (r) { r.brain.folder = text("folder") || "AI Office"; },
    budget: function (r) { r.brain.memoryBudget = whole("budget", 0, 1000000); },
    agentFiles: function (r) { r.brain.agentFiles = tick("agentFiles"); },
    learn: function (r) { r.brain.learn = tick("learn"); },
    keepSent: function (r) { r.brain.keepSent = tick("keepSent"); },
    savingOn: function (r) { savingOf(r).on = tick("savingOn"); },
    savingLight: function (r) { savingOf(r).lightStart = tick("savingLight"); },
    savingOne: function (r) { savingOf(r).oneSession = tick("savingOne"); },
    runTokens: function (r) { savingOf(r).runTokens = tokens("runTokens", true); },
    pmon: function (r) { pmOf(r).on = tick("pmon"); },
    pmsmall: function (r) { pmOf(r).limits.small = tokens("pmsmall"); },
    pmnormal: function (r) { pmOf(r).limits.normal = tokens("pmnormal"); },
    pmcount: function (r) { pmOf(r).countBy = $("pmcount").value; },
    pmalways: function (r) { pmOf(r).alwaysQa = $("pmalways").value.split(",").map(function (x) { return x.trim(); }).filter(Boolean); },
    pmdevs: function (r) { pmOf(r).maxDevs = whole("pmdevs", 1, 4); },
    pmbuilds: function (r) { pmOf(r).pmBuildsNormal = tick("pmbuilds"); },
    pmbest: function (r) { pmOf(r).best = tick("pmbest"); },
    pmrules: function (r) { pmOf(r).rules = $("pmrules").value.trim(); },
    pmqa: function (r) { pmOf(r).qa = tick("pmqa"); },
    pmextras: function (r) { pmOf(r).extrasWhenNeeded = tick("pmextras"); },
    pmchat: function (r) { pmOf(r).chatAlone = tick("pmchat"); },
    pmretries: function (r) { pmOf(r).retries = whole("pmretries", 0, 3); },
    pmfixes: function (r) { pmOf(r).fixRounds = whole("pmfixes", 0, 3); },
    pmmodel: function (r) { pmOf(r).pmModel = text("pmmodel") || "sonnet"; },
    pmworkermodel: function (r) { pmOf(r).workerModel = text("pmworkermodel") || "sonnet"; },
    pmqamodel: function (r) { pmOf(r).qaModel = text("pmqamodel"); },
    pmlight: function (r) { pmOf(r).lightStart = tick("pmlight"); },
    pmdiff: function (r) { pmOf(r).qaDiffOnly = tick("pmdiff"); },
    phases: function (r) {
      r.phases = Array.prototype.map.call($("phases").querySelectorAll("tr"), function (tr) {
        var get = function (k) { return tr.querySelector("[data-k=" + k + "]"); };
        var out = { name: get("name").value.trim(), kind: get("kind").value, maxRounds: Number(get("maxRounds").value), worktree: get("worktree").checked };
        if (r.team) {
          var old = r.phases.filter(function (p) { return p.name === out.name; })[0] || {};
          out.review = get("review").checked; out.reviewer = old.reviewer || null;
          if (old.author) out.author = old.author;
        } else { out.author = get("author").querySelector("select").value; out.reviewer = get("reviewer").querySelector("select").value || null; }
        return out;
      });
    }
  };
  // Boxes that are saved as one.
  var TOGETHER = [["qaStart", "qaUrl"], ["brakeOn", "brakeAt"]];
  // The changes that ask first, by what they set off: r is the settings with the change, was is without it.
  function settingAsks(id, r, was) {
    var ships = r.tickets && r.tickets.autoShip;
    if (id === "autoship" && ships) return "Keep, push and deploy finished tickets without asking you? Tickets that QA and the project manager approve go out by themselves" + (r.deploy && r.deploy.command ? ", and this runs each time: " + r.deploy.command : "") + ". Critical ones still wait for you.";
    if (id === "deploycmd" && ships && r.deploy.command) return "Tickets ship without asking you, so this command will run by itself: " + r.deploy.command + ". Use it?";
    if (id === "vault" || id === "folder") return "Keep the shared memory in " + (r.brain.vault || "this project") + ", in the folder " + r.brain.folder + ", from now on? The notes you have stay in " + (was.brain.vault || "this project") + ", in " + was.brain.folder + ".";
    return "";
  }
  // One save at a time, each on top of the one before it.
  var saving = Promise.resolve(), undoTo = null;
  function inTurn(go) { return (saving = saving.then(go, go)); }
  function putSettings(recipe) {
    var from = current;
    undoTo = null;
    return api("PUT", "/api/projects/" + from + "/settings", { recipe: recipe }).then(function (s) {
      if (current !== from) return;
      settings = s; planFor = null; $("planbox").hidden = true;
      showPlan(boxesPlan()); showPmNote(); renderLimiter(); renderTools(); loadProjects().catch(function () {});
    });
  }
  // Says how it went right under the box.
  function setNote(id, said, good) {
    var el = $(id), at = id === "phases" ? el.closest("table") : el.closest("label") || el.closest(".row") || el;
    if (at) at.insertAdjacentElement("afterend", $("setnote"));
    say("setsaid", said, good); $("setundo").hidden = !undoTo; $("setnote").hidden = !said;
  }
  // The look belongs to this computer, not to a project. The office is a page of its own, so it gets it too.
  $("look").value = document.documentElement.getAttribute("data-look") || "system";
  $("look").addEventListener("change", function () {
    var look = $("look").value;
    api("PUT", "/api/look", { look: look }).then(function () {
      var pages = [document]; try { pages.push($("office").contentWindow.document); } catch (e) {}
      pages.forEach(function (d) { if (look === "system") d.documentElement.removeAttribute("data-look"); else d.documentElement.setAttribute("data-look", look); });
      undoTo = null; setNote("look", "Saved.", true);
    }).catch(function (err) { undoTo = null; setNote("look", err.message); });
  });
  function saveSetting(id) {
    var from = current;
    return inTurn(function () {
      if (current !== from || !settings) return;
      var was = settings.recipe, r = clone(was), ids = TOGETHER.filter(function (g) { return g.indexOf(id) >= 0; })[0] || [id];
      try { SET[id](r); } catch (err) { undoTo = null; return setNote(id, err.message); }
      var sent = ids.map(function (k) { return unsaved[k]; });
      var done = function () { if (id === "phases") unsavedSteps = null; ids.forEach(function (k, i) { if (unsaved[k] === sent[i]) delete unsaved[k]; }); showUnsaved(); };
      if (JSON.stringify(r) === JSON.stringify(was)) return done(), setNote(id, "");
      var ask = settingAsks(id, r, was);
      if (ask && !confirm(ask)) { done(); renderSettings(); return setNote(id, ""); }
      return putSettings(r).then(function () {
        if (current !== from) return;
        done(); undoTo = { id: id, recipe: was }; setNote(id, "Saved.", true);
      }, function (err) {
        if (current !== from) return;
        // You said no to its question: the box goes back to what is saved.
        if (err.code === "no") { done(); renderSettings(); return setNote(id, ""); }
        setNote(id, err.message);
      });
    });
  }

  // ---- team ----
  var ROLES = ["plan", "code", "review", "answer"];
  var draft = null;
  // Agents a member can run on: the project's own, then the ones your providers offer (added when you save).
  function newAgents() { return (settings && settings.newAgents) || []; }
  function memberAgentById(id) { return agentById(id) || newAgents().filter(function (a) { return a.id === id; })[0] || null; }
  // An office works on its main agent's AI, so the others there pick only from that one. "" is a worker with no office picked.
  function aiOf(a) { return a ? a.provider || a.type : ""; }
  function mainOf(office) { var first = teamOffices()[0]; return ((settings && settings.mains) || {})[office || (first ? first.id : "dev")] || null; }
  function sameAi(cli, m) {
    var main = m && mainOf(m.office); if (!main || main.name === m.name) return function () { return true; };
    var ai = aiOf(memberAgentById(main.cli));
    return function (a) { return a.id === cli || aiOf(a) === ai; };
  }
  function agentOptions(cli, m) {
    var ok = sameAi(cli, m);
    var own = agentList().filter(ok).map(function (a) {
      return '<option value="' + esc(a.id) + '"' + (cli === a.id ? " selected" : "") + ">" + esc(cliLabel(a)) + "</option>";
    }).join("");
    var extra = newAgents().filter(ok);
    if (!extra.length) return own;
    return own + '<optgroup label="From your AI providers">' + extra.map(function (a) {
      return '<option value="' + esc(a.id) + '"' + (cli === a.id ? " selected" : "") + ">" + esc(cliLabel(a) + (a.keyReady ? "" : ", add its key in Settings")) + "</option>";
    }).join("") + "</optgroup>";
  }
  // In one session the first member who plans does the others' part too, so its model counts for more than planning.
  function pmModelNote(m) {
    var r = settings.recipe, first = teamOffices()[0], at = function (x) { return x.office || (first && first.id) || ""; };
    var pm = draft.members.filter(function (x) { return at(x) === at(m) && x.roles.indexOf("plan") >= 0; })[0];
    if (!r.pm || !r.pm.on || !r.saving.oneSession || pm !== m) return "";
    return '<div class="help">Works for the whole team in one session: this model also builds tickets' + (r.pm.chatAlone ? " and answers chat questions with no @name" : "") + ".</div>";
  }
  // An agent's line: its name, what it does and what runs it. A job the app knows has a line of its own.
  function jobOf(m) {
    var key = function (x) { return String(x || "").toLowerCase().replace(/[^a-z]/g, ""); };
    var r = m.title && roles().filter(function (x) { return key(x.title) === key(m.title); })[0];
    return r ? r.summary : (/^.*?[.!?](?=\s|$)/.exec(m.about || "") || [m.about])[0] || m.title || "No job yet";
  }
  function modelWord(cli, model) {
    var sp = splitSpec(model), hit = sp.model && findModel(cli, sp.model); if (!hit) return sp.model;
    var v = famOf(cli, hit.fam).versions.filter(function (x) { return x.id === hit.ver; })[0];
    return hit.fam + (v ? " " + v.label : "");
  }
  function lineHtml(m) {
    var a = memberAgentById(m.cli), office = teamOffices().length > 1 && officeName(m.office);
    var rests = settings.limiter && settings.limiter.resting.indexOf(m.name) >= 0;
    return "<b>" + esc(m.name || "New agent") + "</b><span>" + esc(jobOf(m)) + "</span>" + (rests ? "<i>rests</i>" : "") + "<small>" + esc([a ? cliLabel(a) : m.cli, modelWord(m.cli, m.model), office].filter(Boolean).join(", ")) + "</small>";
  }
  function officeName(id) { return (teamOffices().filter(function (o) { return o.id === id; })[0] || teamOffices()[0]).name; }
  function memberRow(m, i, open) {
    open = open || !m.name;
    var cli = memberAgentById(m.cli) ? m.cli : "claude";
    // The member's office rides along on the row, so saving the team keeps it.
    return '<tr class="memhead"><td colspan="8"><button type="button" data-line aria-expanded="' + !!open + '">' + lineHtml(m) + "</button></td></tr>" +
      '<tr data-i="' + i + '"' + (open ? "" : " hidden") + (m.office ? ' data-office="' + esc(m.office) + '"' : "") + ">" +
      '<td><input data-k="name" value="' + esc(m.name) + '" placeholder="Give it a name, like Nova" aria-label="Agent name"></td>' +
      '<td><select data-k="cli" aria-label="AI that runs it">' + agentOptions(cli, m) + "</select></td>" +
      '<td data-k="modelcell">' + pickerHtml(cli, m.model, "member-model-" + i, "Default model", "Model for " + (m.name || "this member")) + pmModelNote(m) + "</td>" +
      ROLES.map(function (r) { return '<td class="role" data-label="' + { plan: "Plans", code: "Builds", review: "Checks", answer: "Answers" }[r] + '"><input type="checkbox" data-role="' + r + '"' + (m.roles.indexOf(r) >= 0 ? " checked" : "") + ' aria-label="' + r + '"></td>'; }).join("") +
      '<td><button type="button" data-drop>Remove</button></td></tr>' +
      '<tr class="memmore" data-more="' + i + '"' + (open ? "" : " hidden") + '><td colspan="8">' +
      '<div class="jobline">' +
      '<label>Job title<input data-k="title" maxlength="40" value="' + esc(m.title || "") + '" placeholder="For example: Front-end developer"><span class="rolehint" data-hint hidden></span></label>' +
      '<label>Also handles (words, separated by commas)<input data-k="focus" value="' + esc((m.focus || []).join(", ")) + '" placeholder="For example: payments, src/admin"></label>' +
      (teamOffices().length > 1 ? '<label>Works in<select data-k="office">' + officeOptions(teamOffices(), m.office && m.office !== teamOffices()[0].id ? m.office : "") + "</select></label>" : "") + "</div>" +
      profileHtml(m, "member-" + i) + "</td></tr>";
  }
  function readMembers() {
    return Array.prototype.map.call($("members").querySelectorAll("tr[data-i]"), function (tr) {
      var q = function (k) { return tr.querySelector("[data-k=" + k + "]"); };
      var more = tr.nextElementSibling && tr.nextElementSibling.classList.contains("memmore") ? tr.nextElementSibling : null;
      var pr = readProfile(more);
      var title = more ? blank(more.querySelector("[data-k=title]").value) : null;
      var focus = more ? more.querySelector("[data-k=focus]").value.split(",").map(function (w) { return w.trim(); }).filter(Boolean).slice(0, 12) : [];
      return {
        name: q("name").value.trim(), title: title, focus: focus, cli: q("cli").value, model: pickerValue(tr.querySelector(".mpick")),
        roles: ROLES.filter(function (r) { return tr.querySelector("[data-role=" + r + "]").checked; }),
        skills: pr.skills, about: pr.about, git: pr.git,
        office: more && more.querySelector("[data-k=office]") ? more.querySelector("[data-k=office]").value || undefined : tr.getAttribute("data-office") || undefined
      };
    });
  }
  function dropMember(tr) {
    var more = tr.nextElementSibling;
    if (more && more.classList.contains("memmore")) more.remove();
    tr.previousElementSibling.remove();
    tr.remove();
  }
  // ---- how each office works together: lead planner, most at once and backups ----
  // The team's own values are the main office's; other offices keep theirs on the office in ai-connectors.yaml.
  function teamOffices() { return (settings && settings.recipe.offices) || []; }
  var officeSets = {}, setsFor = "";
  function here(members) {
    var list = teamOffices(); if (list.length < 2) return members;
    var want = setsFor || list[0].id;
    return members.filter(function (m) { return (m.office || list[0].id) === want; });
  }
  function stashSets() { officeSets[setsFor] = { leadPlanner: $("leadplanner").value || null, maxAtOnce: $("maxatonce").value, backups: readBackups() }; }
  function showSets() {
    var s = officeSets[setsFor] || { leadPlanner: null, maxAtOnce: "", backups: {} }, ms = here(readMembers());
    renderLead(ms, s.leadPlanner); renderBackups(ms, s.backups || {});
    $("maxatonce").value = s.maxAtOnce || (setsFor ? "" : 4);
    $("maxatonce").placeholder = setsFor ? "Same as " + teamOffices()[0].name : "";
  }
  function startSets() {
    var list = teamOffices();
    officeSets = { "": { leadPlanner: draft.leadPlanner, maxAtOnce: draft.maxAtOnce, backups: draft.backups || {} } };
    list.slice(1).forEach(function (o) { officeSets[o.id] = { leadPlanner: o.leadPlanner || null, maxAtOnce: o.maxAtOnce || "", backups: o.backups || {} }; });
    if (!officeSets[setsFor]) setsFor = "";
    $("teamoffice").innerHTML = officeOptions(list, setsFor);
    $("teamoffice").hidden = $("teamofficelbl").hidden = list.length < 2;
  }
  // The offices with the values picked for each; a lead planner or backup who left that office is let go.
  function officesWithSets(r, members) {
    stashSets();
    var list = r.offices || [];
    return list.map(function (o, i) {
      if (!i) return o;
      var s = officeSets[o.id] || {}, names = members.filter(function (m) { return m.office === o.id; }).map(function (m) { return m.name; });
      var q = clone(o), b = {};
      q.leadPlanner = s.leadPlanner && names.indexOf(s.leadPlanner) >= 0 ? s.leadPlanner : null;
      Object.keys(s.backups || {}).forEach(function (k) { if (names.indexOf(s.backups[k]) >= 0) b[k] = s.backups[k]; });
      q.backups = b;
      if (Number(s.maxAtOnce) > 0) q.maxAtOnce = Number(s.maxAtOnce); else delete q.maxAtOnce;
      return q;
    });
  }
  $("teamoffice").addEventListener("change", function () { stashSets(); setsFor = $("teamoffice").value; showSets(); });
  function renderLead(members, lead) {
    var planners = members.filter(function (m) { return m.name && m.roles.indexOf("plan") >= 0; });
    $("leadplanner").innerHTML = '<option value="">The first planner</option>' + planners.map(function (m) {
      return '<option' + (m.name === lead ? " selected" : "") + ">" + esc(m.name) + "</option>";
    }).join("");
  }
  function renderBackups(members, backups) {
    ROLES.forEach(function (r) {
      var sel = $("backup-" + r), keep = backups ? backups[r] : sel.value;
      sel.innerHTML = '<option value="">No backup: anyone with usage left stands in</option>' + members.filter(function (m) { return m.name; }).map(function (m) {
        return "<option" + (m.name === keep ? " selected" : "") + ">" + esc(m.name) + "</option>";
      }).join("");
    });
  }
  function readBackups() {
    var out = {};
    ROLES.forEach(function (r) { var v = $("backup-" + r).value; if (v) out[r] = v; });
    return out;
  }
  function renderTeam(fresh) {
    if (!settings) return;
    // Every saved change to the team ends up here, so the office seats it right away.
    if (!fresh) { try { $("office").contentWindow.postMessage({ type: "ai-connectors:team" }, location.origin); } catch (e) {} }
    if (!fresh) teamChanged();
    // A team you're changing stays as you left it until you save it or undo it.
    if (fresh) teamTouched(); else if (unsavedTeam) return;
    var t = fresh || settings.recipe.team;
    draft = t ? clone(t) : { members: [], leadPlanner: null, mergePlans: "auto", maxAtOnce: 4, backups: {} };
    if (!fresh || fresh !== presetShown) { $("presetinfo").hidden = true; presetShown = null; }
    $("noteam").hidden = !!t;
    $("emptyteam").hidden = !t || draft.members.length > 0;
    $("teamoff").hidden = !settings.recipe.team;
    if (!fresh) closeRolePick();
    // Drawing the team again leaves the agents you had open as they were.
    var open = Array.prototype.map.call($("members").querySelectorAll('[data-line][aria-expanded="true"] b'), function (b) { return b.textContent; });
    $("members").innerHTML = draft.members.map(function (m, i) { return memberRow(m, i, open.indexOf(m.name) >= 0); }).join("");
    startSets();
    showSets();
    $("mergeplans").value = draft.mergePlans;
    showTeamNotes(fresh);
    renderOffices();
    if (!fresh) teamSeen = teamShown();
  }
  $("oneagentgo").addEventListener("click", function () {
    var from = current;
    inTurn(function () { if (current === from) return api("POST", "/api/projects/" + from + "/oneagent", {}); }).then(function (s) {
      if (!s || current !== from) return;
      forgetTeam(); settings = s; renderAgents(); renderSettings(); renderTeam(); teamSay("Each office runs on one main agent now.", true);
      return loadProjects();
    }).catch(function (err) { teamSay(err.message); });
  });
  $("addfive").addEventListener("click", function () {
    var from = current;
    $("addfive").disabled = true;
    inTurn(function () { if (current === from) return api("POST", "/api/projects/" + from + "/offices", {}); }).then(function (s) {
      if (!s || current !== from) return;
      settings = s; renderAgents(); renderSettings(); renderTeam(); teamSay(s.lines.join(" "), true);
      return loadProjects();
    }).catch(function (err) { teamSay(err.message); }).then(function () { $("addfive").disabled = false; });
  });
  function showTeamNotes(fresh) {
    var lacks = (!fresh && settings.missingOffices) || [];
    $("addfive").hidden = $("addfivesay").hidden = !lacks.length;
    $("addfivesay").textContent = lacks.length ? "Adds " + wordList(lacks) + ", with nobody in them. Your workers stay where they are." : "";
    // Who rests on a small plan says so on its line, which only the saved team knows.
    var lines = $("members").querySelectorAll("[data-line]");
    if (!fresh) readMembers().forEach(function (m, i) { if (lines[i]) lines[i].innerHTML = lineHtml(m); });
    var mixed = (!fresh && settings.mixed) || [];
    $("oneagent").hidden = !mixed.length;
    $("oneagenttext").textContent = mixed.join(" and ") + (mixed.length === 1 ? " doesn't" : " don't") + " run on one main agent yet. The project manager can run the office, with the others working for it on the same AI.";
    $("teamnotes").innerHTML = (fresh ? [] : settings.teamNotes || []).map(function (n) { return "<li>" + esc(n) + "</li>"; }).join(""); }
  // ---- the team saves itself: a tick or a menu right away, a box when you leave it ----
  // teamSeen: the team on the page when it was last the saved one.
  var teamSeen = "";
  function teamShown() { stashSets(); return JSON.stringify([readMembers(), officeSets, $("mergeplans").value]); }
  function teamSay(text, good) {
    say("teammsg", text, good);
    $("teamundo").hidden = !text || !((undoTo && undoTo.id === "team") || ((unsavedTeam || unsavedAgents) && !presetShown));
    $("teambar").classList.toggle("on", !!text);
  }
  function teamRecipe(members, base) {
    var offs = officesWithSets(settings.recipe, members), main = officeSets[""];
    var r = recipeWithTeam(members, { leadPlanner: main.leadPlanner, mergePlans: $("mergeplans").value, maxAtOnce: main.maxAtOnce, backups: main.backups }, base);
    if (offs.length) r.offices = offs;
    return r;
  }
  function unnamed(members) { return members.some(function (m) { return !m.name; }) ? "Give every agent a name, and the team is saved." : ""; }
  // Call it in turn, like every save. done: what to forget once it's saved.
  function putTeam(recipe, said, done) {
    var from = current, was = settings.recipe, p = proj();
    var busy = p && (p.running || p.offices.some(function (o) { return o.running; }));
    return putSettings(recipe).then(function () {
      if (current !== from) return;
      done(); undoTo = { id: "team", recipe: was };
      // A PM on another AI took the office along, so the page shows the team as it was saved.
      if (recipe.team && settings.recipe.team && JSON.stringify(recipe.team.members.map(function (m) { return [m.name, m.cli]; })) !== JSON.stringify(settings.recipe.team.members.map(function (m) { return [m.name, m.cli]; }))) { forgetTeam(); renderTeam(); }
      // The office seats a changed team right away.
      try { $("office").contentWindow.postMessage({ type: "ai-connectors:team" }, location.origin); } catch (e) {}
      teamChanged(); showTeamNotes();
      $("noteam").hidden = !!settings.recipe.team; $("teamoff").hidden = !settings.recipe.team;
      teamSay(said + (busy ? " The ticket that's running keeps the team it started with. This counts from the next one." : ""), true);
      return true;
    }, function (err) {
      if (current !== from) return;
      // You said no: the page goes back to the team as it is saved.
      if (err.code === "no" && !presetShown) { forgetTeam(); renderTeam(); }
      teamSay(err.message);
    });
  }
  // A ready-made team you're looking at waits for its button, and an agent without a name for its name.
  function saveTeam(said) {
    var from = current;
    return inTurn(function () {
      if (current !== from || !settings || presetShown) return;
      var members = readMembers(), now = teamShown(), first = !settings.recipe.team;
      if (now === teamSeen) { forgetTeam(); return teamSay(""); }
      if (unnamed(members)) return teamSay(unnamed(members));
      return putTeam(teamRecipe(members), said || "Saved.", function () {
        teamSeen = now; if (teamShown() === now) forgetTeam();
        if (first) { renderAgents(); $("emptyteam").hidden = members.length > 0; }
      });
    });
  }
  $("members").addEventListener("change", function (e) {
    // Another CLI has other models: start its menu over, keeping the effort.
    if (e.target.getAttribute("data-k") === "cli") {
      var tr = e.target.closest("tr"), cell = tr.querySelector("[data-k=modelcell]"), eff = splitSpec(pickerValue(cell.querySelector(".mpick"))).effort;
      cell.innerHTML = pickerHtml(e.target.value, eff ? ":" + eff : null, "member-model-" + tr.getAttribute("data-i"), "Default model", "Model for " + (tr.querySelector("[data-k=name]").value || "this member"));
    }
    renderLead(here(readMembers()), $("leadplanner").value);
    renderBackups(here(readMembers()), readBackups());
  });
  $("members").addEventListener("click", function (e) {
    if (!e.target.hasAttribute("data-drop")) return;
    var tr = e.target.closest("tr"), name = tr.querySelector("[data-k=name]").value.trim();
    if (name && !presetShown && !confirm("Remove " + name + " from the team? Its job, skills and description go too.")) return;
    dropMember(tr); teamTouched();
    renderLead(here(readMembers()), $("leadplanner").value); renderBackups(here(readMembers()), readBackups());
    saveTeam(name && "Removed " + name + ".");
  });
  // Press an agent's line to open or close it. What you change shows on the line right away.
  $("members").addEventListener("click", function (e) {
    var b = e.target.closest("[data-line]"); if (!b) return;
    var tr = b.closest("tr").nextElementSibling, open = tr.hidden;
    tr.hidden = tr.nextElementSibling.hidden = !open; b.setAttribute("aria-expanded", String(open));
  });
  ["input", "change"].forEach(function (type) { $("members").addEventListener(type, function () {
    var lines = $("members").querySelectorAll("[data-line]");
    readMembers().forEach(function (m, i) { lines[i].innerHTML = lineHtml(m); });
  }); });
  // ---- adding an agent: pick a job and the app fills in its roles, skills and how it works ----
  function roles() { return (settings && settings.roles) || []; }
  function roleById(id) { return roles().filter(function (r) { return r.id === id; })[0] || null; }
  // The same order the app suggests in: someone to plan, someone to build, someone to check, then specialists.
  function nextRoleId(members) {
    var first = { plan: "pm", code: "fullstack", review: "reviewer" };
    var lacking = ["plan", "code", "review"].filter(function (r) { return !members.some(function (m) { return m.roles.indexOf(r) >= 0; }); })[0];
    if (lacking) return first[lacking];
    var titles = members.map(function (m) { return String(m.title || "").toLowerCase(); });
    var next = ["frontend", "backend", "qa", "designer", "devops"].filter(function (id) { var r = roleById(id); return r && titles.indexOf(r.title.toLowerCase()) < 0; })[0];
    return next || "fullstack";
  }
  // The job whose words match what was typed, like "front end dev"; the longest match wins.
  function matchRole(text) {
    var t = " " + String(text || "").toLowerCase().replace(/[^a-z0-9/+-]+/g, " ").trim() + " ", best = null, len = 0;
    if (!t.trim()) return null;
    roles().forEach(function (r) { (r.keywords || []).forEach(function (k) { if (k.length > len && t.indexOf(" " + k + " ") >= 0) { best = r; len = k.length; } }); });
    return best;
  }
  function freeName(r, taken) {
    var used = taken.map(function (n) { return n.toLowerCase(); });
    var free = r.names.filter(function (n) { return used.indexOf(n.toLowerCase()) < 0; })[0];
    if (free) return free;
    for (var i = 2; ; i++) { var n = r.names[0] + " " + i; if (used.indexOf(n.toLowerCase()) < 0) return n; }
  }
  function roleCard(r, suggested) {
    var sk = (r.skills || []).filter(function (k) { return k.ticked; }).map(function (k) { return k.name; });
    return '<button type="button" class="rolecard' + (suggested ? " sugg" : "") + '" data-role-id="' + esc(r.id) + '">' +
      (suggested ? '<span class="tagline">Suggested next</span>' : "") +
      "<b>" + esc(r.title) + "</b><small>" + esc(r.summary) + "</small>" +
      '<span class="rs">' + esc(r.roles.map(function (x) { return x === "code" && r.office ? "does the work" : ROLE_WORD[x] || x; }).join(", ")) + (sk.length ? " · skills: " + esc(sk.join(", ")) : "") + "</span></button>";
  }
  var ROLE_WORD = { plan: "plans", code: "builds", review: "checks", answer: "answers questions" };
  function openRolePick() {
    var members = readMembers(), next = nextRoleId(members), list = jobsFor(roles(), officeMembers(members, ""), true);
    var sugg = roleById(next);
    $("rolepick").innerHTML = "<h3>What should the new agent do?</h3>" +
      '<div class="help">Pick a job; its roles and skills are filled in.</div>' +
      '<div class="rolegrid">' + (sugg ? roleCard(sugg, true) : "") + list.filter(function (r) { return r.id !== next; }).map(function (r) { return roleCard(r, false); }).join("") + "</div>" +
      '<div class="row"><button type="button" data-role-id="">Start blank</button><button type="button" id="rolecancel">Cancel</button></div>';
    $("rolepick").hidden = false;
    var b = $("rolepick").querySelector(".rolecard"); if (b) b.focus();
  }
  function closeRolePick() { $("rolepick").hidden = true; $("rolepick").innerHTML = ""; }
  function nextRow() {
    var n = 0;
    $("members").querySelectorAll("tr[data-i]").forEach(function (tr) { n = Math.max(n, Number(tr.getAttribute("data-i")) + 1); });
    return n;
  }
  // A new worker starts on its office's AI, and the first one in an office on the main office's.
  function startCli(office) {
    var main = mainOf(office) || mainOf(), pick = settings && settings.noAgents && guide.project === current ? guide.ai : null;
    // The AI you picked first. A provider runs through its first agent that can change files.
    var by = pick && newAgents().filter(function (a) { return a.provider === pick && a.type !== "custom-api"; })[0];
    if (by) return by.id;
    if (pick === "claude" || pick === "codex") return pick;
    return (main && main.cli) || (settings && settings.onlyAgent) || "claude";
  }
  function addAgentRow(r) {
    var n = nextRow();
    var taken = readMembers().map(function (m) { return m.name; });
    var m = r
      ? { name: freeName(r, taken), title: r.title, focus: (r.focus || []).slice(), cli: startCli(), model: null, roles: r.roles.slice(),
          skills: (r.skills || []).filter(function (k) { return k.ticked; }).map(function (k) { return k.name; }), about: r.about, git: !!r.git }
      : { name: "", title: null, focus: [], cli: startCli(), model: null, roles: [], skills: [], about: null };
    $("members").insertAdjacentHTML("beforeend", memberRow(m, n, true));
    $("emptyteam").hidden = true; teamTouched();
    var row = $("members").querySelector('tr[data-i="' + n + '"]');
    renderLead(here(readMembers()), $("leadplanner").value);
    renderBackups(here(readMembers()), readBackups());
    if (row) { var box = row.querySelector("[data-k=name]"); box.focus(); box.select(); }
    if (!r) return teamSay("Name the new agent and pick its roles. It's saved once it has a name.", true);
    if (!presetShown) saveTeam("Added " + m.name + ", the " + r.title + ". Rename it or change what runs it here.");
  }
  $("addmember").addEventListener("click", function () { if ($("rolepick").hidden) openRolePick(); else closeRolePick(); });
  // ---- the first-run guide: pick the AI, paste its key if it needs one, take a starter team, then a first task ----
  var guide = { ai: null, project: null }, firstTask = null;
  function guideChoices() {
    // With only one of them on this computer, the other choices wait until you install it.
    var alone = toolsKnown && toolsKnown.alone, no = alone === "claude" ? "Codex" : "Claude Code";
    var out = [{ id: "claude", label: "Claude Code" }, { id: "codex", label: "Codex" }].map(function (c) {
      if (alone && c.id !== alone) { c.off = no + " isn't on this computer"; }
      return c;
    }).sort(function (a, b) { return (a.off ? 1 : 0) - (b.off ? 1 : 0); });
    ((settings && settings.offices) || []).forEach(function (o) { out.push({ id: o.id, label: o.label, provider: o }); });
    return out;
  }
  // The list is about the main office, so it steps aside while the chat goes to another one that has someone.
  function showGuide() { var p = proj(); $("noagents").hidden = !hiring() || (!p.noAgents && !!$("toOffice").value); renderGuide(); }
  $("toOffice").addEventListener("change", function () { showGuide(); renderChat(); });
  // Drawn again only when something changed, so the keyboard stays on the button it was on.
  function draw(id, html) { if ($(id).innerHTML === "" || $(id).getAttribute("data-key") !== html) { $(id).innerHTML = html; $(id).setAttribute("data-key", html); } }
  function renderGuide() {
    if ($("noagents").hidden) return;
    if (!settings || guide.project !== current) {
      var id = current;
      guide.project = current; guide.ai = null;
      api("GET", "/api/projects/" + id + "/settings").then(function (s) { if (id === current) { settings = s; renderGuide(); } }).catch(function () {});
      return;
    }
    if (!guide.ai && toolsKnown && toolsKnown.alone) guide.ai = toolsKnown.alone;
    var list = guideChoices(), pick = list.filter(function (c) { return c.id === guide.ai; })[0] || null;
    draw("gAI", list.map(function (c) { return '<button type="button" data-ai="' + esc(c.id) + '" aria-pressed="' + (c.id === guide.ai ? "true" : "false") + '"' + (c.off ? ' disabled title="' + esc(c.off) + '"' : "") + ">" + esc(c.label) + "</button>"; }).join(""));
    var team = (settings.recipe.team || { members: [] }).members, p = proj(), office = p.offices[0] ? p.offices[0].name : "This project";
    var inIt = officeMembers(team, ""), ready = !lacks(inIt, "plan"), small = settings.limiter && settings.limiter.on && !(!team.length && pick && pick.provider);
    $("hirehead").textContent = ready ? office + ": Ready for tickets" : office + ": Needs a project manager";
    $("hireclose").hidden = !ready; $("gAIStep").hidden = !!team.length;
    var needsKey = !team.length && !!(pick && pick.provider && !pick.provider.keyReady);
    $("gKeyStep").hidden = !needsKey;
    if (needsKey) { $("gKeyTitle").textContent = "2. Paste your " + pick.label + " API key"; $("gKey").placeholder = "Your " + pick.label + " API key, kept on this computer"; }
    $("gTeamStep").hidden = !team.length && (!pick || needsKey);
    $("gTeamTitle").textContent = team.length ? "Workers" : (pick && pick.provider ? "3" : "2") + ". Hire for " + office;
    draw("hirelist", HIRE.map(function (h) {
      var who = inIt.filter(function (m) { return m.roles.indexOf(h.role) >= 0; })[0];
      return "<li><span>" + esc(h.name) + "</span><small>" + (h.role === "plan" ? (small || lacks(inIt, "code") ? "Needed first. Plans and builds" : "Needed first. Plans the work") : "Optional. " + h.does) + "</small>" +
        (who ? '<span class="act in">' + esc(who.name) + " is in</span>" : '<button type="button" class="act' + (h.role === "plan" ? " primary" : "") + '" data-hirejob="' + h.job + '" aria-label="Add a ' + esc(h.name) + '">Add</button>') + "</li>";
    }).join(""));
    // The rest is offered once the office can take a ticket.
    $("hiremore").hidden = !ready;
    draw("hiremore", [["designer", "Add a designer"], ["devops", "Add DevOps"], ["frontend", "Add another developer"]].map(function (x) { return '<button type="button" data-hirejob="' + x[0] + '">' + x[1] + "</button>"; }).join(""));
    $("hirenote").textContent = small ? "On your plan the project manager works alone, with a small check after. A developer uses more of your limit and asks first." : "";
    $("gReady").hidden = !!team.length;
    $("gTeamHelp").textContent = !pick ? "" : pick.provider
      ? "A project manager, developers, a designer, QA and DevOps, all on " + pick.label + "."
      : small ? "One project manager on " + pick.label + ", who builds too." : "A project manager, a developer and a reviewer, all on " + pick.label + ".";
  }
  // What the main office is hired for, the needed one first.
  var HIRE = [{ role: "plan", job: "pm", name: "Project manager" }, { role: "code", job: "fullstack", name: "Developer", does: "Builds features" }, { role: "review", job: "qa", name: "QA", does: "Checks the work" }];
  function lacks(members, role) { return !members.some(function (m) { return m.roles.indexOf(role) >= 0; }); }
  $("noagents").addEventListener("click", function (e) { var b = e.target.closest("[data-hirejob]"); if (b) openQuickAdd("", b.getAttribute("data-hirejob")); });
  $("hireclose").addEventListener("click", function () { keep("aic.hire." + current, null); renderProjects(); renderChat(); });
  // Until there is a project manager, the main office is offered only the first three jobs.
  function jobsFor(list, inIt, main) { return hiring() && main && lacks(inIt, "plan") ? list.filter(function (r) { return HIRE.some(function (h) { return h.job === r.id; }); }) : list; }
  $("gAI").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-ai]"); if (!b) return;
    guide.ai = b.getAttribute("data-ai"); say("gMsg", ""); renderGuide();
    var f = $("gKeyStep").hidden ? $("hirelist").querySelector("button") : $("gKey"); if (f) f.focus();
  });
  $("gKeyForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var key = $("gKey").value.trim(); if (!key) return say("gMsg", "Paste the key first.");
    api("PUT", "/api/projects/" + current + "/keys/" + encodeURIComponent(guide.ai), { key: key }).then(function () {
      $("gKey").value = ""; $("gKeySay").textContent = "";
      return api("GET", "/api/projects/" + current + "/settings").then(function (s) { settings = s; renderGuide(); say("gMsg", "Key saved on this computer.", true); });
    }).catch(function (err) { say("gMsg", err.message); });
  });
  // Three members the app suggests first, on the AI you picked: someone to plan, someone to build, someone to check.
  function starterMembers(ai) {
    var taken = [];
    // A small plan starts with one agent, and a small check that needs no worker of its own.
    var alone = settings.limiter && settings.limiter.on;
    return (alone ? ["pm"] : ["pm", "fullstack", "reviewer"]).map(function (id) {
      var r = roleById(id); if (!r) return null;
      var name = freeName(r, taken); taken.push(name);
      return { name: name, title: r.title, focus: (r.focus || []).slice(), cli: ai, model: null, roles: r.roles.slice(),
        skills: (r.skills || []).filter(function (k) { return k.ticked; }).map(function (k) { return k.name; }), about: alone ? "Plans each ticket, builds it and answers questions." : r.about, git: !!r.git };
    }).filter(Boolean);
  }
  var readyFor = null;
  function teamReady(text) {
    setChat(true);
    say("chatmsg", text + " Say what to build in the chat, like: Add a contact page.", true);
    readyFor = { line: $("chatmsg").textContent, team: JSON.stringify(settings.recipe.team) };
    firstTask = current; $("message").placeholder = "Try: Add a contact page";
    show("office"); try { $("message").focus(); } catch (err) {}
  }
  // The line names the team it was for, so it goes when the team changes.
  function teamChanged() {
    if (!readyFor || readyFor.team === JSON.stringify(settings.recipe.team)) return;
    if ($("chatmsg").textContent === readyFor.line) say("chatmsg", "");
    readyFor = null;
  }
  $("gTeam").addEventListener("click", function () {
    if (!settings || !guide.ai) return;
    var pick = guideChoices().filter(function (c) { return c.id === guide.ai; })[0];
    $("gTeam").disabled = true;
    var done = function () { $("gTeam").disabled = false; };
    if (pick.provider) {
      api("POST", "/api/projects/" + current + "/office", { provider: pick.id }).then(function (s) {
        settings = s; renderAgents(); renderSettings(); renderTeam();
        return loadProjects().then(function () { teamReady("Your " + pick.label + " office is ready."); });
      }).catch(function (err) { say("gMsg", err.message); }).then(done);
      return;
    }
    // That AI only, first; then the three members on it.
    api("POST", "/api/projects/" + current + "/only", { only: pick.id }).then(function (s) {
      settings = s;
      var t = settings.recipe.team || {};
      var r = recipeWithTeam(starterMembers(pick.id), { leadPlanner: null, mergePlans: t.mergePlans || "auto", maxAtOnce: t.maxAtOnce || 4, backups: {} });
      return save(r, "gMsg").then(function (ok) { if (ok) teamReady((r.team.members.length === 1 ? "Your agent is ready: " : "Your team is ready: ") + r.team.members.map(function (m) { return m.name; }).join(", ") + "."); });
    }).catch(function (err) { say("gMsg", err.message); }).then(done);
  });
  $("rolepick").addEventListener("click", function (e) {
    if (e.target.id === "rolecancel") return closeRolePick();
    var b = e.target.closest("[data-role-id]");
    if (!b) return;
    var id = b.getAttribute("data-role-id");
    closeRolePick();
    addAgentRow(id ? roleById(id) : null);
  });
  // Typing a job title the app knows offers to fill in that job's skills and how it works.
  $("members").addEventListener("input", function (e) {
    if (e.target.getAttribute("data-k") !== "title") return;
    var hint = e.target.parentNode.querySelector("[data-hint]"), r = matchRole(e.target.value);
    var more = e.target.closest("tr.memmore"), about = more ? more.querySelector("[data-k=about]").value.trim() : "";
    if (!hint) return;
    // Nothing to offer once that job's description is already filled in.
    if (!r || about === r.about) { hint.hidden = true; hint.innerHTML = ""; return; }
    hint.innerHTML = 'Sounds like a ' + esc(r.title) + '. <button type="button" data-fill-role="' + esc(r.id) + '">Fill in its skills and how it works</button>';
    hint.hidden = false;
  });
  $("members").addEventListener("click", function (e) {
    var id = e.target.getAttribute && e.target.getAttribute("data-fill-role");
    if (!id) return;
    var r = roleById(id), more = e.target.closest("tr.memmore"), tr = more && more.previousElementSibling;
    if (!r || !tr) return;
    var i = tr.getAttribute("data-i"), cur = readMembers().filter(function (_, k) { return $("members").querySelectorAll("tr[data-i]")[k] === tr; })[0];
    var m = { name: cur.name || freeName(r, readMembers().map(function (x) { return x.name; })), title: r.title, focus: cur.focus, cli: cur.cli, model: cur.model, roles: r.roles.slice(),
      skills: (r.skills || []).filter(function (k) { return k.ticked; }).map(function (k) { return k.name; }), about: r.about, git: !!r.git, office: cur.office };
    var holder = document.createElement("tbody");
    holder.innerHTML = memberRow(m, i, true);
    while (holder.lastChild) more.parentNode.insertBefore(holder.lastChild, more.nextSibling);
    dropMember(tr); teamTouched();
    saveTeam("Filled in " + m.name + " as the " + r.title + ".");
  });
  // The software team preset: fills the rows, ticks the skills found on this computer, and shows what it
  // suggests for each member so you can untick anything before you save.
  var presetShown = null;
  var presetRecipe = null;
  /** A token count as people write it: 300000, 300k, 1.5m. null when empty; undefined when it can't be read. */
  function readTokens(text) {
    var t = String(text || "").trim().toLowerCase().replace(/[,_\s]/g, "");
    if (!t || t === "none" || t === "off") return null;
    var m = /^(\d+(?:\.\d+)?)([km]?)$/.exec(t);
    if (!m) return undefined;
    var n = Math.round(Number(m[1]) * (m[2] === "m" ? 1000000 : m[2] === "k" ? 1000 : 1));
    return n > 0 ? n : undefined;
  }
  var WHY = { named: "suggested", optional: "offered, not ticked", matched: "matched by its description" };
  function presetHtml(p, isLean, changes) {
    var rows = p.team.members.map(function (m) {
      var sg = (p.suggestions[m.name] || []).map(function (k) {
        var cls = !k.installed ? "no" : k.ticked ? "on" : "off";
        var tip = !k.installed ? "Not on this computer, so it can't be ticked" : WHY[k.why] || "";
        return '<span class="sg ' + cls + '" title="' + esc(tip) + '">' + (k.ticked ? "&#10003; " : "") + esc(k.name) + (k.installed ? (k.why === "matched" ? " (matched)" : k.ticked ? "" : " (offered)") : " (not installed)") + "</span>";
      }).join("");
      return "<li><b>" + esc(m.name) + '</b><span class="job">' + esc(m.title || "") + "</span>" + (sg || '<span class="sg off">no skills suggested</span>') + "</li>";
    }).join("");
    var intro = isLean
      ? "One agent on Sonnet plans and builds, and a small check on Haiku follows. Using it also does what pressing Pro in Settings does."
      : "Six agents, each with a job. Work goes to the one whose job fits.";
    return "<h3>" + (isLean ? "One agent for software" : "Software team") + ", not saved yet</h3>" +
      '<div class="help">' + intro + ' Ticked skills are on this computer. Untick any you don\'t want first.</div>' +
      "<ul>" + rows + "</ul>" +
      ((changes || []).length ? "<b>Using it changes this too:</b><ul>" + changes.map(function (c) { return "<li>" + esc(c) + "</li>"; }).join("") + "</ul>" : "") +
      PRESET_ROW;
  }
  var PRESET_ROW = '<div class="row"><button type="button" class="primary" id="presetuse">Use this team</button><button type="button" id="presetundo">Put my team back</button></div>';
  // recipe: the whole recipe that goes with the team, for the low-usage one.
  function showPreset(p, isLean, recipe, changes) {
    lookAt(p.team, presetHtml(p, isLean, changes), recipe);
  }
  // A whole team to look over first: nothing is saved until you press Use this team.
  function lookAt(team, html, recipe) {
    noUndo(); presetShown = team; presetRecipe = recipe || null;
    renderTeam(team);
    $("presetinfo").innerHTML = html; $("presetinfo").hidden = false;
    teamSay(""); $("presetinfo").scrollIntoView({ block: "nearest" });
  }
  $("presetsoftware").addEventListener("click", function () {
    if (!settings || !settings.presets) return;
    showPreset(settings.presets.software, false);
  });
  $("presetlean").addEventListener("click", function () {
    if (!settings || !settings.presets || !settings.presets.softwareLean) return;
    if (Object.keys(unsaved).length || unsavedSteps) return teamSay("A setting isn't saved yet. Fix it in Settings first.");
    var from = current, was = settings;
    api("POST", "/api/projects/" + from + "/plan", { plan: "pro", team: "low-usage" }).then(function (res) {
      if (current === from && settings === was) showPreset({ team: res.recipe.team, suggestions: settings.presets.softwareLean.suggestions }, true, res.recipe, res.changes);
    }).catch(function (err) { teamSay(err.message); });
  });
  $("presetinfo").addEventListener("click", function (e) {
    if (e.target.id === "presetuse") {
      var from = current;
      return inTurn(function () {
        if (current !== from || !settings || !presetShown) return;
        var members = readMembers(); if (unnamed(members)) return teamSay(unnamed(members));
        return putTeam(teamRecipe(members, presetRecipe), "Your team is saved.", function () { presetShown = null; forgetTeam(); renderAgents(); renderSettings(); renderTeam(); });
      });
    }
    if (e.target.id !== "presetundo") return;
    presetShown = null; forgetTeam();
    renderTeam();
    teamSay("");
  });
  $("fromagents").addEventListener("click", function () {
    if (!settings) return;
    lookAt(settings.fromAgents, '<h3>Your current agents as a team, not saved yet</h3><div class="help" style="margin-bottom:8px">Claude and Codex as they work now, each with a line of its own. Change anything first.</div>' + PRESET_ROW);
  });
  // The recipe's team object, from members and how they work together.
  function buildTeam(members, opts) {
    return { members: members, leadPlanner: opts.leadPlanner || null, mergePlans: opts.mergePlans, maxAtOnce: Number(opts.maxAtOnce) || 4, backups: opts.backups || {} };
  }
  // A copy of the saved recipe with that team in it.
  function recipeWithTeam(members, opts, base) {
    var r = clone(base || settings.recipe);
    var had = !!r.team;
    // A member on a provider's model the project doesn't have yet adds that agent under agents.
    members.forEach(function (m) {
      if (r.agents[m.cli]) return;
      var a = newAgents().filter(function (x) { return x.id === m.cli; })[0];
      if (a) r.agents[m.cli] = clone(a.entry);
    });
    r.team = buildTeam(members, opts);
    if (!had) r.phases = r.phases.map(function (p) { var q = clone(p); if (q.reviewer === null && q.review === undefined) q.review = false; return q; });
    return r;
  }
  // ---- quick add: the office's + Worker button ----
  // Members as saved, or, with no team yet, the ones "Start from my current agents" would make.
  var qa = { members: [], role: null, guess: "" };
  function quickMembers() {
    var t = settings.recipe.team;
    if (t) return clone(t.members);
    return clone((settings.fromAgents && settings.fromAgents.members) || []);
  }
  function quickPickRole(id) {
    var r = id ? roleById(id) : null, box = $("qaname");
    qa.role = r;
    // A name the person typed stays; one the app suggested follows the job.
    if (r && (!box.value.trim() || box.value === qa.guess)) { qa.guess = freeName(r, qa.members.map(function (m) { return m.name; })); box.value = qa.guess; }
    Array.prototype.forEach.call($("qajobs").querySelectorAll("[data-role-id]"), function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-role-id") === id ? "true" : "false"); });
  }
  // The members of the office a new worker joins ("" is the main office).
  function officeMembers(members, office) {
    var list = teamOffices(); if (list.length < 2) return members;
    var want = office || list[0].id;
    return members.filter(function (m) { return (m.office || list[0].id) === want; });
  }
  // The jobs, with the one that office needs next first: each office plans, builds and checks on its own.
  function showQuickJobs() {
    $("qacli").innerHTML = agentOptions(startCli($("qaoffice").value), { name: "", office: $("qaoffice").value });
    var office = teamOffices().length > 1 ? $("qaoffice").value : "", inIt = officeMembers(qa.members, office);
    var o = teamOffices().filter(function (x, i) { return (i ? x.id : "") === office; })[0];
    // A simple office works without a plan step, so it needs no planner: the next job skips the project manager.
    var simple = !!o && o.flow === "simple";
    // A ready-made office has a job of its own.
    var own = o && roles().filter(function (r) { return r.office === o.id; })[0];
    var next = own ? own.id : nextRoleId(simple ? inIt.concat([{ roles: ["plan"], title: "" }]) : inIt), sugg = roleById(next);
    $("qajobs").innerHTML = (sugg ? roleCard(sugg, true) : "") + jobsFor(roles(), inIt, !office).filter(function (r) { return r.id !== next; }).map(function (r) { return roleCard(r, false); }).join("");
    var noPlan = teamOffices().length > 1 && !simple && !hiring() && !inIt.some(function (m) { return m.roles.indexOf("plan") >= 0; });
    say("qamsg", noPlan ? (o ? o.name : "This office") + " has nobody who plans yet, so its tickets can't start. Add a project manager first." : "");
    return sugg;
  }
  function showQuickAdd(office, job) {
    qa.members = quickMembers();

    // Which office the new worker joins: the one you pressed, or the one the chat is sending to, else the main office.
    var first = teamOffices()[0], to = office === undefined || office === null ? $("toOffice").value : first && office === first.id ? "" : office;
    $("qaoffice").innerHTML = officeOptions(teamOffices(), to);
    $("qaoffice").value = to;
    $("qaoffice").hidden = $("qaofficelbl").hidden = teamOffices().length < 2;
    var sugg = showQuickJobs();
    qa.guess = ""; $("qaname").value = "";
    quickPickRole(job || (sugg ? sugg.id : null));
    $("qanote").hidden = !!settings.recipe.team;
    $("qaadd").disabled = false;
    $("quickadd").hidden = false;
    $("quickadd").querySelector(".sheet").scrollTop = 0;
    $("qaname").focus({ preventScroll: true }); $("qaname").select();
  }
  function openQuickAdd(office, job) {
    if (!current) return;
    // Always fresh, so the save below never writes back a stale recipe.
    api("GET", "/api/projects/" + current + "/settings").then(function (s) {
      settings = s;
      renderAgents(); renderSettings(); renderTeam();
      showQuickAdd(office, job);
    }).catch(function (err) {
      $("quickadd").hidden = false; $("qaadd").disabled = true;
      say("qamsg", err.message);
    });
  }
  function closeQuickAdd() {
    $("quickadd").hidden = true;
    try { $("office").focus(); $("office").contentWindow.focus(); } catch (e) {}
  }
  $("qajobs").addEventListener("click", function (e) {
    var b = e.target.closest("[data-role-id]");
    if (b) quickPickRole(b.getAttribute("data-role-id"));
  });
  $("qaoffice").addEventListener("change", function () { var sugg = showQuickJobs(); quickPickRole(sugg ? sugg.id : null); });
  $("qaclose").addEventListener("click", closeQuickAdd);
  $("qacancel").addEventListener("click", closeQuickAdd);
  $("qaname").addEventListener("keydown", function (e) { if (e.key === "Enter") $("qaadd").click(); });
  $("qaadd").addEventListener("click", function () {
    if (!settings) return;
    var name = $("qaname").value.trim(), r = qa.role;
    if (!name) return say("qamsg", "Give the new worker a name first.");
    if (qa.members.some(function (m) { return m.name.toLowerCase() === name.toLowerCase(); })) return say("qamsg", "That name is taken. Pick another.");
    var m = r
      ? { name: name, title: r.title, focus: (r.focus || []).slice(), cli: $("qacli").value, model: null, roles: r.roles.slice(),
          skills: (r.skills || []).filter(function (k) { return k.ticked; }).map(function (k) { return k.name; }), about: r.about, git: !!r.git }
      : { name: name, title: null, focus: [], cli: $("qacli").value, model: null, roles: [], skills: [], about: null, git: false };
    if (teamOffices().length > 1 && $("qaoffice").value) m.office = $("qaoffice").value;
    // How the team works together stays as saved; the Team page may not be on screen.
    var t = settings.recipe.team || settings.fromAgents || {};
    var recipe = recipeWithTeam(qa.members.concat([m]), { leadPlanner: t.leadPlanner, mergePlans: t.mergePlans || "auto", maxAtOnce: t.maxAtOnce || 4, backups: t.backups });
    $("qaadd").disabled = true;
    save(recipe, "qamsg").then(function (ok) {
      if (ok) {
        // A team you're still changing on the Team page gets the new worker too, so saving it keeps them.
        if (unsavedTeam) $("members").insertAdjacentHTML("beforeend", memberRow(m, nextRow()));
        closeQuickAdd();
        // What you typed before there was anyone waits in the box.
        var at = teamOffices().length ? officeName(m.office) : "", waits = $("message").value.trim(), can = (proj() || {}).needs !== "pm" || !!m.office;
        // With nothing typed yet, the chat turns to the office you just hired for.
        if (!waits && officesOf().length > 1) { $("toOffice").value = m.office || ""; setWho(lastMembers); showGuide(); renderChat(); }
        if ($("tknew").hidden) say("chatmsg", name + " joined " + (at || "the team") + "." + (!can ? "" : waits ? " Your message is still here: press Send." : hiring() && !m.office ? " Say what to build, like: Add a contact page." : ""), true);
        else say("tkmsg", name + " joined " + (at || "the team") + ". Press Submit ticket again.", true);
        officeBig(false, false);
        $("office").src = $("office").src;
      } else $("qaadd").disabled = false;
    });
  });
  $("teamoff").addEventListener("click", function () {
    if (!settings || !settings.recipe.team || !confirm("Turn the team off? Its " + settings.recipe.team.members.length + " agents go from this project, and Claude and Codex share the work again.")) return;
    var r = clone(settings.recipe);
    r.team = null;
    r.phases = r.phases.map(function (p) {
      var author = p.author || (p.kind === "build" ? "codex" : "claude");
      var reviewer = p.review === false ? null : p.reviewer || (author === "claude" ? "codex" : "claude");
      return { name: p.name, kind: p.kind, author: author, reviewer: reviewer, maxRounds: p.maxRounds, worktree: p.worktree };
    });
    presetShown = null;
    inTurn(function () { return putTeam(r, "The team is off.", function () { forgetTeam(); renderAgents(); renderSettings(); renderTeam(); }); });
  });

  // ---- provider keys ----
  // The server only ever says whether a key is saved or set, never what it is.
  function keyRow(k) {
    var st = k.fromEnv ? ["ok", "Using " + k.env + " from this computer"] : k.saved ? ["ok", "Saved on this computer"] : k.usedBy.length ? ["bad", "No key yet, and this project uses it"] : ["warn", "No key yet"];
    var more = [];
    if (k.usedBy.length) more.push("Used by " + k.usedBy.join(", ") + ".");
    if (k.office) more.push("Can run the whole office: Team, under Start with a ready-made team.");
    if (k.fromEnv && k.saved) more.push("A key is also saved in the app; it's used if " + k.env + " is unset.");
    if (k.note) more.push(k.note);
    return '<form class="keyrow" data-provider="' + esc(k.id) + '"><b>' + esc(k.label) + '</b><span class="kst ' + st[0] + '">' + esc(st[1]) + "</span>" +
      '<input type="password" autocomplete="off" spellcheck="false" placeholder="' + (k.saved ? "Paste a new key to replace it" : "Paste your " + esc(k.label) + " API key") + '" aria-label="' + esc(k.label) + ' API key">' +
      '<button type="submit">Save key</button>' + (k.saved ? '<button type="button" data-unkey>Remove</button>' : "") +
      (more.length ? '<span class="kmore">' + esc(more.join(" ")) + "</span>" : "") + "</form>";
  }
  // ---- testing in the browser: the test account and your word on the data ----
  var btest = null;
  function loadBrowserTest() {
    var id = current; if (!id) return;
    say("browsermsg", "");
    return api("GET", "/api/projects/" + id + "/browsertest").then(function (r) { if (id === current) paintBrowserTest(r, true); }).catch(function (e) { if (id === current) say("browsermsg", e.message); });
  }
  function paintBrowserTest(r, all) {
    btest = r;
    var a = r.account;
    if (all) { $("acctname").value = a ? a.name : ""; $("acctpage").value = a ? a.page : ""; $("acctpass").value = ""; }
    $("acctpass").placeholder = !a ? "At least 8 characters" : a.opens ? "Saved. Type a new one to replace it" : "Type it again: the saved one can't be opened here";
    $("acctgone").hidden = !a;
    var dbs = r.databases.map(function (d) { return "<li><code>" + esc(d.where) + "</code> " + (d.here ? "on this computer" : "<b>not on this computer</b>") + ", from <code>" + esc(d.file) + "</code></li>"; }).join("");
    var found = dbs ? "<p>Your .env files name " + (r.databases.length === 1 ? "this database" : "these databases") + ":</p><ul>" + dbs + "</ul>" : "<p>I found no database in this project's .env files, so check yourself which one it uses.</p>";
    $("testdata").innerHTML = r.testData ?
      '<p class="help">You said this project uses test data, so QA adds, changes and deletes things in it. This ends by itself when a .env file changes.</p>' + found + '<div class="row"><button type="button" data-td="off">It isn\'t test data</button></div>' :
      '<p class="help">QA only looks at pages that need no login, until you say this project\'s data is test data. Page pictures from behind the login go to you alone, never to an AI.</p>' + found +
      '<div class="safety"><b>After you confirm, QA really adds, changes and deletes data there.</b> If your .env files hold real keys, its presses can send real emails, texts or payments. What it sees goes to the AI it runs on.</div>' +
      '<label class="row" style="flex-wrap:nowrap"><input id="tdsure" type="checkbox"><span>This is test data. No real person\'s information is in it.</span></label><div class="row" style="margin-top:8px"><button type="button" data-td="on">Let QA click and type</button></div>';
  }
  function saveBrowserTest(body, good, all) {
    var id = current;
    return api("POST", "/api/projects/" + id + "/browsertest", body).then(function (r) { if (id === current) { paintBrowserTest(r, all); say("browsermsg", good, true); } }).catch(function (e) { if (id === current) say("browsermsg", e.message); });
  }
  $("acctform").addEventListener("submit", function (e) {
    e.preventDefault();
    saveBrowserTest({ account: { name: $("acctname").value, password: $("acctpass").value, page: $("acctpage").value } }, "Saved. The next ticket signs in with it.", true);
  });
  $("acctgone").addEventListener("click", function () { saveBrowserTest({ account: null }, "Removed.", true); });
  $("testdata").addEventListener("click", function (e) {
    var on = e.target.getAttribute && e.target.getAttribute("data-td"); if (!on) return;
    if (on === "on" && !$("tdsure").checked) return say("browsermsg", "Tick the box first, once you've checked the database.");
    saveBrowserTest(on === "on" ? { testData: true, mark: btest.mark } : { testData: false }, on === "on" ? "QA can now click and type in this project's tickets." : "QA only looks again.", false);
  });
  function renderKeys() {
    var keys = (settings && settings.keys) || [];
    // Providers this project uses come first.
    keys = keys.slice().sort(function (a, b) { return (b.usedBy.length ? 1 : 0) - (a.usedBy.length ? 1 : 0); });
    $("keyrows").innerHTML = keys.map(keyRow).join("");
    // Came here from "Add the key" on the Team page: put the cursor in that box.
    if (focusKey) {
      unfold("keyrows");
      var box = document.querySelector('#keyrows form[data-provider="' + focusKey + '"] input[type=password]');
      focusKey = null;
      if (box) { if (box.scrollIntoView) box.scrollIntoView({ block: "center" }); box.focus(); }
    }
  }
  var focusKey = null;
  function afterKeys(d) {
    settings.keys = d.keys;
    renderKeys(); renderOffices();
    say("keysmsg", d.message, true);
  }
  $("keyrows").addEventListener("submit", function (e) {
    e.preventDefault();
    var form = e.target.closest("form[data-provider]"); if (!form || !settings) return;
    var box = form.querySelector("input[type=password]"), key = box.value.trim();
    if (!key) return say("keysmsg", "Paste the key first.");
    form.querySelector("button[type=submit]").disabled = true;
    api("PUT", "/api/projects/" + current + "/keys/" + encodeURIComponent(form.getAttribute("data-provider")), { key: key })
      .then(function (d) { box.value = ""; afterKeys(d); })
      .catch(function (err) { say("keysmsg", err.message); form.querySelector("button[type=submit]").disabled = false; });
  });
  $("keyrows").addEventListener("click", function (e) {
    if (!e.target.hasAttribute("data-unkey")) return;
    var form = e.target.closest("form[data-provider]");
    e.target.disabled = true;
    api("DELETE", "/api/projects/" + current + "/keys/" + encodeURIComponent(form.getAttribute("data-provider")))
      .then(afterKeys)
      .catch(function (err) { say("keysmsg", err.message); e.target.disabled = false; });
  });

  // ---- whole office on one provider ----
  function keyReady(o) {
    if (!o.env) return true;
    var k = ((settings && settings.keys) || []).filter(function (x) { return x.id === o.id; })[0];
    return k ? k.saved || k.fromEnv : o.keyReady;
  }
  function renderOffices() {
    var offices = (settings && settings.offices) || [];
    $("officerow").innerHTML = offices.map(function (o) {
      return '<button type="button" data-office="' + esc(o.id) + '">Run the whole office on ' + esc(o.label) + "</button>";
    }).join("");
  }
  function officeHtml(o) {
    var ready = keyReady(o);
    return "<h3>" + esc(o.label) + " office, not saved yet</h3>" +
      '<div class="help">The six software jobs, all on ' + esc(o.label) + " through Claude Code: PM, Frontend and Backend use " + esc(o.strong) + "; Designer, QA and DevOps use " + esc(o.fast) +
      ". One member works on each step. Saving it replaces this project's team, makes " + esc(o.label) + " the only AI here, and turns token saving on.</div>" +
      '<p class="help" style="margin:8px 0">' + (ready
        ? '<span class="kst ok">Your ' + esc(o.label) + " key is ready</span>"
        : '<span class="kst warn">No ' + esc(o.label) + ' key yet</span> Add it before you send a task. <button type="button" data-addkey="' + esc(o.id) + '">Add the key</button>') + "</p>" +
      '<div class="row"><button type="button" class="primary" data-saveoffice="' + esc(o.id) + '">Save the ' + esc(o.label) + ' office</button><button type="button" id="presetundo">Put my team back</button></div>';
  }
  $("officerow").addEventListener("click", function (e) {
    var id = e.target.getAttribute("data-office"); if (!id || !settings) return;
    var o = (settings.offices || []).filter(function (x) { return x.id === id; })[0]; if (!o) return;
    presetShown = null; forgetTeam();
    renderTeam();
    $("presetinfo").innerHTML = officeHtml(o);
    $("presetinfo").hidden = false;
    teamSay("");
  });
  $("presetinfo").addEventListener("click", function (e) {
    var add = e.target.getAttribute("data-addkey");
    if (add) {
      focusKey = add;
      show("settings");
      return;
    }
    var id = e.target.getAttribute("data-saveoffice"); if (!id) return;
    e.target.disabled = true;
    api("POST", "/api/projects/" + current + "/office", { provider: id }).then(function (s) {
      forgetTeam(); settings = s; renderAgents(); renderSettings(); renderTeam();
      teamSay(s.lines.join("\n"), true);
      return loadProjects();
    }).catch(function (err) { teamSay(err.message); e.target.disabled = false; });
  });

  // ---- memory ----
  // A note as people read it: no frontmatter, headings, blank lines or "(add your first ...)" placeholders.
  function noteLines(text) {
    var lines = String(text || "").split(/\r?\n/), out = [], i = 0;
    if (lines[0] && lines[0].trim() === "---") {
      for (i = 1; i < lines.length && lines[i].trim() !== "---"; i++) {}
      i++;
    }
    for (; i < lines.length; i++) {
      var raw = lines[i].trim(), t = raw.replace(/^[-*]\s+/, "");
      if (!t || /^#{1,6}\s/.test(raw) || /^\(add /i.test(t)) continue;
      out.push(t);
    }
    return out;
  }
  function shownHtml(lines) {
    return lines.length ? '<ul class="notelines">' + lines.map(function (l) { return "<li>" + esc(l) + "</li>"; }).join("") + "</ul>" : '<p class="help">Nothing saved yet.</p>';
  }
  // ---- your rules: what they take, and the ones that repeat or clash. Only your press changes one. ----
  var rulesNow = null, ruleWrite = null, PLACES = { project: "This project", you: "About you, every project", settings: "The rules box in Settings", lesson: "A lesson" };
  function loadRules() {
    var id = current; ruleWrite = null; say("rulesmsg", "");
    return api("GET", "/api/projects/" + id + "/rules").then(function (r) { if (id === current) drawRules(r); }).catch(function (e) { if (id === current) say("rulesmsg", e.message); });
  }
  function drawRules(r) {
    if (!r || !r.pairs) return; rulesNow = r;
    $("rulesum").textContent = r.n ? r.n + (r.n === 1 ? " line" : " lines") + ", about " + r.tokens + " tokens in every session." : "No rules yet. Add one above, and every session follows it.";
    $("rulepairs").innerHTML = (r.undo ? '<div class="rulepair row"><span style="flex:1">Changed.' + (r.undo.saved > 0 ? " Every session is about " + r.undo.saved + " tokens shorter." : "") + '</span><button type="button" data-rule="undo">Undo</button></div>' : "") + r.pairs.map(function (p) {
      var line = function (l) { return "<li>" + esc(l.text) + "<small>" + PLACES[l.where] + "</small></li>"; }, b = function (what, word) { return '<button type="button" data-rule="' + what + '" data-key="' + esc(p.key) + '">' + word + "</button>"; };
      var open = ruleWrite === p.key;
      return '<div class="rulepair"><b>' + (p.kind === "clash" ? "These two clash" : "These two say the same") + "</b><ol>" + line(p.a) + line(p.b) + "</ol>" + (p.why ? "<p>" + esc(p.why) + "</p>" : "") +
        (open ? '<div class="row"><input id="ruletext" maxlength="200" aria-label="Your one line" value="' + esc(p.a.text) + '">' + b("write", "Save") + b("nowrite", "Cancel") + '</div><small>It takes the place of both. Kept in: ' + PLACES[p.a.where] + ".</small>"
          : '<div class="row">' + b("first", "Keep the first") + b("second", "Keep the second") + b("openwrite", "Write one line") + b("both", "Both are right") + "</div>") + "</div>";
    }).join("");
    $("rulelook").disabled = r.looking || r.n < 2; $("rulelook").textContent = r.looking ? "Looking..." : "Check the meaning with AI";
    $("rulelast").textContent = r.look ? "Last checked " + timeOf(r.look.at) + (r.look.fresh ? "" : ", and your rules changed since") + "." + (r.pairs.length ? "" : " Nothing repeats or clashes.") : (r.pairs.length || r.n < 2 ? "" : "No two rules repeat or clash by their words. ") + "The check reads the meaning too. Haiku gets only your rules, about 2k tokens by price.";
  }
  function sendRule(what, key, text) {
    var id = current; say("rulesmsg", "");
    if (what === "look") { $("rulelook").disabled = true; $("rulelook").textContent = "Looking..."; }
    return api("POST", "/api/projects/" + id + "/rules", { do: what, key: key, text: text }).then(function (r) {
      if (id !== current) return;
      ruleWrite = null; if (what === "both" || what === "look") return drawRules(r);
      return loadMemory();
    }, function (e) { if (id === current) { drawRules(rulesNow); say("rulesmsg", e.message); } });
  }
  $("rulelook").addEventListener("click", function () { sendRule("look"); });
  $("rulepairs").addEventListener("click", function (e) {
    var b = e.target.closest("[data-rule]"); if (!b) return;
    var what = b.getAttribute("data-rule"), key = b.getAttribute("data-key");
    if (what === "openwrite" || what === "nowrite") { ruleWrite = what === "openwrite" ? key : null; drawRules(rulesNow); if (ruleWrite) $("ruletext").focus(); return; }
    sendRule(what, key, what === "write" ? $("ruletext").value : undefined);
  });
  $("rulepairs").addEventListener("keydown", function (e) { if (e.key === "Enter" && e.target.id === "ruletext") { e.preventDefault(); sendRule("write", ruleWrite, e.target.value); } });
  function lineCount(lines) { return lines.length + " line" + (lines.length === 1 ? "" : "s"); }
  function noteTouched() { return Array.prototype.some.call(document.querySelectorAll("#notes textarea"), function (t) { return t.value !== t.defaultValue; }); }
  function loadMemory() {
    var id = current;
    loadRules();
    api("GET", "/api/about").then(drawAbout, function (err) { say("aboutmsg", err.message); });
    return api("GET", "/api/projects/" + id + "/memory").then(function (m) {
      if (id !== current) return;
      $("memwhere").innerHTML = "Saved in <code>" + esc(m.folder) + "</code>" + (m.agentFiles ? ", and copied into AGENTS.md and CLAUDE.md." : ". The copy in AGENTS.md is turned off in Settings.") +
        (m.size && m.size.budget > 0 && m.size.chars > m.size.budget
          ? '<br><span class="warn">The memory is ' + Math.round((m.size.chars / m.size.budget) * 100) + "% of what a step can carry, so the oldest lessons are left out of prompts. Tidy or remove lines you no longer need.</span>"
          : "");
      $("codemap").hidden = !m.map; $("codemaptext").textContent = m.map || "";
      // A note you're editing stays as you left it.
      if (!noteTouched()) $("notes").innerHTML = m.files.map(function (f) {
        var shown = noteLines(f.text);
        return '<details class="note"' + (f.name === "Conventions.md" ? " open" : "") + '><summary><b>' + esc(f.name.replace(/\.md$/, "")) + "</b><small>" + lineCount(shown) + "</small></summary>" +
          '<div class="body"><div class="shown">' + shownHtml(shown) + "</div>" +
          '<button type="button" data-edit="' + esc(f.name) + '">Edit</button>' +
          '<div class="edit" hidden><textarea data-file="' + esc(f.name) + '" aria-label="' + esc(f.name) + '">' + esc(f.text) + '</textarea><div class="row" style="margin-top:8px"><button data-save="' + esc(f.name) + '">Save ' + esc(f.name) + '</button><span class="msg"></span></div></div></div></details>';
      }).join("");
      $("disagree").innerHTML = (m.disagree || []).length
        ? '<div class="disagree"><b>These notes may disagree.</b> Claude and Codex are told to point it out when it matters. Edit or undo one to settle it.<br>' + m.disagree.map(esc).join("<br>") + "</div>"
        : "";
      $("changes").innerHTML = (m.history || []).length ? m.history.map(function (c) {
        return '<li class="' + (c.undone ? "undone" : "") + '"><small>#' + c.id + " · " + esc(timeOf(c.at)) + "</small><span><b>" + esc(c.who) + ":</b> " + esc(c.what) + "</span>" +
          (c.canUndo ? '<button data-undo="' + c.id + '">Undo</button>' : "<small>undone</small>") + "</li>";
      }).join("") : '<li><span>No changes recorded yet. From now on every lesson, rule and edit shows here.</span></li>';
    }).catch(function (err) { $("notes").textContent = err.message; });
  }
  $("notes").addEventListener("click", function (e) {
    if (e.target.hasAttribute("data-edit")) {
      var ed = e.target.parentNode.querySelector(".edit");
      ed.hidden = !ed.hidden;
      e.target.textContent = ed.hidden ? "Edit" : "Hide the editor";
      if (!ed.hidden) ed.querySelector("textarea").focus();
      return;
    }
    var name = e.target.getAttribute("data-save"); if (!name) return;
    var box = e.target.closest(".body"), out = box.querySelector(".msg"), text = box.querySelector("textarea").value;
    api("PUT", "/api/projects/" + current + "/memory/" + encodeURIComponent(name), { text: text, base: box.querySelector("textarea").defaultValue })
      .then(function (d) {
        out.textContent = d.lines.join(" "); out.className = "msg good";
        // Show what was just saved above the editor, with any line the team added meanwhile.
        var ed = box.querySelector("textarea"), shown = noteLines(d.text);
        if (ed.value === text) ed.value = d.text;
        ed.defaultValue = d.text;
        box.querySelector(".shown").innerHTML = shownHtml(shown);
        box.parentNode.querySelector("summary small").textContent = lineCount(shown);
      })
      .catch(function (err) { out.textContent = err.message; out.className = "msg bad"; });
  });
  $("changes").addEventListener("click", function (e) {
    var id = e.target.getAttribute("data-undo"); if (!id) return;
    e.target.disabled = true;
    api("POST", "/api/projects/" + current + "/memory/undo", { id: Number(id) })
      .then(function (d) { say("undomsg", d.lines.join(" "), true); return loadMemory(); })
      .catch(function (err) { say("undomsg", err.message); e.target.disabled = false; });
  });
  $("memsearch").addEventListener("submit", function (e) {
    e.preventDefault();
    var q = $("memq").value.trim(); if (!q) return;
    api("GET", "/api/projects/" + current + "/memory/search?q=" + encodeURIComponent(q)).then(function (r) {
      $("memhits").className = "msg";
      $("memhits").innerHTML = r.hits.length
        ? "<div>" + r.total + " line" + (r.total === 1 ? "" : "s") + " found" + (r.total > r.hits.length ? ", the best " + r.hits.length + " shown" : "") + '.</div><ul class="hits">' +
          r.hits.map(function (h) { return "<li><code>" + esc(h.file) + ":" + h.line + "</code><span>" + esc(h.text) + "</span></li>"; }).join("") + "</ul>"
        : "Nothing mentions that yet.";
    }).catch(function (err) { say("memhits", err.message); });
  });
  $("remember").addEventListener("submit", function (e) {
    e.preventDefault();
    api("POST", "/api/projects/" + current + "/memory", { text: $("line").value, kind: $("linekind").value }).then(function (d) {
      $("line").value = ""; say("remembermsg", d.lines.join(" "), true); return loadMemory();
    }).catch(function (err) { say("remembermsg", err.message); });
  });

  // ---- checks ----
  function runChecks(live) {
    $("runchecks").disabled = true; $("livechecks").disabled = true;
    $("checklines").textContent = live ? "Trying Claude Code and Codex for real. This can take a minute..." : "Checking...";
    var call = live ? api("POST", "/api/projects/" + current + "/checks", { live: true }) : api("GET", "/api/projects/" + current + "/checks");
    call.then(function (c) {
      var shown = c.lines.filter(function (l) { return l.indexOf("tip ") !== 0; });
      $("checklines").innerHTML = shown.map(function (l) { var k = l.split(" ")[0]; return '<div class="' + esc(k) + '">' + esc(l) + "</div>"; }).join("") +
        (c.ok ? '<div class="ok" style="margin-top:8px">Ready to go.</div>' : '<div class="FAIL" style="margin-top:8px">Fix the lines marked FAIL, then run the checks again.</div>');
    }).catch(function (err) { $("checklines").textContent = err.message; }).then(function () { $("runchecks").disabled = false; $("livechecks").disabled = false; });
  }
  // A newer release: say so once, with a link to the releases page. Later hides it until the next version.
  api("GET", "/api/update").then(function (u) {
    if (!u.newer || localStorage.getItem("aic.skipVersion") === u.latest) return;
    $("newversiontext").innerHTML = "<b>ai-connectors " + esc(u.latest) + " is out.</b> You have " + esc(u.current) + '. <a href="' + esc(u.url) + '" target="_blank" rel="noopener">Get it from the releases page</a>.';
    $("newversion").hidden = false;
    $("newversionlater").onclick = function () { keep("aic.skipVersion", u.latest); $("newversion").hidden = true; };
  }).catch(function () {});
  $("copyreport").addEventListener("click", function () {
    $("copyreport").disabled = true;
    api("GET", "/api/report").then(function (r) {
      return navigator.clipboard.writeText(r.text).then(function () {
        say("reportmsg", "Copied. The log itself is at " + r.file + ".", true);
      }, function () { say("reportmsg", "Couldn't copy it, so here it is:\n\n" + r.text, true); });
    }).catch(function (err) { say("reportmsg", err.message); }).then(function () { $("copyreport").disabled = false; });
  });
  $("runchecks").addEventListener("click", function () { runChecks(false); });
  $("livechecks").addEventListener("click", function () { runChecks(true); });
  askJobs();
  loadProjects().then(function () {
    if (current) select(current);
    // Only when an AI is missing: what's here and how to get the rest. Otherwise the start screen says it in a line.
    return loadTools(false).then(function (r) { if (!r.ok && (!projects.length || localStorage.getItem("aic.firstrun") !== "done")) openFirstRun(true); });
  }).catch(function (err) { say("addmsg", err.message); });
})();
</script>
</body>
</html>
`;
