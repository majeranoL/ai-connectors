// The desktop app's window: one self-contained page with no outside requests.
// It talks only to the app's own engine on 127.0.0.1, and escapes everything it shows.
export const APP_PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ai-connectors</title>
<style>
  :root {
    --bg: #0d171d; --side: #0a1318; --panel: #132028; --panel2: #172833; --ink: #e7eef2; --muted: #93a5b1; --line: #22343f;
    --claude: #ef8f66; --codex: #6aa6f4; --ok: #3fd07a; --warn: #f3b33d; --bad: #ef5b5b; --accent: #ff8a3d;
    color-scheme: dark;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body { margin: 0; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--ink); display: flex; }
  button, input, select, textarea { font: inherit; color: inherit; }
  button { background: var(--panel2); border: 1px solid var(--line); border-radius: 8px; padding: 7px 12px; cursor: pointer; }
  button:hover { border-color: #3a5566; }
  button.primary { background: var(--accent); border-color: var(--accent); color: #1a0f08; font-weight: 600; }
  button:disabled { opacity: .5; cursor: default; }
  input, select, textarea { background: #0b151b; border: 1px solid var(--line); border-radius: 8px; padding: 7px 9px; }
  textarea { width: 100%; resize: vertical; }
  input:focus, select:focus, textarea:focus, button:focus-visible { outline: 2px solid #3d6b86; outline-offset: 1px; }
  code { font: 12.5px ui-monospace, SFMono-Regular, Menlo, monospace; background: #0b151b; padding: 1px 5px; border-radius: 4px; }

  aside { width: 250px; flex: none; background: var(--side); border-right: 1px solid var(--line); display: flex; flex-direction: column; }
  .brand { padding: 16px 16px 10px; font-weight: 700; font-size: 16px; letter-spacing: .2px; }
  .brand span { color: var(--claude); } .brand b { color: var(--codex); }
  .label { padding: 10px 16px 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); }
  #projects { list-style: none; margin: 0; padding: 0 8px; overflow: auto; flex: 1; }
  #projects li { padding: 8px 10px; border-radius: 8px; cursor: pointer; display: flex; flex-direction: column; }
  #projects li:hover { background: var(--panel); }
  #projects li.on { background: var(--panel2); box-shadow: inset 3px 0 0 var(--accent); }
  #projects .path { font-size: 11.5px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #projects .tag { font-size: 11px; color: var(--ok); }
  .add { padding: 10px 12px 14px; border-top: 1px solid var(--line); display: flex; flex-direction: column; gap: 6px; }

  main { flex: 1; display: flex; flex-direction: column; min-width: 0; }
  nav { display: flex; gap: 4px; padding: 10px 18px 0; border-bottom: 1px solid var(--line); align-items: flex-end; }
  nav h1 { font-size: 16px; margin: 0 18px 9px 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 260px; }
  nav button { border: 0; border-radius: 8px 8px 0 0; background: transparent; color: var(--muted); padding: 8px 14px; }
  nav button.on { background: var(--panel); color: var(--ink); }
  .view { flex: 1; overflow: auto; padding: 18px; display: none; }
  .view.on { display: block; }
  #view-office.on { display: flex; flex-direction: column; gap: 12px; padding-bottom: 0; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; margin-bottom: 14px; }
  .card h2 { font-size: 15px; margin: 0 0 10px; }
  .card p.help { color: var(--muted); margin: -4px 0 12px; }
  .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .grid { display: grid; grid-template-columns: 190px 1fr; gap: 8px 14px; align-items: center; }
  .grid label { color: var(--muted); }
  .sides { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  .side h2 .dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; }
  .claude .dot { background: var(--claude); } .codex .dot { background: var(--codex); }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: 6px; border-bottom: 1px solid var(--line); }
  th { font-weight: 600; color: var(--muted); font-size: 12.5px; }
  td input[type=text], td input:not([type]) { width: 100%; }
  td input[type=number] { width: 70px; }
  .msg { white-space: pre-wrap; margin-top: 10px; font-size: 13px; }
  .msg.bad { color: var(--bad); } .msg.good { color: var(--ok); }
  .banner { background: #2a2210; border: 1px solid #5a4614; border-radius: 10px; padding: 10px 14px; display: flex; gap: 12px; align-items: center; }
  #ask textarea { min-height: 62px; }
  #ask .opts { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; margin-top: 10px; color: var(--muted); }
  #ask .opts label { display: flex; gap: 6px; align-items: center; }
  #office { flex: 1; min-height: 420px; width: 100%; border: 1px solid var(--line); border-radius: 12px 12px 0 0; background: #0d171d; }
  .note { border: 1px solid var(--line); border-radius: 10px; margin-bottom: 12px; }
  .note summary { padding: 9px 12px; cursor: pointer; display: flex; justify-content: space-between; }
  .note summary small { color: var(--muted); }
  .note .body { padding: 0 12px 12px; }
  .note textarea { min-height: 180px; font: 12.5px ui-monospace, SFMono-Regular, Menlo, monospace; }
  .lines div { font: 12.5px ui-monospace, SFMono-Regular, Menlo, monospace; padding: 3px 0; }
  .lines .ok { color: var(--ok); } .lines .FAIL { color: var(--bad); } .lines .warn, .lines .note { color: var(--warn); }
  .empty { margin: auto; text-align: center; color: var(--muted); max-width: 420px; padding: 60px 20px; }
  .empty h2 { color: var(--ink); }
</style>
</head>
<body>
<aside>
  <div class="brand"><span>ai</span>-<b>connectors</b></div>
  <div class="label">Projects</div>
  <ul id="projects"></ul>
  <div class="add">
    <button id="pick" class="primary">Add a project folder</button>
    <div id="pathbox" class="row" hidden>
      <input id="path" placeholder="/path/to/your/project" style="flex:1;min-width:0">
      <button id="addpath">Add</button>
    </div>
    <div id="addmsg" class="msg bad"></div>
  </div>
</aside>
<main>
  <nav id="nav" hidden>
    <h1 id="pname"></h1>
    <button data-view="office" class="on">Office</button>
    <button data-view="agents">Agents and models</button>
    <button data-view="memory">Memory</button>
    <button data-view="settings">Settings</button>
    <button data-view="checks">Checks</button>
  </nav>
  <div id="none" class="empty">
    <h2>Add a project to start</h2>
    <p>Pick the folder of a code project. Claude Code and Codex will work in it together and share one memory.</p>
  </div>

  <section id="view-office" class="view">
    <div id="setup" class="banner" hidden>
      <div style="flex:1">This project isn't set up yet. Setting it up adds <code>ai-connectors.yaml</code>, the shared memory, and <code>AGENTS.md</code> and <code>CLAUDE.md</code> if they're missing.</div>
      <button id="dosetup" class="primary">Set it up</button>
    </div>
    <form id="ask" class="card" style="margin:0">
      <textarea id="task" placeholder="What do you want done? For example: Fix the typo on the signup page" aria-label="Task"></textarea>
      <div class="opts">
        <label><input type="radio" name="mode" value="quick" checked> Quick ask</label>
        <label><input type="radio" name="mode" value="full"> Full run: plan, build and review</label>
        <span id="quickopts" class="row">
          <label>Who does it <select id="by"><option value="">The builder in Settings</option><option value="claude">Claude</option><option value="codex">Codex</option></select></label>
          <label><input type="checkbox" id="review" checked> The other one reviews it</label>
          <label><input type="checkbox" id="here"> Work in my checkout, no separate branch</label>
        </span>
        <span style="flex:1"></span>
        <button id="resume" type="button" hidden>Pick up where it stopped</button>
        <button id="go" class="primary" type="submit">Start</button>
      </div>
      <div id="askmsg" class="msg"></div>
    </form>
    <iframe id="office" title="AI Office"></iframe>
  </section>

  <section id="view-agents" class="view">
    <div class="sides" id="sides"></div>
    <div class="row"><button id="saveagents" class="primary">Save agents and models</button></div>
    <div id="agentsmsg" class="msg"></div>
    <datalist id="models-claude"></datalist>
    <datalist id="models-codex"></datalist>
  </section>

  <section id="view-memory" class="view">
    <div class="card">
      <h2>Add to the shared memory</h2>
      <p class="help">Claude Code and Codex both read this before every step, and in every session you open yourself.</p>
      <form id="remember" class="row">
        <input id="line" placeholder="For example: Use pnpm, not npm" style="flex:1;min-width:240px" aria-label="Line to remember">
        <select id="kind" aria-label="Kind"><option value="rule">Project rule</option><option value="lesson">Lesson</option></select>
        <button class="primary" type="submit">Save</button>
      </form>
      <div id="remembermsg" class="msg"></div>
    </div>
    <div class="card">
      <h2>Memory notes</h2>
      <p class="help" id="memwhere"></p>
      <div id="notes"></div>
    </div>
  </section>

  <section id="view-settings" class="view">
    <div class="card">
      <h2>Steps of a full run</h2>
      <p class="help">Each step has one agent do the work and the other review it, until nothing blocking is left or the round limit is reached.</p>
      <table><thead><tr><th>Name</th><th>Kind</th><th>Done by</th><th>Reviewed by</th><th>Review rounds</th><th>Own branch</th><th></th></tr></thead><tbody id="phases"></tbody></table>
      <div class="row" style="margin-top:10px"><button id="addphase" type="button">Add a step</button></div>
    </div>
    <div class="card">
      <h2>Usage and hand-over</h2>
      <div class="grid">
        <label for="warnAt">Warn at (% of the limit)</label><input id="warnAt" type="number" min="1" max="100">
        <label for="swapAt">Hand over at (% of the limit)</label><input id="swapAt" type="number" min="1" max="100" placeholder="off">
        <label for="swapOnLimit">Hand over when one runs out</label><input id="swapOnLimit" type="checkbox">
        <label for="testcmd">Test command</label><input id="testcmd" placeholder="npm test">
      </div>
    </div>
    <div class="card">
      <h2>Shared memory (Obsidian)</h2>
      <div class="grid">
        <label for="vault">Obsidian vault</label><input id="vault" placeholder="Leave empty to keep it in the project">
        <label for="folder">Folder in the vault</label><input id="folder">
        <label for="budget">Memory per step (characters)</label><input id="budget" type="number" min="0">
        <label for="agentFiles">Copy it into AGENTS.md and CLAUDE.md</label><input id="agentFiles" type="checkbox">
      </div>
    </div>
    <div class="row"><button id="savesettings" class="primary">Save settings</button></div>
    <div id="settingsmsg" class="msg"></div>
  </section>

  <section id="view-checks" class="view">
    <div class="card">
      <h2>Is everything ready?</h2>
      <p class="help">Checks that Claude Code, Codex and git are installed, and that the settings are valid.</p>
      <button id="runchecks" class="primary">Run the checks</button>
      <div id="checklines" class="lines" style="margin-top:12px"></div>
    </div>
  </section>
</main>
<script>
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function api(method, path, body) {
    var init = { method: method, headers: {} };
    if (body !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(body); }
    return fetch(path, init).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || ("Error " + r.status)); return d; });
    });
  }
  function say(id, text, good) { var el = $(id); el.textContent = text || ""; el.className = "msg " + (good ? "good" : text ? "bad" : ""); }

  var projects = [], current = null, view = "office", settings = null;
  var desktop = window.aic && window.aic.desktop;

  // ---- projects ----
  function loadProjects() {
    return api("GET", "/api/projects").then(function (list) {
      projects = list;
      var known = function (id) { return !!id && list.some(function (p) { return p.id === id; }); };
      if (!known(current)) current = known(localStorage.getItem("aic.project")) ? localStorage.getItem("aic.project") : list.length ? list[0].id : null;
      renderProjects();
    });
  }
  function proj() { return projects.filter(function (p) { return p.id === current; })[0] || null; }
  function renderProjects() {
    $("projects").innerHTML = projects.map(function (p) {
      var tag = p.running ? '<span class="tag">Working on a task</span>' : !p.exists ? '<span class="tag" style="color:var(--bad)">Folder is missing</span>' : "";
      return '<li data-id="' + esc(p.id) + '" class="' + (p.id === current ? "on" : "") + '" title="' + esc(p.path) + '"><span>' + esc(p.name) + '</span><span class="path">' + esc(p.path) + "</span>" + tag + "</li>";
    }).join("");
    var p = proj();
    $("nav").hidden = !p; $("none").hidden = !!p;
    document.querySelectorAll(".view").forEach(function (v) { v.classList.toggle("on", !!p && v.id === "view-" + view); });
    if (p) { $("pname").textContent = p.name; $("setup").hidden = p.setUp; }
  }
  $("projects").addEventListener("click", function (e) {
    var li = e.target.closest("li"); if (!li) return;
    select(li.getAttribute("data-id"));
  });
  function select(id) {
    current = id; localStorage.setItem("aic.project", id); settings = null;
    renderProjects(); $("office").src = "/p/" + encodeURIComponent(id) + "/office/"; show(view);
  }
  function addPath(path) {
    say("addmsg", "");
    return api("POST", "/api/projects", { path: path }).then(function (p) {
      return loadProjects().then(function () { select(p.id); $("pathbox").hidden = true; $("path").value = ""; });
    }).catch(function (e) { say("addmsg", e.message); });
  }
  $("pick").addEventListener("click", function () {
    if (desktop && window.aic.pickFolder) {
      window.aic.pickFolder().then(function (path) { if (path) addPath(path); });
    } else { $("pathbox").hidden = false; $("path").focus(); }
  });
  $("addpath").addEventListener("click", function () { addPath($("path").value); });
  $("path").addEventListener("keydown", function (e) { if (e.key === "Enter") addPath($("path").value); });

  // ---- tabs ----
  $("nav").addEventListener("click", function (e) { var b = e.target.closest("button[data-view]"); if (b) show(b.getAttribute("data-view")); });
  function show(v) {
    view = v;
    document.querySelectorAll("nav button[data-view]").forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-view") === v); });
    renderProjects();
    if (!current) return;
    if (v === "agents" || v === "settings") loadSettings();
    if (v === "memory") loadMemory();
    if (v === "office") refreshRuns();
  }

  // ---- office and tasks ----
  function syncMode() { $("quickopts").hidden = document.querySelector("input[name=mode]:checked").value !== "quick"; }
  document.querySelectorAll("input[name=mode]").forEach(function (r) { r.addEventListener("change", syncMode); });
  $("ask").addEventListener("submit", function (e) {
    e.preventDefault();
    var quick = document.querySelector("input[name=mode]:checked").value === "quick";
    var body = { task: $("task").value, quick: quick };
    if (quick) { body.by = $("by").value || undefined; body.review = $("review").checked; body.here = $("here").checked; }
    $("go").disabled = true; say("askmsg", "");
    api("POST", "/api/projects/" + current + "/runs", body).then(function () {
      $("task").value = ""; say("askmsg", "Started. Watch it in the office below.", true);
      return loadProjects();
    }).catch(function (err) { say("askmsg", err.message); }).then(function () { $("go").disabled = false; });
  });
  $("resume").addEventListener("click", function () {
    api("POST", "/api/projects/" + current + "/resume", {}).then(function () { say("askmsg", "Picked the task back up.", true); return loadProjects(); })
      .catch(function (err) { say("askmsg", err.message); });
  });
  $("dosetup").addEventListener("click", function () {
    api("POST", "/api/projects/" + current + "/setup", {}).then(function (d) {
      say("askmsg", d.lines.join("\n"), true); settings = null; return loadProjects();
    }).catch(function (err) { say("askmsg", err.message); });
  });
  function refreshRuns() {
    if (!current) return;
    api("GET", "/p/" + current + "/office/api/runs").then(function (runs) {
      var p = proj(), last = runs[0];
      $("resume").hidden = !last || last.status === "done" || last.status === "running" || (p && !!p.running);
    }).catch(function () {});
  }
  setInterval(function () { if (current && view === "office") loadProjects().then(refreshRuns).catch(function () {}); }, 4000);

  // ---- agents and models ----
  function loadSettings() {
    return api("GET", "/api/projects/" + current + "/settings").then(function (s) {
      settings = s;
      $("models-claude").innerHTML = s.models.claude.map(function (m) { return '<option value="' + esc(m) + '">'; }).join("");
      $("models-codex").innerHTML = s.models.codex.map(function (m) { return '<option value="' + esc(m) + '">'; }).join("");
      renderAgents(); renderSettings();
    }).catch(function (err) { say(view === "agents" ? "agentsmsg" : "settingsmsg", err.message); });
  }
  var NAMES = { claude: "Claude", codex: "Codex" };
  function renderAgents() {
    $("sides").innerHTML = ["claude", "codex"].map(function (a) {
      var s = settings.recipe.agents[a], hm = s.helperModels || [];
      var sub = s.subagents === true ? "on" : s.subagents === false ? "off" : "";
      return '<div class="card side ' + a + '"><h2><span class="dot"></span>' + NAMES[a] + "</h2><div class=\"grid\">" +
        '<label for="' + a + '-model">Model</label><input id="' + a + '-model" list="models-' + a + '" value="' + esc(s.model || "") + '" placeholder="' + esc(NAMES[a]) + '\'s default">' +
        '<label for="' + a + '-helpers">Extra agents (helpers)</label><select id="' + a + '-helpers">' + [0, 1, 2].map(function (n) { return '<option' + (n === s.helpers ? " selected" : "") + ">" + n + "</option>"; }).join("") + "</select>" +
        '<label for="' + a + '-h2">' + NAMES[a] + ' 2 model</label><input id="' + a + '-h2" list="models-' + a + '" value="' + esc(hm[0] || "") + '" placeholder="Same as the lead">' +
        '<label for="' + a + '-h3">' + NAMES[a] + ' 3 model</label><input id="' + a + '-h3" list="models-' + a + '" value="' + esc(hm[1] || "") + '" placeholder="Same as the lead">' +
        '<label for="' + a + '-sub">Its own subagents</label><select id="' + a + '-sub"><option value=""' + (sub === "" ? " selected" : "") + '>The CLI decides</option><option value="on"' + (sub === "on" ? " selected" : "") + '>Allowed</option><option value="off"' + (sub === "off" ? " selected" : "") + ">Off</option></select>" +
        "</div></div>";
    }).join("");
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function blank(v) { v = String(v || "").trim(); return v ? v : null; }
  function save(recipe, msgId) {
    say(msgId, "");
    return api("PUT", "/api/projects/" + current + "/settings", { recipe: recipe }).then(function (s) {
      settings = s; renderAgents(); renderSettings(); say(msgId, "Saved to ai-connectors.yaml.", true); return loadProjects();
    }).catch(function (err) { say(msgId, err.message); });
  }
  $("saveagents").addEventListener("click", function () {
    if (!settings) return;
    var r = clone(settings.recipe);
    ["claude", "codex"].forEach(function (a) {
      var s = r.agents[a], sub = $(a + "-sub").value;
      s.model = blank($(a + "-model").value);
      s.helpers = Number($(a + "-helpers").value);
      var hm = [blank($(a + "-h2").value), blank($(a + "-h3").value)];
      while (hm.length && hm[hm.length - 1] === null) hm.pop();
      s.helperModels = hm;
      s.subagents = sub === "on" ? true : sub === "off" ? false : null;
    });
    save(r, "agentsmsg");
  });

  // ---- settings ----
  function agentSelect(v, nullable) {
    return "<select>" + (nullable ? '<option value=""' + (v ? "" : " selected") + ">No review</option>" : "") +
      ["claude", "codex"].map(function (a) { return '<option value="' + a + '"' + (v === a ? " selected" : "") + ">" + NAMES[a] + "</option>"; }).join("") + "</select>";
  }
  function phaseRow(p) {
    return "<tr>" +
      '<td><input data-k="name" value="' + esc(p.name) + '" aria-label="Step name"></td>' +
      '<td><select data-k="kind"><option value="plan"' + (p.kind === "plan" ? " selected" : "") + '>Plan</option><option value="build"' + (p.kind === "build" ? " selected" : "") + ">Build</option></select></td>" +
      '<td data-k="author">' + agentSelect(p.author, false) + "</td>" +
      '<td data-k="reviewer">' + agentSelect(p.reviewer, true) + "</td>" +
      '<td><input data-k="maxRounds" type="number" min="1" max="10" value="' + esc(p.maxRounds) + '" aria-label="Review rounds"></td>' +
      '<td><input data-k="worktree" type="checkbox"' + (p.worktree ? " checked" : "") + ' aria-label="Own branch"></td>' +
      '<td><button type="button" data-remove>Remove</button></td></tr>';
  }
  function renderSettings() {
    var r = settings.recipe;
    $("phases").innerHTML = r.phases.map(phaseRow).join("");
    $("warnAt").value = r.usage.warnAt; $("swapAt").value = r.usage.swapAt == null ? "" : r.usage.swapAt;
    $("swapOnLimit").checked = r.swapOnLimit; $("testcmd").value = r.test || "";
    $("vault").value = r.brain.vault || ""; $("folder").value = r.brain.folder; $("budget").value = r.brain.memoryBudget; $("agentFiles").checked = r.brain.agentFiles;
  }
  $("addphase").addEventListener("click", function () {
    $("phases").insertAdjacentHTML("beforeend", phaseRow({ name: "review", kind: "build", author: "claude", reviewer: "codex", maxRounds: 2, worktree: true }));
  });
  $("phases").addEventListener("click", function (e) { if (e.target.hasAttribute("data-remove")) e.target.closest("tr").remove(); });
  $("savesettings").addEventListener("click", function () {
    if (!settings) return;
    var r = clone(settings.recipe);
    r.phases = Array.prototype.map.call($("phases").querySelectorAll("tr"), function (tr) {
      var get = function (k) { return tr.querySelector("[data-k=" + k + "]"); };
      return {
        name: get("name").value.trim(), kind: get("kind").value,
        author: get("author").querySelector("select").value, reviewer: get("reviewer").querySelector("select").value || null,
        maxRounds: Number(get("maxRounds").value), worktree: get("worktree").checked
      };
    });
    r.usage.warnAt = Number($("warnAt").value);
    r.usage.swapAt = $("swapAt").value === "" ? null : Number($("swapAt").value);
    r.swapOnLimit = $("swapOnLimit").checked; r.test = blank($("testcmd").value);
    r.brain.vault = blank($("vault").value); r.brain.folder = $("folder").value.trim() || "AI Office";
    r.brain.memoryBudget = Number($("budget").value); r.brain.agentFiles = $("agentFiles").checked;
    save(r, "settingsmsg");
  });

  // ---- memory ----
  function loadMemory() {
    return api("GET", "/api/projects/" + current + "/memory").then(function (m) {
      $("memwhere").innerHTML = "Saved in <code>" + esc(m.folder) + "</code>" + (m.agentFiles ? ", and copied into AGENTS.md and CLAUDE.md." : ". The copy in AGENTS.md is turned off in Settings.");
      $("notes").innerHTML = m.files.map(function (f) {
        return '<details class="note"' + (f.name === "Conventions.md" ? " open" : "") + '><summary><b>' + esc(f.name.replace(/\.md$/, "")) + "</b><small>" + f.lines + " line" + (f.lines === 1 ? "" : "s") + "</small></summary>" +
          '<div class="body"><textarea data-file="' + esc(f.name) + '" aria-label="' + esc(f.name) + '">' + esc(f.text) + '</textarea><div class="row" style="margin-top:8px"><button data-save="' + esc(f.name) + '">Save ' + esc(f.name) + '</button><span class="msg"></span></div></div></details>';
      }).join("");
    }).catch(function (err) { $("notes").textContent = err.message; });
  }
  $("notes").addEventListener("click", function (e) {
    var name = e.target.getAttribute("data-save"); if (!name) return;
    var box = e.target.closest(".body"), out = box.querySelector(".msg");
    api("PUT", "/api/projects/" + current + "/memory/" + encodeURIComponent(name), { text: box.querySelector("textarea").value })
      .then(function (d) { out.textContent = d.lines.join(" "); out.className = "msg good"; })
      .catch(function (err) { out.textContent = err.message; out.className = "msg bad"; });
  });
  $("remember").addEventListener("submit", function (e) {
    e.preventDefault();
    api("POST", "/api/projects/" + current + "/memory", { text: $("line").value, kind: $("kind").value }).then(function (d) {
      $("line").value = ""; say("remembermsg", d.lines.join(" "), true); return loadMemory();
    }).catch(function (err) { say("remembermsg", err.message); });
  });

  // ---- checks ----
  $("runchecks").addEventListener("click", function () {
    $("runchecks").disabled = true; $("checklines").textContent = "Checking...";
    api("GET", "/api/projects/" + current + "/checks").then(function (c) {
      $("checklines").innerHTML = c.lines.map(function (l) { var k = l.split(" ")[0]; return '<div class="' + esc(k) + '">' + esc(l) + "</div>"; }).join("") +
        (c.ok ? '<div class="ok" style="margin-top:8px">Ready to go.</div>' : '<div class="FAIL" style="margin-top:8px">Fix the lines marked FAIL, then run the checks again.</div>');
    }).catch(function (err) { $("checklines").textContent = err.message; }).then(function () { $("runchecks").disabled = false; });
  });

  syncMode();
  loadProjects().then(function () { if (current) select(current); }).catch(function (err) { say("addmsg", err.message); });
})();
</script>
</body>
</html>
`;
