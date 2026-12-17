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
  :root {
    --bg: #0d171d; --panel: #132028; --ink: #e7eef2; --muted: #93a5b1; --line: #22343f; --floor: #0f1b22;
    --claude: #ef8f66; --codex: #6aa6f4; --ok: #3fd07a; --warn: #f3b33d; --bad: #ef5b5b; --accent: #ff8a3d;
    color-scheme: dark;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--ink); }
  header { display: flex; align-items: center; gap: 12px; padding: 12px 20px; border-bottom: 1px solid var(--line); flex-wrap: wrap; background: #0a1318; }
  header h1 { font-size: 18px; margin: 0; letter-spacing: .2px; }
  header .task { color: var(--muted); flex: 1; min-width: 200px; }
  select { font: inherit; padding: 4px 8px; border-radius: 6px; border: 1px solid var(--line); background: var(--panel); color: var(--ink); max-width: 340px; }
  .pill { padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .4px; border: 1px solid currentColor; }
  .pill.running { color: var(--codex); } .pill.done { color: var(--ok); } .pill.stopped, .pill.paused { color: var(--warn); } .pill.failed { color: var(--bad); }
  main { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 16px; padding: 16px 20px; }
  @media (max-width: 980px) { main { grid-template-columns: 1fr; } }
  .stage { position: relative; height: calc(100vh - 100px); min-height: 460px; border-radius: 14px; overflow: hidden; border: 1px solid var(--line);
    background: radial-gradient(ellipse at 50% 42%, #173440 0%, #0f1d24 55%, #0b151a 100%); }
  @media (max-width: 980px) { .stage { height: 68vh; min-height: 380px; } }
  .stage canvas { position: absolute; inset: 0; cursor: grab; touch-action: none; outline: none; }
  .stage canvas:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); }
  .stage canvas.dragging { cursor: grabbing; }
  .labels { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
  .lbl { position: absolute; left: 0; top: 0; white-space: nowrap; will-change: transform; }
  .lbl.sign { background: rgba(22, 60, 68, .92); color: #dafcff; font-weight: 800; letter-spacing: .8px; font-size: 12px; padding: 3px 8px; border-radius: 4px; text-align: center; }
  .lbl.sign small { display: block; font-weight: 500; letter-spacing: 0; font-size: 10px; color: #a3dce6; }
  .lbl.board { background: rgba(10, 16, 22, .88); color: var(--ink); font-size: 11px; padding: 2px 7px; border-radius: 4px; }
  .lbl.agent { background: rgba(9, 15, 20, .92); border-left: 3px solid var(--claude); padding: 5px 9px; border-radius: 5px; font-size: 12px; min-width: 130px; max-width: 240px; }
  .lbl.agent.codex { border-left-color: var(--codex); }
  .lbl.agent.out { opacity: .75; }
  .lbl.agent .nm { display: flex; gap: 8px; align-items: baseline; }
  .lbl.agent .nm b { flex: 1; }
  .lbl.agent .has { font-size: 10px; font-weight: 700; color: #1d1405; background: #f5c542; border-radius: 4px; padding: 0 5px; }
  .lbl.agent .say { color: var(--muted); white-space: normal; font-size: 11px; margin-top: 2px; }
  .lbl.agent.helper { min-width: 90px; max-width: 150px; font-size: 11px; padding: 3px 7px; }
  .lbl.agent.helper .say { font-size: 10px; }
  .lbl.agent .md { color: var(--muted); font-size: 10px; letter-spacing: .02em; }
  .lbl.agent .sk { font-size: 10px; color: #9fd3c7; max-width: 220px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .lbl.agent .ab { font-size: 10px; color: var(--muted); font-style: italic; max-width: 220px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .labels.many .lbl.agent.helper:not(.working) .say { display: none; }
  .pc { font-weight: 700; } .pc.ok { color: var(--ok); } .pc.warn { color: var(--warn); } .pc.high { color: var(--bad); }
  .mb { height: 5px; background: #26333d; border-radius: 3px; margin: 3px 0 2px; overflow: hidden; }
  .mb i { display: block; height: 100%; background: var(--ok); transition: width .6s; } .mb i.warn { background: var(--warn); } .mb i.high { background: var(--bad); }
  .controls { position: absolute; top: 12px; right: 12px; display: flex; gap: 8px; }
  .controls button { font: inherit; font-weight: 600; min-height: 38px; min-width: 38px; padding: 0 14px; border-radius: 10px; border: 1px solid #2a3a46; background: #111a21; color: var(--ink); cursor: pointer; }
  .controls button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .controls button.zoom { padding: 0; font-size: 20px; line-height: 1; }
  .controls button.plus { background: var(--accent); border-color: var(--accent); color: #1a0e05; }
  .hint { position: absolute; left: 14px; bottom: 10px; font-size: 12px; color: var(--muted); pointer-events: none; }
  .side { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; }
  .card h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .6px; color: var(--muted); margin: 0 0 10px; }
  .phases { display: flex; gap: 6px; flex-wrap: wrap; margin: 4px 0 10px; }
  .chip { font-size: 12px; padding: 1px 8px; border-radius: 6px; border: 1px solid var(--line); color: var(--muted); }
  .chip.now { border-color: #ffd84d; color: #ffd84d; font-weight: 600; }
  .chip.past { color: var(--ok); border-color: #24563a; }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-top: 12px; }
  .stat b { display: block; font-size: 18px; } .stat span { font-size: 12px; color: var(--muted); }
  .feed { list-style: none; margin: 0; padding: 0; max-height: 420px; overflow: auto; }
  .feed li { padding: 8px 0; border-bottom: 1px solid var(--line); }
  .feed li:last-child { border-bottom: 0; }
  .who { font-weight: 600; } .who.claude { color: var(--claude); } .who.codex { color: var(--codex); }
  .feed time { color: var(--muted); font-size: 12px; float: right; }
  .finding { font-size: 12px; margin: 3px 0 0 10px; }
  .sev { font-weight: 700; font-size: 11px; text-transform: uppercase; }
  .sev.blocking { color: var(--bad); } .sev.minor { color: var(--muted); }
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
  .basis { font-size: 11px; padding: 0 6px; border-radius: 5px; border: 1px solid var(--line); color: var(--muted); }
  code { font: 12px ui-monospace, SFMono-Regular, Menlo, monospace; }
</style>
</head>
<body>
<header>
  <h1>AI Office</h1>
  <span class="task" id="task">Waiting for a run…</span>
  <span class="pill" id="status" hidden></span>
  <select id="runs" aria-label="Run"></select>
</header>
<div id="app" class="empty">No runs yet. Start one with <code>ai-connectors run "your task"</code>.</div>
<template id="layout">
  <main>
    <section class="stage" id="stage">
      <div class="controls">
        <button type="button" id="resetView">Reset view</button>
        <button type="button" class="zoom" id="zoomOut" aria-label="Zoom out">&minus;</button>
        <button type="button" class="zoom plus" id="zoomIn" aria-label="Zoom in">+</button>
      </div>
      <div class="hint">Drag to turn the room. Scroll to zoom.</div>
    </section>
    <section class="side">
      <div class="card">
        <h2>Where it stands</h2>
        <div id="phaseTitle"></div>
        <div class="phases" id="phases"></div>
        <div class="next" id="next"></div>
        <div id="findings"></div>
        <div class="reason" id="reason" hidden></div>
        <div class="stats">
          <div class="stat"><b id="steps">0</b><span>steps</span></div>
          <div class="stat"><b id="cost-claude">$0.00</b><span>Claude cost</span></div>
          <div class="stat"><b id="tok-codex">0</b><span>Codex tokens</span></div>
        </div>
      </div>
      <div class="card">
        <h2>Usage</h2>
        <div id="usage"></div>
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
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function $(id) { return document.getElementById(id); }
  // With a team, desks are numbered per CLI in member order and carry the member's name.
  var teamDesks = {};
  function setTeam(team) {
    teamDesks = {};
    if (!team) return;
    var n = { claude: 0, codex: 0 };
    team.members.forEach(function (m) { n[m.cli]++; teamDesks[n[m.cli] > 1 ? m.cli + "#" + n[m.cli] : m.cli] = m; });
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
    return m ? m.name : (a === "claude" ? "Claude" : "Codex") + (worker > 1 ? " " + worker : "");
  }
  function seatOf(e) { return e.worker > 1 ? e.agent + "#" + e.worker : e.agent; }
  function roleWord(role, kind) {
    if (role === "review") return kind === "plan" ? "reviewing the plan" : "reviewing the code";
    if (role === "fix") return kind === "plan" ? "revising the plan" : "fixing review findings";
    return kind === "plan" ? "writing the plan" : kind === "answer" ? "answering" : "building";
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
    scene = window.OfficeScene.mount($("stage"));
    $("resetView").addEventListener("click", function () { scene.reset(); });
    $("zoomIn").addEventListener("click", function () { scene.zoomBy(1.2); });
    $("zoomOut").addEventListener("click", function () { scene.zoomBy(1 / 1.2); });
  }

  function render(data) {
    var s = data.state, events = data.events;
    mount();
    $("task").textContent = s.task;
    var pill = $("status");
    pill.hidden = false; pill.className = "pill " + s.status; pill.textContent = s.status;

    setTeam(s.recipe.team);
    var phase = s.recipe.phases[s.phaseIndex];
    $("phaseTitle").textContent = phase ? (phase.name + (s.round ? " · review round " + s.round + " of " + phase.maxRounds : "")) : "All phases done";
    $("phases").innerHTML = s.recipe.phases.map(function (p, i) {
      var cls = i === s.phaseIndex ? "now" : i < s.phaseIndex ? "past" : "";
      if (s.recipe.team) {
        var want = p.kind === "plan" ? "plan" : p.kind === "answer" ? "answer" : "code";
        var by = s.recipe.team.members.filter(function (m) { return m.roles.indexOf(want) >= 0; }).map(function (m) { return m.name; });
        var checks = p.review === false ? [] : s.recipe.team.members.filter(function (m) { return m.roles.indexOf("review") >= 0; }).map(function (m) { return m.name; });
        return '<span class="chip ' + cls + '">' + esc(p.name) + " · " + esc(by.join(" + ") || "nobody") + (checks.length ? " → " + esc(checks.join(" + ")) : "") + "</span>";
      }
      return '<span class="chip ' + cls + '">' + esc(p.name) + " · " + esc(label(p.author)) + (p.reviewer ? " → " + esc(label(p.reviewer)) : "") + "</span>";
    }).join("");

    // Who is working right now: steps that started and have not finished, one per desk.
    var open = {}, lead = null;
    events.forEach(function (e) {
      var isLead = e.lead !== undefined ? e.lead : !(e.worker > 1);
      if (e.type === "step.started") { open[seatOf(e)] = e; if (isLead) lead = e; }
      if (e.type === "step.finished") { delete open[seatOf(e)]; if (isLead) lead = null; }
      if (e.type === "helper.dropped") delete open[seatOf(e)];
      if (e.type === "run.finished") { open = {}; lead = null; }
    });
    var holder = lead ? lead.agent : s.baton.agent;
    if (lastHolder && lastHolder !== holder) heard[holder] = { text: "Got the baton from " + label(lastHolder), until: Date.now() + 5000 };
    lastHolder = holder;
    var lastFinished = null, beats = 0;
    events.forEach(function (e) { if (e.type === "step.finished") { lastFinished = e; beats++; } });

    var agents = {}, kind = phase ? phase.kind : "build";
    function seatState(a, id) {
      var o = open[id], state = "waiting", doing = id === a ? "Waiting for the baton" : "Waiting to help";
      if (s.exhausted.indexOf(a) >= 0) { state = "out"; doing = "Out of usage for now"; }
      else if (o && s.status === "running") { state = "working"; doing = o.merge ? "Merging the plans" : o.part ? "Building " + o.part : "Busy " + roleWord(o.role, kind); }
      else if (s.recipe.team && !teamDesks[id]) { doing = "Not in the team"; }
      else if (s.status === "done") { state = "done"; doing = "Done for this task"; }
      var say = doing;
      if (state === "waiting" && id === a && holder === a && heard[a] && heard[a].until > Date.now()) say = heard[a].text;
      else if (state === "waiting" && lastFinished && seatOf(lastFinished) === id) say = clip(lastFinished.summary, id === a ? 110 : 60);
      // Helpers draw on the same plan limits as their lead, so they show the side's percentage.
      var u = (data.usage || []).filter(function (v) { return v.agent === a; })[0];
      var cfg = s.recipe.agents[a] || {}, w = id === a ? 1 : Number(id.split("#")[1]);
      var model = w > 1 ? ((cfg.helperModels || [])[w - 2] || cfg.model) : cfg.model;
      var role = null, own = w === 1 ? cfg : null;
      if (s.recipe.team) { model = teamDesks[id] ? teamDesks[id].model : null; role = rolesOf(teamDesks[id], s.recipe.team); own = teamDesks[id] || null; }
      return { name: label(a, w), state: state, doing: doing, say: say, model: model || null, role: role,
        skills: own && own.skills ? own.skills : [], about: own && own.about ? own.about : null, git: !!(own && own.git), percent: u && u.percent != null ? u.percent : null, level: u ? u.level : "unknown" };
    }
    // One desk per team member (or per helper without a team).
    ["claude", "codex"].forEach(function (a) {
      agents[a] = seatState(a, a);
      var n = s.recipe.team
        ? Math.max(0, s.recipe.team.members.filter(function (m) { return m.cli === a; }).length - 1)
        : Math.min(2, (s.recipe.agents[a] && s.recipe.agents[a].helpers) || 0);
      for (var w = 2; w <= n + 1; w++) agents[a + "#" + w] = seatState(a, a + "#" + w);
    });
    scene.update({
      status: s.status, holder: holder, agents: agents, beats: beats, lastBy: lastFinished ? seatOf(lastFinished) : null,
      phaseTitle: phase ? phase.name.charAt(0).toUpperCase() + phase.name.slice(1) + (s.round ? " · review round " + s.round : "") : "All phases done",
      phases: s.recipe.phases.map(function (p, i) { return { name: p.name, state: i < s.phaseIndex ? "past" : i === s.phaseIndex ? "now" : "next" }; })
    });

    $("next").textContent = s.baton.next;
    $("findings").innerHTML = s.baton.openFindings.map(function (f) {
      return '<div class="finding"><span class="sev ' + esc(f.severity) + '">' + esc(f.severity) + "</span> " + (f.file ? "<code>" + esc(f.file) + "</code> " : "") + esc(f.note) + "</div>";
    }).join("");
    var reason = $("reason");
    reason.hidden = !s.reason; reason.textContent = s.reason || "";
    $("steps").textContent = s.step;
    $("cost-claude").textContent = "$" + (s.cost.claude.usd || 0).toFixed(2);
    $("tok-codex").textContent = (s.cost.codex.tokens || 0).toLocaleString();

    renderUsage(data.usage || []);
    $("feed").innerHTML = events.slice().reverse().map(feedItem).filter(Boolean).join("");
  }

  function windowName(w) {
    if (w.name === "five_hour" || w.windowMinutes === 300) return "5-hour limit";
    if (w.name === "seven_day" || w.windowMinutes === 10080) return "weekly limit";
    return String(w.name).replace(/_/g, " ") + " limit";
  }
  var BASIS = { plan: "plan limit", budget: "your budget", none: "no limit data" };
  function renderUsage(views) {
    $("usage").innerHTML = views.map(function (v) {
      var pct = v.percent == null ? null : Math.round(v.percent * 10) / 10;
      var what;
      if (pct == null) what = "No percentage yet";
      else if (v.basis === "plan") what = "of the " + v.label + " used" + (v.resetsAt ? " · resets " + timeOf(v.resetsAt) : "");
      else what = "of " + v.label + " used";
      var others = (v.windows || []).slice(1).map(function (w) { return Math.round(w.usedPercent) + "% of the " + windowName(w); }).join(" · ");
      var spent = (v.tokens || 0).toLocaleString() + " tokens this run" + (v.agent === "claude" ? " · $" + (v.usd || 0).toFixed(2) : "");
      return '<div class="meter ' + esc(v.level) + '">' +
        '<div class="top"><span class="who ' + esc(v.agent) + '"><b>' + esc(label(v.agent)) + '</b> <span class="basis">' + esc(BASIS[v.basis] || v.basis) + "</span></span>" +
        '<span class="pct">' + (pct == null ? "–" : esc(pct) + "%") + "</span></div>" +
        '<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + (pct == null ? 0 : esc(pct)) + '"><div class="fill" style="width:' + (pct == null ? 0 : Math.min(100, pct)) + '%"></div></div>' +
        '<div class="what">' + esc(what) + (others ? " · " + esc(others) : "") + " · " + esc(spent) + "</div>" +
        (v.note ? '<div class="note">' + esc(v.note) + "</div>" : "") +
        "</div>";
    }).join("");
  }

  function feedItem(e) {
    var t = "<time>" + esc(timeOf(e.at)) + "</time>";
    if (e.type === "run.started") return "<li>" + t + "Task started: " + esc(e.task) + "</li>";
    if (e.type === "run.resumed") return "<li>" + t + "Picked the task back up</li>";
    if (e.type === "handoff") return "<li>" + t + '<span class="who ' + esc(e.from) + '">' + esc(label(e.from)) + "</span> passed the baton to " +
      '<span class="who ' + esc(e.to) + '">' + esc(label(e.to)) + "</span>: " + esc(e.note) + "</li>";
    if (e.type === "swap" && e.toName) return "<li>" + t + esc(e.reason) + "</li>";
    if (e.type === "swap") return "<li>" + t + esc(label(e.from)) + (e.early ? " is close to its limit (" + esc(e.reason) + "), so " : " is out of usage, so ") + esc(label(e.to)) + " takes over</li>";
    if (e.type === "usage.warning") return "<li>" + t + '<span class="who ' + esc(e.agent) + '">' + esc(label(e.agent)) + "</span> has used <b>" + esc(e.percent) + "%</b> of " + (/^your /.test(e.label) ? "" : "the ") + esc(e.label) + "</li>";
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
        return '<div class="finding"><span class="sev ' + esc(x.severity) + '">' + esc(x.severity) + "</span> " + (x.file ? "<code>" + esc(x.file) + "</code> " : "") + esc(x.note) + "</div>";
      }).join("");
      return "<li>" + t + '<span class="who ' + esc(e.agent) + '">' + esc(label(e.agent, e.worker)) + "</span> " + esc(e.part ? "built " + e.part : stepDone(e.role, e.phase)) + ": " + esc(e.summary) + (e.subagents ? " (used " + e.subagents + " subagent" + (e.subagents === 1 ? "" : "s") + ")" : "") + f + "</li>";
    }
    if (e.type === "memory.saved") return "<li>" + t + '<span class="who ' + esc(e.agent) + '">' + esc(label(e.agent)) + "</span> saved to shared memory: " + e.lessons.map(esc).join("; ") + "</li>";
    if (e.type === "memory.synced") return "<li>" + t + "Shared memory copied into " + e.files.map(esc).join(" and ") + "</li>";
    if (e.type === "run.finished") return "<li>" + t + "<b>Run " + esc(e.status) + "</b>" + (e.reason ? ": " + esc(e.reason) : "") + "</li>";
    return "";
  }

  function clip(t, n) { t = String(t || ""); return t.length > n ? t.slice(0, n - 1) + "…" : t; }

  function refreshList() {
    return fetch("api/runs").then(function (r) { return r.json(); }).then(function (runs) {
      var sel = $("runs");
      var current = selected || (runs[0] && runs[0].id);
      sel.innerHTML = runs.map(function (r) {
        return '<option value="' + esc(r.id) + '"' + (r.id === current ? " selected" : "") + ">" + esc(r.task) + " (" + esc(r.status) + ")</option>";
      }).join("");
      return current;
    });
  }

  function tick() {
    refreshList().then(function (id) {
      if (!id) return;
      return fetch("api/runs/" + encodeURIComponent(id)).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) { if (d) render(d); });
    }).catch(function () {}).then(function () { setTimeout(tick, 1500); });
  }

  $("runs").addEventListener("change", function (e) {
    selected = e.target.value; lastHolder = null;
    history.replaceState(null, "", "?run=" + encodeURIComponent(selected));
  });
  tick();
})();
</script>
</body>
</html>
`;
