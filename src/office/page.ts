// The office page is one self-contained file: no build step and no network requests
// beyond the local API. Everything an agent wrote is escaped before it is shown.
export const OFFICE_PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ai-connectors · AI Office</title>
<style>
  :root {
    --bg: #f6f4ef; --panel: #ffffff; --ink: #1f1d1a; --muted: #6b665e; --line: #e4dfd5;
    --claude: #c96442; --codex: #2f6fdf; --ok: #2e7d4f; --warn: #b7791f; --bad: #c53030;
    --floor: #ece7dc; --desk: #b08d64;
  }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #171614; --panel: #211f1c; --ink: #eeeae2; --muted: #a39d92; --line: #34302b;
            --floor: #26231f; --desk: #6e583f; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--ink); }
  header { display: flex; align-items: center; gap: 12px; padding: 14px 20px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
  header h1 { font-size: 18px; margin: 0; letter-spacing: .2px; }
  header .task { color: var(--muted); flex: 1; min-width: 200px; }
  select { font: inherit; padding: 4px 8px; border-radius: 6px; border: 1px solid var(--line); background: var(--panel); color: var(--ink); max-width: 340px; }
  .pill { padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .4px; border: 1px solid currentColor; }
  .pill.running { color: var(--codex); } .pill.done { color: var(--ok); } .pill.stopped, .pill.paused { color: var(--warn); } .pill.failed { color: var(--bad); }
  main { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(280px, 1fr); gap: 16px; padding: 16px 20px; }
  @media (max-width: 900px) { main { grid-template-columns: 1fr; } }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; }
  .card h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .6px; color: var(--muted); margin: 0 0 10px; }
  .office { position: relative; background: var(--floor); border-radius: 12px; border: 1px solid var(--line); height: 360px; overflow: hidden;
    background-image: linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px); background-size: 40px 40px; }
  .board { position: absolute; top: 16px; left: 50%; transform: translateX(-50%); width: 62%; background: var(--panel); border: 2px solid var(--line);
    border-radius: 8px; padding: 8px 12px; text-align: center; }
  .board .phases { display: flex; gap: 6px; justify-content: center; flex-wrap: wrap; margin-top: 4px; }
  .chip { font-size: 12px; padding: 1px 8px; border-radius: 6px; border: 1px solid var(--line); color: var(--muted); }
  .chip.now { border-color: var(--ink); color: var(--ink); font-weight: 600; }
  .chip.past { text-decoration: line-through; }
  .desk { position: absolute; bottom: 28px; width: 200px; text-align: center; }
  .desk.claude { left: 9%; } .desk.codex { right: 9%; }
  .avatar { width: 64px; height: 64px; border-radius: 50%; margin: 0 auto 6px; display: grid; place-items: center; color: #fff; font-weight: 700; font-size: 22px;
    box-shadow: 0 2px 0 rgba(0,0,0,.15); transition: transform .3s; }
  .claude .avatar { background: var(--claude); } .codex .avatar { background: var(--codex); }
  .desk.working .avatar { animation: bob 1.2s ease-in-out infinite; }
  .desk.out .avatar { filter: grayscale(1); opacity: .6; }
  @keyframes bob { 50% { transform: translateY(-5px); } }
  .table { height: 22px; background: var(--desk); border-radius: 6px; margin: 0 6px; position: relative; }
  .table::after { content: ""; position: absolute; left: 50%; top: -18px; width: 34px; height: 18px; transform: translateX(-50%); background: #3a3632; border-radius: 3px 3px 0 0; }
  .name { font-weight: 700; margin-top: 6px; }
  .doing { font-size: 12px; color: var(--muted); min-height: 34px; }
  .bubble { position: absolute; bottom: 150px; width: 210px; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 6px 9px;
    font-size: 12px; box-shadow: 0 3px 10px rgba(0,0,0,.08); opacity: 0; transition: opacity .4s; }
  .bubble.show { opacity: 1; }
  .bubble.claude { left: 7%; } .bubble.codex { right: 7%; }
  .baton { position: absolute; bottom: 118px; width: 46px; height: 12px; border-radius: 6px; background: linear-gradient(90deg, #f2c94c, #f2994a);
    box-shadow: 0 0 0 2px rgba(0,0,0,.12); transition: left 1.1s cubic-bezier(.6,0,.3,1); left: calc(9% + 77px); }
  .baton.at-codex { left: calc(91% - 123px); }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-top: 12px; }
  .stat b { display: block; font-size: 20px; } .stat span { font-size: 12px; color: var(--muted); }
  .feed { list-style: none; margin: 0; padding: 0; max-height: 520px; overflow: auto; }
  .feed li { padding: 8px 0; border-bottom: 1px solid var(--line); }
  .feed li:last-child { border-bottom: 0; }
  .feed .who { font-weight: 600; } .feed .who.claude { color: var(--claude); } .feed .who.codex { color: var(--codex); }
  .feed time { color: var(--muted); font-size: 12px; float: right; }
  .finding { font-size: 12px; margin: 3px 0 0 10px; }
  .sev { font-weight: 700; font-size: 11px; text-transform: uppercase; }
  .sev.blocking { color: var(--bad); } .sev.minor { color: var(--muted); }
  .next { font-size: 15px; }
  .reason { margin-top: 10px; padding: 8px 10px; border-radius: 8px; background: var(--floor); }
  .empty { color: var(--muted); padding: 40px; text-align: center; }
  .meter { margin: 10px 0 14px; }
  .meter .top { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
  .meter .pct { font-size: 20px; font-weight: 700; }
  .meter .bar { height: 10px; border-radius: 5px; background: var(--floor); border: 1px solid var(--line); overflow: hidden; margin: 4px 0; }
  .meter .fill { height: 100%; width: 0; transition: width .6s; background: var(--ok); }
  .meter.warn .fill { background: var(--warn); } .meter.high .fill { background: var(--bad); }
  .meter.warn .pct { color: var(--warn); } .meter.high .pct { color: var(--bad); }
  .meter .what, .meter .note { font-size: 12px; color: var(--muted); }
  .basis { font-size: 11px; padding: 0 6px; border-radius: 5px; border: 1px solid var(--line); color: var(--muted); }
  .gauge { font-size: 12px; font-weight: 600; }
  .gauge.warn { color: var(--warn); } .gauge.high { color: var(--bad); } .gauge.ok { color: var(--ok); } .gauge.unknown { color: var(--muted); }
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
    <section>
      <div class="office" id="office">
        <div class="board"><div id="phaseTitle">Planning</div><div class="phases" id="phases"></div></div>
        <div class="bubble claude" id="bubble-claude"></div>
        <div class="bubble codex" id="bubble-codex"></div>
        <div class="baton" id="baton" title="The baton: whoever holds it has the work"></div>
        <div class="desk claude" id="desk-claude"><div class="avatar">C</div><div class="table"></div><div class="name">Claude <span class="gauge" id="gauge-claude"></span></div><div class="doing" id="doing-claude"></div></div>
        <div class="desk codex" id="desk-codex"><div class="avatar">X</div><div class="table"></div><div class="name">Codex <span class="gauge" id="gauge-codex"></span></div><div class="doing" id="doing-codex"></div></div>
      </div>
      <div class="card" style="margin-top:16px">
        <h2>Usage</h2>
        <div id="usage"></div>
      </div>
      <div class="card" style="margin-top:16px">
        <h2>On the baton</h2>
        <div class="next" id="next"></div>
        <div id="findings"></div>
        <div class="reason" id="reason" hidden></div>
        <div class="stats">
          <div class="stat"><b id="steps">0</b><span>steps</span></div>
          <div class="stat"><b id="cost-claude">$0.00</b><span>Claude cost</span></div>
          <div class="stat"><b id="tok-codex">0</b><span>Codex tokens</span></div>
        </div>
      </div>
    </section>
    <section class="card">
      <h2>What happened</h2>
      <ul class="feed" id="feed"></ul>
    </section>
  </main>
</template>
<script>
(function () {
  var selected = new URLSearchParams(location.search).get("run");
  var lastHolder = null;
  var mounted = false;
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function $(id) { return document.getElementById(id); }
  function label(a) { return a === "claude" ? "Claude" : "Codex"; }
  function roleWord(role, kind) {
    if (role === "review") return kind === "plan" ? "reviewing the plan" : "reviewing the code";
    if (role === "fix") return kind === "plan" ? "revising the plan" : "fixing review findings";
    return kind === "plan" ? "writing the plan" : "building";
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
  }

  function render(data) {
    var s = data.state, events = data.events;
    mount();
    $("task").textContent = s.task;
    var pill = $("status");
    pill.hidden = false; pill.className = "pill " + s.status; pill.textContent = s.status;

    var phase = s.recipe.phases[s.phaseIndex];
    $("phaseTitle").textContent = phase ? (phase.name + (s.round ? " · review round " + s.round + " of " + phase.maxRounds : "")) : "All phases done";
    $("phases").innerHTML = s.recipe.phases.map(function (p, i) {
      var cls = i === s.phaseIndex ? "now" : i < s.phaseIndex ? "past" : "";
      return '<span class="chip ' + cls + '">' + esc(p.name) + " · " + esc(label(p.author)) + (p.reviewer ? " → " + esc(label(p.reviewer)) : "") + "</span>";
    }).join("");

    // Who is working right now: a step that started and has not finished.
    var open = null;
    events.forEach(function (e) {
      if (e.type === "step.started") open = e;
      if (e.type === "step.finished" || e.type === "run.finished") open = null;
    });
    ["claude", "codex"].forEach(function (a) {
      var desk = $("desk-" + a), doing = $("doing-" + a);
      desk.classList.remove("working", "out");
      var kind = phase ? phase.kind : "build";
      if (s.exhausted.indexOf(a) >= 0) { desk.classList.add("out"); doing.textContent = "Out of usage for now"; }
      else if (open && open.agent === a && s.status === "running") { desk.classList.add("working"); doing.textContent = "Busy " + roleWord(open.role, kind); }
      else if (s.status === "done") doing.textContent = "Done for this task";
      else doing.textContent = "Waiting for the baton";
    });

    var holder = open ? open.agent : s.baton.agent;
    var baton = $("baton");
    baton.classList.toggle("at-codex", holder === "codex");
    if (lastHolder && lastHolder !== holder) flashBubble(holder, "Got the baton from " + label(lastHolder));
    lastHolder = holder;

    var lastFinished = null;
    events.forEach(function (e) { if (e.type === "step.finished") lastFinished = e; });
    if (lastFinished && !open) showBubble(lastFinished.agent, lastFinished.summary);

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
    views.forEach(function (v) {
      var g = $("gauge-" + v.agent); if (!g) return;
      g.className = "gauge " + v.level;
      g.textContent = v.percent == null ? "" : Math.round(v.percent) + "%";
      g.title = v.percent == null ? "" : Math.round(v.percent) + "% of " + v.label;
    });
  }

  function feedItem(e) {
    var t = "<time>" + esc(timeOf(e.at)) + "</time>";
    if (e.type === "run.started") return "<li>" + t + "Task started: " + esc(e.task) + "</li>";
    if (e.type === "run.resumed") return "<li>" + t + "Picked the task back up</li>";
    if (e.type === "handoff") return "<li>" + t + '<span class="who ' + esc(e.from) + '">' + esc(label(e.from)) + "</span> passed the baton to " +
      '<span class="who ' + esc(e.to) + '">' + esc(label(e.to)) + "</span>: " + esc(e.note) + "</li>";
    if (e.type === "swap") return "<li>" + t + esc(label(e.from)) + (e.early ? " is close to its limit (" + esc(e.reason) + "), so " : " is out of usage, so ") + esc(label(e.to)) + " takes over</li>";
    if (e.type === "usage.warning") return "<li>" + t + '<span class="who ' + esc(e.agent) + '">' + esc(label(e.agent)) + "</span> has used <b>" + esc(e.percent) + "%</b> of " + (/^your /.test(e.label) ? "" : "the ") + esc(e.label) + "</li>";
    if (e.type === "retry") return "<li>" + t + esc(label(e.agent)) + "'s answer was malformed; asked again</li>";
    if (e.type === "step.finished") {
      var f = (e.findings || []).map(function (x) {
        return '<div class="finding"><span class="sev ' + esc(x.severity) + '">' + esc(x.severity) + "</span> " + (x.file ? "<code>" + esc(x.file) + "</code> " : "") + esc(x.note) + "</div>";
      }).join("");
      return "<li>" + t + '<span class="who ' + esc(e.agent) + '">' + esc(label(e.agent)) + "</span> " + esc(stepDone(e.role, e.phase)) + ": " + esc(e.summary) + f + "</li>";
    }
    if (e.type === "run.finished") return "<li>" + t + "<b>Run " + esc(e.status) + "</b>" + (e.reason ? ": " + esc(e.reason) : "") + "</li>";
    return "";
  }

  var bubbleTimers = {};
  function showBubble(agent, text) {
    var b = $("bubble-" + agent); if (!b) return;
    b.textContent = text.length > 160 ? text.slice(0, 157) + "…" : text;
    b.classList.add("show");
  }
  function flashBubble(agent, text) {
    showBubble(agent, text);
    clearTimeout(bubbleTimers[agent]);
    bubbleTimers[agent] = setTimeout(function () { var b = $("bubble-" + agent); if (b) b.classList.remove("show"); }, 4000);
  }

  function refreshList() {
    return fetch("/api/runs").then(function (r) { return r.json(); }).then(function (runs) {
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
      return fetch("/api/runs/" + encodeURIComponent(id)).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) { if (d) render(d); });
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
