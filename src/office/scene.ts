// The 3D office: a small low-poly renderer drawn on a 2D canvas, so the office needs no
// 3D library, no download and no network. It is plain browser JavaScript kept in a string
// and inlined into the office page. It defines window.OfficeScene.
import { FLOOR_PLAN } from "./floorplan.js";

export const OFFICE_SCENE = String.raw`(function (root) {
  "use strict";
${FLOOR_PLAN}  var R = { x0: -6, x1: 6, z0: -5, z1: 5, h: 3, t: 0.2 };
  // The room grows to the right and to the front, so the back wall, the left wall and the brain stay put.
  // BASE is the room as it came; everything first drawn for it keeps its place when the room grows.
  var BASE = { x0: -6, x1: 6, z0: -5, z1: 5 };
  var ROOMS = {
    cozy: { name: "Cozy", w: 12, d: 10 },
    roomy: { name: "Roomy", w: 16, d: 14 },
    big: { name: "Big", w: 20, d: 17 },
    huge: { name: "Huge", w: 26, d: 20 }
  };
  var ROOM_ORDER = ["cozy", "roomy", "big", "huge"];
  var room = "cozy";
  // M is the main office (the one with the brain). Rooms you add stand beside it to the right, split
  // off by low dividers, and R is the whole floor: the main office and every room you added.
  var M = { x0: BASE.x0, x1: BASE.x1, z0: BASE.z0, z1: BASE.z1 };
  var PLAN = { rooms: [], key: "" };
  // The main office's size once you shaped the floor yourself: any width and depth (room is then "own", unless it is one of the sizes above).
  var OWN = { w: 12, d: 10 };
  function roomBounds(k) { var s = k === "own" ? OWN : ROOMS[k] || ROOMS.cozy; return { x0: BASE.x0, x1: BASE.x0 + s.w, z0: BASE.z0, z1: BASE.z0 + s.d }; }
  var DEF = { yaw: 0.62, pitch: 0.68, zoom: 1, panX: 0, panY: 0 };
  var TAU = Math.PI * 2;
  var LIGHT = norm([-0.45, 1, 0.55]);
  var AG = {
    claude: { x: -3.3, shirt: "#d97a52", pants: "#3f3b52", hair: "#4a2f25", skin: "#f2c39b", glow: "255,170,130", mug: "#d97a52", side: 1 },
    codex: { x: 3.3, shirt: "#3c7be0", pants: "#2c3550", hair: "#1f2433", skin: "#e9b98f", glow: "130,200,255", mug: "#3c7be0", side: -1, shades: true }
  };
  var DESK = { z0: -3.0, z1: -2.1, top: 0.76, chairZ: -3.5 };
  // The two main desks, then one desk per helper or team member. Extra desks fill their own side
  // of the room first (the first two in the same places as always), then any free spot on the other.
  var MAIN = { claude: { a: "claude", x: AG.claude.x, dz: 0, hw: 1 }, codex: { a: "codex", x: AG.codex.x, dz: 0, hw: 1 } };
  var POOL = {
    claude: [[-1.2, 0, 1], [-3.6, 4.3, 1], [-5.1, 0, 0.7], [-1.6, 4.3, 0.7], [-2.0, 6.6, 0.7]],
    codex: [[1.2, 0, 1], [3.6, 4.3, 1], [5.1, 0, 0.7], [1.6, 4.3, 0.7], [0.0, 6.6, 0.7]]
  };
  var layoutMemo = { key: null, seats: null };
  function deskNo(id) { return Number(String(id).split("#")[1]) || 1; }
  // Desk centres that fit in an even row between a and b, step apart, each hw wide on either side.
  function spread(a, b, step, hw) {
    var n = Math.floor((b - a - hw * 2) / step) + 1, out = [];
    for (var i = 0; i < n; i++) out.push((a + b) / 2 - (n - 1) * step / 2 + i * step);
    return out;
  }
  // The extra desks a bigger room has room for: columns in the new space on the right, then rows in
  // the new space at the front, kept clear of the walls and of the furniture that stands against them.
  // A desk and its chair take 1.8 from the back of the chair to the front of the desk (chair back at dz - 3.9).
  var DEPTH = 1.8, ROW = 2.6, COL = 2.2, EXTRA_HW = 0.8;
  function extraSpots(k) {
    var B = roomBounds(k), out = [], back = B.z0 + 0.4, front = B.z1 - 1.3;
    function rows(a, b) { var n = Math.floor((b - a - DEPTH) / ROW) + 1, r = []; for (var i = 0; i < n; i++) r.push(Math.round((a + i * ROW + 3.9) * 100) / 100); return r; }
    var eastCols = spread(BASE.x1 + 0.4, B.x1 - 1.1, COL, EXTRA_HW), frontCols = spread(BASE.x0 + 0.4, BASE.x1 + 0.2, COL, EXTRA_HW);
    var eastRows = rows(back, front), frontRows = rows(BASE.z1 + 0.3, front);
    eastRows.forEach(function (dz) { eastCols.forEach(function (x) { out.push([Math.round(x * 100) / 100, dz, EXTRA_HW]); }); });
    frontRows.forEach(function (dz) { frontCols.forEach(function (x) { out.push([Math.round(x * 100) / 100, dz, EXTRA_HW]); }); });
    return out;
  }
  // How many desks a room holds besides the two main ones.
  function capacity(k) { return POOL.claude.length + POOL.codex.length + extraSpots(k).length; }
  // The room as it came is comfortable for this many people; a bigger team gets a bigger room.
  var COZY_TEAM = 4;
  // The smallest room that seats everyone and still holds the furniture and desks you placed.
  // mains is how many of the two main desks are in use; a free main desk seats an extra agent.
  // people is how many work in the main office by choice: the ones a full room sends over don't count, as growing
  // for them would make that room deeper too.
  function autoRoom(extra, mains, people) {
    for (var i = 0; i < ROOM_ORDER.length - 1; i++) {
      var k = ROOM_ORDER[i], B = roomBounds(k), fits = capacity(k) + (2 - mains) >= extra && (k !== "cozy" || people <= COZY_TEAM);
      DESIGN.items.forEach(function (it) { if (!it.in && (it.x > B.x1 - 0.35 || it.z > B.z1 - 0.35)) fits = false; });
      Object.keys(DESIGN.desks).forEach(function (id) { var v = DESIGN.desks[id]; if (v[0] > B.x1 - 1.1 || v[1] > B.z1 + 1.5) fits = false; });
      if (fits) return k;
    }
    return ROOM_ORDER[ROOM_ORDER.length - 1];
  }
  function useRoom(k) {
    if (k === room) return false;
    room = k;
    var B = roomBounds(k);
    M.x1 = B.x1; M.z1 = B.z1;
    fitRooms(PLAN.counts || {}, true);
    return true;
  }

  // A floor you shaped yourself: every room has its own box, and the main office the size you gave it.
  function isFree() { return !!DESIGN.main.size; }
  // The main office at your size, deeper only when more people work there than it has desks for.
  function ownSize(extra, mains) {
    var was = OWN, s = { w: DESIGN.main.size[0], d: DESIGN.main.size[1] };
    OWN = s;
    while (capacity("own") + (2 - mains) < extra && s.d < MAX_ROOM_W) s.d += 0.5;
    OWN = was;
    return s;
  }
  function useOwn(extra, mains) {
    OWN = ownSize(extra, mains);
    room = ROOM_ORDER.filter(function (k) { return ROOMS[k].w === OWN.w && ROOMS[k].d === OWN.d; })[0] || "own";
    M.x1 = BASE.x0 + OWN.w; M.z1 = BASE.z0 + OWN.d;
  }

  // ---------- rooms you add: named by you, on the side of the main office you choose ----------
  // Rooms on the right or the left are as deep as the main office and stand side by side going outwards.
  // Rooms at the front or the back run the whole width of the floor, one after another going outwards,
  // so the floor stays one rectangle. A room is as big as its desks (or games) need, or the size you picked.
  var DIV_H = 1.15, MIN_ROOM_W = 7, BREAK_W = 9.4, BREAK_D = 7.5, MAX_ROOM_W = 40, MAX_ROOMS = 8;
  // The size you can pick for a room: how far it reaches out from the office, in metres.
  var MIN_SIZE = 6, MAX_SIZE = 20;
  var SIDES = ["right", "left", "front", "back"];
  // The doorways: a room on the right or the left meets its neighbours at a doorway halfway along the main
  // office's depth; rooms at the front and the back share one lane of doorways in line with the brain.
  var DOOR_X = 0, DOOR_W = 1.6, LANE = 1.1;
  // Games for the break room. Each stands in its own patch of floor (w wide, d deep) and has two spots
  // where agents play, from the patch's middle. The arcade machines stand in the lounge.
  var GAMES = {
    pickleball: { name: "Pickleball court", turn: true, w: 3.4, d: 5.8, spots: [{ x: 0.2, z: -2.35, face: 1 }, { x: -0.2, z: 2.35, face: -1 }] },
    videogame: { name: "Video games", w: 2.6, d: 2.5, spots: [{ x: -0.42, z: -0.62, sit: true }, { x: 0.42, z: -0.62, sit: true }] },
    chess: { name: "Chess", w: 1.7, d: 2.0, spots: [{ x: 0, z: -0.66, sit: true }, { x: 0, z: 0.72, face: -1 }] },
    pingpong: { name: "Table tennis", turn: true, w: 2.2, d: 4.0, spots: [{ x: 0.15, z: -1.8, face: 1 }, { x: -0.15, z: 1.8, face: -1 }] },
    foosball: { name: "Foosball", w: 1.9, d: 2.0, spots: [{ x: 0, z: -0.74, face: 1 }, { x: 0, z: 0.74, face: -1 }] },
    darts: { name: "Darts", w: 1.6, d: 2.4, spots: [{ x: -0.3, z: 0.8, face: -1 }, { x: 0.38, z: 1.0, face: -1 }] },
    arcade: { name: "Arcade machines", lounge: true }
  };
  var GAME_ORDER = ["pickleball", "videogame", "chess", "pingpong", "foosball", "darts", "arcade"];
  // A break room saved before you could pick games keeps the arcade machines it always had.
  var DEFAULT_GAMES = ["arcade"];
  function gamesOf(r) { return r && r.games ? r.games : DEFAULT_GAMES; }
  function across(side) { return side === "front" || side === "back"; }
  function r2(v) { return Math.round(v * 100) / 100; }
  function rowsIn(z0, z1) {
    var a = z0 + 0.4, b = z1 - 1.3, n = Math.floor((b - a - DEPTH) / ROW) + 1, out = [];
    for (var i = 0; i < n; i++) out.push(r2(a + i * ROW + 3.9));
    return out;
  }
  // In a floor you shaped, a room with another room or a hallway behind it keeps an aisle along its back, where its doorway is.
  function aisle(b, back) { return b.z0 > back + 0.01 ? Math.min(0.8, Math.max(0, b.z1 - b.z0 - 3.6)) : 0; }
  function backOf(pr) { return pr.back != null ? pr.back : pr.z0; }
  function doorZ() { return M.z0 + (M.z1 - M.z0) * 0.5; }
  // Desk columns in a room: clear of the dividers and, at the front or the back, clear of the lane of doorways.
  function deskCols(pr) {
    var cols = spread(pr.x0 + 0.7, pr.x1 - 0.7, COL, EXTRA_HW);
    return across(pr.side) ? cols.filter(function (x) { return Math.abs(x - DOOR_X) >= EXTRA_HW + LANE; }) : cols;
  }
  // Desks in a work room: rows from the back of the room, filled from the side nearest the main office
  // (in a front or back room, from the middle of the main office outwards), so a few agents sit together.
  function roomSpots(pr) {
    var out = [], mid = (M.x0 + M.x1) / 2, cols = deskCols(pr).sort(function (a, b) {
      return pr.side === "left" ? b - a : across(pr.side) ? Math.abs(a - mid) - Math.abs(b - mid) || a - b : a - b;
    });
    rowsIn(backOf(pr), pr.z1).forEach(function (dz) { cols.forEach(function (x) { out.push([r2(x), dz, EXTRA_HW]); }); });
    return out;
  }
  // How far a work room reaches out when it grows with its desks: n is how many agents work there.
  function workLen(pr, n) {
    if (!across(pr.side)) {
      var cols = Math.max(1, Math.ceil(n / Math.max(1, rowsIn(M.z0, M.z1).length)));
      return Math.min(MAX_ROOM_W, Math.max(MIN_ROOM_W, (cols - 1) * COL + EXTRA_HW * 2 + 1.4));
    }
    var rows = Math.max(1, Math.ceil(n / Math.max(1, deskCols(pr).length)));
    return Math.min(MAX_ROOM_W, Math.max(MIN_ROOM_W, 3.51 + (rows - 1) * ROW));
  }
  // The same room reaching L out from the office: its inner edge stays where it is.
  function sized(pr, L) {
    var q = copySeat(pr);
    if (pr.side === "front") q.z1 = q.z0 + L; else if (pr.side === "back") q.z0 = q.z1 - L;
    else if (pr.side === "left") q.x0 = q.x1 - L; else q.x1 = q.x0 + L;
    return q;
  }
  function overlaps(a, b) { return a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0; }
  // The floor in front of and behind each doorway of a room, in a floor you shaped (0 is the main office).
  function doorsOf(i) {
    return PLAN.walls.filter(function (w) { return w.door && (w.a === i || w.b === i); }).map(function (w) {
      return w.vert ? { x0: w.v - 1.2, x1: w.v + 1.2, z0: w.door[0], z1: w.door[1] } : { x0: w.door[0], x1: w.door[1], z0: w.v - 1.2, z1: w.v + 1.2 };
    });
  }
  // Floor kept clear in a room: the way in from each doorway.
  function clearZones(pr) {
    if (pr.free) return doorsOf(pr.i + 1);
    if (across(pr.side)) return [{ x0: DOOR_X - LANE, x1: DOOR_X + LANE, z0: pr.z0, z1: pr.z1 }];
    var z = doorZ();
    return [{ x0: pr.x0, x1: pr.x0 + 1.9, z0: z - 0.4, z1: z + DOOR_W + 0.4 }, { x0: pr.x1 - 1.9, x1: pr.x1, z0: z - 0.4, z1: z + DOOR_W + 0.4 }];
  }
  // Where the break room's lounge starts: against the back, clear of the lane of doorways.
  function loungeX(pr) {
    if (!across(pr.side) || pr.x0 + BREAK_W <= DOOR_X - LANE || pr.x0 >= DOOR_X + LANE) return pr.x0;
    return DOOR_X + LANE + BREAK_W <= pr.x1 ? DOOR_X + LANE : pr.x0;
  }
  // The games you picked, set out in rows in front of the lounge. A game with no room left is left out.
  function packGames(pr, games) {
    var area = { x0: pr.x0 + 0.5, x1: pr.x1 - 0.5, z0: backOf(pr) + 4.9, z1: pr.z1 - 0.4 }, clear = clearZones(pr), out = { placed: [], left: [] };
    var x = area.x0, z = area.z0, rowD = 0;
    // One try at a game, standing as it comes (r 0) or turned a quarter (r 1): true when it found a place.
    function put(g, f, r) {
      var w = r ? f.d : f.w, d = r ? f.w : f.d, sx = x, sz = z, sd = rowD;
      if (w > area.x1 - area.x0) return false;
      for (var tries = 0; tries < 80; tries++) {
        if (x + w > area.x1) { x = area.x0; z += rowD + 0.4; rowD = 0; }
        if (z + d > area.z1) break;
        var spot = { x0: x, x1: x + w, z0: z, z1: z + d }, hit = null;
        clear.forEach(function (c) { if (!hit && overlaps(spot, c)) hit = c; });
        if (hit) { x = hit.x1 + 0.05; continue; }
        out.placed.push({ g: g, r: r, x: r2(x + w / 2), z: r2(z + d / 2), x0: r2(spot.x0), x1: r2(spot.x1), z0: r2(spot.z0), z1: r2(spot.z1) });
        x += w + 0.4; rowD = Math.max(rowD, d);
        return true;
      }
      x = sx; z = sz; rowD = sd;
      return false;
    }
    games.forEach(function (g) {
      var f = GAMES[g];
      if (!f || f.lounge) return;
      // A court or a table too long for the room is turned to lie across it.
      if (!put(g, f, 0) && !(f.turn && put(g, f, 1))) out.left.push(g);
    });
    return out;
  }
  // How far a break room reaches out when it grows with its games: far enough for the lounge and every game.
  var lenMemo = {};
  function breakLen(pr, games) {
    var want = games.filter(function (g) { return GAMES[g] && !GAMES[g].lounge; }), base = across(pr.side) ? BREAK_D : BREAK_W;
    if (!want.length) return base;
    var key = [pr.side, pr.x0, pr.x1, pr.z0, pr.z1, M.z0, M.z1, want.join("+")].join(":");
    if (lenMemo[key] != null) return lenMemo[key];
    var L = base;
    while (L < MAX_ROOM_W && packGames(sized(pr, L), want).left.length) L += 0.5;
    lenMemo[key] = Math.min(L, MAX_ROOM_W);
    return lenMemo[key];
  }
  function mainBox(w, d) { return { x0: BASE.x0, x1: BASE.x0 + w, z0: BASE.z0, z1: BASE.z0 + d }; }
  function boxOf(r) { return { x0: r.box[0], z0: r.box[1], x1: r.box[2], z1: r.box[3] }; }
  function deskCount(b, back) { return roomSpots({ side: "right", x0: b.x0, x1: b.x1, z1: b.z1, back: b.z0 + aisle(b, back) }).length; }
  // The smallest a room can be: one desk, or the break room's lounge.
  function minOf(kind) { return kind === "main" ? [12, 10] : kind === "break" ? [9.5, 5.5] : [4, 4]; }
  // The rooms of a floor you shaped. A room with more people than desks gets deeper, and moves what stands in its way.
  function freeRooms(counts) {
    var boxes = FP.push([mainBox(DESIGN.main.size[0], DESIGN.main.size[1])].concat(DESIGN.rooms.map(boxOf)), 0, M, "s");
    DESIGN.rooms.forEach(function (r, i) {
      if (r.kind === "break") return;
      for (var n = 0; n < 80; n++) {
        var b = boxes[i + 1];
        if (deskCount(b, FP.around(boxes).z0) >= (counts[r.id] || 0) || b.z1 - b.z0 >= MAX_ROOM_W) break;
        var ways = b.z1 <= M.z0 ? ["n", "s"] : ["s", "n"], next = null;
        ways.forEach(function (w) { if (!next) { var c = FP.copy(b); if (w === "s") c.z1 += 0.5; else c.z0 -= 0.5; next = FP.push(boxes, i + 1, c, w); } });
        if (!next) break;
        boxes = next;
      }
    });
    var floor = FP.around(boxes), things = DESIGN.classic ? mainShadows() : [];
    PLAN.walls = FP.walls(boxes, floor, function (w, u, wide) {
      var z = w.vert ? { x0: w.v - 1, x1: w.v + 1, z0: u - wide / 2, z1: u + wide / 2 } : { x0: u - wide / 2, x1: u + wide / 2, z0: w.v - 1, z1: w.v + 1 };
      return (w.a === 0 || w.b === 0) && things.some(function (q) { return overlaps(z, { x0: q[0] - q[2], x1: q[0] + q[2], z0: q[1] - q[3], z1: q[1] + q[3] }); }) ? 1 : 0;
    });
    return DESIGN.rooms.map(function (r, i) {
      var b = boxes[i + 1], was = r.box;
      return { id: r.id, i: i, kind: r.kind, side: "right", free: true, fixed: true, x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1, back: b.z0 + aisle(b, floor.z0), sx: b.x0 - was[0], sz: b.z0 - was[1] };
    });
  }
  // counts says how many agents work in each room. Sets where every room stands and how big the floor is.
  function fitRooms(counts, force) {
    var rx = M.x1, lx = M.x0, fz = M.z1, bz = M.z0, rooms = [];
    function reach(pr, r) {
      if (r.kind === "break") return r.size ? Math.max(r.size, across(pr.side) ? MIN_SIZE : BREAK_W) : breakLen(pr, gamesOf(r));
      return r.size || workLen(pr, counts[r.id] || 0);
    }
    function start(r, i) { return { id: r.id, i: i, kind: r.kind, side: r.side || "right", fixed: !!r.size }; }
    if (isFree()) {
      rooms = freeRooms(counts);
      rooms.forEach(function (p) { lx = Math.min(lx, p.x0); rx = Math.max(rx, p.x1); bz = Math.min(bz, p.z0); fz = Math.max(fz, p.z1); });
    } else PLAN.walls = null;
    // The rooms on the right and the left first, then the rooms at the front and the back across the whole floor.
    if (!isFree()) DESIGN.rooms.forEach(function (r, i) {
      if (across(r.side)) return;
      var pr = start(r, i);
      pr.z0 = M.z0; pr.z1 = M.z1;
      if (pr.side === "left") { pr.x1 = lx; pr.x0 = lx - 1; } else { pr.x0 = rx; pr.x1 = rx + 1; }
      var w = reach(pr, r);
      if (pr.side === "left") { pr.x0 = r2(lx - w); lx = pr.x0; } else { pr.x1 = r2(rx + w); rx = pr.x1; }
      rooms.push(pr);
    });
    if (!isFree()) DESIGN.rooms.forEach(function (r, i) {
      if (!across(r.side)) return;
      var pr = start(r, i);
      pr.x0 = lx; pr.x1 = rx;
      if (pr.side === "back") { pr.z1 = bz; pr.z0 = bz - 1; } else { pr.z0 = fz; pr.z1 = fz + 1; }
      var d = reach(pr, r);
      if (pr.side === "back") { pr.z0 = r2(bz - d); bz = pr.z0; } else { pr.z1 = r2(fz + d); fz = pr.z1; }
      rooms.push(pr);
    });
    rooms.sort(function (a, b) { return a.i - b.i; });
    var key = [M.x0, M.x1, M.z0, M.z1].join(",") + "|" + rooms.map(function (p) {
      return [p.id, p.kind, p.side, p.x0, p.x1, p.z0, p.z1, p.kind === "break" ? gamesOf(designRoom(p.id)).join("+") : ""].join(":");
    }).join(",");
    PLAN.counts = counts;
    if (!force && key === PLAN.key) return PLAN;
    rooms.forEach(function (pr) {
      if (pr.kind !== "break") return;
      var pk = packGames(pr, gamesOf(designRoom(pr.id)));
      pr.games = pk.placed; pr.left = pk.left; pr.lounge = r2(loungeX(pr));
    });
    PLAN.rooms = rooms; PLAN.key = key;
    R.x0 = lx; R.x1 = rx; R.z0 = bz; R.z1 = fz;
    WALLS = makeWalls();
    DESK_X = [R.x0 + 1.1, R.x1 - 1.1]; DESK_DZ = [R.z0 + 3.9, R.z1 + 1.5];
    STATIC = null; layoutMemo.key = null;
    return PLAN;
  }
  function planRoom(id) { for (var i = 0; i < PLAN.rooms.length; i++) if (PLAN.rooms[i].id === id) return PLAN.rooms[i]; return null; }
  function designRoom(id) { for (var i = 0; i < DESIGN.rooms.length; i++) if (DESIGN.rooms[i].id === id) return DESIGN.rooms[i]; return null; }
  // The room a spot on the floor is in: one you added, or null for the main office.
  function roomAt(x, z) {
    for (var i = 0; i < PLAN.rooms.length; i++) { var p = PLAN.rooms[i]; if (x >= p.x0 && x < p.x1 && z >= p.z0 && z < p.z1) return p; }
    return null;
  }
  function breakRoom() { for (var i = 0; i < DESIGN.rooms.length; i++) if (DESIGN.rooms[i].kind === "break") return DESIGN.rooms[i]; return null; }
  // The work room an agent works in, by the name you gave it on the Team page. Agents in no room work in the main office.
  function workRoomOf(name) {
    if (!name) return null;
    var n = String(name).trim().toLowerCase(), hit = null;
    DESIGN.rooms.forEach(function (r) {
      if (!hit && r.kind !== "break" && r.agents.some(function (x) { return x.toLowerCase() === n; })) hit = r.id;
    });
    return hit;
  }
  // Where agents wait out a usage limit in the break room: playing the games you picked first, then on the
  // sofa, at the arcade machines, at the snack counter and on beanbags, then standing about on free floor.
  function breakSpots(pr) {
    var x0 = pr.lounge != null ? pr.lounge : loungeX(pr), z0 = backOf(pr), out = [], games = pr.games || [], picked = gamesOf(designRoom(pr.id));
    games.forEach(function (p) {
      GAMES[p.g].spots.forEach(function (s) { var q = at(p, s.x, s.z); out.push({ x: r2(q[0]), z: r2(q[1]), sit: !!s.sit, face: s.face || 1, game: p.g }); });
    });
    out.push({ x: x0 + 1.9, z: z0 + 0.82, sit: true }, { x: x0 + 2.6, z: z0 + 0.82, sit: true }, { x: x0 + 3.3, z: z0 + 0.82, sit: true });
    if (picked.indexOf("arcade") >= 0) out.push({ x: x0 + 5.3, z: z0 + 1.45, face: -1, game: "arcade" }, { x: x0 + 6.3, z: z0 + 1.45, face: -1, game: "arcade" });
    out.push({ x: x0 + 7.9, z: z0 + 1.6, face: -1 }, { x: x0 + 1.6, z: z0 + 3.75, sit: true }, { x: x0 + 3.4, z: z0 + 3.95, sit: true });
    var busy = games.map(function (p) { return { x0: p.x0 - 0.3, x1: p.x1 + 0.3, z0: p.z0 - 0.3, z1: p.z1 + 0.3 }; }).concat([{ x0: x0, x1: x0 + BREAK_W, z0: z0, z1: z0 + 4.6 }]);
    for (var z = z0 + 5.0; z < pr.z1 - 0.8; z += 1.2) for (var x = pr.x0 + 1.2; x < pr.x1 - 0.8; x += 1.2) {
      var me = { x0: x - 0.2, x1: x + 0.2, z0: z - 0.2, z1: z + 0.2 };
      if (!busy.some(function (b) { return overlaps(me, b); })) out.push({ x: r2(x), z: r2(z), face: 1 });
    }
    return out;
  }
  function copySeat(s) { var o = {}; Object.keys(s).forEach(function (k) { o[k] = s[k]; }); return o; }
  // A main desk shows only for an AI the project uses: unused says the page marked it so.
  function isUnused(agents, a) { return !!(agents && agents[a] && agents[a].unused); }
  function layout(agents) {
    agents = agents || {};
    var all = Object.keys(agents).filter(function (id) { return id.indexOf("#") > 0 && AG[id.split("#")[0]]; });
    all.sort(function (p, q) { return deskNo(p) - deskNo(q) || (p < q ? -1 : 1); });
    // Who works in a room you added, by name; everyone else works in the main office.
    var inRoom = {}, counts = {};
    ["claude", "codex"].concat(all).forEach(function (id) {
      var st = agents[id]; if (!st || st.unused) return;
      var r = workRoomOf(st.name);
      if (r) { inRoom[id] = r; counts[r] = (counts[r] || 0) + 1; }
    });
    var ids, off, people = null;
    function settle() {
      ids = all.filter(function (id) { return !inRoom[id]; });
      off = ["claude", "codex"].filter(function (a) { return isUnused(agents, a) || inRoom[a]; });
      if (people == null) people = ids.length + 2 - off.length;
      PLAN.main = [ids.length, 2 - off.length];
      if (isFree()) useOwn(ids.length, 2 - off.length);
      else useRoom(DESIGN.room === "auto" ? autoRoom(ids.length, 2 - off.length, people) : DESIGN.room);
      fitRooms(counts);
    }
    settle();
    // A room you gave a size holds only the desks that fit in it; anyone else works in the main office.
    var over = {}, bumped = false;
    PLAN.rooms.forEach(function (pr) {
      if (pr.kind === "break" || !pr.fixed) return;
      var cap = roomSpots(pr).length, n = 0;
      ["claude", "codex"].concat(all).forEach(function (id) {
        if (inRoom[id] !== pr.id || ++n <= cap) return;
        delete inRoom[id]; counts[pr.id]--; over[pr.id] = (over[pr.id] || 0) + 1; bumped = true;
      });
    });
    if (bumped) settle();
    PLAN.over = over;
    // An agent at its usage limit waits in the break room, if you made one.
    var brk = breakRoom(), resting = brk ? Object.keys(agents).filter(function (id) { return agents[id] && agents[id].limit && !agents[id].unused; }).sort() : [];
    var key = ids.join(",") + "|" + off.join(",") + "|" + room + "|" + JSON.stringify(DESIGN.desks) + "|" + JSON.stringify(inRoom) + "|" + PLAN.key + "|" + resting.join(",");
    if (layoutMemo.key === key) return layoutMemo.seats;
    var seats = {}, free = { claude: POOL.claude.slice(), codex: POOL.codex.slice() }, shared = extraSpots(room), wait = [], last = [];
    ["claude", "codex"].forEach(function (a) {
      if (off.indexOf(a) < 0) seats[a] = MAIN[a];
      else free[a].unshift([MAIN[a].x, MAIN[a].dz, MAIN[a].hw]);
    });
    // A bigger room has space for full desks, so the narrow ones squeezed in by the walls come last.
    if (room !== "cozy") ["claude", "codex"].forEach(function (a) {
      shared = shared.concat(free[a].filter(function (p) { return p[2] < EXTRA_HW; }));
      free[a] = free[a].filter(function (p) { return p[2] >= EXTRA_HW; });
    });
    // A team all on one side spreads over the whole room: along the back wall first, from the left, then the front.
    var sides = ids.map(function (id) { return id.split("#")[0]; }).concat(Object.keys(seats));
    if (sides.length && sides.every(function (a) { return a === sides[0]; })) {
      free[sides[0]] = free.claude.concat(free.codex).sort(function (p, q) { return (p[2] < EXTRA_HW) - (q[2] < EXTRA_HW) || p[1] - q[1] || p[0] - q[0]; });
      free[sides[0] === "claude" ? "codex" : "claude"] = [];
    }
    function sit(id, a, spot) { seats[id] = { a: a, x: spot[0], dz: spot[1], hw: spot[2], n: deskNo(id) }; }
    ids.forEach(function (id) { var a = id.split("#")[0], spot = free[a].shift(); if (spot) sit(id, a, spot); else wait.push(id); });
    wait.forEach(function (id) { var a = id.split("#")[0], spot = free[a === "claude" ? "codex" : "claude"].shift(); if (spot) sit(id, a, spot); else last.push(id); });
    last.forEach(function (id) { var spot = shared.shift(); if (spot) sit(id, id.split("#")[0], spot); });
    PLAN.rooms.forEach(function (pr) {
      if (pr.kind === "break") return;
      var spots = roomSpots(pr);
      ["claude", "codex"].concat(all).filter(function (id) { return inRoom[id] === pr.id; }).forEach(function (id) {
        var spot = spots.shift(); if (!spot) return;
        sit(id, id.split("#")[0], spot); seats[id].room = pr.id;
      });
    });
    Object.keys(seats).forEach(function (id) {
      var o = DESIGN.desks[id], st = seats[id];
      var mv = deskShift(st.room);
      if (o) seats[id] = { a: st.a, x: clamp(o[0] + mv[0], DESK_X[0], DESK_X[1]), dz: o[1] + mv[1], hw: st.hw, n: st.n, moved: true, room: st.room };
    });
    if (brk) {
      var bp = planRoom(brk.id), spots = bp ? breakSpots(bp) : [];
      resting.filter(function (id) { return seats[id]; }).forEach(function (id, i) {
        var s = spots[i % Math.max(1, spots.length)]; if (!s) return;
        // More agents than spots: the rest stand a little apart from the first round.
        var lap = Math.floor(i / spots.length), c = copySeat(seats[id]);
        c.away = { x: s.x + lap * 0.45, z: s.z + lap * 0.3, sit: !!s.sit && !lap, face: s.face || 1, room: brk.id };
        seats[id] = c;
      });
    }
    layoutMemo = { key: key, seats: seats };
    return seats;
  }
  // How far a room stands from where it was saved, because a busy room pushed it over: a desk you moved goes along.
  function deskShift(roomId) { var pr = roomId ? planRoom(roomId) : null; return pr && pr.free ? [pr.sx, pr.sz] : [0, 0]; }
  function extraSeats(seats) { return Object.keys(seats).filter(function (id) { return id.indexOf("#") > 0; }); }
  var BRAIN = { x: 0, z: 0.9, orbY: 1.6 };
  var LEVEL = { ok: "#3fd07a", warn: "#f3b33d", high: "#ef5b5b", unknown: "#8a93a6" };
  var STICKY = { past: "#7ad67a", now: "#ffd84d", next: "#e9ecf1" };
  var SUB = 0.45;
  var MON = -0.42; // monitors sit left of centre so the agents' faces show

  // ---------- the office's look: a theme, the built-in furniture on or off, your own pieces, and where desks stand ----------
  var THEMES = {
    classic: { name: "Warm wood", floor: ["#a86a52", "#9e6249", "#b0735a", "#a46650"], grout: "rgba(70,36,26,0.55)", wallLo: "#6d5a54", wallHi: "#9b9794", cap: "#c9bdb3", rail: "#857169", slab: "#221d33", wood: "#b5805a", woodTop: "#c8916a", leg: "#5b3f2c", chair: "#343b57", chairTop: "#424a6b", bg: "#173440" },
    night: { name: "Night shift", floor: ["#2f3752", "#2a314a", "#353e5b", "#2c344e"], grout: "rgba(8,10,22,0.6)", wallLo: "#222941", wallHi: "#3b4565", cap: "#59648a", rail: "#7f8fd0", slab: "#0b0e1b", wood: "#56617f", woodTop: "#67739a", leg: "#1f2436", chair: "#1d2335", chairTop: "#2a3150", bg: "#141a33" },
    mint: { name: "Mint studio", floor: ["#cdd8cd", "#c4cfc4", "#d5ded4", "#c8d2c7"], grout: "rgba(70,95,80,0.35)", wallLo: "#5a8a7b", wallHi: "#d8e6de", cap: "#eef4f0", rail: "#93bba9", slab: "#1b3832", wood: "#e8e0cf", woodTop: "#f3eee2", leg: "#86978b", chair: "#3e6e63", chairTop: "#4e8477", bg: "#1d3f3a" },
    sakura: { name: "Sakura", floor: ["#e6c6c1", "#e0bdb8", "#ebcfca", "#e3c2bd"], grout: "rgba(120,70,70,0.3)", wallLo: "#b46a7b", wallHi: "#f5dde1", cap: "#fff0f2", rail: "#e3a3b1", slab: "#381c29", wood: "#f0d7c3", woodTop: "#f7e5d4", leg: "#9d7767", chair: "#994d64", chairTop: "#b2617a", bg: "#3d2333" },
    ocean: { name: "Deep sea", floor: ["#1f4f60", "#1b4858", "#245667", "#1d4c5c"], grout: "rgba(4,24,34,0.55)", wallLo: "#0f3441", wallHi: "#2a6a7c", cap: "#3e8697", rail: "#5ab7c9", slab: "#05141b", wood: "#d6b889", woodTop: "#e3c99e", leg: "#6a5134", chair: "#17313c", chairTop: "#20414e", bg: "#0c2a36" },
    paper: { name: "White paper", floor: ["#dcdfe3", "#d5d9de", "#e3e6e9", "#d9dce1"], grout: "rgba(70,80,95,0.28)", wallLo: "#a9b1bc", wallHi: "#eef0f3", cap: "#ffffff", rail: "#c5ccd5", slab: "#2b323d", wood: "#cfd5dc", woodTop: "#f7f8fa", leg: "#8d96a3", chair: "#5b6675", chairTop: "#6d7888", bg: "#27313c" },
    forest: { name: "Forest cabin", floor: ["#7d5c3e", "#755639", "#866446", "#795a3c"], grout: "rgba(40,26,14,0.55)", wallLo: "#2f4636", wallHi: "#5f7f62", cap: "#8fae8c", rail: "#b08a5a", slab: "#16211a", wood: "#a97c4f", woodTop: "#bd8f5f", leg: "#4c3622", chair: "#33503f", chairTop: "#41634f", bg: "#1b3026" },
    desert: { name: "Desert clay", floor: ["#d9b48a", "#d2ab80", "#dfbd95", "#d5af85"], grout: "rgba(110,70,35,0.35)", wallLo: "#a4553a", wallHi: "#e2a277", cap: "#f2c9a4", rail: "#c9764f", slab: "#33190f", wood: "#8a5638", woodTop: "#9c6645", leg: "#4c2c1b", chair: "#4f6b6c", chairTop: "#618081", bg: "#3d2418" },
    plum: { name: "Plum lounge", floor: ["#5a3d5c", "#533855", "#624464", "#573b59"], grout: "rgba(28,14,32,0.55)", wallLo: "#3e2442", wallHi: "#8d6391", cap: "#b48ab6", rail: "#d9a25f", slab: "#190d1c", wood: "#c89c6e", woodTop: "#d8ae82", leg: "#55392a", chair: "#2f2440", chairTop: "#3e3154", bg: "#2a1830" },
    steel: { name: "Steel works", floor: ["#6b7178", "#656b72", "#72787f", "#686e75"], grout: "rgba(20,24,30,0.5)", wallLo: "#3b4149", wallHi: "#7d858f", cap: "#a9b0b8", rail: "#e0a33a", slab: "#14171b", wood: "#4a5058", woodTop: "#5a616a", leg: "#23272c", chair: "#2b3036", chairTop: "#393f47", bg: "#1f252b" }
  };
  var T = THEMES.classic;
  // Ready-made looks for a room or the whole office: walls, floor and desks in one go, each still yours to change.
  var STYLES = {
    studio: { name: "Studio", wall: "#f0c9b5", ground: "#e9dccb", top: "#ffffff", floor: "wood" },
    library: { name: "Library", wall: "#3f5a4c", ground: "#7a5236", top: "#6b4630", floor: "parquet" },
    garden: { name: "Garden", wall: "#6d9a7c", ground: "#7fb069", top: "#d9b98a", floor: "grass" },
    neon: { name: "Neon", wall: "#7d6bd6", ground: "#2b2748", top: "#59d6ee", floor: "tiles" },
    beach: { name: "Beach", wall: "#7fb8d8", ground: "#ead9b0", top: "#fbfaf5", floor: "wood" },
    diner: { name: "Diner", wall: "#c9584f", ground: "#e8e4dc", top: "#f2d46b", floor: "checker" },
    loft: { name: "Loft", wall: "#b5694d", ground: "#a3a7ad", top: "#3a3f4c", floor: "concrete" },
    plain: { name: "Plain", wall: "#d9dde3", ground: "#b8bec7", top: "#8f98a4", floor: "carpet" }
  };
  // Each room's own look: a colour for its floor and dividers (for the main office, its walls too), a floor and desks.
  var ROOM_COLORS = {
    sky: { name: "Sky", hex: "#7fb8e6" }, mint: { name: "Mint", hex: "#8fd6b0" }, lemon: { name: "Lemon", hex: "#f2d46b" }, peach: { name: "Peach", hex: "#f2a37a" },
    rose: { name: "Rose", hex: "#e88aa6" }, lilac: { name: "Lilac", hex: "#b49ae6" }, slate: { name: "Slate", hex: "#7f8aa3" }, sand: { name: "Sand", hex: "#d8c39a" }
  };
  var FLOORS = { same: "Same as the office", carpet: "Carpet", wood: "Wood", tiles: "Tiles", stone: "Stone", parquet: "Parquet", checker: "Checkerboard", concrete: "Concrete", grass: "Grass" };
  var DESK_LOOKS = {
    same: { name: "Same as the office" },
    oak: { name: "Oak", wood: "#c08a5a", top: "#d09a6a", leg: "#5b3f2c" },
    walnut: { name: "Walnut", wood: "#6b4630", top: "#7c5439", leg: "#2e2019" },
    white: { name: "White", wood: "#e2e6ec", top: "#f4f6f9", leg: "#9aa3b0" },
    black: { name: "Black", wood: "#2b2f3a", top: "#3a3f4c", leg: "#15171d" }
  };
  var DESIGN = { theme: "classic", classic: true, room: "auto", items: [], desks: {}, rooms: [], main: { name: "", about: "" } };
  // A look keeps only what you changed; a look with nothing changed is left off.
  function cleanLook(l) {
    if (!l || typeof l !== "object") return null;
    var out = {};
    if (typeof l.color === "string" && ROOM_COLORS.hasOwnProperty(l.color)) out.color = l.color;
    if (typeof l.floor === "string" && FLOORS.hasOwnProperty(l.floor) && l.floor !== "same") out.floor = l.floor;
    if (typeof l.desk === "string" && DESK_LOOKS.hasOwnProperty(l.desk) && l.desk !== "same") out.desk = l.desk;
    // Any colour you like: the walls, the ground under you and the desk tops.
    ["wall", "ground", "top"].forEach(function (k) { if (typeof l[k] === "string" && /^#[0-9a-f]{6}$/i.test(l[k])) out[k] = l[k].toLowerCase(); });
    return Object.keys(out).length ? out : null;
  }
  // The games you picked for the break room, each once. Left off when it is just the arcade machines it always had.
  function cleanGames(list) {
    if (!Array.isArray(list)) return null;
    var out = [];
    list.forEach(function (g) { if (typeof g === "string" && GAMES.hasOwnProperty(g) && out.indexOf(g) < 0) out.push(g); });
    return out.length === 1 && out[0] === "arcade" ? null : out;
  }
  // The size you picked for a room, in whole metres up to the most a room can be. None means it grows by itself.
  function cleanSize(v) {
    if (v == null || v === "" || v === "auto") return null;
    v = Number(v);
    return isFinite(v) && v > 0 ? clamp(Math.round(v), MIN_SIZE, MAX_SIZE) : null;
  }
  function lookOf(roomId) { var r = roomId ? designRoom(roomId) : null; return (r ? r.look : DESIGN.main.look) || {}; }
  // What a room looks like: its own look first, then the whole office's.
  function wallOf(id) { var o = lookOf(id), all = DESIGN.look || {}; return o.wall || colorOf(o) || all.wall || null; }
  function lowOf(id) { var o = lookOf(id), all = DESIGN.look || {}, c = o.wall || (colorOf(o) ? null : all.wall); return c ? shade(c, 0.66) : T.wallLo; }
  function deskLook(id) {
    var o = lookOf(id), all = DESIGN.look || {}, top = o.top || (o.desk ? null : all.top);
    return top ? { wood: shade(top, 0.88), top: top, leg: shade(top, 0.45) } : DESK_LOOKS[o.desk || all.desk] || {};
  }
  function colorOf(look) { return look && look.color ? ROOM_COLORS[look.color].hex : null; }
  var MAX_ITEMS = 150, MAX_DESKS = 80;
  var SEAT_ID = /^(claude|codex)(#[1-9][0-9]?)?$/;
  function num(v, a, b) { v = Number(v); return isFinite(v) ? clamp(Math.round(v * 20) / 20, a, b) : null; }
  // Words you typed: one line, no control characters, cut to length.
  function words(v, n) { return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n) : ""; }
  // Your rooms: a name and what happens there in your own words, who works there, and at most one break room.
  // Nothing about a room is filled in for you. An agent works in one room only: the first that lists it.
  var OFFICE_ID = /^[a-z][a-z0-9-]{0,23}$/;
  function cleanRooms(list) {
    var out = [], taken = {}, ids = {}, offices = {}, hasBreak = false;
    (Array.isArray(list) ? list : []).filter(function (r) { return r && typeof r === "object"; }).slice(0, MAX_ROOMS).forEach(function (r) {
      var id = typeof r.id === "string" && /^r[0-9]{1,4}$/.test(r.id) && !ids[r.id] ? r.id : null;
      for (var n = 1; !id; n++) if (!ids["r" + n]) id = "r" + n;
      ids[id] = true;
      var kind = r.kind === "break" && !hasBreak ? "break" : "work";
      if (kind === "break") hasBreak = true;
      var agents = [];
      if (kind === "work") (Array.isArray(r.agents) ? r.agents : []).slice(0, 80).forEach(function (a) {
        var w = words(a, 60), k = w.toLowerCase();
        if (w && !taken[k]) { taken[k] = true; agents.push(w); }
      });
      var room = { id: id, name: words(r.name, 40), about: words(r.about, 200), kind: kind, agents: agents };
      // The company's office this room is, by its id in ai-connectors.yaml: one room for each office.
      if (kind === "work" && typeof r.office === "string" && OFFICE_ID.test(r.office) && !offices[r.office]) { offices[r.office] = true; room.office = r.office; }
      // Which side of the main office it stands on (the right, unless you chose another), its size and its look.
      if (typeof r.side === "string" && SIDES.indexOf(r.side) > 0) room.side = r.side;
      var size = cleanSize(r.size), look = cleanLook(r.look), games = kind === "break" ? cleanGames(r.games) : null;
      if (size) room.size = size;
      var spot = cleanBox(r.box, kind);
      if (spot) room.box = spot;
      if (look) room.look = look;
      if (games) room.games = games;
      out.push(room);
    });
    return out;
  }
  // Shapes you drew: on the half-metre grid, no smaller than what stands inside.
  function half(v) { v = typeof v === "number" ? v : NaN; return isFinite(v) && Math.abs(v) <= 400 ? FP.snap(v) : null; }
  function cleanMainSize(v) {
    if (!Array.isArray(v)) return null;
    var w = half(v[0]), d = half(v[1]);
    return w == null || d == null ? null : [clamp(w, 12, MAX_ROOM_W), clamp(d, 10, MAX_ROOM_W)];
  }
  function cleanBox(v, kind) {
    if (!Array.isArray(v) || v.length !== 4) return null;
    var b = v.map(half), min = minOf(kind);
    if (b.some(function (n) { return n == null; }) || b[2] - b[0] < min[0] || b[3] - b[1] < min[1] || b[2] - b[0] > MAX_ROOM_W || b[3] - b[1] > MAX_ROOM_W) return null;
    return b;
  }
  // Every room of a floor you shaped has a place: the one it was saved with, or the next free one that keeps the office compact.
  function giveBoxes(d) {
    var boxes = [mainBox(d.main.size[0], d.main.size[1])];
    d.rooms.forEach(function (r) {
      if (r.box && FP.free(boxOf(r), boxes)) boxes.push(boxOf(r)); else delete r.box;
    });
    d.rooms.forEach(function (r) {
      if (r.box) return;
      var b = r.kind === "break" ? FP.place(boxes, 12, 8) : FP.place(boxes, 8, 7);
      r.box = [b.x0, b.z0, b.x1, b.z1]; boxes.push(b);
    });
  }
  // Everything the page saves comes back through here, so a bad file can't break the room.
  function cleanDesign(d) {
    d = d && typeof d === "object" ? d : {};
    var out = { theme: THEMES[d.theme] ? d.theme : "classic", classic: d.classic !== false, room: ROOMS.hasOwnProperty(d.room) ? d.room : "auto", items: [], desks: {}, rooms: cleanRooms(d.rooms), main: { name: "", about: "" } };
    var mn = d.main && typeof d.main === "object" ? d.main : {};
    out.main = { name: words(mn.name, 40), about: words(mn.about, 200) };
    var all = cleanLook(d.look), own = cleanMainSize(mn.size);
    if (all) out.look = all;
    if (own) { out.main.size = own; giveBoxes(out); }
    var ml = cleanLook(mn.look);
    if (ml) out.main.look = ml;
    var roomIds = {}; out.rooms.forEach(function (r) { roomIds[r.id] = true; });
    // A room that grows by itself may grow as far as the biggest one.
    var B = own ? mainBox(own[0], own[1]) : roomBounds(out.room === "auto" ? ROOM_ORDER[ROOM_ORDER.length - 1] : out.room);
    (Array.isArray(d.items) ? d.items : []).slice(0, MAX_ITEMS).forEach(function (it) {
      if (!it || !KINDS[it.k]) return;
      // A piece in a room you added keeps its place in that room (x counts from the room's left divider),
      // so it moves with the room when the main office grows. A piece whose room is gone goes too.
      var inr = typeof it.in === "string" ? it.in : null;
      if (inr && !roomIds[inr]) return;
      // z in a room counts from the room's back edge as if it stood at the main office's back wall.
      var x = inr ? num(it.x, 0.35, MAX_ROOM_W - 0.35) : num(it.x, B.x0 + 0.35, B.x1 - 0.35), z = inr ? num(it.z, BASE.z0 + 0.35, BASE.z0 + MAX_ROOM_W - 0.35) : num(it.z, B.z0 + 0.35, B.z1 - 0.35);
      if (x == null || z == null) return;
      var piece = { k: it.k, x: x, z: z, r: ((Math.round(Number(it.r) || 0) % 4) + 4) % 4 };
      if (inr) piece.in = inr;
      out.items.push(piece);
    });
    Object.keys(d.desks && typeof d.desks === "object" ? d.desks : {}).slice(0, MAX_DESKS).forEach(function (id) {
      var v = d.desks[id];
      if (!SEAT_ID.test(id) || !Array.isArray(v)) return;
      var far = MAX_ROOMS * MAX_ROOM_W, x = num(v[0], B.x0 + 1.1 - far, B.x1 - 1.1 + far), dz = num(v[1], -1.1 - far, B.z1 + 1.5 + far);
      if (x != null && dz != null) out.desks[id] = [x, dz];
    });
    return out;
  }
  var DESK_X = [R.x0 + 1.1, R.x1 - 1.1], DESK_DZ = [-1.1, 6.5];
  // The picture follows the company. company is { offices: [{ id, name, purpose }], members: [{ name, office }] }
  // from ai-connectors.yaml; with offices listed, the main office takes the first one's name and purpose, and
  // each other office is one room: its name, its purpose on the sign and its people at its desks. A room keeps
  // its look, side, size and furniture by the office id it is linked to; rooms for no office leave the picture.
  // Every office has one break room, so one is added when there's none and the office has room for it.
  function followOffices(d, company) {
    d = cleanDesign(d);
    var offices = company && company.offices ? company.offices : [];
    if (offices.length) {
      var mainId = offices[0].id, members = company.members || [], used = {}, kept = [];
      d.main.name = words(offices[0].name, 40); d.main.about = words(offices[0].purpose, 200);
      d.rooms.forEach(function (r) { if (r.office) used[r.office] = r; });
      offices.slice(1).forEach(function (o) {
        var r = used[o.id];
        // A room made before it had an office joins the office with its name.
        if (!r) d.rooms.forEach(function (x) { if (!r && x.kind === "work" && !x.office && x.name && x.name.toLowerCase() === String(o.name).toLowerCase()) r = x; });
        // A new office's room goes before the break room, which stays the furthest out.
        if (!r) {
          r = { name: "", about: "", kind: "work", agents: [] };
          var at = -1; d.rooms.forEach(function (x, j) { if (at < 0 && x.kind === "break") at = j; });
          if (at < 0) d.rooms.push(r); else d.rooms.splice(at, 0, r);
        }
        r.office = o.id; r.name = words(o.name, 40); r.about = words(o.purpose, 200);
        r.agents = members.filter(function (m) { return m.office === o.id && m.office !== mainId; }).map(function (m) { return words(m.name, 60); });
        kept.push(r);
      });
      d.rooms = d.rooms.filter(function (r) { return r.kind === "break" || kept.indexOf(r) >= 0; });
      // Furniture in a room that left goes with it, before a new room could take that room's id.
      var stay = {}; d.rooms.forEach(function (r) { if (r.id) stay[r.id] = true; });
      d.items = d.items.filter(function (it) { return !it.in || stay[it.in]; });
    }
    if (!d.rooms.some(function (r) { return r.kind === "break"; }) && d.rooms.length < MAX_ROOMS) d.rooms.push({ name: "Break room", about: "", kind: "break", agents: [] });
    return cleanDesign(d);
  }
  function setDesign(d) {
    DESIGN = cleanDesign(d);
    T = THEMES[DESIGN.theme];
    STATIC = null; layoutMemo.key = null;
    if (isFree()) useOwn(0, 2);
    else if (DESIGN.room !== "auto") useRoom(DESIGN.room);
    fitRooms(PLAN.counts || {}, true);
    return DESIGN;
  }

  // ---------- small maths ----------
  function norm(v) { var l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
  function sub3(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function lerp(a, b, k) { return a + (b - a) * k; }
  function lerp3(a, b, k) { return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)]; }
  function dist(a, b) { var d = sub3(a, b); return Math.sqrt(dot(d, d)); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  var rgbCache = {};
  function rgb(h) {
    var c = rgbCache[h]; if (c) return c;
    var n = parseInt(h.slice(1), 16); c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    rgbCache[h] = c; return c;
  }
  function tone(h, k) { var c = rgb(h); return "rgb(" + Math.min(255, Math.round(c[0] * k)) + "," + Math.min(255, Math.round(c[1] * k)) + "," + Math.min(255, Math.round(c[2] * k)) + ")"; }
  function lit(color, n) { return tone(color, 0.58 + 0.47 * Math.max(0, dot(n, LIGHT))); }

  // ---------- camera ----------
  var LOW = 36;
  function makeCam(view, w, h) {
    var c = { cy: Math.cos(view.yaw), sy: Math.sin(view.yaw), cp: Math.cos(view.pitch), sp: Math.sin(view.pitch), s: 1, ox: 0, oy: 0 };
    var minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9, F = view.fit || R;
    // A panel over the right side of the office leaves the rest of the width to it.
    w = Math.max(1, w - (view.right || 0));
    // While you shape it, the floor stays clear of the buttons along the bottom.
    if (view.fit) h = Math.max(1, h - LOW);
    [F.x0 - 0.4, F.x1 + 0.4].forEach(function (x) { [F.z0 - 0.4, F.z1 + 0.4].forEach(function (z) { [-0.4, R.h + 0.5].forEach(function (y) {
      var p = proj(c, [x, y, z]); minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); miny = Math.min(miny, p[1]); maxy = Math.max(maxy, p[1]);
    }); }); });
    var pad = 24;
    // A tiny or hidden office (a tab not in view) must not give a negative scale.
    var s = Math.max(0.001, Math.min((w - pad * 2) / (maxx - minx), (h - pad * 2) / (maxy - miny)) * view.zoom);
    c.s = s; c.ox = w / 2 - (minx + maxx) / 2 * s + view.panX; c.oy = h / 2 - (miny + maxy) / 2 * s + view.panY;
    return c;
  }
  function proj(c, p) {
    var x = p[0] * c.cy - p[2] * c.sy, z = p[0] * c.sy + p[2] * c.cy;
    return [c.ox + x * c.s, c.oy + (z * c.sp - p[1] * c.cp) * c.s, z * c.cp + p[1] * c.sp];
  }
  function facing(c, n) { return (n[0] * c.sy + n[2] * c.cy) * c.cp + n[1] * c.sp; }

  // ---------- geometry builders ----------
  function bil(q, u, v) { return lerp3(lerp3(q[0], q[1], u), lerp3(q[3], q[2], u), v); }
  function face(out, pts, n, color, o) {
    var fill = o && o.flat ? color : lit(color, n), b = (o && o.bias) || 0;
    if (pts.length === 4 && !(o && o.whole)) {
      var nu = Math.min(8, Math.ceil(dist(pts[0], pts[1]) / SUB)), nv = Math.min(8, Math.ceil(dist(pts[0], pts[3]) / SUB));
      if (nu * nv > 1) {
        for (var i = 0; i < nu; i++) for (var j = 0; j < nv; j++) {
          out.push({ p: [bil(pts, i / nu, j / nv), bil(pts, (i + 1) / nu, j / nv), bil(pts, (i + 1) / nu, (j + 1) / nv), bil(pts, i / nu, (j + 1) / nv)], n: n, f: fill, b: b });
        }
        return;
      }
    }
    out.push({ p: pts, n: n, f: fill, b: b });
  }
  function box(out, x0, y0, z0, x1, y1, z1, color, o) {
    o = o || {};
    var A = [x0, y0, z0], B = [x1, y0, z0], C = [x1, y0, z1], D = [x0, y0, z1], E = [x0, y1, z0], F = [x1, y1, z0], G = [x1, y1, z1], H = [x0, y1, z1];
    var fo = { flat: o.flat, bias: o.bias, whole: o.whole };
    face(out, [E, F, G, H], [0, 1, 0], o.top || color, fo);
    face(out, [D, C, G, H], [0, 0, 1], o.front || color, fo);
    face(out, [A, B, F, E], [0, 0, -1], o.back || color, fo);
    face(out, [B, C, G, F], [1, 0, 0], o.right || color, fo);
    face(out, [A, D, H, E], [-1, 0, 0], o.left || color, fo);
    if (o.bottom) face(out, [A, B, C, D], [0, -1, 0], color, fo);
  }
  function prism(out, cx, cz, y0, y1, r0, r1, n, color, o) {
    o = o || {};
    var a0 = o.rot != null ? o.rot : Math.PI / n, bot = [], top = [], i;
    for (i = 0; i < n; i++) {
      var a = a0 + i * TAU / n;
      bot.push([cx + Math.cos(a) * r0, y0, cz + Math.sin(a) * r0]);
      top.push([cx + Math.cos(a) * r1, y1, cz + Math.sin(a) * r1]);
    }
    face(out, top, [0, 1, 0], o.top || color, { flat: o.flat });
    var slope = (r0 - r1) / Math.max(0.001, y1 - y0);
    for (i = 0; i < n; i++) {
      var j = (i + 1) % n, m = a0 + (i + 0.5) * TAU / n;
      face(out, [bot[i], bot[j], top[j], top[i]], norm([Math.cos(m), slope, Math.sin(m)]), color, { whole: true, flat: o.flat });
    }
  }
  var ICO = (function () {
    var g = (1 + Math.sqrt(5)) / 2;
    var v = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]].map(norm);
    var f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    return { v: v, f: f };
  })();
  function blob(out, cx, cy, cz, rx, ry, rz, color, seed, spin) {
    var ca = Math.cos(spin || 0), sa = Math.sin(spin || 0);
    var vs = ICO.v.map(function (p, i) {
      var j = 1 + 0.13 * Math.sin(seed * 7.1 + i * 3.3);
      var x = p[0] * ca - p[2] * sa, z = p[0] * sa + p[2] * ca;
      return [cx + x * rx * j, cy + p[1] * ry * j, cz + z * rz * j];
    });
    var c = [cx, cy, cz];
    ICO.f.forEach(function (f) {
      var a = vs[f[0]], b = vs[f[1]], d = vs[f[2]];
      var n = norm(cross(sub3(b, a), sub3(d, a)));
      var m = [(a[0] + b[0] + d[0]) / 3, (a[1] + b[1] + d[1]) / 3, (a[2] + b[2] + d[2]) / 3];
      if (dot(n, sub3(m, c)) < 0) n = [-n[0], -n[1], -n[2]];
      face(out, [a, b, d], n, color);
    });
  }
  function sprite(out, at, fn, bias) { out.push({ at: at, fn: fn, b: bias || 0 }); }

  // ---------- walls ----------
  function makeWalls() { return {
    n: { n: [0, 0, 1], pt: function (u, v, o) { return [u, v, R.z0 + R.t + o]; }, a: R.x0, b: R.x1, box: [R.x0, R.z0, R.x1, R.z0 + R.t] },
    s: { n: [0, 0, -1], pt: function (u, v, o) { return [u, v, R.z1 - R.t - o]; }, a: R.x0, b: R.x1, box: [R.x0, R.z1 - R.t, R.x1, R.z1] },
    w: { n: [1, 0, 0], pt: function (u, v, o) { return [R.x0 + R.t + o, v, u]; }, a: R.z0, b: R.z1, box: [R.x0, R.z0, R.x0 + R.t, R.z1] },
    e: { n: [-1, 0, 0], pt: function (u, v, o) { return [R.x1 - R.t - o, v, u]; }, a: R.z0, b: R.z1, box: [R.x1 - R.t, R.z0, R.x1, R.z1] }
  }; }
  var WALLS = makeWalls();
  var WHOLE = { whole: true };
  function wq(out, W, u0, v0, u1, v1, off, color, o) { face(out, [W.pt(u0, v0, off), W.pt(u1, v0, off), W.pt(u1, v1, off), W.pt(u0, v1, off)], W.n, color, o || WHOLE); }
  function wcirc(out, W, cu, cv, r, off, color, n) {
    var pts = []; n = n || 28;
    for (var i = 0; i < n; i++) { var a = i * TAU / n; pts.push(W.pt(cu + Math.cos(a) * r, cv + Math.sin(a) * r, off)); }
    face(out, pts, W.n, color);
  }
  function wtri(out, W, pts, off, color) { face(out, pts.map(function (p) { return W.pt(p[0], p[1], off); }), W.n, color); }
  function wline(out, W, u0, v0, u1, v1, wd, off, color) {
    var du = u1 - u0, dv = v1 - v0, l = Math.sqrt(du * du + dv * dv) || 1, pu = -dv / l * wd / 2, pv = du / l * wd / 2;
    face(out, [W.pt(u0 + pu, v0 + pv, off), W.pt(u1 + pu, v1 + pv, off), W.pt(u1 - pu, v1 - pv, off), W.pt(u0 - pu, v0 - pv, off)], W.n, color, WHOLE);
  }
  function buildWall(key, height) {
    var W = WALLS[key], out = [], b = W.box;
    // top cap and the two cut ends; the inner face is drawn in two bands
    box(out, b[0], 0, b[1], b[2], height, b[3], T.cap, { whole: true });
    out = out.filter(function (f) { return f.n[1] === 1 || dot(f.n, W.n) === 0 || height < 1; });
    if (height < 1) return out;
    var lo = 0.6;
    face(out, [W.pt(W.a, 0, 0), W.pt(W.b, 0, 0), W.pt(W.b, lo, 0), W.pt(W.a, lo, 0)], W.n, colorOf(DESIGN.main.look) || !DESIGN.look || !DESIGN.look.wall ? T.wallLo : shade(DESIGN.look.wall, 0.66), WHOLE);
    face(out, [W.pt(W.a, lo, 0), W.pt(W.b, lo, 0), W.pt(W.b, height, 0), W.pt(W.a, height, 0)], W.n, colorOf(DESIGN.main.look) || (DESIGN.look && DESIGN.look.wall) || T.wallHi, WHOLE);
    return out;
  }
  function win(out, W, u0, u1, v0, v1) {
    var m = 0.07, um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
    wq(out, W, u0, v0, u1, v1, 0.02, "#e6ebef");
    wq(out, W, u0 + m, v0 + m, u1 - m, v1 - m, 0.03, "#9fd0ee");
    wq(out, W, u0 + m, vm, um, v1 - m, 0.035, "#bfe3f7");
    wq(out, W, um - 0.03, v0 + m, um + 0.03, v1 - m, 0.04, "#e6ebef");
    wq(out, W, u0 + m, vm - 0.03, u1 - m, vm + 0.03, 0.04, "#e6ebef");
  }
  function frame(out, W, cu, art) {
    var v0 = 1.2, v1 = 1.95, hw = 0.32;
    wq(out, W, cu - hw, v0, cu + hw, v1, 0.02, "#252a3a");
    wq(out, W, cu - hw + 0.06, v0 + 0.06, cu + hw - 0.06, v1 - 0.06, 0.03, "#33405a");
    var cv = (v0 + v1) / 2;
    if (art === "circle") wcirc(out, W, cu, cv, 0.15, 0.04, "#59d1e6", 18);
    else if (art === "square") wq(out, W, cu - 0.13, cv - 0.13, cu + 0.13, cv + 0.13, 0.04, "#f08a3c");
    else wtri(out, W, [[cu - 0.16, cv - 0.13], [cu + 0.16, cv - 0.13], [cu, cv + 0.15]], 0.04, "#5fd18a");
  }
  function buildDecor() {
    var d = { n: [], s: [], w: [], e: [] }, N = WALLS.n, S = WALLS.s, Wl = WALLS.w, E = WALLS.e;
    // A room with its own wall colour paints its stretch of the outer walls too.
    regions().forEach(function (g) {
      if (!g.look.wall) return;
      ["n", "s", "w", "e"].forEach(function (k) {
        var W = WALLS[k], b = g.b, along = k === "n" || k === "s", edge = { n: "z0", s: "z1", w: "x0", e: "x1" }[k];
        if (Math.abs(b[edge] - R[edge]) > 0.01) return;
        var u0 = along ? b.x0 : b.z0, u1 = along ? b.x1 : b.z1;
        wq(d[k], W, u0, 0, u1, 0.6, 0.004, lowOf(g.pr && g.pr.id)); wq(d[k], W, u0, 0.6, u1, R.h, 0.004, g.look.wall);
      });
    });
    ["n", "s", "w", "e"].forEach(function (k) { var W = WALLS[k]; wq(d[k], W, W.a, 0.58, W.b, 0.64, 0.01, T.rail); });
    win(d.n, N, -2.7, -1.3, 1.2, 2.3);
    win(d.n, N, 3.4, 4.8, 1.2, 2.3);
    wq(d.n, N, 0.2, 1.2, 2.6, 2.5, 0.02, "#cdd3da");
    wq(d.n, N, 0.28, 1.28, 2.52, 2.42, 0.03, "#f5f7f9");
    wline(d.n, N, 1.9, 2.2, 2.4, 2.2, 0.035, 0.04, "#e05555");
    wline(d.n, N, 1.9, 2.08, 2.3, 2.08, 0.035, 0.04, "#4a6ee0");
    wline(d.n, N, 1.9, 1.96, 2.36, 1.96, 0.035, 0.04, "#4a6ee0");
    wline(d.n, N, 1.9, 1.62, 2.1, 1.82, 0.03, 0.04, "#3c4250");
    wline(d.n, N, 2.1, 1.82, 2.4, 1.52, 0.03, 0.04, "#3c4250");
    wcirc(d.n, N, -0.45, 2.35, 0.32, 0.02, "#262a36", 30);
    wcirc(d.n, N, -0.45, 2.35, 0.26, 0.03, "#f4f3ee", 30);
    frame(d.w, Wl, -1.5, "circle"); frame(d.w, Wl, -0.4, "square"); frame(d.w, Wl, 0.7, "tri");
    win(d.w, Wl, 2.9, 4.3, 1.2, 2.2);
    win(d.e, E, -3.7, -2.3, 1.25, 2.25);
    frame(d.e, E, 3.3, "circle");
    win(d.s, S, -3.2, -1.6, 1.2, 2.2);
    // A bigger room gets more windows along its new walls.
    for (var u = BASE.x1 + 1.5; u + 1.4 < R.x1 - 0.5; u += 3.5) { win(d.n, N, u, u + 1.4, 1.2, 2.3); win(d.s, S, u, u + 1.4, 1.2, 2.2); }
    for (var v = BASE.z1 + 1.5; v + 1.4 < R.z1 - 0.5; v += 3.5) { win(d.w, Wl, v, v + 1.4, 1.2, 2.2); win(d.e, E, v, v + 1.4, 1.25, 2.25); }
    // Rooms on the left or at the back get windows along their walls too.
    for (u = BASE.x0 - 2.9; u > R.x0 + 0.5; u -= 3.5) { win(d.n, N, u, u + 1.4, 1.2, 2.3); win(d.s, S, u, u + 1.4, 1.2, 2.2); }
    for (v = BASE.z0 - 2.9; v > R.z0 + 0.5; v -= 3.5) { win(d.w, Wl, v, v + 1.4, 1.2, 2.2); win(d.e, E, v, v + 1.4, 1.25, 2.25); }
    wq(d.s, S, 3.2, 0, 4.4, 2.15, 0.02, "#5b3f2c");
    wq(d.s, S, 3.28, 0.04, 4.32, 2.08, 0.03, "#7a5638");
    wq(d.s, S, 3.42, 0.95, 3.52, 1.05, 0.05, "#e5c46b");
    return d;
  }

  // ---------- furniture ----------
  function plant(out, x, z, s, pot) {
    prism(out, x, z, 0, 0.46 * s, 0.24 * s, 0.3 * s, 8, pot, { top: "#4a3326" });
    box(out, x - 0.03 * s, 0.46 * s, z - 0.03 * s, x + 0.03 * s, 0.8 * s, z + 0.03 * s, "#5a3d2b");
    blob(out, x, 0.95 * s, z, 0.42 * s, 0.36 * s, 0.42 * s, "#3fae6a", x * 3 + z);
    blob(out, x + 0.1 * s, 1.32 * s, z - 0.06 * s, 0.33 * s, 0.3 * s, 0.33 * s, "#4dc27c", x + z * 2);
    blob(out, x - 0.15 * s, 1.17 * s, z + 0.13 * s, 0.28 * s, 0.26 * s, 0.28 * s, "#379a5d", x * 2 - z);
  }
  function desk(out, x, dz, hw, look) {
    dz = dz || 0; hw = hw || 1;
    var s = look || {}, z0 = DESK.z0 + dz, z1 = DESK.z1 + dz, y = DESK.top, wood = s.wood || T.wood, leg = s.leg || T.leg;
    box(out, x - hw, y - 0.06, z0, x + hw, y, z1, wood, { top: s.top || T.woodTop });
    [[-hw + 0.05, z0 + 0.05], [hw - 0.12, z0 + 0.05], [-hw + 0.05, z1 - 0.12], [hw - 0.12, z1 - 0.12]].forEach(function (l) {
      box(out, x + l[0], 0, l[1], x + l[0] + 0.07, y - 0.06, l[1] + 0.07, leg);
    });
    box(out, x - 0.28, y, z0 + 0.05, x + 0.28, y + 0.03, z0 + 0.22, "#d9dde3");
    box(out, x + MON - 0.18, y, -2.6 + dz, x + MON + 0.18, y + 0.02, -2.42 + dz, "#2a2e38");
    box(out, x + MON - 0.05, y + 0.02, -2.52 + dz, x + MON + 0.05, y + 0.18, -2.46 + dz, "#2a2e38");
    box(out, x + 0.1, y, -2.6 + dz, x + 0.38, y + 0.05, -2.36 + dz, "#f4f4f0");
    box(out, x + 0.12, y + 0.05, -2.58 + dz, x + 0.36, y + 0.07, -2.38 + dz, "#fafaf7");
  }
  function chair(out, x, dz) {
    var z = DESK.chairZ + (dz || 0), c = T.chair;
    box(out, x - 0.3, 0.42, z - 0.3, x + 0.3, 0.52, z + 0.25, c, { top: T.chairTop });
    box(out, x - 0.3, 0.52, z - 0.36, x + 0.3, 1.25, z - 0.27, c);
    prism(out, x, z, 0.08, 0.42, 0.05, 0.05, 6, "#20242f");
    box(out, x - 0.3, 0.03, z - 0.04, x + 0.3, 0.08, z + 0.04, "#20242f");
    box(out, x - 0.04, 0.03, z - 0.3, x + 0.04, 0.08, z + 0.25, "#20242f");
  }
  // The furniture the office comes with. You can turn it off and furnish the room yourself.
  // Your own furniture, built around its spot and turned in quarter turns. Its front faces the room's front.
  function turn(r, lx, lz) { return r === 1 ? [-lz, lx] : r === 2 ? [-lx, -lz] : r === 3 ? [lz, -lx] : [lx, lz]; }
  function rb(out, it, lx0, y0, lz0, lx1, y1, lz1, color, o) {
    var a = turn(it.r, lx0, lz0), b = turn(it.r, lx1, lz1);
    box(out, it.x + Math.min(a[0], b[0]), y0, it.z + Math.min(a[1], b[1]), it.x + Math.max(a[0], b[0]), y1, it.z + Math.max(a[1], b[1]), color, o);
  }
  function at(it, lx, lz) { var p = turn(it.r, lx, lz); return [it.x + p[0], it.z + p[1]]; }
  function flatRect(out, it, lx0, lz0, lx1, lz1, y, color) {
    var a = turn(it.r, lx0, lz0), b = turn(it.r, lx1, lz1), x0 = it.x + Math.min(a[0], b[0]), x1 = it.x + Math.max(a[0], b[0]), z0 = it.z + Math.min(a[1], b[1]), z1 = it.z + Math.max(a[1], b[1]);
    face(out, [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], [0, 1, 0], color, { whole: true });
  }
  // rad is how far a click reaches it; sh is its shadow, wide and deep, before turning.
  var KINDS = {
    plant: { name: "Plant", rad: 0.4, sh: [0.4, 0.4], build: function (o, it) { plant(o, it.x, it.z, 1, "#a85d3e"); } },
    tree: { name: "Tall plant", rad: 0.5, sh: [0.5, 0.5], build: function (o, it) { plant(o, it.x, it.z, 1.5, "#e3e6ea"); } },
    sofa: { name: "Sofa", rad: 1.0, sh: [1.25, 0.5], build: function (o, it) {
      var c = "#b3a3ea";
      rb(o, it, -1.1, 0, -0.4, 1.1, 0.1, 0.4, "#3e3557");
      rb(o, it, -1.15, 0.1, -0.45, 1.15, 0.42, 0.45, c, { top: "#c7baf2" });
      rb(o, it, -1.15, 0.42, -0.45, 1.15, 0.98, -0.2, c);
      rb(o, it, -1.15, 0.42, -0.45, -0.92, 0.66, 0.45, c);
      rb(o, it, 0.92, 0.42, -0.45, 1.15, 0.66, 0.45, c);
      rb(o, it, -0.6, 0.42, -0.2, -0.15, 0.74, -0.04, "#f6d04d");
      rb(o, it, 0.15, 0.42, -0.2, 0.6, 0.74, -0.04, "#7fe0ef");
    } },
    beanbag: { name: "Beanbag", rad: 0.45, sh: [0.48, 0.48], build: function (o, it) {
      blob(o, it.x, 0.27, it.z, 0.46, 0.28, 0.46, "#ff8a3d", it.x + it.z);
      var b = at(it, 0, -0.18); blob(o, b[0], 0.5, b[1], 0.32, 0.22, 0.26, "#ff9d5a", it.x - it.z);
    } },
    shelf: { name: "Bookshelf", rad: 0.75, sh: [0.8, 0.3], build: function (o, it) {
      rb(o, it, -0.7, 0, -0.22, 0.7, 1.9, 0.2, T.wood, { top: T.woodTop });
      var books = ["#e05555", "#4a6ee0", "#f6d04d", "#5fd18a", "#b3a3ea", "#ff8a3d"];
      [0.08, 0.7, 1.32].forEach(function (y, row) {
        rb(o, it, -0.66, y - 0.03, -0.18, 0.66, y, 0.22, T.leg);
        for (var i = 0; i < 6; i++) rb(o, it, -0.62 + i * 0.21, y, 0.04, -0.47 + i * 0.21, y + 0.28 + ((i + row) % 3) * 0.05, 0.23, books[(i + row * 2) % books.length]);
      });
    } },
    table: { name: "Coffee table", rad: 0.55, sh: [0.55, 0.4], build: function (o, it) {
      rb(o, it, -0.5, 0.36, -0.35, 0.5, 0.42, 0.35, T.wood, { top: T.woodTop });
      [[-0.46, -0.31], [0.41, -0.31], [-0.46, 0.26], [0.41, 0.26]].forEach(function (l) { rb(o, it, l[0], 0, l[1], l[0] + 0.05, 0.36, l[1] + 0.05, T.leg); });
      var m = at(it, 0.22, 0.05); prism(o, m[0], m[1], 0.42, 0.52, 0.05, 0.05, 8, "#f2f2f2");
      rb(o, it, -0.35, 0.42, -0.15, -0.05, 0.47, 0.12, "#6a7de0");
    } },
    lamp: { name: "Floor lamp", rad: 0.3, sh: [0.22, 0.22], build: function (o, it) {
      prism(o, it.x, it.z, 0, 0.05, 0.2, 0.2, 10, "#3a3550");
      box(o, it.x - 0.025, 0.05, it.z - 0.025, it.x + 0.025, 1.36, it.z + 0.025, "#3a3550");
      prism(o, it.x, it.z, 1.3, 1.62, 0.28, 0.17, 10, "#fff1c1", { flat: true });
      sprite(o, [it.x, 1.5, it.z], function (ctx, cam) { halo(ctx, cam, [it.x, 1.45, it.z], 1.1, "255,225,160", 0.32); }, -0.3);
    } },
    arcade: { name: "Arcade machine", rad: 0.45, sh: [0.42, 0.4], build: function (o, it) {
      rb(o, it, -0.35, 0, -0.35, 0.35, 1.72, 0.26, "#3a2a6e", { top: "#46348a" });
      rb(o, it, -0.33, 0.86, 0.26, 0.33, 0.98, 0.5, "#2a1f52", { top: "#3b2d70" });
      rb(o, it, -0.27, 1.06, 0.26, 0.27, 1.46, 0.3, "#59f0ff", { flat: true });
      rb(o, it, -0.35, 1.56, 0.26, 0.35, 1.72, 0.34, "#ff5fa2", { flat: true });
      var b1 = at(it, -0.12, 0.38), b2 = at(it, 0.12, 0.4);
      prism(o, b1[0], b1[1], 0.98, 1.08, 0.03, 0.03, 6, "#f6d04d");
      prism(o, b2[0], b2[1], 0.98, 1.02, 0.04, 0.04, 8, "#ef5b5b");
      var sc = at(it, 0, 0.35);
      sprite(o, [sc[0], 1.26, sc[1]], function (ctx, cam) { halo(ctx, cam, [sc[0], 1.26, sc[1]], 0.6, "89,240,255", 0.4); }, -0.25);
    } },
    cooler: { name: "Water cooler", rad: 0.3, sh: [0.28, 0.28], build: function (o, it) {
      box(o, it.x - 0.2, 0, it.z - 0.2, it.x + 0.2, 0.95, it.z + 0.2, "#eef2f5");
      var t = at(it, 0, 0.21); box(o, t[0] - 0.05, 0.62, t[1] - 0.03, t[0] + 0.05, 0.7, t[1] + 0.03, "#3c7be0");
      prism(o, it.x, it.z, 0.95, 1.4, 0.17, 0.17, 10, "#a8d8f2");
      prism(o, it.x, it.z, 1.4, 1.46, 0.08, 0.08, 8, "#3c7be0");
    } },
    cat: { name: "Office cat", rad: 0.3, sh: [0.3, 0.2], build: function (o, it) {
      var c = "#f0a24b", h = at(it, 0.25, 0.02), t = at(it, -0.3, 0);
      blob(o, it.x, 0.16, it.z, 0.28, 0.15, 0.17, c, 3);
      blob(o, h[0], 0.32, h[1], 0.14, 0.13, 0.14, c, 4);
      var e1 = at(it, 0.25, -0.08), e2 = at(it, 0.25, 0.1);
      prism(o, e1[0], e1[1], 0.4, 0.5, 0.05, 0.01, 4, "#d9862f");
      prism(o, e2[0], e2[1], 0.4, 0.5, 0.05, 0.01, 4, "#d9862f");
      blob(o, t[0], 0.3, t[1], 0.05, 0.16, 0.05, "#d9862f", 6);
    } },
    rug: { name: "Rug", rad: 1.1, rug: true, build: function (o, it) {
      flatRect(o, it, -1.2, -0.8, 1.2, 0.8, 0.012, "#3c4f8a");
      flatRect(o, it, -1.08, -0.68, 1.08, 0.68, 0.014, "#e9c46a");
      flatRect(o, it, -0.94, -0.54, 0.94, 0.54, 0.016, "#3c4f8a");
    } },
    roundrug: { name: "Round rug", rad: 0.9, rug: true, build: function (o, it) {
      prism(o, it.x, it.z, 0.006, 0.012, 0.95, 0.95, 28, "#d9757a", { flat: true });
      prism(o, it.x, it.z, 0.012, 0.016, 0.7, 0.7, 28, "#f4d3c4", { flat: true });
    } },
    // A carpet in the colour of the room it lies in.
    carpet: { name: "Carpet", rad: 1.5, rug: true, build: function (o, it) {
      var c = wallOf(it.in) || "#6f86c6";
      flatRect(o, it, -1.6, -1.1, 1.6, 1.1, 0.008, shade(c, 0.7));
      flatRect(o, it, -1.45, -0.95, 1.45, 0.95, 0.011, c);
      flatRect(o, it, -1.05, -0.55, 1.05, 0.55, 0.014, shade(c, 1.15));
    } },
    flowers: { name: "Flowers", rad: 0.3, sh: [0.28, 0.28], build: function (o, it) {
      prism(o, it.x, it.z, 0, 0.32, 0.16, 0.2, 8, "#e3e6ea", { top: "#4a3326" });
      blob(o, it.x, 0.48, it.z, 0.2, 0.16, 0.2, "#3fae6a", it.x + it.z);
      [["#ef5b5b", 0.08, 0.05], ["#f6d04d", -0.09, 0.02], ["#e88aa6", 0.0, -0.1], ["#b49ae6", 0.05, 0.11]].forEach(function (f, i) {
        blob(o, it.x + f[1], 0.66 + i * 0.02, it.z + f[2], 0.07, 0.06, 0.07, f[0], i * 3 + it.x);
      });
    } },
    // A spare desk with a monitor and a chair, in the room's own desk style.
    desk: { name: "Desk", rad: 0.9, sh: [0.95, 0.55], build: function (o, it) {
      var lk = deskLook(it.in), wood = lk.wood || T.wood, leg = lk.leg || T.leg;
      rb(o, it, -0.85, 0.7, -0.42, 0.85, 0.76, 0.38, wood, { top: lk.top || T.woodTop });
      [[-0.8, -0.37], [0.73, -0.37], [-0.8, 0.26], [0.73, 0.26]].forEach(function (l) { rb(o, it, l[0], 0, l[1], l[0] + 0.07, 0.7, l[1] + 0.07, leg); });
      rb(o, it, -0.36, 0.84, -0.34, 0.36, 1.22, -0.29, "#2a2f3b");
      rb(o, it, -0.04, 0.76, -0.3, 0.04, 0.86, -0.25, "#2a2f3b");
      rb(o, it, -0.26, 0.76, -0.02, 0.26, 0.78, 0.14, "#c9ced6");
      rb(o, it, -0.28, 0.42, 0.52, 0.28, 0.52, 0.98, T.chair, { top: T.chairTop });
      rb(o, it, -0.28, 0.52, 0.96, 0.28, 1.12, 1.04, T.chair);
      var c = at(it, 0, 0.75);
      prism(o, c[0], c[1], 0.06, 0.42, 0.04, 0.04, 6, "#20242f");
    } }
  };
  // Rooms and corners: places that make the office feel lived in. visit is where an agent stands
  // when it takes a break there, before turning; group sorts them in the design panel.
  function stool(o, it, lx, lz) {
    var p = at(it, lx, lz);
    prism(o, p[0], p[1], 0, 0.62, 0.04, 0.04, 6, "#2a2e38");
    prism(o, p[0], p[1], 0.62, 0.7, 0.2, 0.2, 10, "#e05555", { top: "#ef6d6d" });
  }
  var ROOM_KINDS = {
    restroom: { name: "Restroom", group: "room", rad: 1.05, sh: [1.0, 0.9], visit: [0.3, 1.25], build: function (o, it) {
      var hi = T.wallHi, cap = { top: T.cap };
      flatRect(o, it, -0.9, -0.8, 0.9, 0.8, 0.012, "#dfe7ec");
      rb(o, it, -0.95, 0, -0.85, 0.95, 1.9, -0.77, hi, cap);
      rb(o, it, -0.95, 0, -0.77, -0.87, 1.9, 0.77, hi, cap);
      rb(o, it, 0.87, 0, -0.77, 0.95, 1.9, 0.77, hi, cap);
      rb(o, it, -0.95, 0, 0.77, -0.1, 1.9, 0.85, hi, cap);
      rb(o, it, 0.7, 0, 0.77, 0.95, 1.9, 0.85, hi, cap);
      rb(o, it, 0.62, 0, 0.85, 0.7, 1.82, 1.55, "#7a5638", { top: "#8a6444" });
      rb(o, it, -0.7, 1.42, 0.85, -0.3, 1.78, 0.87, "#3c7be0", { flat: true });
      rb(o, it, -0.54, 1.5, 0.87, -0.46, 1.7, 0.875, "#ffffff", { flat: true });
      rb(o, it, -0.65, 0.3, -0.77, -0.2, 0.75, -0.56, "#eef1f4");
      rb(o, it, -0.6, 0, -0.56, -0.25, 0.4, -0.1, "#f4f6f8", { top: "#ffffff" });
      rb(o, it, 0.35, 0.74, -0.77, 0.8, 0.84, -0.42, "#f4f6f8");
      rb(o, it, 0.5, 0, -0.72, 0.65, 0.74, -0.6, "#e6eaee");
      rb(o, it, 0.4, 1.08, -0.77, 0.75, 1.55, -0.75, "#bfe3f7", { flat: true });
    } },
    coffee: { name: "Coffee corner", group: "room", rad: 0.9, sh: [0.95, 0.4], visit: [0, 1.05], build: function (o, it) {
      rb(o, it, -0.9, 0, -0.35, 0.9, 0.86, 0.3, "#5b3f2c");
      rb(o, it, -0.95, 0.86, -0.4, 0.95, 0.92, 0.35, "#e9edf1", { top: "#f5f7f9" });
      rb(o, it, -0.72, 0.92, -0.32, -0.16, 1.4, 0.08, "#2a2f3b", { top: "#c9ced6" });
      rb(o, it, -0.64, 1.0, 0.08, -0.24, 1.3, 0.11, "#c9ced6");
      var cup = at(it, -0.44, 0.2); prism(o, cup[0], cup[1], 0.92, 1.0, 0.045, 0.05, 8, "#f2f2f2");
      rb(o, it, -0.04, 0.92, -0.22, 0.16, 1.28, 0.04, "#3a3550");
      var hop = at(it, 0.06, -0.09); prism(o, hop[0], hop[1], 1.28, 1.44, 0.07, 0.11, 8, "#7a5638", { flat: true });
      ["#d97a52", "#3c7be0", "#f6d04d"].forEach(function (c, i) { var m = at(it, 0.38 + i * 0.17, 0.12); prism(o, m[0], m[1], 0.92, 1.03, 0.05, 0.05, 8, c); });
      rb(o, it, -0.62, 1.5, -0.4, 0.62, 2.02, -0.36, "#262a36");
      [1.88, 1.76, 1.64].forEach(function (y, i) { rb(o, it, -0.5, y, -0.36, -0.5 + 0.7 - i * 0.15, y + 0.04, -0.35, i ? "#e9ecf1" : "#f6d04d", { flat: true }); });
      stool(o, it, -0.42, 0.72); stool(o, it, 0.42, 0.72);
      var st = at(it, -0.44, 0.05);
      sprite(o, [st[0], 1.6, st[1]], function (ctx, cam) { halo(ctx, cam, [st[0], 1.62, st[1]], 0.35, "255,255,255", 0.22); }, -0.3);
    } },
    pantry: { name: "Food pantry", group: "room", rad: 1.0, sh: [1.05, 0.45], visit: [0.2, 1.0], build: function (o, it) {
      rb(o, it, -1.0, 0, -0.4, -0.3, 1.9, 0.3, "#dfe5ea", { top: "#eef2f5" });
      rb(o, it, -0.98, 1.18, 0.3, -0.32, 1.21, 0.31, "#9aa4ae", { flat: true });
      rb(o, it, -0.43, 0.45, 0.3, -0.38, 1.05, 0.36, "#8a939c");
      rb(o, it, -0.43, 1.3, 0.3, -0.38, 1.75, 0.36, "#8a939c");
      rb(o, it, -0.2, 0, -0.4, 1.0, 0.06, 0.05, T.leg);
      rb(o, it, -0.2, 0.06, -0.4, -0.15, 1.7, 0.05, T.wood);
      rb(o, it, 0.95, 0.06, -0.4, 1.0, 1.7, 0.05, T.wood);
      rb(o, it, -0.2, 1.7, -0.4, 1.0, 1.75, 0.05, T.wood, { top: T.woodTop });
      var snacks = ["#ff8a3d", "#e05555", "#f6d04d", "#5fd18a", "#4a6ee0", "#b3a3ea"];
      [0.06, 0.62, 1.16].forEach(function (y, row) {
        if (row) rb(o, it, -0.15, y - 0.04, -0.4, 0.95, y, 0.05, T.leg);
        for (var i = 0; i < 5; i++) rb(o, it, -0.1 + i * 0.21, y, -0.33, 0.06 + i * 0.21, y + 0.22 + ((i + row) % 3) * 0.06, -0.02, snacks[(i + row * 2) % snacks.length]);
      });
      var b = at(it, 0.4, -0.18); prism(o, b[0], b[1], 1.75, 1.84, 0.12, 0.2, 10, "#f2f2f2");
      blob(o, b[0] - 0.06, 1.88, b[1], 0.07, 0.07, 0.07, "#ef5b5b", 2);
      blob(o, b[0] + 0.07, 1.89, b[1] + 0.03, 0.07, 0.07, 0.07, "#f6d04d", 5);
    } },
    vending: { name: "Snack machine", group: "room", rad: 0.5, sh: [0.5, 0.42], visit: [0, 0.95], build: function (o, it) {
      rb(o, it, -0.45, 0, -0.4, 0.45, 1.95, 0.35, "#d64a4a", { top: "#e25c5c" });
      rb(o, it, -0.38, 0.7, 0.35, 0.15, 1.82, 0.37, "#bfe3f7", { flat: true });
      var c = ["#ff8a3d", "#5fd18a", "#4a6ee0", "#f6d04d"];
      for (var r = 0; r < 4; r++) for (var k = 0; k < 3; k++) rb(o, it, -0.33 + k * 0.16, 0.8 + r * 0.26, 0.37, -0.22 + k * 0.16, 0.95 + r * 0.26, 0.38, c[(r + k) % 4], { flat: true });
      rb(o, it, 0.21, 1.1, 0.35, 0.38, 1.6, 0.37, "#2a2f3b", { flat: true });
      rb(o, it, -0.35, 0.22, 0.35, 0.15, 0.48, 0.37, "#1d2230", { flat: true });
      var g = at(it, -0.12, 0.4);
      sprite(o, [g[0], 1.25, g[1]], function (ctx, cam) { halo(ctx, cam, [g[0], 1.25, g[1]], 0.6, "190,230,255", 0.28); }, -0.25);
    } },
    meeting: { name: "Meeting table", group: "room", rad: 1.1, sh: [1.1, 1.1], build: function (o, it) {
      prism(o, it.x, it.z, 0, 0.7, 0.09, 0.09, 8, T.leg);
      prism(o, it.x, it.z, 0.7, 0.76, 0.8, 0.8, 20, T.wood, { top: T.woodTop });
      [[0, -1.12, 0, -1], [0, 1.12, 0, 1], [-1.12, 0, -1, 0], [1.12, 0, 1, 0]].forEach(function (c) {
        var lx = c[0], lz = c[1];
        rb(o, it, lx - 0.22, 0.42, lz - 0.22, lx + 0.22, 0.5, lz + 0.22, T.chair, { top: T.chairTop });
        var bx = lx + c[2] * 0.2, bz = lz + c[3] * 0.2;
        rb(o, it, bx - (c[2] ? 0.04 : 0.22), 0.5, bz - (c[3] ? 0.04 : 0.22), bx + (c[2] ? 0.04 : 0.22), 1.05, bz + (c[3] ? 0.04 : 0.22), T.chair);
        var p = at(it, lx, lz); prism(o, p[0], p[1], 0, 0.42, 0.04, 0.04, 6, "#20242f");
      });
      var lap = at(it, 0.2, -0.1); box(o, lap[0] - 0.18, 0.76, lap[1] - 0.12, lap[0] + 0.18, 0.79, lap[1] + 0.12, "#c9ced6");
    } },
    partition: { name: "Wall", group: "room", rad: 0.6, sh: [1.0, 0.08], build: function (o, it) {
      rb(o, it, -1.0, 0, -0.06, 1.0, 0.6, 0.06, T.wallLo);
      rb(o, it, -1.0, 0.6, -0.06, 1.0, 1.9, 0.06, T.wallHi, { top: T.cap });
    } }
  };
  Object.keys(ROOM_KINDS).forEach(function (k) { KINDS[k] = ROOM_KINDS[k]; });
  KINDS.cooler.visit = [0, 0.6];
  // Where each piece you placed stands on the floor now: a piece in a room you added moves with its room.
  function worldItem(it, i) {
    if (!it) return null;
    if (!it.in) return { k: it.k, x: it.x, z: it.z, r: it.r, i: i };
    var pr = planRoom(it.in); if (!pr) return null;
    return { k: it.k, x: clamp(pr.x0 + it.x, pr.x0 + 0.35, pr.x1 - 0.35), z: clamp(pr.z0 + it.z - BASE.z0, pr.z0 + 0.35, pr.z1 - 0.35), r: it.r, i: i, in: it.in };
  }
  function placedItems() { var out = []; DESIGN.items.forEach(function (it, i) { var w = worldItem(it, i); if (w) out.push(w); }); return out; }
  function buildPlaced() { var out = []; placedItems().forEach(function (it) { if (!KINDS[it.k].rug) KINDS[it.k].build(out, it); }); return out; }
  function buildRugs() { var out = []; placedItems().forEach(function (it) { if (KINDS[it.k].rug) KINDS[it.k].build(out, it); }); return out; }
  // The dividers between the rooms, each with a doorway, the break room's lounge and the games you picked.
  function divider(out, x0, z0, x1, z1, hi, lo) {
    box(out, x0, 0, z0, x1, 0.6, z1, lo, { whole: true });
    box(out, x0, 0.6, z0, x1, DIV_H, z1, hi, { top: T.cap, whole: true });
  }
  // The walls of a floor you shaped, each side in the colour of the room it faces, in short pieces so they sort well.
  function buildWalls(out) {
    PLAN.walls.forEach(function (w) {
      function side(i) { var id = i > 0 ? DESIGN.rooms[i - 1].id : null; return i < 0 ? [(DESIGN.look || {}).wall || T.wallHi, DESIGN.look && DESIGN.look.wall ? shade(DESIGN.look.wall, 0.66) : T.wallLo] : [wallOf(id) || T.wallHi, lowOf(id)]; }
      var a = side(w.a), b = side(w.b);
      (w.door ? [[w.u0, w.door[0]], [w.door[1], w.u1]] : [[w.u0, w.u1]]).forEach(function (q) {
        for (var u = q[0]; u < q[1] - 0.01; u += 2) {
          var e = Math.min(q[1], u + 2), t = 0.08;
          if (w.vert) {
            box(out, w.v - t, 0, u, w.v + t, 0.4, e, b[1], { left: a[1], whole: true });
            box(out, w.v - t, 0.4, u, w.v + t, DIV_H, e, b[0], { left: a[0], top: T.cap, whole: true });
          } else {
            box(out, u, 0, w.v - t, e, 0.4, w.v + t, b[1], { back: a[1], whole: true });
            box(out, u, 0.4, w.v - t, e, DIV_H, w.v + t, b[0], { back: a[0], top: T.cap, whole: true });
          }
        }
      });
      if (w.door) w.door.forEach(function (u) {
        if (w.vert) box(out, w.v - 0.11, 0, u - 0.06, w.v + 0.11, DIV_H + 0.06, u + 0.06, T.rail, { whole: true });
        else box(out, u - 0.06, 0, w.v - 0.11, u + 0.06, DIV_H + 0.06, w.v + 0.11, T.rail, { whole: true });
      });
    });
  }
  function buildRooms() {
    var out = [], hasBack = PLAN.rooms.some(function (p) { return p.side === "back"; }), hasFront = PLAN.rooms.some(function (p) { return p.side === "front"; });
    if (PLAN.walls) buildWalls(out);
    PLAN.rooms.forEach(function (pr) {
      var hi = wallOf(pr.id) || T.wallHi, lo = lowOf(pr.id);
      if (pr.free) {
        // Its walls are drawn above, with everyone else's.
      } else if (across(pr.side)) {
        // Across the whole floor, at the room's inner edge, with a doorway in the lane in line with the brain.
        var z = pr.side === "back" ? pr.z1 : pr.z0, a = R.x0 + R.t, b = R.x1 - R.t, d0 = DOOR_X - DOOR_W / 2, d1 = DOOR_X + DOOR_W / 2;
        [[a, d0], [d1, b]].forEach(function (s) { if (s[1] > s[0]) divider(out, s[0], z - 0.08, s[1], z + 0.08, hi, lo); });
        [d0, d1].forEach(function (x) { box(out, x - 0.06, 0, z - 0.11, x + 0.06, DIV_H + 0.06, z + 0.11, T.rail, { whole: true }); });
      } else {
        // Along the main office's depth, at the room's inner edge, with a doorway halfway along.
        var x = pr.side === "left" ? pr.x1 : pr.x0, z0 = M.z0 + (hasBack ? 0 : R.t), z1 = M.z1 - (hasFront ? 0 : R.t), e0 = doorZ(), e1 = e0 + DOOR_W;
        [[z0, e0], [e1, z1]].forEach(function (s) { divider(out, x - 0.08, s[0], x + 0.08, s[1], hi, lo); });
        [e0, e1].forEach(function (zz) { box(out, x - 0.11, 0, zz - 0.06, x + 0.11, DIV_H + 0.06, zz + 0.06, T.rail, { whole: true }); });
      }
      if (pr.kind !== "break") return;
      var bx = pr.lounge, bz = backOf(pr), picked = gamesOf(designRoom(pr.id));
      if (DESIGN.classic) {
        KINDS.roundrug.build(out, { k: "roundrug", x: bx + 2.6, z: bz + 2.3, r: 0 });
        KINDS.sofa.build(out, { k: "sofa", x: bx + 2.6, z: bz + 0.75, r: 0 });
        KINDS.table.build(out, { k: "table", x: bx + 2.6, z: bz + 2.05, r: 0 });
        KINDS.pantry.build(out, { k: "pantry", x: bx + 7.9, z: bz + 0.6, r: 0 });
        KINDS.beanbag.build(out, { k: "beanbag", x: bx + 1.6, z: bz + 3.75, r: 0 });
        KINDS.beanbag.build(out, { k: "beanbag", x: bx + 3.4, z: bz + 3.95, r: 0 });
        plant(out, Math.min(pr.x1 - 0.6, bx + BREAK_W - 0.2), bz + 0.6, 1, "#a85d3e");
      }
      if (picked.indexOf("arcade") >= 0) {
        KINDS.arcade.build(out, { k: "arcade", x: bx + 5.3, z: bz + 0.6, r: 0 });
        KINDS.arcade.build(out, { k: "arcade", x: bx + 6.3, z: bz + 0.6, r: 0 });
      }
      (pr.games || []).forEach(function (p) { GAME_BUILD[p.g](out, p); });
    });
    return out;
  }
  // ---------- break room games, each built around the middle of its patch, players at the near and far ends ----------
  var GAME_BUILD = {
    pickleball: function (o, p) {
      var x = p.x, z = p.z, line = "#f4f6f8";
      rb(o, p, -1.55, 0, -2.75, 1.55, 0.02, 2.75, "#2f7d5c", { top: "#3c9a70", whole: true });
      rb(o, p, -1.4, 0.02, -2.6, 1.4, 0.024, 2.6, "#4a86c8", { flat: true });
      [[-1.4, -2.6, 1.4, -2.55], [-1.4, 2.55, 1.4, 2.6], [-1.4, -2.6, -1.35, 2.6], [1.35, -2.6, 1.4, 2.6], [-1.4, -0.72, 1.4, -0.68], [-1.4, 0.68, 1.4, 0.72], [-0.02, -2.6, 0.02, -0.72], [-0.02, 0.72, 0.02, 2.6]].forEach(function (l) {
        rb(o, p, l[0], 0.024, l[1], l[2], 0.028, l[3], line, { flat: true });
      });
      [-1.6, 1.6].forEach(function (s) { rb(o, p, s - 0.04, 0, -0.04, s + 0.04, 0.92, 0.04, "#2a2e38"); });
      rb(o, p, -1.6, 0.12, -0.015, 1.6, 0.86, 0.015, "#3a3f4c");
      rb(o, p, -1.6, 0.84, -0.025, 1.6, 0.9, 0.025, line);
      var ball = at(p, 0.45, -1.1);
      prism(o, ball[0], ball[1], 0.02, 0.1, 0.05, 0.05, 6, "#f6d04d");
      rb(o, p, -0.9, 0.02, 1.6, -0.62, 0.05, 1.95, "#ef5b5b");
    },
    pingpong: function (o, p) {
      var x = p.x, z = p.z;
      [[-0.66, -1.24], [0.6, -1.24], [-0.66, 1.18], [0.6, 1.18]].forEach(function (l) { rb(o, p, l[0], 0, l[1], l[0] + 0.06, 0.7, l[1] + 0.06, "#2a2e38"); });
      rb(o, p, -0.76, 0.7, -1.37, 0.76, 0.76, 1.37, "#285f99", { top: "#2f73b8" });
      rb(o, p, -0.01, 0.76, -1.37, 0.01, 0.765, 1.37, "#f4f6f8", { flat: true });
      rb(o, p, -0.86, 0.76, -0.015, 0.86, 0.92, 0.015, "#e9edf1");
      var ball = at(p, -0.3, -0.6);
      prism(o, ball[0], ball[1], 0.77, 0.83, 0.03, 0.03, 6, "#ffffff");
    },
    videogame: function (o, p) {
      var x = p.x, z = p.z, sofa = "#5b6fd6";
      rb(o, p, -0.85, 0, -1.08, 0.85, 0.1, -0.42, "#2c3550");
      rb(o, p, -0.85, 0.1, -1.08, 0.85, 0.42, -0.42, sofa, { top: "#6f82e6" });
      rb(o, p, -0.85, 0.42, -1.08, 0.85, 0.95, -0.9, sofa);
      rb(o, p, -0.85, 0.42, -1.08, -0.68, 0.64, -0.42, sofa);
      rb(o, p, 0.68, 0.42, -1.08, 0.85, 0.64, -0.42, sofa);
      rb(o, p, -0.75, 0, 0.72, 0.75, 0.45, 1.02, "#2a2e38", { top: "#383e4c" });
      rb(o, p, -0.18, 0.45, 0.78, 0.18, 0.52, 0.96, "#e9edf1");
      rb(o, p, -0.04, 0.45, 0.9, 0.04, 0.56, 0.96, "#15171d");
      rb(o, p, -0.66, 0.58, 0.9, 0.66, 1.32, 0.98, "#15171d");
      rb(o, p, -0.6, 0.64, 0.895, 0.6, 1.26, 0.9, "#4fc3f7", { flat: true });
      rb(o, p, -0.3, 0.85, 0.89, -0.05, 1.0, 0.895, "#f6d04d", { flat: true });
      rb(o, p, 0.1, 0.75, 0.89, 0.38, 0.9, 0.895, "#ef5b5b", { flat: true });
      sprite(o, [x, 0.95, z + 0.86], function (ctx, cam) { halo(ctx, cam, [x, 0.95, z + 0.84], 0.9, "110,200,255", 0.35); }, -0.25);
    },
    chess: function (o, p) {
      var x = p.x, z = p.z;
      prism(o, x, z - 0.66, 0, 0.42, 0.2, 0.22, 10, "#3a3f4c", { top: "#4a5060" });
      prism(o, x, z, 0, 0.06, 0.32, 0.32, 10, "#2a2e38");
      prism(o, x, z, 0.06, 0.66, 0.05, 0.05, 8, "#2a2e38");
      rb(o, p, -0.36, 0.66, -0.36, 0.36, 0.72, 0.36, T.wood, { top: T.woodTop });
      for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) {
        if ((i + j) % 2) continue;
        rb(o, p, -0.28 + i * 0.14, 0.72, -0.28 + j * 0.14, -0.14 + i * 0.14, 0.725, -0.14 + j * 0.14, "#f1e6cf", { flat: true });
      }
      [[-0.21, -0.21, "#f4f6f8"], [0.07, -0.21, "#f4f6f8"], [-0.07, -0.07, "#f4f6f8"], [0.21, 0.21, "#20242f"], [-0.07, 0.21, "#20242f"], [0.07, 0.07, "#20242f"]].forEach(function (c, k) {
        prism(o, x + c[0], z + c[1], 0.725, 0.8 + (k % 3 === 0 ? 0.05 : 0), 0.035, 0.025, 6, c[2]);
      });
    },
    foosball: function (o, p) {
      var x = p.x, z = p.z;
      [[-0.55, -0.33], [0.49, -0.33], [-0.55, 0.27], [0.49, 0.27]].forEach(function (l) { rb(o, p, l[0], 0, l[1], l[0] + 0.06, 0.6, l[1] + 0.06, "#2a2e38"); });
      rb(o, p, -0.62, 0.6, -0.4, 0.62, 0.92, 0.4, "#6b4630", { top: "#2f8f4e" });
      [-0.36, -0.12, 0.12, 0.36].forEach(function (rx, k) {
        rb(o, p, rx - 0.015, 0.9, -0.58, rx + 0.015, 0.93, 0.58, "#c9ced6");
        [-0.2, 0.2].forEach(function (pz) { rb(o, p, rx - 0.03, 0.86, pz - 0.03, rx + 0.03, 0.98, pz + 0.03, k % 2 ? "#3c7be0" : "#ef5b5b"); });
      });
    },
    darts: function (o, p) {
      var x = p.x, z = p.z;
      rb(o, p, -0.3, 0, -1.05, 0.3, 0.06, -0.85, "#2a2e38");
      rb(o, p, -0.05, 0.06, -1.0, 0.05, 1.3, -0.92, "#2a2e38");
      rb(o, p, -0.32, 1.22, -0.94, 0.32, 1.86, -0.9, "#20242f");
      rb(o, p, -0.24, 1.3, -0.9, 0.24, 1.78, -0.885, "#e05555", { flat: true });
      rb(o, p, -0.15, 1.39, -0.885, 0.15, 1.69, -0.875, "#f1e6cf", { flat: true });
      rb(o, p, -0.05, 1.49, -0.875, 0.05, 1.59, -0.865, "#3fae6a", { flat: true });
      rb(o, p, -0.5, 0, 0.58, 0.5, 0.012, 0.62, "#f6d04d", { flat: true });
    }
  };
  var BREAK_SHADOWS = [[2.6, 0.75, 1.25, 0.5], [2.6, 2.05, 0.55, 0.4], [5.3, 0.6, 0.42, 0.4, "arcade"], [6.3, 0.6, 0.42, 0.4, "arcade"], [7.9, 0.6, 1.05, 0.45]];
  function moved(list, dx, dz) {
    if (!dx && !dz) return list;
    return list.map(function (f) { return f.p ? { p: f.p.map(function (q) { return [q[0] + dx, q[1], q[2] + dz]; }), n: f.n, f: f.f, b: f.b } : f; });
  }
  function buildItems() {
    var it = [];
    // the brain's pedestal stays whatever you choose
    prism(it, BRAIN.x, BRAIN.z, 0.06, 0.62, 0.8, 0.62, 8, "#3b3152");
    prism(it, BRAIN.x, BRAIN.z, 0.62, 0.86, 0.64, 0.5, 8, "#86e6f7");
    if (!DESIGN.classic) return it;
    // What stands against the right wall or the front wall moves with that wall when the room grows.
    var ex = M.x1 - BASE.x1, ez = M.z1 - BASE.z1, E = [], F = [], EF = [];
    // cabinet with a little plant, back left
    box(it, -5.0, 0, -4.8, -3.75, 1.85, -4.3, "#8a5f3c", { top: "#9c6d47" });
    [0.62, 1.24].forEach(function (y) { box(it, -4.95, y - 0.02, -4.3, -3.8, y + 0.01, -4.28, "#5f4029"); });
    [0.32, 0.94, 1.55].forEach(function (y) { box(it, -4.45, y - 0.03, -4.3, -4.3, y + 0.03, -4.25, "#d9c08a"); });
    box(it, -4.85, 1.85, -4.7, -4.5, 2.05, -4.4, "#f5d34a");
    prism(it, -4.05, -4.55, 1.85, 2.0, 0.1, 0.12, 8, "#e3e6ea", { top: "#4a3326" });
    blob(it, -4.05, 2.12, -4.55, 0.14, 0.13, 0.14, "#4dc27c", 2);
    plant(it, -5.35, -4.35, 1.15, "#e3e6ea");
    plant(E, 5.3, -4.4, 0.9, "#a85d3e");
    // couch, lamp, coffee table
    var cx0 = -5.78, cx1 = -4.98, cz0 = 1.5, cz1 = 3.9, sofa = "#b3a3ea";
    box(it, cx0 + 0.05, 0, cz0 + 0.05, cx1 - 0.05, 0.1, cz1 - 0.05, "#3e3557");
    box(it, cx0, 0.1, cz0, cx1, 0.42, cz1, sofa, { top: "#c7baf2" });
    box(it, cx0, 0.42, cz0, cx0 + 0.26, 0.98, cz1, sofa);
    box(it, cx0, 0.42, cz0, cx1, 0.66, cz0 + 0.2, sofa);
    box(it, cx0, 0.42, cz1 - 0.2, cx1, 0.66, cz1, sofa);
    box(it, cx0 + 0.26, 0.42, 2.0, cx0 + 0.42, 0.74, 2.45, "#f6d04d");
    box(it, cx0 + 0.26, 0.42, 3.0, cx0 + 0.42, 0.74, 3.45, "#7fe0ef");
    var lz = 4.45 + ez;
    prism(it, -5.4, lz, 0, 0.05, 0.2, 0.2, 10, "#3a3550");
    box(it, -5.425, 0.05, lz - 0.025, -5.375, 1.36, lz + 0.025, "#3a3550");
    prism(it, -5.4, lz, 1.3, 1.62, 0.28, 0.17, 10, "#fff1c1", { flat: true });
    sprite(it, [-5.4, 1.5, lz], function (ctx, cam) { halo(ctx, cam, [-5.4, 1.45, lz], 1.1, "255,225,160", 0.32); }, -0.3);
    box(it, -4.55, 0.36, 2.25, -3.75, 0.42, 3.15, "#b5805a", { top: "#c8916a" });
    [[-4.52, 2.28], [-3.82, 2.28], [-4.52, 3.08], [-3.82, 3.08]].forEach(function (l) { box(it, l[0], 0, l[1], l[0] + 0.05, 0.36, l[1] + 0.05, "#5b3f2c"); });
    box(it, -4.42, 0.42, 2.4, -4.06, 0.48, 2.7, "#6a7de0");
    box(it, -4.39, 0.48, 2.43, -4.09, 0.52, 2.67, "#e06a6a");
    prism(it, -3.95, 2.95, 0.42, 0.52, 0.05, 0.05, 8, "#f2f2f2");
    plant(F, -3.55, 4.35, 0.75, "#a85d3e");
    // kitchen counter, water cooler, plants on the right
    box(E, 5.05, 0, -1.7, 5.78, 0.82, 0.1, "#33405e");
    box(E, 5.0, 0.82, -1.75, 5.8, 0.88, 0.15, "#e9edf1");
    box(E, 5.25, 0.88, -1.45, 5.7, 1.36, -0.98, "#2a2f3b", { top: "#383e4c" });
    box(E, 5.22, 1.0, -1.32, 5.25, 1.2, -1.1, "#ff8a3d");
    prism(E, 5.35, -0.5, 0.88, 1.0, 0.06, 0.06, 8, "#ff8a3d");
    prism(E, 5.5, -0.22, 0.88, 1.0, 0.06, 0.06, 8, "#59d1e6");
    box(E, 5.15, 0, 0.85, 5.55, 0.95, 1.25, "#eef2f5");
    box(E, 5.1, 0.62, 0.95, 5.15, 0.7, 1.0, "#3c7be0");
    box(E, 5.1, 0.62, 1.1, 5.15, 0.7, 1.15, "#ef5b5b");
    prism(E, 5.35, 1.05, 0.95, 1.4, 0.17, 0.17, 10, "#a8d8f2");
    prism(E, 5.35, 1.05, 1.4, 1.46, 0.08, 0.08, 8, "#3c7be0");
    plant(E, 5.3, 2.25, 0.8, "#a85d3e");
    plant(EF, 5.15, 4.35, 1.05, "#e3e6ea");
    // printer and cactus at the front
    box(F, 2.55, 0, 3.95, 3.45, 0.48, 4.55, "#3a4560");
    box(F, 2.6, 0.48, 4.0, 3.4, 0.78, 4.5, "#eef0f3", { top: "#f7f8fa" });
    box(F, 2.7, 0.78, 4.05, 3.3, 0.8, 4.25, "#2b2f3a");
    box(F, 2.75, 0.8, 4.27, 3.25, 0.82, 4.45, "#ffffff");
    prism(F, 1.6, 4.4, 0, 0.28, 0.16, 0.19, 8, "#e3e6ea", { top: "#4a3326" });
    box(F, 1.53, 0.28, 4.33, 1.67, 0.95, 4.47, "#3fae6a");
    box(F, 1.67, 0.55, 4.37, 1.8, 0.62, 4.43, "#3fae6a");
    box(F, 1.73, 0.62, 4.37, 1.8, 0.8, 4.43, "#3fae6a");
    box(F, 1.4, 0.48, 4.37, 1.53, 0.55, 4.43, "#3fae6a");
    box(F, 1.4, 0.55, 4.37, 1.47, 0.7, 4.43, "#3fae6a");
    return it.concat(moved(E, ex, 0), moved(F, 0, ez), moved(EF, ex, ez));
  }
  // things fixed to a wall are drawn only while that wall is shown
  function buildMounts() {
    var m = { n: [], s: [], w: [], e: [] };
    if (!DESIGN.classic) return m;
    box(m.w, -5.8, 1.55, -3.4, -5.45, 1.6, -2.4, "#8a5f3c");
    prism(m.w, -5.62, -3.15, 1.6, 1.76, 0.07, 0.07, 8, "#ff8a3d");
    prism(m.w, -5.62, -2.7, 1.6, 1.72, 0.08, 0.09, 8, "#e3e6ea", { top: "#4a3326" });
    blob(m.w, -5.62, 1.84, -2.7, 0.12, 0.12, 0.12, "#4dc27c", 5);
    box(m.n, 0.3, 1.16, R.z0 + R.t, 2.5, 1.2, R.z0 + R.t + 0.09, "#b9c0c8");
    // The shelf on the left wall moves out with that wall when rooms stand on the left.
    m.w = moved(m.w, R.x0 - BASE.x0, 0);
    return m;
  }
  function buildPlatform() {
    var out = [], x = BRAIN.x, z = BRAIN.z;
    prism(out, x, z, 0, 0.03, 2.3, 2.3, 36, "#a8743f");
    prism(out, x, z, 0.03, 0.05, 2.08, 2.08, 36, "#3b6c96");
    prism(out, x, z, 0.05, 0.055, 1.62, 1.62, 36, "#a8f1ff", { flat: true });
    prism(out, x, z, 0.055, 0.06, 1.52, 1.52, 36, "#4a80ab");
    return out;
  }
  function buildFloor() {
    var out = [], w = 0.5, rows = Math.round((R.z1 - R.z0) / w), tones = T.floor;
    for (var r = 0; r < rows; r++) {
      var z0 = R.z0 + r * w, z1 = z0 + w, cur = R.x0, k = 0;
      while (cur < R.x1 - 0.01) {
        var len = k === 0 ? 0.8 + ((r * 1.7) % 2.4) : 2.2 + ((r * 7 + k * 3) % 5) * 0.4;
        var nx = Math.min(R.x1, cur + len);
        out.push({ p: [[cur, 0, z0], [nx, 0, z0], [nx, 0, z1], [cur, 0, z1]], f: lit(tones[(r * 3 + k) % tones.length], [0, 1, 0]) });
        cur = nx; k++;
      }
    }
    return out;
  }
  var SHADOWS = [
    [-4.4, -4.5, 0.8, 0.35], [-5.35, -4.35, 0.45, 0.45], [5.3, -4.4, 0.38, 0.38], [-5.38, 2.7, 0.55, 1.35], [-4.15, 2.7, 0.5, 0.55],
    [-3.55, 4.35, 0.32, 0.32], [5.4, -0.8, 0.5, 1.0], [5.35, 1.05, 0.3, 0.3], [5.3, 2.25, 0.32, 0.32], [5.15, 4.35, 0.42, 0.42],
    [3.0, 4.25, 0.55, 0.4], [1.6, 4.4, 0.22, 0.22], [-5.4, 4.45, 0.22, 0.22]
  ];
  function mainShadows() { return SHADOWS.map(function (q) { return [q[0] + (q[0] > 4.5 ? M.x1 - BASE.x1 : 0), q[1] + (q[1] > 4 ? M.z1 - BASE.z1 : 0), q[2], q[3]]; }); }
  // The floors you picked for the main office and each room, laid over the office's own floor.
  function regions() {
    return [{ b: M, look: DESIGN.main.look || {}, main: true }].concat(PLAN.rooms.map(function (pr) { return { b: pr, look: lookOf(pr.id), pr: pr }; }));
  }
  function shade(h, k) {
    return "#" + rgb(h).map(function (v) { var t = Math.max(0, Math.min(255, Math.round(v * k))).toString(16); return t.length < 2 ? "0" + t : t; }).join("");
  }
  function flat(out, x0, z0, x1, z1, color, line) { out.push({ p: [[x0, 0.004, z0], [x1, 0.004, z0], [x1, 0.004, z1], [x0, 0.004, z1]], f: lit(color, [0, 1, 0]), s: line || null }); }
  // The floors you can lay, in the colours they come in. With a colour of your own, the same pattern in its shades.
  var LAID = {
    tiles: { step: 1, tones: ["#e8ecf0", "#c9d1da"], shades: [1, 0.88], line: "rgba(40,48,60,0.35)" },
    stone: { step: 2, tones: ["#9aa0a8", "#8b929b", "#a6acb4"], shades: [1, 0.92, 1.07], line: "rgba(40,48,60,0.35)" },
    checker: { step: 1, tones: ["#eceff2", "#3a3f4c"], shades: [1, 0.5], line: "rgba(40,48,60,0.25)" },
    concrete: { step: 4, tones: ["#a3a7ad", "#9da1a7"], shades: [1, 0.96], line: "rgba(40,48,60,0.3)" },
    grass: { step: 1, tones: ["#74ad5f", "#6da659", "#7bb466"], shades: [1, 0.95, 1.05], line: null }
  };
  function lay(out, b, floor, ground, c) {
    var x0 = Math.max(b.x0, R.x0), x1 = Math.min(b.x1, R.x1), z0 = Math.max(b.z0, R.z0), z1 = Math.min(b.z1, R.z1), x, z, k = 0, L = LAID[floor];
    if (floor === "carpet") {
      var cc = ground || c || "#6f86c6", rim = ground ? 0 : 0.25;
      flat(out, x0 + rim, z0 + rim, x1 - rim, z1 - rim, shade(cc, 0.72));
      flat(out, x0 + 0.45, z0 + 0.45, x1 - 0.45, z1 - 0.45, cc);
    } else if (L) {
      var step = L.step, tones = ground ? L.shades.map(function (v) { return shade(ground, v); }) : L.tones;
      for (z = z0; z < z1 - 0.01; z += step, k++) for (x = x0; x < x1 - 0.01; x += step) {
        var j = Math.round((x - x0) / step);
        flat(out, x, z, Math.min(x1, x + step), Math.min(z1, z + step), tones[(k + j) % tones.length], L.line);
      }
    } else if (floor === "parquet") {
      // Pairs of short boards, every other pair turned.
      var pw = ground || "#b07f55";
      for (z = z0; z < z1 - 0.01; z += 1, k++) for (x = x0; x < x1 - 0.01; x += 1) {
        var on = (k + Math.round(x - x0)) % 2, xe = Math.min(x1, x + 1), ze = Math.min(z1, z + 1), xm = Math.min(xe, x + 0.5), zm = Math.min(ze, z + 0.5);
        flat(out, x, z, on ? xm : xe, on ? ze : zm, shade(pw, on ? 0.92 : 1), "rgba(40,24,14,0.3)");
        if (on ? xm < xe : zm < ze) flat(out, on ? xm : x, on ? z : zm, xe, ze, shade(pw, on ? 0.97 : 1.05), "rgba(40,24,14,0.3)");
      }
    } else {
      var w = 0.5, wood = ground ? [1, 0.93, 1.05, 0.97].map(function (v) { return shade(ground, v); }) : THEMES.classic.floor, grout = ground ? "rgba(30,24,30,0.28)" : THEMES.classic.grout;
      for (var r = 0; z0 + r * w < z1 - 0.01; r++) {
        var za = z0 + r * w, zb = Math.min(z1, za + w), cur = x0, n = 0;
        while (cur < x1 - 0.01) {
          var len = n === 0 ? 0.8 + ((r * 1.7) % 2.4) : 2.2 + ((r * 7 + n * 3) % 5) * 0.4, nx = Math.min(x1, cur + len);
          flat(out, cur, za, nx, zb, wood[(r * 3 + n) % wood.length], grout);
          cur = nx; n++;
        }
      }
    }
  }
  function allFloor() { var a = DESIGN.look || {}; return a.floor || a.ground ? a : null; }
  function buildLookFloors() {
    var out = [], all = allFloor();
    if (all) lay(out, R, all.floor || "wood", all.ground);
    regions().forEach(function (g) {
      var lk = g.look;
      if (lk.floor || lk.ground) lay(out, g.b, lk.floor || (all && all.floor) || "wood", lk.ground, colorOf(lk));
    });
    return out;
  }
  function tints() {
    var out = [];
    regions().forEach(function (g) {
      var c = colorOf(g.look), b = g.b, f = null;
      if (g.look.ground) return;
      if (c && g.look.floor !== "carpet") { var v = rgb(c); f = "rgba(" + v[0] + "," + v[1] + "," + v[2] + ",0.3)"; }
      else if (!c && g.pr) f = g.pr.kind === "break" ? "rgba(255,186,110,0.13)" : ["rgba(120,200,255,0.09)", "rgba(160,255,190,0.08)", "rgba(220,170,255,0.09)"][g.pr.i % 3];
      if (f) out.push({ x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1, f: f });
    });
    return out;
  }
  var STATIC = null;
  function statics() {
    if (STATIC) return STATIC;
    var slab = []; box(slab, R.x0 - 0.3, -0.32, R.z0 - 0.3, R.x1 + 0.3, 0, R.z1 + 0.3, T.slab, { whole: true });
    STATIC = {
      slab: slab, floor: allFloor() ? [] : buildFloor(), platform: buildPlatform(), items: buildItems().concat(buildPlaced(), buildRooms()), rugs: buildRugs(), mounts: buildMounts(), decor: buildDecor(),
      // A tint on each room's floor, so you can tell the rooms apart: warm for the break room.
      looks: buildLookFloors(),
      // A tint on each room's floor, so you can tell the rooms apart: warm for the break room, or the colour you picked.
      tints: tints(),
      shadows: (DESIGN.classic ? mainShadows() : []).concat(DESIGN.classic ? [].concat.apply([], PLAN.rooms.filter(function (pr) { return pr.kind === "break"; }).map(function (pr) {
        var arcade = gamesOf(designRoom(pr.id)).indexOf("arcade") >= 0;
        return BREAK_SHADOWS.filter(function (q) { return arcade || q[4] !== "arcade"; }).map(function (q) { return [pr.lounge + q[0], backOf(pr) + q[1], q[2], q[3]]; });
      })) : []).concat([].concat.apply([], PLAN.rooms.map(function (pr) {
        return (pr.games || []).filter(function (p) { return p.g !== "pickleball" && p.g !== "darts"; }).map(function (p) { return [p.x, p.z, (p.x1 - p.x0) * 0.34, (p.z1 - p.z0) * 0.3]; });
      }))).concat(placedItems().filter(function (it) { return KINDS[it.k].sh; }).map(function (it) {
        var sh = KINDS[it.k].sh, sw = it.r % 2 === 1;
        return [it.x, it.z, sw ? sh[1] : sh[0], sw ? sh[0] : sh[1]];
      })),
      walls: { n: buildWall("n", R.h), s: buildWall("s", R.h), w: buildWall("w", R.h), e: buildWall("e", R.h) },
      rims: { n: buildWall("n", 0.28), s: buildWall("s", 0.28), w: buildWall("w", 0.28), e: buildWall("e", 0.28) }
    };
    return STATIC;
  }

  // ---------- people and moving things ----------
  function deskSpot(a) { var st = (layoutMemo.seats && layoutMemo.seats[a]) || MAIN[a]; return [st.x + 0.55, 1.04, -2.3 + st.dz]; }
  function character(out, a, st, t, motion, seat) {
    seat = seat || MAIN[a];
    // On a break the agent sits back with its hands in its lap, in its own colours; out of usage it looks grey and tired.
    var c = AG[a], x = seat.x, z = DESK.chairZ + 0.02 + seat.dz, off = st.state === "out", rest = off || st.state === "break", work = st.state === "working";
    var shirt = off ? "#7a7f8c" : c.shirt, skin = off ? "#c9b8aa" : c.skin, pants = c.pants, hair = c.hair;
    var bob = motion && work ? Math.sin(t * 3.2) * 0.012 : 0, ty = off ? 0.58 : 0.62;
    box(out, x - 0.21, 0, z + 0.32, x - 0.04, 0.08, z + 0.52, "#23252e");
    box(out, x + 0.04, 0, z + 0.32, x + 0.21, 0.08, z + 0.52, "#23252e");
    box(out, x - 0.2, 0.08, z + 0.3, x - 0.05, 0.5, z + 0.42, pants);
    box(out, x + 0.05, 0.08, z + 0.3, x + 0.2, 0.5, z + 0.42, pants);
    box(out, x - 0.22, 0.5, z - 0.12, x + 0.22, 0.64, z + 0.42, pants);
    box(out, x - 0.25, ty, z - 0.14, x + 0.25, ty + 0.56, z + 0.12, shirt);
    [-1, 1].forEach(function (s) {
      var tap = motion && work ? Math.sin(t * 16 + s * 1.7) * 0.025 : 0;
      var x0 = s < 0 ? x - 0.36 : x + 0.25;
      box(out, x0, ty + 0.2, z - 0.08, x0 + 0.11, ty + 0.52, z + 0.06, shirt);
      if (rest) { box(out, x0, ty + 0.06, z - 0.06, x0 + 0.11, ty + 0.22, z + 0.06, shirt); return; }
      var fx0 = s < 0 ? x - 0.33 : x + 0.2;
      box(out, fx0, ty + 0.14 + tap, z - 0.02, fx0 + 0.11, ty + 0.25 + tap, z + 0.44, shirt);
      box(out, fx0 + 0.01, ty + 0.15 + tap, z + 0.44, fx0 + 0.1, ty + 0.24 + tap, z + 0.55, skin);
    });
    var hy = ty + 0.58 + bob;
    box(out, x - 0.22, hy, z - 0.2, x + 0.22, hy + 0.37, z + 0.2, skin);
    box(out, x - 0.24, hy + 0.36, z - 0.22, x + 0.24, hy + 0.5, z + 0.22, hair, { bias: 0.04 });
    box(out, x - 0.24, hy + 0.08, z - 0.22, x + 0.24, hy + 0.36, z - 0.12, hair);
    box(out, x - 0.24, hy + 0.2, z - 0.12, x - 0.2, hy + 0.36, z + 0.12, hair);
    box(out, x + 0.2, hy + 0.2, z - 0.12, x + 0.24, hy + 0.36, z + 0.12, hair);
    box(out, x - 0.22, hy + 0.32, z + 0.2, x + 0.06, hy + 0.38, z + 0.23, hair);
    var ef = z + 0.2;
    if (c.shades && !off) {
      box(out, x - 0.18, hy + 0.17, ef, x - 0.02, hy + 0.27, ef + 0.02, "#151a26");
      box(out, x + 0.02, hy + 0.17, ef, x + 0.18, hy + 0.27, ef + 0.02, "#151a26");
      box(out, x - 0.02, hy + 0.22, ef, x + 0.02, hy + 0.25, ef + 0.02, "#151a26");
      box(out, x - 0.15, hy + 0.23, ef + 0.02, x - 0.1, hy + 0.26, ef + 0.025, "#bfe6ff", { flat: true });
      box(out, x + 0.05, hy + 0.23, ef + 0.02, x + 0.1, hy + 0.26, ef + 0.025, "#bfe6ff", { flat: true });
    } else {
      var blink = motion && Math.floor(t * 8 + (a === "codex" ? 13 : 0) + (seat.n || 0) * 5) % 37 === 0;
      var eh = off || blink ? 0.02 : 0.07;
      box(out, x - 0.12, hy + 0.18, ef, x - 0.06, hy + 0.18 + eh, ef + 0.015, "#1b1d26");
      box(out, x + 0.06, hy + 0.18, ef, x + 0.12, hy + 0.18 + eh, ef + 0.015, "#1b1d26");
    }
    if (!off) box(out, x - 0.06, hy + 0.08, ef, x + 0.06, hy + 0.11, ef + 0.012, "#a0523d");
  }
  function monitor(out, a, st, t, motion, seat) {
    seat = seat || MAIN[a];
    var dz = seat.dz, ax = seat.x, x = ax + MON, y = DESK.top + 0.16, work = st.state === "working";
    box(out, x - 0.42, y, -2.55 + dz, x + 0.42, y + 0.5, -2.49 + dz, "#20242e");
    var scr = work ? "#7fd8ff" : st.state === "out" ? "#161a22" : "#36405a";
    face(out, [[x + 0.38, y + 0.04, -2.555 + dz], [x - 0.38, y + 0.04, -2.555 + dz], [x - 0.38, y + 0.46, -2.555 + dz], [x + 0.38, y + 0.46, -2.555 + dz]], [0, 0, -1], scr, { flat: true, whole: true });
    if (work) {
      for (var i = 0; i < 5; i++) {
        var ly = y + 0.1 + ((i * 0.075 + (motion ? t * 0.06 : 0)) % 0.34), lw = 0.18 + ((i * 37) % 5) * 0.08;
        face(out, [[x + 0.32, ly, -2.558 + dz], [x + 0.32 - lw, ly, -2.558 + dz], [x + 0.32 - lw, ly + 0.025, -2.558 + dz], [x + 0.32, ly + 0.025, -2.558 + dz]], [0, 0, -1], "#1f5f80", { flat: true, whole: true });
      }
      sprite(out, [x, y + 0.28, -2.5 + dz], function (ctx, cam) { halo(ctx, cam, [x, y + 0.3, -2.52 + dz], 0.95, AG[a].glow, 0.5 + (motion ? 0.12 * Math.sin(t * 4) : 0)); }, -0.25);
    }
    prism(out, ax + 0.45, -2.75 + dz, DESK.top, DESK.top + 0.13, 0.06, 0.06, 8, AG[a].mug);
    var lv = LEVEL[st.level] || LEVEL.unknown, lx = ax + ((seat.hw || 1) >= 1 ? 0.82 : seat.hw - 0.12);
    box(out, lx - 0.06, DESK.top, -2.3 + dz, lx + 0.06, DESK.top + 0.1, -2.18 + dz, lv, { flat: true });
    if (st.percent != null) sprite(out, [lx, DESK.top + 0.1, -2.24 + dz], function (ctx, cam) { halo(ctx, cam, [lx, DESK.top + 0.08, -2.24 + dz], 0.3, hexToRgb(lv), 0.55); }, 0.05);
  }
  function hexToRgb(h) { var c = rgb(h); return c[0] + "," + c[1] + "," + c[2]; }

  function newAnim() { return { holder: null, from: null, to: null, t0: -99, beats: null, lastBy: null, pulse: -99, parts: [], trips: null, walks: [], at: {}, nextBreak: null, breaks: 0, seen: null, queue: [], carry: null, talk: {}, rest: null }; }
  // A walk from a desk to the brain and back, when someone saves a lesson or a decision.
  var WALK = { speed: 1.7, stay: 1.6 };
  // to is where the walk ends, stopping r short of it: the brain, or a spot in front of the coffee corner.
  function walkPath(seat, to) {
    var toBrain = !to;
    to = to || { x: BRAIN.x, z: BRAIN.z, r: 1.85 };
    var hw = seat.hw || 1, cz = DESK.chairZ + seat.dz, side = seat.x <= to.x ? 1 : -1;
    var sx = seat.x + side * (hw + 0.4), fz = DESK.z1 + seat.dz + 0.45;
    var pts = [[seat.x, cz], [sx, cz], [sx, fz]];
    // From a room you added, the way to the brain goes through the doorways, which all line up.
    var pr = seat.room && toBrain ? planRoom(seat.room) : null;
    if (pr && pr.free) {
      // In a floor you shaped, the way is looked for: around the furniture to the nearest side of the brain.
      var end = null, far = 1e9;
      for (var k = 0; k < 12; k++) {
        var q = [to.x + Math.cos(k * TAU / 12) * to.r, to.z + Math.sin(k * TAU / 12) * to.r], e = Math.abs(q[0] - sx) + Math.abs(q[1] - fz);
        if (e < far) { far = e; end = q; }
      }
      pts = pts.concat(route([sx, fz], end, null, layoutMemo.seats || {}).slice(1));
      return { pts: pts, len: lengthOf(pts) };
    }
    if (pr && across(pr.side)) {
      // From the front or the back, along the lane of doorways in line with the brain.
      var ez = pr.side === "back" ? M.z0 + 0.8 : M.z1 - 0.8;
      pts.push([DOOR_X, fz], [DOOR_X, ez]);
      sx = DOOR_X; fz = ez;
    } else if (pr) {
      var dz0 = doorZ() + 0.8, ex = pr.side === "left" ? M.x0 + 0.8 : M.x1 - 0.8;
      pts.push([sx, dz0], [ex, dz0]);
      sx = ex; fz = dz0;
    }
    var dx = sx - to.x, dz = fz - to.z, d = Math.sqrt(dx * dx + dz * dz) || 1, r = to.r || 0;
    if (d > r) pts.push([to.x + dx / d * r, to.z + dz / d * r]);
    var len = 0;
    for (var i = 1; i < pts.length; i++) len += Math.sqrt(Math.pow(pts[i][0] - pts[i - 1][0], 2) + Math.pow(pts[i][1] - pts[i - 1][1], 2));
    return { pts: pts, len: len };
  }
  function stayOf(w) { return w.stay != null ? w.stay : WALK.stay; }
  function walkTime(w) { return w.legs ? w.total : legTime(w.path.len, WALK.speed) * 2 + stayOf(w); }
  // ---------- moving smoothly ----------
  // Everyone speeds up as they set off and slows down before they stop, over RAMP seconds, and turns
  // through a short curve at each corner instead of on the spot.
  var RAMP = 0.45, CORNER = 0.4;
  // How long a leg of len takes at a top speed of v, with the speeding up and the slowing down.
  function legTime(len, v) { return len <= 0 ? 0 : len >= v * RAMP ? len / v + RAMP : 2 * Math.sqrt(len * RAMP / v); }
  // How far along a leg someone is el seconds after setting off, and how fast they go there (0 to 1 of the top speed).
  function legGo(len, v, el) {
    var T = legTime(len, v), acc = v / RAMP, r;
    if (!T) return [Math.max(0, len), 0];
    el = clamp(el, 0, T);
    if (len >= v * RAMP) {
      if (el < RAMP) return [0.5 * acc * el * el, el / RAMP];
      if (el < T - RAMP) return [v * RAMP / 2 + v * (el - RAMP), 1];
      r = T - el; return [len - 0.5 * acc * r * r, r / RAMP];
    }
    if (el < T / 2) return [0.5 * acc * el * el, el / RAMP];
    r = T - el; return [len - 0.5 * acc * r * r, r / RAMP];
  }
  // A path with its corners rounded off: each corner becomes a short curve that takes at most half of either side.
  function rounded(pts) {
    if (!pts || pts.length < 3) return (pts || []).slice();
    var out = [pts[0]];
    for (var i = 1; i < pts.length - 1; i++) {
      var a = pts[i - 1], p = pts[i], b = pts[i + 1];
      var la = Math.sqrt(Math.pow(p[0] - a[0], 2) + Math.pow(p[1] - a[1], 2)), lb = Math.sqrt(Math.pow(b[0] - p[0], 2) + Math.pow(b[1] - p[1], 2));
      var r = Math.min(CORNER, la / 2, lb / 2);
      var ux = (a[0] - p[0]) / (la || 1), uz = (a[1] - p[1]) / (la || 1), vx = (b[0] - p[0]) / (lb || 1), vz = (b[1] - p[1]) / (lb || 1);
      // Straight on, or a corner too small to curve: it stays as it is.
      if (r < 0.05 || ux * vx + uz * vz < -0.985) { out.push(p); continue; }
      var e = [p[0] + ux * r, p[1] + uz * r], f = [p[0] + vx * r, p[1] + vz * r];
      for (var s = 0; s <= 4; s++) { var k = s / 4, m = 1 - k; out.push([m * m * e[0] + 2 * m * k * p[0] + k * k * f[0], m * m * e[1] + 2 * m * k * p[1] + k * k * f[1]]); }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
  function smooth(path) { var pts = rounded(path.pts); return { pts: pts, len: lengthOf(pts) }; }
  // The spot d along a path, and which way someone there is going: [x, z, dx, dz].
  function along(pts, d) {
    var dir = [0, 1];
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], seg = Math.sqrt(Math.pow(b[0] - a[0], 2) + Math.pow(b[1] - a[1], 2));
      if (seg > 1e-6) dir = [b[0] - a[0], b[1] - a[1]];
      if (d <= seg || i === pts.length - 1) { var k = seg > 1e-6 ? clamp(d / seg, 0, 1) : 1; return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), dir[0], dir[1]]; }
      d -= seg;
    }
    return [pts[0][0], pts[0][1], dir[0], dir[1]];
  }
  // How someone on their feet stands: where, how fast they go (0 to 1), which way they face, how far
  // their stride has come (so feet don't slide as they slow down), and what they say there.
  var STRIDE = 5.3;
  function pose(x, z, go, dx, dz, walked, say) { return { x: x, z: z, go: go, dir: [dx, dz], phase: walked * STRIDE, say: say || null }; }
  // ---------- walking over to someone, to hand work on ----------
  // A way over the floor between two spots, around desks, furniture and the brain and through the doorways.
  // Every square has a price, so there is always a way: squeezing past a desk is dear, a wall far dearer.
  var STEP = 0.25;
  function route(from, to, home, seats) {
    var nx = Math.ceil((R.x1 - R.x0) / STEP), nz = Math.ceil((R.z1 - R.z0) / STEP), price = new Float64Array(nx * nz).fill(1), i, j;
    function col(x) { return clamp(Math.floor((x - R.x0) / STEP), 0, nx - 1); }
    function row(z) { return clamp(Math.floor((z - R.z0) / STEP), 0, nz - 1); }
    // Only the squares under the box are looked at, so a big office with many desks still plans a way at once.
    function mark(x0, z0, x1, z1, p) {
      var a0 = Math.max(0, Math.floor((x0 - R.x0) / STEP - 0.5)), a1 = Math.min(nx - 1, Math.ceil((x1 - R.x0) / STEP - 0.5));
      var b0 = Math.max(0, Math.floor((z0 - R.z0) / STEP - 0.5)), b1 = Math.min(nz - 1, Math.ceil((z1 - R.z0) / STEP - 0.5));
      for (var b = b0; b <= b1; b++) for (var a = a0; a <= a1; a++) {
        var x = R.x0 + (a + 0.5) * STEP, z = R.z0 + (b + 0.5) * STEP;
        if (x > x0 && x < x1 && z > z0 && z < z1) price[b * nx + a] = Math.max(price[b * nx + a], p);
      }
    }
    var WALL = 500, PIECE = 25, DESKS = 12, g = 0.15;
    mark(R.x0, R.z0, R.x0 + 0.4, R.z1, WALL); mark(R.x1 - 0.4, R.z0, R.x1, R.z1, WALL);
    mark(R.x0, R.z0, R.x1, R.z0 + 0.4, WALL); mark(R.x0, R.z1 - 0.4, R.x1, R.z1, WALL);
    if (PLAN.walls) PLAN.walls.forEach(function (w) {
      (w.door ? [[w.u0 - 0.3, w.door[0] + 0.15], [w.door[1] - 0.15, w.u1 + 0.3]] : [[w.u0 - 0.3, w.u1 + 0.3]]).forEach(function (s) {
        if (w.vert) mark(w.v - 0.3, s[0], w.v + 0.3, s[1], WALL); else mark(s[0], w.v - 0.3, s[1], w.v + 0.3, WALL);
      });
    });
    else PLAN.rooms.forEach(function (pr) {
      if (across(pr.side)) {
        var z = pr.side === "back" ? pr.z1 : pr.z0;
        mark(R.x0, z - 0.3, DOOR_X - DOOR_W / 2 + 0.15, z + 0.3, WALL); mark(DOOR_X + DOOR_W / 2 - 0.15, z - 0.3, R.x1, z + 0.3, WALL);
      } else {
        var x = pr.side === "left" ? pr.x1 : pr.x0, d = doorZ();
        mark(x - 0.3, M.z0, x + 0.3, d + 0.15, WALL); mark(x - 0.3, d + DOOR_W - 0.15, x + 0.3, M.z1, WALL);
      }
    });
    statics().shadows.forEach(function (s) { mark(s[0] - s[2] * 0.85 - g, s[1] - s[3] * 0.85 - g, s[0] + s[2] * 0.85 + g, s[1] + s[3] * 0.85 + g, PIECE); });
    mark(BRAIN.x - 1.1, BRAIN.z - 1.1, BRAIN.x + 1.1, BRAIN.z + 1.1, WALL);
    Object.keys(seats).forEach(function (id) {
      var s = seats[id];
      mark(s.x - s.hw - 0.05, DESK.z0 + s.dz - g, s.x + s.hw + 0.05, DESK.z1 + s.dz + g, DESKS);
      if (id !== home) mark(s.x - 0.35, DESK.chairZ - 0.4 + s.dz, s.x + 0.35, DESK.z0 + s.dz, DESKS);
    });
    // The cheapest way, square by square (Dijkstra with a small heap).
    var a0 = row(from[1]) * nx + col(from[0]), b0 = row(to[1]) * nx + col(to[0]), cost = new Float64Array(nx * nz).fill(Infinity), prev = new Int32Array(nx * nz).fill(-1), heap = [[0, a0]];
    cost[a0] = 0;
    function push(e) { var k = heap.length; heap.push(e); while (k) { var up = (k - 1) >> 1; if (heap[up][0] <= e[0]) break; heap[k] = heap[up]; k = up; } heap[k] = e; }
    function pop() {
      var top = heap[0], e = heap.pop(), k = 0;
      if (!heap.length) return top;
      for (;;) { var c = 2 * k + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= e[0]) break; heap[k] = heap[c]; k = c; }
      heap[k] = e; return top;
    }
    while (heap.length) {
      var top = pop(), u = top[1];
      if (u === b0) break;
      if (top[0] > cost[u]) continue;
      var ux = u % nx, uz = (u - ux) / nx;
      for (j = -1; j <= 1; j++) for (i = -1; i <= 1; i++) {
        var vx = ux + i, vz = uz + j, v = vz * nx + vx;
        if ((!i && !j) || vx < 0 || vz < 0 || vx >= nx || vz >= nz) continue;
        var c2 = cost[u] + (price[u] + price[v]) / 2 * (i && j ? 1.4142 : 1);
        if (c2 < cost[v]) { cost[v] = c2; prev[v] = u; push([c2, v]); }
      }
    }
    var cells = [];
    for (var q = b0; q >= 0 && q !== a0; q = prev[q]) if (q !== b0) cells.unshift([R.x0 + (q % nx + 0.5) * STEP, R.z0 + (Math.floor(q / nx) + 0.5) * STEP]);
    var all = [from].concat(cells, [to]), pts = [from], k0 = 0;
    // Cut the corners the squares leave, where the straight line is clear.
    function clear(p, r) {
      var n = Math.ceil(Math.sqrt(Math.pow(r[0] - p[0], 2) + Math.pow(r[1] - p[1], 2)) / 0.1);
      for (var m = 0; m <= n; m++) if (price[row(lerp(p[1], r[1], m / (n || 1))) * nx + col(lerp(p[0], r[0], m / (n || 1)))] > 1) return false;
      return true;
    }
    while (k0 < all.length - 1) {
      var far = k0 + 1;
      for (var k1 = all.length - 1; k1 > far; k1--) if (clear(all[k0], all[k1])) { far = k1; break; }
      pts.push(all[far]); k0 = far;
    }
    return pts;
  }
  function lengthOf(pts) { var len = 0; for (var i = 1; i < pts.length; i++) len += Math.sqrt(Math.pow(pts[i][0] - pts[i - 1][0], 2) + Math.pow(pts[i][1] - pts[i - 1][1], 2)); return len; }
  // Where to stand to talk to someone: in front of the desk, or beside it when the front is at a wall.
  function talkSpot(seat) {
    var z = DESK.z1 + seat.dz + 0.5;
    if (z < (seat.room ? planRoom(seat.room).z1 : M.z1) - 0.5) return [seat.x, z];
    return [seat.x + (seat.x > M.x0 + 2 ? -1 : 1) * (seat.hw + 0.4), -2.55 + seat.dz];
  }
  var VISIT = { speed: 2.3, stay: 2.4, wait: 25 };
  // Plans a visit from where everyone sits now: out to each stop and home again. False when nobody there can be visited.
  function planVisit(w, seats, t) {
    var me = seats[w.seat];
    if (!me || me.away) return false;
    var stops = w.stops.filter(function (s) { return w.board || (seats[s.seat] && !seats[s.seat].away); });
    if (!stops.length) return false;
    var home = [me.x, DESK.chairZ + me.dz], at = home, clock = 0;
    w.a = me.a; w.t0 = t; w.legs = [];
    function leg(to, stop) {
      var pts = rounded(route(at, to, w.seat, seats)), len = lengthOf(pts), T = legTime(len, VISIT.speed);
      w.legs.push({ pts: pts, len: len, start: clock, reach: clock + T, stop: stop, speed: VISIT.speed });
      clock += T + (stop ? VISIT.stay : 0); at = to;
    }
    stops.forEach(function (s) { leg(w.board ? [1.4, R.z0 + 0.65] : talkSpot(seats[s.seat]), s); });
    leg(home, null);
    w.total = clock;
    return true;
  }
  // Where someone on a walk of legs is (a hand-off visit, or a walk to the break room and back), as a pose.
  // Before the first leg starts they stand where they set off from; at a stop they face the desk they talk to.
  function legsAt(w, t) {
    var el = clamp(t - w.t0, 0, w.total), L = w.legs[0], done = 0, i;
    for (i = 0; i < w.legs.length; i++) if (el >= w.legs[i].start) { L = w.legs[i]; done = 0; for (var j = 0; j < i; j++) done += w.legs[j].len; }
    var v = L.speed || VISIT.speed;
    if (el < L.start) { var s0 = along(L.pts, 0); return pose(s0[0], s0[1], 0, s0[2], s0[3], 0, null); }
    if (el >= L.reach) {
      var e = along(L.pts, L.len);
      return L.stop ? pose(e[0], e[1], 0, 0, -1, done + L.len, L.stop.say) : pose(e[0], e[1], 0, e[2], e[3], done + L.len, null);
    }
    var g = legGo(L.len, v, el - L.start), p = along(L.pts, g[0]);
    return pose(p[0], p[1], g[1], p[2], p[3], done + g[0], null);
  }
  function visitAt(w, t) { return legsAt(w, t); }
  // Starts the visits that are new since the last look. What happened before you looked isn't played again,
  // unless it only just did (fresh). When many steps arrive at once, as when you drag the replay, only the last one's do.
  function syncVisits(an, model, t, motion) {
    var list = model.visits || [], now = {}, fresh = [], first = !an.seen;
    list.forEach(function (v) { v.stops.forEach(function (s) { now[s.key] = true; }); });
    if (first) an.seen = {};
    else if (Object.keys(an.seen).some(function (k) { return !now[k]; })) {
      // A replay went back.
      Object.keys(an.seen).forEach(function (k) { if (!now[k]) delete an.seen[k]; });
      an.walks = an.walks.filter(function (w) { return !w.visit; }); an.queue = []; an.carry = null;
    }
    list.forEach(function (v) {
      var stops = v.stops.filter(function (s) { return !an.seen[s.key]; });
      stops.forEach(function (s) { an.seen[s.key] = true; });
      if (stops.length && (!first || v.fresh)) fresh.push({ visit: true, sent: true, seat: v.seat, board: !!v.board, step: v.step, stops: stops, t0: null, asked: t });
    });
    if (motion === false) { an.queue = []; return; }
    var last = Math.max.apply(null, fresh.map(function (w) { return w.step; }));
    an.queue = an.queue.concat(fresh.filter(function (w) { return w.step === last; }));
    if (!an.queue.length) return;
    var seats = layout(model.agents);
    // One walk at a time each: someone on the way to the brain goes on from there, a coffee can wait.
    an.queue = an.queue.filter(function (w) {
      if (t - w.asked > VISIT.wait) return false;
      if (an.walks.some(function (o) { return o.seat === w.seat && !o.brk; })) return true;
      an.walks = an.walks.filter(function (o) { return o.seat !== w.seat; });
      if (planVisit(w, seats, t)) an.walks.push(w);
      return false;
    });
  }
  // Where a walker is at time t, as a pose: out along its path, a stay at the end, and back the same way.
  function walkAt(w, t) {
    if (w.legs) return legsAt(w, t);
    var len = w.path.len, pts = w.path.pts, go = legTime(len, WALK.speed), el = t - w.t0, stay = stayOf(w), g, p;
    if (el < go) { g = legGo(len, WALK.speed, el); p = along(pts, g[0]); return pose(p[0], p[1], g[1], p[2], p[3], g[0], null); }
    if (el < go + stay) { p = along(pts, len); return pose(p[0], p[1], 0, p[2], p[3], len, null); }
    g = legGo(len, WALK.speed, el - go - stay); p = along(pts, len - g[0]);
    return pose(p[0], p[1], g[1], -p[2], -p[3], len + g[0], null);
  }
  // ---------- walking to the break room at a usage limit, and back when it resets ----------
  // An agent that runs out of usage gets up and walks from its desk, through the doorways, to its place in
  // the break room; when the limit resets it walks back and sits down again. A whole team at its limit
  // leaves one after another. What happened before you looked is shown as it is now, with nobody walking.
  var REST = { speed: 1.5, back: 2.0, gap: 0.4, most: 10 };
  function syncRest(an, model, t, motion) {
    var seats = layout(model.agents || {}), was = an.rest, now = {}, n = 0;
    Object.keys(seats).forEach(function (id) { var b = seats[id].away; now[id] = b ? [b.x, b.z] : null; });
    an.rest = now;
    if (!was || motion === false) return;
    function same(p, q) { return !p ? !q : !!q && Math.abs(p[0] - q[0]) < 0.01 && Math.abs(p[1] - q[1]) < 0.01; }
    Object.keys(now).forEach(function (id) {
      if (!was.hasOwnProperty(id) || same(was[id], now[id])) return;
      var seat = seats[id], home = [seat.x, DESK.chairZ + seat.dz], to = now[id] || home, from = was[id] || home;
      // Someone already on their feet sets off from where they are.
      var cur = an.walks.filter(function (w) { return w.seat === id; })[0];
      if (cur) { var p = walkAt(cur, t); from = [p.x, p.z]; if (an.carry === cur) an.carry = null; }
      an.walks = an.walks.filter(function (w) { return w.seat !== id; });
      an.queue = an.queue.filter(function (w) { return w.seat !== id; });
      var v = now[id] ? REST.speed : REST.back, pts = rounded(route(from, to, id, seats)), len = lengthOf(pts);
      var wait = Math.min(n++, REST.most) * REST.gap, T = legTime(len, v);
      an.walks.push({ seat: id, a: seat.a, rest: now[id] ? "to" : "back", t0: t, sent: true, total: wait + T,
        legs: [{ pts: pts, len: len, start: wait, reach: wait + T, stop: null, speed: v }] });
    });
  }
  function syncAnim(an, model, t, motion) {
    var trips = model.trips || 0;
    // Another run: start from where it stands, with no walks or hand-offs left over from the last one.
    if (model.run !== an.run) { an.run = model.run; an.trips = null; an.beats = null; an.walks = []; an.parts = []; an.holder = model.holder; an.from = null; an.seen = null; an.queue = []; an.carry = null; an.rest = null; }
    an.walks = an.walks.filter(function (w) { return t - w.t0 < walkTime(w) && t >= w.t0; });
    syncRest(an, model, t, motion);
    syncVisits(an, model, t, motion);
    if (an.trips == null) an.trips = trips;
    else if (trips > an.trips) {
      an.trips = trips;
      var seat = model.tripBy && layout(model.agents)[model.tripBy];
      if (seat && motion !== false && !an.walks.some(function (w) { return w.seat === model.tripBy; })) {
        an.walks.push({ seat: model.tripBy, a: seat.a, t0: t, path: smooth(walkPath(seat)), sent: false });
      } else if (seat) {
        an.parts.push({ a: seat.a, seat: model.tripBy, pos: seat, t0: t });
        an.pulse = t + 1.2;
      }
    } else if (trips < an.trips) { an.trips = trips; an.walks = []; }
    an.walks.forEach(function (w) {
      if (!w.sent && t - w.t0 >= legTime(w.path.len, WALK.speed)) { w.sent = true; an.pulse = t + 0.15; }
    });
    an.walks = an.walks.filter(function (w) { return t - w.t0 < walkTime(w) && t >= w.t0; });
    takeBreaks(an, model, t, motion);
    if (model.holder !== an.holder) {
      if (an.holder && model.holder) {
        an.from = an.holder; an.to = model.holder; an.t0 = t;
        // Whoever walks over with the work carries the baton there.
        an.carry = an.walks.concat(an.queue).filter(function (w) { return w.visit && !w.board && w.seat === an.from && w.stops.some(function (s) { return s.seat === an.to; }); })[0] || null;
      }
      an.holder = model.holder;
    }
    var beats = model.beats || 0;
    if (an.beats == null) an.beats = beats;
    else if (beats > an.beats) {
      an.beats = beats;
      var by = model.lastBy && layout(model.agents)[model.lastBy];
      if (by) an.parts.push({ a: by.a, seat: model.lastBy, pos: by, t0: t });
      an.pulse = t + 1.2;
    } else if (beats < an.beats) an.beats = beats;
    an.parts = an.parts.filter(function (p) { return t - p.t0 < 1.4; });
  }
  // Now and then an agent with nothing to do gets up for a coffee, a snack or the restroom, if the
  // office has one. Only agents that are waiting go, never the one with the baton or one that needs
  // you, and one who gets work is back at the desk at once.
  var BREAK = { first: 4, every: 9, stay: 4.5, most: 2 };
  function takeBreaks(an, model, t, motion) {
    var agents = model.agents || {};
    function idle(id) { var st = agents[id]; return !!st && st.state === "waiting" && !st.unused && model.holder !== id && !(model.waiting && model.waiting.seat === id); }
    an.walks = an.walks.filter(function (w) { return !w.brk || idle(w.seat); });
    if (motion === false) return;
    if (an.nextBreak == null) an.nextBreak = t + BREAK.first;
    if (t < an.nextBreak) return;
    an.nextBreak = t + BREAK.every;
    var spots = placedItems().filter(function (it) { return KINDS[it.k].visit; });
    if (!spots.length || an.walks.filter(function (w) { return w.brk; }).length >= BREAK.most) return;
    var seats = layout(agents), free = Object.keys(seats).filter(function (id) { return idle(id) && !an.walks.concat(an.queue).some(function (w) { return w.seat === id; }); });
    if (!free.length) return;
    an.breaks++;
    var id = free[(an.breaks * 7) % free.length];
    // Only to a corner in the agent's own room, so nobody walks through a divider.
    spots = spots.filter(function (it) { var pr = roomAt(it.x, it.z); return (pr ? pr.id : null) === (seats[id].room || null); });
    if (!spots.length) return;
    var it = spots[(an.breaks * 3) % spots.length], v = KINDS[it.k].visit, p = at(it, v[0], v[1]);
    an.walks.push({ seat: id, a: seats[id].a, t0: t, path: smooth(walkPath(seats[id], { x: p[0], z: p[1], r: 0 })), sent: true, brk: true, stay: BREAK.stay, to: it.k });
  }
  function batonPos(an, t, motion) {
    if (!an.holder || !(layoutMemo.seats ? layoutMemo.seats[an.holder] : MAIN[an.holder])) return null;
    var p1 = deskSpot(an.holder), w = an.carry, bob = motion ? Math.sin(t * 2.2) * 0.04 : 0;
    if (w && an.queue.indexOf(w) >= 0 && layoutMemo.seats && layoutMemo.seats[an.from]) { var ps = deskSpot(an.from); return [ps[0], ps[1] + bob, ps[2]]; }
    if (w && an.walks.indexOf(w) >= 0) {
      var leg = w.legs.filter(function (l) { return l.stop && l.stop.seat === an.to; })[0], since = leg ? t - w.t0 - leg.reach : 9;
      if (since < 0) { var v = visitAt(w, t); return [v.x + 0.36, 1.05 + bob, v.z + 0.1]; }
      if (since < 0.8) { var sp = leg.pts[leg.pts.length - 1], g = since / 0.8; g = g * g * (3 - 2 * g); return [lerp(sp[0] + 0.36, p1[0], g), lerp(1.05, p1[1], g) + Math.sin(Math.PI * g) * 0.4, lerp(sp[1] + 0.1, p1[2], g)]; }
    } else if (!w && an.to && an.from && (!layoutMemo.seats || layoutMemo.seats[an.from]) && t - an.t0 < 1.4 && t >= an.t0) {
      var k = (t - an.t0) / 1.4; k = k * k * (3 - 2 * k);
      var p0 = deskSpot(an.from);
      return [lerp(p0[0], p1[0], k), lerp(p0[1], p1[1], k) + Math.sin(Math.PI * k) * 1.7, lerp(p0[2], p1[2], k) + Math.sin(Math.PI * k) * 0.8];
    }
    return [p1[0], p1[1] + bob, p1[2]];
  }

  // Someone on their feet. go is how fast they walk now (0 to 1), dir which way they face ([dx, dz], or
  // +1 and -1 for the front and the back), phase how far their stride has come. Legs and arms swing
  // along the way they go, and less as they slow down, so they settle as they stop.
  function walker(out, a, x, z, t, go, dir, phase) {
    var c = AG[a], g = go === true ? 1 : clamp(+go || 0, 0, 1), d = typeof dir === "number" ? [0, dir] : dir || [0, 1];
    var alongX = Math.abs(d[0]) > Math.abs(d[1]), s = (alongX ? d[0] : d[1]) < 0 ? -1 : 1, ph = phase == null ? t * 9 : phase;
    var amp = Math.min(1, g * 1.6), sw = Math.sin(ph) * 0.12 * amp, bob = Math.abs(Math.sin(ph)) * 0.03 * amp;
    // A box given along the way it faces (f) and across it (w).
    function B(f0, y0, w0, f1, y1, w1, col, o) {
      var a0 = Math.min(f0 * s, f1 * s), a1 = Math.max(f0 * s, f1 * s);
      if (alongX) box(out, x + a0, y0, z + w0, x + a1, y1, z + w1, col, o);
      else box(out, x + w0, y0, z + a0, x + w1, y1, z + a1, col, o);
    }
    B(-0.07 + sw, 0, -0.19, 0.08 + sw, 0.72, -0.04, c.pants);
    B(-0.07 - sw, 0, 0.04, 0.08 - sw, 0.72, 0.19, c.pants);
    B(-0.13, 0.72 + bob, -0.25, 0.13, 1.28 + bob, 0.25, c.shirt);
    B(-0.06 - sw, 0.8 + bob, -0.36, 0.06 - sw, 1.24 + bob, -0.25, c.shirt);
    B(-0.06 + sw, 0.8 + bob, 0.25, 0.06 + sw, 1.24 + bob, 0.36, c.shirt);
    var hy = 1.3 + bob;
    B(-0.19, hy, -0.2, 0.19, hy + 0.36, 0.2, c.skin);
    B(-0.21, hy + 0.34, -0.22, 0.21, hy + 0.47, 0.22, c.hair, { bias: 0.04 });
    B(0.195, hy + 0.17, -0.11, 0.21, hy + 0.24, -0.05, "#1b1d26");
    B(0.195, hy + 0.17, 0.05, 0.21, hy + 0.24, 0.11, "#1b1d26");
  }
  // A desk that waits on you: an amber ring on the floor and a marker over the chair.
  function beacon(list, ctx, cam, seat, t, motion) {
    var k = motion ? 0.5 + 0.5 * Math.sin(t * 3.4) : 0.8, cz = DESK.chairZ + seat.dz, hw = seat.hw || 1;
    ellipse(ctx, cam, seat.x, 0.008, -2.75 + seat.dz, 1.35 * hw + 0.15 * k, 1.15 + 0.1 * k, "rgba(255,190,60," + (0.18 + 0.2 * k).toFixed(3) + ")");
    var y = 2.05 + (motion ? Math.sin(t * 2.4) * 0.08 : 0);
    blob(list, seat.x, y, cz, 0.14, 0.2, 0.14, "#ffb52e", 7, motion ? t * 1.8 : 0.3);
    sprite(list, [seat.x, y, cz], function (c2, cam2) { halo(c2, cam2, [seat.x, y, cz], 0.75, "255,185,60", 0.35 + 0.3 * k); }, -0.2);
  }
  // Which desk is under a point on the screen, if any: the main desks and every extra desk.
  function pickSeat(cam, model, sx, sy) {
    var seats = layout((model && model.agents) || {}), best = null, bd = Math.max(36, cam.s * 0.85);
    Object.keys(seats).forEach(function (id) {
      var st = seats[id], cz = DESK.chairZ + st.dz;
      [[st.x, 1.25, cz], [st.x, DESK.top, -2.55 + st.dz], [st.x, 0.6, cz]].forEach(function (p) {
        var q = proj(cam, p), d = Math.sqrt(Math.pow(q[0] - sx, 2) + Math.pow(q[1] - sy, 2));
        if (d < bd) { bd = d; best = id; }
      });
    });
    return best;
  }

  // ---------- painting ----------
  function poly(ctx, pts, fill, stroke, lw) {
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
    ctx.strokeStyle = stroke || fill; ctx.lineWidth = lw || 0.8; ctx.stroke();
  }
  function paint(ctx, cam, faces, sorted) {
    var vis = [], i, j;
    for (i = 0; i < faces.length; i++) {
      var f = faces[i];
      if (f.fn) { vis.push({ fn: f.fn, d: proj(cam, f.at)[2] + f.b }); continue; }
      if (f.n && facing(cam, f.n) <= 0.0001) continue;
      var sp = [], d = 0;
      for (j = 0; j < f.p.length; j++) { var q = proj(cam, f.p[j]); sp.push(q); d += q[2]; }
      vis.push({ sp: sp, f: f.f, d: d / f.p.length + (f.b || 0) });
    }
    if (sorted !== false) vis.sort(function (a, b) { return a.d - b.d; });
    for (i = 0; i < vis.length; i++) { if (vis[i].fn) vis[i].fn(ctx, cam); else poly(ctx, vis[i].sp, vis[i].f); }
  }
  function halo(ctx, cam, at, r, rgbs, alpha) {
    var c = proj(cam, at), rr = r * cam.s;
    var g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], rr);
    g.addColorStop(0, "rgba(" + rgbs + "," + alpha + ")");
    g.addColorStop(1, "rgba(" + rgbs + ",0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c[0], c[1], rr, 0, TAU); ctx.fill();
  }
  function ellipse(ctx, cam, x, y, z, rx, rz, fill) {
    var pts = [];
    for (var i = 0; i < 24; i++) { var a = i * TAU / 24; pts.push(proj(cam, [x + Math.cos(a) * rx, y, z + Math.sin(a) * rz])); }
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  }
  function drawOrb(ctx, cam, t, motion, pulse) {
    var cy = BRAIN.orbY + (motion ? Math.sin(t * 1.3) * 0.05 : 0), C = [BRAIN.x, cy, BRAIN.z];
    var c = proj(cam, C), r = 0.5 * cam.s * (1 + 0.14 * pulse), tt = motion ? t : 0;
    halo(ctx, cam, C, 1.7 + 0.5 * pulse, "120,235,255", 0.35 + 0.25 * pulse);
    var rings = [[0.82, 0.3, 0.2, 0.25], [0.95, -0.5, 1.1, -0.18], [0.72, 1.2, 0.5, 0.33]];
    var segs = rings.map(function (rg, ri) {
      var ax = norm([Math.cos(rg[1]), rg[2], Math.sin(rg[1])]);
      var u = norm(cross(ax, [0, 1, 0.01])), v = cross(ax, u), list = [];
      for (var i = 0; i <= 48; i++) {
        var a = i * TAU / 48;
        var p = [C[0] + (u[0] * Math.cos(a) + v[0] * Math.sin(a)) * rg[0], C[1] + (u[1] * Math.cos(a) + v[1] * Math.sin(a)) * rg[0], C[2] + (u[2] * Math.cos(a) + v[2] * Math.sin(a)) * rg[0]];
        list.push(proj(cam, p));
      }
      var sa = tt * rg[3] * 3 + ri * 2, sat = [C[0] + (u[0] * Math.cos(sa) + v[0] * Math.sin(sa)) * rg[0], C[1] + (u[1] * Math.cos(sa) + v[1] * Math.sin(sa)) * rg[0], C[2] + (u[2] * Math.cos(sa) + v[2] * Math.sin(sa)) * rg[0]];
      return { pts: list, sat: proj(cam, sat), col: ["#ffb26b", "#9ff7ff", "#7dffa8"][ri] };
    });
    function strokeRings(front) {
      ctx.lineWidth = 1.4; ctx.strokeStyle = "rgba(170,245,255,0.75)";
      segs.forEach(function (s) {
        for (var i = 0; i < s.pts.length - 1; i++) {
          var a = s.pts[i], b = s.pts[i + 1];
          if (((a[2] + b[2]) / 2 > c[2]) !== front) continue;
          ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        }
        if ((s.sat[2] > c[2]) === front) { ctx.fillStyle = s.col; ctx.beginPath(); ctx.arc(s.sat[0], s.sat[1], Math.max(2, cam.s * 0.05), 0, TAU); ctx.fill(); }
      });
    }
    strokeRings(false);
    var g = ctx.createRadialGradient(c[0] - r * 0.35, c[1] - r * 0.4, r * 0.05, c[0], c[1], r);
    g.addColorStop(0, "#f4ffff"); g.addColorStop(0.35, "#93f1ff"); g.addColorStop(1, "#1fb0e0");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c[0], c[1], r, 0, TAU); ctx.fill();
    // a faceted cage around the orb
    var ca = Math.cos(tt * 0.35), sa = Math.sin(tt * 0.35), vr = 0.6 * (1 + 0.14 * pulse);
    var vs = ICO.v.map(function (p) { return proj(cam, [C[0] + (p[0] * ca - p[2] * sa) * vr, C[1] + p[1] * vr, C[2] + (p[0] * sa + p[2] * ca) * vr]); });
    ctx.strokeStyle = "rgba(215,252,255,0.55)"; ctx.lineWidth = 1;
    ctx.beginPath();
    ICO.f.forEach(function (f) { ctx.moveTo(vs[f[0]][0], vs[f[0]][1]); ctx.lineTo(vs[f[1]][0], vs[f[1]][1]); ctx.lineTo(vs[f[2]][0], vs[f[2]][1]); ctx.closePath(); });
    ctx.stroke();
    strokeRings(true);
  }
  function stickies(out, phases) {
    var N = WALLS.n, list = (phases || []).slice(0, 8);
    list.forEach(function (p, i) {
      var col = i % 4, row = Math.floor(i / 4), u = 0.42 + col * 0.36, v = 2.0 - row * 0.4;
      wq(out, N, u, v, u + 0.27, v + 0.27, 0.045, STICKY[p.state] || STICKY.next);
      if (p.state === "now") wq(out, N, u + 0.05, v + 0.17, u + 0.22, v + 0.2, 0.05, "#c99a10");
      if (p.state === "past") { wline(out, N, u + 0.06, v + 0.13, u + 0.12, v + 0.07, 0.03, 0.05, "#2e7d4f"); wline(out, N, u + 0.12, v + 0.07, u + 0.22, v + 0.2, 0.03, 0.05, "#2e7d4f"); }
    });
  }
  function clockHands(out) {
    var N = WALLS.n, d = new Date(), m = d.getMinutes() + d.getSeconds() / 60, hr = (d.getHours() % 12) + m / 60;
    var am = m / 60 * TAU, ah = hr / 12 * TAU, cu = -0.45, cv = 2.35;
    wline(out, N, cu, cv, cu + Math.sin(ah) * 0.13, cv + Math.cos(ah) * 0.13, 0.035, 0.045, "#1b1d26");
    wline(out, N, cu, cv, cu + Math.sin(am) * 0.21, cv + Math.cos(am) * 0.21, 0.025, 0.05, "#1b1d26");
    wcirc(out, N, cu, cv, 0.025, 0.055, "#ff8a3d", 10);
  }

  function outline(ctx, cam, b, y) { return [[b.x0, b.z0], [b.x1, b.z0], [b.x1, b.z1], [b.x0, b.z1]].map(function (q) { return proj(cam, [q[0], y, q[1]]); }); }
  // The places you can grab on a picked room: its edges and corners. The main office's back left corner stays put.
  function handles(b, main) {
    var mx = (b.x0 + b.x1) / 2, mz = (b.z0 + b.z1) / 2, all = [["e", b.x1, mz], ["s", mx, b.z1], ["es", b.x1, b.z1]];
    return main ? all : all.concat([["w", b.x0, mz], ["n", mx, b.z0], ["ws", b.x0, b.z1], ["en", b.x1, b.z0], ["wn", b.x0, b.z0]]);
  }
  function metres(v) { return String(Math.round(v * 10) / 10); }
  function plate(ctx, cam, b, y, lines) {
    var p = proj(cam, [(b.x0 + b.x1) / 2, 0, y]), wide = 0;
    ctx.font = "600 13px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    lines.forEach(function (l) { wide = Math.max(wide, ctx.measureText(l).width); });
    var h = lines.length * 18 + 8, x = p[0] - wide / 2 - 10, y0 = p[1] - h / 2;
    ctx.fillStyle = "rgba(13,22,28,.94)"; ctx.fillRect(x, y0, wide + 20, h);
    ctx.fillStyle = "#ffffff"; lines.forEach(function (l, i) { ctx.fillText(l, p[0], y0 + 13 + i * 18); });
  }
  function desksWord(n) { return n + (n === 1 ? " desk" : " desks"); }
  // Over the office while you shape it: the room you picked with its edges to grab, or the room you are drawing.
  function drawShape(ctx, cam, ui) {
    var g = ui.grid;
    if (g) {
      ctx.strokeStyle = "rgba(140,160,175,.28)"; ctx.lineWidth = 1; ctx.beginPath();
      function line(a, b) { var p = proj(cam, a), q = proj(cam, b); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); }
      for (var x = Math.ceil(g.x0); x <= g.x1; x++) { if (x <= R.x0 || x >= R.x1) line([x, 0, g.z0], [x, 0, g.z1]); else { line([x, 0, g.z0], [x, 0, R.z0]); line([x, 0, R.z1], [x, 0, g.z1]); } }
      for (var z = Math.ceil(g.z0); z <= g.z1; z++) { if (z <= R.z0 || z >= R.z1) line([g.x0, 0, z], [g.x1, 0, z]); else { line([g.x0, 0, z], [R.x0, 0, z]); line([R.x1, 0, z], [g.x1, 0, z]); } }
      ctx.stroke();
    }
    var d = ui.draft;
    if (d) {
      poly(ctx, outline(ctx, cam, d, 0.02), d.ok ? "rgba(255,138,61,.32)" : "rgba(239,91,91,.3)", d.ok ? "#ff8a3d" : "#ef5b5b", 3);
      plate(ctx, cam, d, (d.z0 + d.z1) / 2, [metres(d.x1 - d.x0) + " \u00d7 " + metres(d.z1 - d.z0) + " m", d.ok ? "room for " + desksWord(d.desks) : "too small"]);
    }
    var b = ui.room && (ui.room === "main" ? M : planRoom(ui.room));
    if (!b) return;
    var main = ui.room === "main", list = handles(b, main), r = main ? null : designRoom(ui.room);
    poly(ctx, outline(ctx, cam, b, 0.02), "rgba(255,138,61,.10)", "#ff8a3d", 3);
    list.forEach(function (q) { var p = proj(cam, [q[1], 0.02, q[2]]); ctx.fillStyle = "#ffffff"; ctx.fillRect(p[0] - 6, p[1] - 6, 12, 12); ctx.strokeStyle = "#d9641c"; ctx.lineWidth = 2; ctx.strokeRect(p[0] - 6, p[1] - 6, 12, 12); });
    if (ui.shaping) plate(ctx, cam, b, (b.z0 + b.z1) / 2, [metres(b.x1 - b.x0) + " \u00d7 " + metres(b.z1 - b.z0) + " m"].concat(r && r.kind === "break" ? [] : [desksWord(main ? capacity(room) + 2 : roomSpots(b).length)]));
  }

  // The floor, which only changes with the view or the design. While both stay put it is painted once, on a
  // canvas of its own (still.canvas), and copied from there on every frame.
  function ground(ctx, cam, S, still) {
    var i;
    if (still) {
      var key = [cam.s, cam.ox, cam.oy, cam.cy, cam.sy, cam.cp, cam.sp, ctx.canvas.width, ctx.canvas.height].join(), same = still.S === S && still.key === key;
      if (same) {
        if (!still.ready) {
          still.canvas.width = ctx.canvas.width; still.canvas.height = ctx.canvas.height;
          var c = still.canvas.getContext("2d"); c.setTransform(ctx.getTransform()); c.lineJoin = "round";
          ground(c, cam, S); still.ready = true;
        }
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(still.canvas, 0, 0); ctx.restore();
        return;
      }
      still.S = S; still.key = key; still.ready = false;
    }
    paint(ctx, cam, S.slab);
    for (i = 0; i < S.floor.length; i++) {
      var f = S.floor[i];
      poly(ctx, f.p.map(function (p) { return proj(cam, p); }), f.f, T.grout, 1);
    }
    S.looks.forEach(function (f) { poly(ctx, f.p.map(function (p) { return proj(cam, p); }), f.f, f.s, f.s ? 1 : 0); });
    S.tints.forEach(function (tn) {
      poly(ctx, [[tn.x0, 0, tn.z0], [tn.x1, 0, tn.z0], [tn.x1, 0, tn.z1], [tn.x0, 0, tn.z1]].map(function (p) { return proj(cam, p); }), tn.f);
    });
    paint(ctx, cam, S.rugs, false);
    paint(ctx, cam, S.platform);
  }
  // ui, when you're designing the office: { sel: { type: "item", i } or { type: "desk", id } }.
  function draw(ctx, w, h, view, model, t, an, motion, ui) {
    model = model || {};
    // The seats first: a team that outgrows the room makes it grow before anything is drawn.
    var seats = layout(model.agents), extra = extraSeats(seats);
    var S = statics(), cam = makeCam(view, w, h), i;
    syncAnim(an, model, t, motion);
    var pulse = t < an.pulse ? 0 : Math.exp(-(t - an.pulse) * 2.2);
    ctx.clearRect(0, 0, w, h);
    ctx.lineJoin = "round";
    ground(ctx, cam, S, ui && ui.still);
    var ringA = 0.35 + 0.25 * pulse + (motion ? 0.1 * Math.sin(t * 2) : 0);
    ctx.save(); ctx.globalAlpha = Math.min(1, ringA);
    ellipse(ctx, cam, BRAIN.x, 0.062, BRAIN.z, 1.6, 1.6, "rgba(160,245,255,0.35)");
    ellipse(ctx, cam, BRAIN.x, 0.064, BRAIN.z, 1.52, 1.52, "rgba(74,128,171,1)");
    ctx.restore();
    S.shadows.forEach(function (s) { ellipse(ctx, cam, s[0], 0.005, s[1], s[2], s[3], "rgba(18,8,24,0.18)"); });
    var sel = ui && ui.sel;
    if (sel && sel.type === "item" && worldItem(DESIGN.items[sel.i], sel.i)) {
      var si = worldItem(DESIGN.items[sel.i], sel.i), sr = KINDS[si.k].rad + 0.12;
      ellipse(ctx, cam, si.x, 0.02, si.z, sr, sr, "rgba(255,138,61,0.38)");
    } else if (sel && sel.type === "desk" && seats[sel.id]) {
      var sd = seats[sel.id];
      ellipse(ctx, cam, sd.x, 0.02, -2.85 + sd.dz, 1.45 * sd.hw, 1.25, "rgba(255,138,61,0.38)");
    }
    Object.keys(seats).forEach(function (id) {
      var seat = seats[id];
      ellipse(ctx, cam, seat.x, 0.005, -2.6 + seat.dz, 1.25 * seat.hw, 0.7, "rgba(18,8,24,0.18)");
      ellipse(ctx, cam, seat.x, 0.005, DESK.chairZ + seat.dz, 0.45, 0.45, "rgba(18,8,24,0.18)");
    });
    var keys = ["n", "e", "s", "w"], far = keys.filter(function (k) { return facing(cam, WALLS[k].n) > -0.02; });
    var near = keys.filter(function (k) { return far.indexOf(k) < 0; });
    var wallFaces = [];
    far.forEach(function (k) { wallFaces = wallFaces.concat(S.walls[k]); });
    paint(ctx, cam, wallFaces);
    far.forEach(function (k) {
      var dec = S.decor[k];
      if (k === "n") { dec = dec.slice(); stickies(dec, model.phases); clockHands(dec); }
      paint(ctx, cam, dec, false);
    });
    var list = S.items.slice(), away = {};
    an.at = {}; an.talk = {};
    an.walks.forEach(function (w) {
      var p = walkAt(w, t);
      if (w.visit && p.say) an.talk[w.seat] = p.say;
      away[w.seat] = true;
      an.at[w.seat] = [p.x, 2.0, p.z];
      ellipse(ctx, cam, p.x, 0.006, p.z, 0.32, 0.32, "rgba(18,8,24,0.22)");
      walker(list, w.a, p.x, p.z, t, motion ? p.go : 0, p.dir, p.phase);
    });
    far.forEach(function (k) { list = list.concat(S.mounts[k]); });
    function person(id, a, st, seat) {
      desk(list, seat.x, seat.dz, seat.hw, deskLook(seat.room)); chair(list, seat.x, seat.dz);
      if (seat.away && !away[id]) {
        // Waiting out a usage limit in the break room: on the sofa or a beanbag, or on its feet at the arcade or the snacks.
        var b = seat.away;
        ellipse(ctx, cam, b.x, 0.006, b.z, 0.32, 0.32, "rgba(18,8,24,0.22)");
        if (b.sit) character(list, a, { state: "break" }, t, motion, { x: b.x, dz: b.z - DESK.chairZ - 0.02, n: seat.n });
        else walker(list, a, b.x, b.z, t, false, b.face);
      } else if (!away[id]) character(list, a, st, t, motion, seat);
      monitor(list, a, st, t, motion, seat);
    }
    ["claude", "codex"].forEach(function (a) {
      var st = (model.agents && model.agents[a]) || { state: "waiting", level: "unknown" }, seat = seats[a];
      if (seat) person(a, a, st, seat);
    });
    extra.forEach(function (id) { person(id, seats[id].a, model.agents[id], seats[id]); });
    var ask = model.waiting && model.waiting.seat && seats[model.waiting.seat];
    if (ask) beacon(list, ctx, cam, ask, t, motion);
    var bp = batonPos(an, t, motion);
    if (bp) {
      blob(list, bp[0], bp[1], bp[2], 0.11, 0.17, 0.11, "#f5c542", 1, motion ? t * 1.5 : 0.4);
      sprite(list, bp, function (ctx2, cam2) { halo(ctx2, cam2, bp, 0.5, "255,210,90", 0.45); }, -0.2);
    }
    sprite(list, [BRAIN.x, BRAIN.orbY, BRAIN.z], function (ctx2, cam2) { drawOrb(ctx2, cam2, t, motion, pulse); });
    paint(ctx, cam, list);
    var rims = [];
    near.forEach(function (k) { rims = rims.concat(S.rims[k]); });
    paint(ctx, cam, rims);
    an.parts.forEach(function (p) {
      var k = (t - p.t0) / 1.2; if (k < 0 || k > 1) return;
      var ps = p.pos || MAIN[p.a], from = [ps.x + MON, DESK.top + 0.7, -2.52 + ps.dz], to = [BRAIN.x, BRAIN.orbY, BRAIN.z];
      for (var q = 0; q < 6; q++) {
        var kk = Math.max(0, k - q * 0.04), e = kk * kk * (3 - 2 * kk);
        var at = [lerp(from[0], to[0], e), lerp(from[1], to[1], e) + Math.sin(Math.PI * e) * 0.9, lerp(from[2], to[2], e)];
        halo(ctx, cam, at, 0.18 - q * 0.02, "150,240,255", 0.9 - q * 0.13);
      }
    });
    if (ui && (ui.room || ui.draft || ui.grid)) drawShape(ctx, cam, ui);
    return cam;
  }

  // ---------- the break timer ----------
  function untilWords(ms) {
    var m = Math.max(1, Math.ceil(ms / 60000));
    if (m < 60) return m + " min";
    var h = Math.floor(m / 60), mm = m % 60;
    if (h < 24) return h + "h" + (mm ? " " + mm + "m" : "");
    var d = Math.floor(h / 24), hh = h % 24;
    return d + "d" + (hh ? " " + hh + "h" : "");
  }
  function clockWords(ms, now) {
    try {
      var o = { hour: "numeric", minute: "2-digit" };
      if (ms - now > 20 * 3600 * 1000) o.weekday = "short";
      return new Date(ms).toLocaleString([], o);
    } catch (e) { return new Date(ms).toISOString().slice(11, 16); }
  }
  // What the timer over an agent at its usage limit says. lim: { until: ISO time or null, label: "5-hour limit", tool: "Codex" }.
  // The time comes from what the agent's own tool reported; when it reported none, the timer says so and guesses nothing.
  function breakText(lim, now) {
    if (!lim) return "";
    now = now == null ? Date.now() : now;
    var what = lim.label || "usage limit", t = lim.until ? Date.parse(lim.until) : NaN;
    if (!isFinite(t)) return (lim.tool || "Its tool") + " didn't say when the " + what + " resets";
    if (t <= now) return "The " + what + " should have reset by now";
    return "Back in " + untilWords(t - now) + " · " + what + " resets " + clockWords(t, now);
  }

  // Whether an agent is at a usage limit, and when its own tool said the limit resets. It is at a limit when
  // the run marked it out of usage, or a plan window it reported is used up. It waits for every used-up
  // window, so the latest reset counts. A reset the tool didn't report stays null: nothing is guessed.
  var WINDOW_WORD = { five_hour: "5-hour limit", seven_day: "weekly limit", seven_day_opus: "weekly Opus limit", seven_day_sonnet: "weekly Sonnet limit", spend_limit: "spend limit" };
  function windowWord(w) {
    if (WINDOW_WORD[w.name]) return WINDOW_WORD[w.name];
    if (w.windowMinutes === 300) return "5-hour limit";
    if (w.windowMinutes === 10080) return "weekly limit";
    return "plan limit";
  }
  function limitOf(a, exhausted, usage) {
    var u = (usage || []).filter(function (v) { return v.agent === a; })[0];
    var full = u && u.billing !== "api" && u.billing !== "local" && u.windows ? u.windows.filter(function (w) { return w.usedPercent >= 100; }) : [];
    var out = (exhausted || []).indexOf(a) >= 0;
    if (!out && !full.length) return null;
    var until = null, label = null, known = full.length > 0;
    full.forEach(function (w) {
      var t = w.resetsAt ? Date.parse(w.resetsAt) : NaN;
      if (!isFinite(t)) { known = false; if (!label) label = windowWord(w); return; }
      if (!until || t > Date.parse(until)) { until = w.resetsAt; label = windowWord(w); }
    });
    return { until: known ? until : null, label: label };
  }

  // ---------- a free spot for a piece you add to a room from the design panel ----------
  // Near a wall or a corner for most pieces, near the middle for a carpet or a rug, never on a desk,
  // another piece, the brain, a game or the way in from a doorway. roomId null means the main office.
  function freeSpot(kind, roomId) {
    var pr = roomId ? planRoom(roomId) : null, b = roomId ? pr : M, K = KINDS[kind];
    if (!b || !K) return null;
    var rad = K.rad || 0.5, busy = [], seats = layoutMemo.seats || {};
    function add(x0, z0, x1, z1) { busy.push({ x0: x0, x1: x1, z0: z0, z1: z1 }); }
    // A carpet or a rug can lie under desks; anything else stands clear of them.
    if (!K.rug) Object.keys(seats).forEach(function (id) { var st = seats[id]; add(st.x - st.hw - 0.2, DESK.chairZ + st.dz - 0.55, st.x + st.hw + 0.2, DESK.z1 + st.dz + 0.3); });
    placedItems().forEach(function (it) { var k = KINDS[it.k]; if (!k.rug === !K.rug) add(it.x - k.rad, it.z - k.rad, it.x + k.rad, it.z + k.rad); });
    // Pieces the office comes with stand against the main office's walls, so keep a step away from them there.
    var edge = !roomId && DESIGN.classic ? 1.3 : 0.25;
    if (!roomId) add(BRAIN.x - 2.5, BRAIN.z - 2.5, BRAIN.x + 2.5, BRAIN.z + 2.5);
    if (pr && !K.rug) clearZones(pr).forEach(function (c) { add(c.x0, c.z0, c.x1, c.z1); });
    if (pr && pr.kind === "break") {
      add(pr.lounge, pr.z0, pr.lounge + BREAK_W, backOf(pr) + 4.6);
      (pr.games || []).forEach(function (g) { add(g.x0, g.z0, g.x1, g.z1); });
    }
    if (!roomId && PLAN.walls) doorsOf(0).forEach(function (c) { add(c.x0, c.z0, c.x1, c.z1); });
    else if (!roomId) PLAN.rooms.forEach(function (q) { if (!across(q.side)) clearZones(q).forEach(function (c) { add(c.x0 - 0.5, c.z0, c.x1 + 0.5, c.z1); }); });
    if (!roomId && PLAN.rooms.some(function (q) { return across(q.side); })) add(DOOR_X - LANE, M.z0, DOOR_X + LANE, M.z1);
    var cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2, best = null, bestScore = 1e9;
    for (var z = b.z0 + edge + rad; z <= b.z1 - edge - rad; z += 0.5) for (var x = b.x0 + edge + rad; x <= b.x1 - edge - rad; x += 0.5) {
      var me = { x0: x - rad, x1: x + rad, z0: z - rad, z1: z + rad };
      if (busy.some(function (q) { return overlaps(me, q); })) continue;
      var score = K.rug ? Math.abs(x - cx) + Math.abs(z - cz) : Math.min(x - b.x0, b.x1 - x, z - b.z0, b.z1 - z);
      if (score < bestScore - 0.01) { best = [r2(x), r2(z)]; bestScore = score; }
    }
    return best;
  }

  // ---------- name tags ----------
  // The spots a tag may move to from right above its head, nearest first; beside it before above it.
  var TAG_SPOTS = [];
  for (var ty = 0; ty >= -160; ty -= 8) for (var tx = -120; tx <= 120; tx += 8) TAG_SPOTS.push([tx, ty]);
  TAG_SPOTS.sort(function (p, q) { return Math.hypot(p[0], p[1] * 1.5) - Math.hypot(q[0], q[1] * 1.5); });
  // A sign with no room above its wall hangs lower instead, into its own room.
  var SIGN_SPOTS = TAG_SPOTS.concat(TAG_SPOTS.map(function (s) { return [s[0], -s[1]]; }));
  // Where each tag goes: the free spot nearest its own head (x, y), off everyone's face (r is half a head).
  // What someone says stays put. Then people at their desks, front ones first, then the signs, and last anyone
  // walking, so a walk past the desks doesn't push the other tags around.
  function placeTags(tags, w, h, r) {
    var out = {}, placed = [];
    var heads = tags.filter(function (t) { return !t.sign && !t.walks; }).map(function (t) { return { id: t.id, x0: t.x - r, x1: t.x + r, y0: t.y, y1: t.y + r * 2 }; });
    function rank(t) { return t.talks ? 0 : t.walks ? 3 : t.sign ? 2 : 1; }
    function hits(b, list, gap) { return list.some(function (o) { return b.x0 < o.x1 + gap && b.x1 > o.x0 - gap && b.y0 < o.y1 + gap && b.y1 > o.y0 - gap; }); }
    tags.slice().sort(function (p, q) { return rank(p) - rank(q) || q.y - p.y; }).forEach(function (t) {
      // A sign with floor of its own (t.on) stays on it.
      if (t.on) { var own = onFloor(t, w, h, function (b) { return hits(b, placed, 3) || hits(b, heads, 0); }); out[t.id] = own; placed.push(own); return; }
      function at(d) { var x = t.x + d[0], y = t.y + d[1]; return { x0: x - t.w / 2, x1: x + t.w / 2, y0: y - t.h, y1: y }; }
      var home = at([0, 0]), box = home;
      if (!t.talks && t.x > 0 && t.x < w && t.y > 0 && t.y < h) {
        var spots = t.sign ? SIGN_SPOTS : TAG_SPOTS, spot = function (faces) {
          for (var i = 0; i < spots.length; i++) {
            var b = at(spots[i]);
            if (b.x0 >= 0 && b.x1 <= w && b.y0 >= 0 && !hits(b, placed, 3) && !hits(b, faces, 0)) return b;
          }
        };
        box = spot(heads.filter(function (o) { return o.id !== t.id; })) || spot([]) || home;
      }
      out[t.id] = box; placed.push(box);
    });
    return out;
  }
  // The spot for a sign on its own floor (t.on, on the screen): the free one nearest its place (t.x, and t.y for its
  // top), or that place itself when none is free. The part of the floor in view counts, when the sign fits there.
  function onFloor(t, w, h, taken) {
    var f = t.on, x0 = Math.max(0, f.x0), x1 = Math.min(w, f.x1), y0 = Math.max(0, f.y0), y1 = Math.min(h, f.y1);
    if (x1 - x0 < t.w) { x0 = f.x0; x1 = f.x1; }
    if (y1 - y0 < t.h) { y0 = f.y0; y1 = f.y1; }
    function box(x, y) { return { x0: x, x1: x + t.w, y0: y, y1: y + t.h }; }
    var fx = Math.max(x0, x1 - t.w), fy = Math.max(y0, y1 - t.h), hx = x1 - x0 < t.w ? (x0 + x1 - t.w) / 2 : clamp(t.x - t.w / 2, x0, fx), hy = clamp(t.y, y0, fy), best = null, bd = 1e9;
    for (var y = y0; y <= fy; y += 8) for (var x = x0; x <= fx; x += 8) {
      [box(x, hy), box(hx, y), box(x, y)].forEach(function (b) { var d = Math.hypot(b.x0 - hx, (b.y0 - hy) * 1.5); if (d < bd && !taken(b)) { bd = d; best = b; } });
    }
    return taken(box(hx, hy)) && best ? best : box(hx, hy);
  }
  // A thin line from a tag that had to move back to its person's head.
  function stem(ctx, t, b) {
    var x = clamp(t.x, b.x0 + 4, b.x1 - 4), y = clamp(t.y, b.y0, b.y1);
    if (Math.hypot(x - t.x, y - t.y) < 6) return;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(t.x, t.y);
    // The page's own ink, light or dark.
    ctx.globalAlpha = 0.75; ctx.strokeStyle = "currentColor"; ctx.lineWidth = 1.25; ctx.stroke(); ctx.globalAlpha = 1;
  }

  // ---------- the live view ----------
  var ANCHORS = {
    office: [0, R.h + 0.45, R.z0 + R.t],
    brain: [BRAIN.x, BRAIN.orbY + 1.05, BRAIN.z],
    board: [1.4, 2.62, R.z0 + R.t],
    claude: [AG.claude.x, 2.3, DESK.chairZ],
    codex: [AG.codex.x, 2.3, DESK.chairZ]
  };
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function mount(host, opts) {
    opts = opts || {};
    var doc = host.ownerDocument, win = doc.defaultView;
    var canvas = doc.createElement("canvas");
    canvas.className = "room"; canvas.tabIndex = 0;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "The AI Office: Claude and Codex at their desks with the brain in the middle. Drag or use the arrow keys to move it, Shift and drag or Shift and the arrow keys to turn it, and scroll or press plus and minus to zoom. Double-click a room to go there, and press 0 to see everything. Click a desk to see who sits there.");
    host.appendChild(canvas);
    var layer = doc.createElement("div"); layer.className = "labels"; host.appendChild(layer);
    var ctx = null;
    try { ctx = canvas.getContext("2d"); } catch (e) { ctx = null; }
    var view = { yaw: DEF.yaw, pitch: DEF.pitch, zoom: DEF.zoom, panX: 0, panY: 0 };
    var model = { agents: {}, phases: [], beats: 0 }, an = newAnim(), w = 0, h = 0, dpr = 1;
    var motion = !(win.matchMedia && win.matchMedia("(prefers-reduced-motion: reduce)").matches);
    var tags = {}, compact = false, autoCompact = true, goal = null, extraCount = 0;
    // Designing: armed is a piece waiting to be put down; sel is what you picked to move, turn or take away.
    var designOn = false, armed = null, sel = null;
    // Shaping: roomSel is the room you picked ("main" or its id), and drawing is on while you draw a new one.
    var roomSel = null, drawing = false, draft = null, shaping = false, undrawn = null;
    if (opts.design) setDesign(opts.design);
    function saved() { if (opts.onDesign) opts.onDesign(cleanDesign(DESIGN)); }
    function selectRoom(id) { roomSel = id; if (id && sel) select(null); if (opts.onRoom) opts.onRoom(id); }
    // A handle of the picked room under the pointer, or null.
    function hitHandle(sx, sy) {
      var b = roomSel && (roomSel === "main" ? M : planRoom(roomSel)), cam = makeCam(view, w, h), best = null, bd = 15;
      if (b) handles(b, roomSel === "main").forEach(function (q) {
        var p = proj(cam, [q[1], 0.02, q[2]]), d = Math.max(Math.abs(p[0] - sx), Math.abs(p[1] - sy));
        if (d < bd) { bd = d; best = q[0]; }
      });
      return best;
    }
    function roomUnder(p) { var pr = roomAt(p[0], p[1]); return pr ? pr.id : p[0] > M.x0 && p[0] < M.x1 && p[1] > M.z0 && p[1] < M.z1 ? "main" : null; }
    function selInfo() {
      if (!sel) return null;
      if (sel.type === "item") { var it = DESIGN.items[sel.i]; return it ? { type: "item", name: KINDS[it.k].name } : null; }
      var st = model.agents && model.agents[sel.id];
      return { type: "desk", name: (st && st.name) || (sel.id.split("#")[0] === "claude" ? "Claude" : "Codex") + (sel.id.indexOf("#") > 0 ? " " + sel.id.split("#")[1] : "") + "'s desk", moved: !!DESIGN.desks[sel.id] };
    }
    function select(x) { sel = x; if (opts.onSelect) opts.onSelect(selInfo(), armed); }
    function floorAt(sx, sy) {
      var c = makeCam(view, w, h), xr = (sx - c.ox) / c.s, zr = (sy - c.oy) / (c.s * c.sp);
      return [xr * c.cy + zr * c.sy, -xr * c.sy + zr * c.cy];
    }
    function inRoom(p) { return p[0] > R.x0 + 0.3 && p[0] < R.x1 - 0.3 && p[1] > R.z0 + 0.3 && p[1] < R.z1 - 0.3; }
    function hitItem(p) {
      var all = placedItems();
      for (var i = all.length - 1; i >= 0; i--) {
        var it = all[i], k = KINDS[it.k];
        if (Math.sqrt(Math.pow(it.x - p[0], 2) + Math.pow(it.z - p[1], 2)) < k.rad && !k.rug) return it.i;
      }
      for (var j = all.length - 1; j >= 0; j--) {
        var r = all[j];
        if (KINDS[r.k].rug && Math.sqrt(Math.pow(r.x - p[0], 2) + Math.pow(r.z - p[1], 2)) < KINDS[r.k].rad) return r.i;
      }
      return -1;
    }
    // Put a piece at a spot on the floor: in a room you added it keeps its place in that room.
    function placeAt(it, x, z) {
      var pr = roomAt(x, z);
      if (pr) { it.in = pr.id; it.x = num(x - pr.x0, 0.35, pr.x1 - pr.x0 - 0.35); it.z = num(z - pr.z0 + BASE.z0, BASE.z0 + 0.35, BASE.z0 + pr.z1 - pr.z0 - 0.35); }
      else { delete it.in; it.x = num(x, M.x0 + 0.35, M.x1 - 0.35); it.z = num(z, M.z0 + 0.35, M.z1 - 0.35); }
    }
    function hitDesk(p, sx, sy) {
      var seats = layout(model.agents), hit = null;
      Object.keys(seats).forEach(function (id) {
        var st = seats[id];
        if (Math.abs(p[0] - st.x) < st.hw + 0.15 && p[1] > -3.9 + st.dz && p[1] < -2.0 + st.dz) hit = id;
      });
      return hit || pickSeat(makeCam(view, w, h), model, sx, sy);
    }
    function moveItem(i, x, z) {
      var it = DESIGN.items[i]; if (!it) return;
      placeAt(it, x, z);
      STATIC = null;
    }
    function moveDesk(id, x, dz) {
      DESIGN.desks[id] = [num(x, DESK_X[0], DESK_X[1]), num(dz, DESK_DZ[0], DESK_DZ[1])];
      layoutMemo.key = null;
    }
    function nudge(dx, dz) {
      if (!sel) return;
      if (sel.type === "item") { var it = worldItem(DESIGN.items[sel.i], sel.i); if (it) moveItem(sel.i, it.x + dx, it.z + dz); }
      else { var st = layout(model.agents)[sel.id]; if (st) moveDesk(sel.id, st.x + dx, st.dz + dz); }
      saved();
    }
    function turnSel() {
      if (!sel || sel.type !== "item" || !DESIGN.items[sel.i]) return;
      DESIGN.items[sel.i].r = (DESIGN.items[sel.i].r + 1) % 4; STATIC = null; saved();
    }
    function removeSel() {
      if (!sel) return;
      if (sel.type === "item") { DESIGN.items.splice(sel.i, 1); STATIC = null; }
      else { delete DESIGN.desks[sel.id]; layoutMemo.key = null; }
      saved(); select(null);
    }
    function pick(id) { if (id && opts.onPick) opts.onPick(id); }
    function tag(id, cls, html) {
      var el = doc.createElement("div"); el.className = "lbl " + cls; el.innerHTML = html; layer.appendChild(el); tags[id] = el;
      if (cls.indexOf("agent") >= 0) {
        el.tabIndex = 0; el.setAttribute("role", "button");
        el.addEventListener("click", function () { pick(id); });
        el.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(id); } });
      }
    }
    tag("office", "sign", "THE OFFICE");
    // A sign over each room you added, with its name and what happens there; the main office's sign takes the name you gave it.
    // An office that needs someone says so there instead, with a button for each job: { "main" or an office id: { text, jobs: [{ id, name }] } }.
    var signKey = null, hiring = {};
    function hireRow(office, need) {
      return '<span class="hire"><small>' + esc(need.text) + "</small>" + need.jobs.map(function (j) {
        return '<button type="button" data-hire="' + esc(office) + '" data-job="' + esc(j.id) + '"' + (j.optional ? ' class="opt" title="Optional"' : "") + ">" + esc(j.name) + "</button>";
      }).join("") + "</span>";
    }
    layer.addEventListener("click", function (e) {
      var go = e.target.closest("[data-go]");
      if (go) { var room = go.getAttribute("data-go"); if (designOn) selectRoom(room); else flyTo(room); return; }
      var b = e.target.closest("button[data-hire]");
      if (b && opts.onHire) opts.onHire(b.getAttribute("data-hire"), b.getAttribute("data-job"));
    });
    function syncSigns() {
      var key = JSON.stringify([hiring, DESIGN.main, DESIGN.rooms.map(function (r) { return [r.id, r.name, r.about, r.kind, r.office]; })]);
      if (key === signKey) return;
      signKey = key;
      function named(id, name) { return '<button type="button" class="go" data-go="' + esc(id) + '" title="Go to this room">' + esc(name) + "</button>"; }
      tags.office.innerHTML = DESIGN.main.name ? named("main", DESIGN.main.name) + (hiring.main ? hireRow("main", hiring.main) : DESIGN.main.about ? "<small>" + esc(clip(DESIGN.main.about, 60)) + "</small>" : "") : "THE OFFICE";
      Object.keys(tags).forEach(function (id) {
        if (id.indexOf("room:") === 0 && !designRoom(id.slice(5))) { tags[id].remove(); delete tags[id]; delete ANCHORS[id]; }
      });
      DESIGN.rooms.forEach(function (r, i) {
        var id = "room:" + r.id;
        if (!tags[id]) tag(id, "sign room", "");
        var need = r.office && hiring[r.office];
        tags[id].className = "lbl sign room" + (r.kind === "break" ? " break" : "") + (need && need.nobody ? " nobody" : "");
        var sub = r.about ? clip(r.about, 60) : r.kind === "break" && r.name !== "Break room" ? "Break room" : "";
        tags[id].innerHTML = named(r.id, r.name || "Room " + (i + 1)) + (need ? hireRow(r.office, need) : sub ? "<small>" + esc(sub) + "</small>" : "");
      });
    }
    function clip(s, n) { s = String(s || ""); return s.length > n ? s.slice(0, n - 1) + "\u2026" : s; }
    tag("brain", "sign", "THE BRAIN<small>Obsidian notes</small>");
    tag("board", "board", "");
    tag("claude", "agent claude", "");
    tag("codex", "agent codex", "");
    function size() {
      var r = host.getBoundingClientRect();
      w = Math.max(1, r.width); h = Math.max(1, r.height); dpr = Math.min(2, win.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = w + "px"; canvas.style.height = h + "px";
      autoSet();
    }
    // Drag moves the office, like a map; the right button, or Shift, turns it. A press that hardly moves
    // is a click, which opens the desk under it, or picks a room while you design.
    var drag = null;
    function grab(e, d) {
      drag = d; drag.x = e.clientX; drag.y = e.clientY; drag.moved = 0; goal = null;
      try { canvas.setPointerCapture(e.pointerId); } catch (x) {}
      canvas.classList.add("dragging");
    }
    canvas.addEventListener("pointerdown", function (e) {
      var r0 = canvas.getBoundingClientRect(), sx = e.clientX - r0.left, sy = e.clientY - r0.top, p = floorAt(sx, sy);
      if (drawing && !e.button && !e.shiftKey) {
        p = onYard(p);
        draft = SHAPE.draw(p, p);
        if (opts.onDraft) opts.onDraft(null, !draft);
        if (draft) grab(e, { what: "draw", from: p });
        return;
      }
      if (designOn && e.button === 0 && !e.shiftKey) {
        if (armed) {
          if (inRoom(p) && DESIGN.items.length < MAX_ITEMS) {
            var piece = { k: armed, x: 0, z: 0, r: 0 }; placeAt(piece, p[0], p[1]);
            DESIGN.items.push(piece);
            STATIC = null; armed = null; canvas.classList.remove("placing");
            saved(); select({ type: "item", i: DESIGN.items.length - 1 });
          }
          return;
        }
        var hh = hitHandle(sx, sy);
        if (hh) { if (!isFree()) SHAPE.settle(); return grab(e, { what: "edge", edge: hh, was: JSON.stringify(DESIGN) }); }
        var hi = hitItem(p);
        if (hi >= 0) {
          select({ type: "item", i: hi });
          var wi = worldItem(DESIGN.items[hi], hi);
          drag = { what: "item", off: [wi.x - p[0], wi.z - p[1]], moved: 0, x: e.clientX, y: e.clientY };
        } else {
          var hd = hitDesk(p, sx, sy);
          if (hd) {
            var st0 = layout(model.agents)[hd];
            select({ type: "desk", id: hd });
            drag = { what: "desk", off: [st0.x - p[0], st0.dz - p[1]], moved: 0, x: e.clientX, y: e.clientY };
          } else select(null);
        }
        if (drag) { if (roomSel) selectRoom(null); return grab(e, drag); }
        // The room you picked moves with your drag; anywhere else a drag moves the view.
        if (roomSel && roomSel !== "main" && roomUnder(p) === roomSel) { if (!isFree()) SHAPE.settle(); return grab(e, { what: "room", from: p, was: JSON.stringify(DESIGN) }); }
        return grab(e, { pan: true, pick: roomUnder(p) || "" });
      }
      grab(e, { pan: !(e.shiftKey || e.button === 2) });
    });
    canvas.addEventListener("pointermove", function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.what) {
        var rr = canvas.getBoundingClientRect(), p = floorAt(e.clientX - rr.left, e.clientY - rr.top);
        if (drag.what === "draw") draft = SHAPE.draw(drag.from, onYard(p)) || draft;
        else if (drag.what === "edge" || drag.what === "room") {
          // Each step starts from the office as it was, so rooms pushed aside come back when you drag back.
          // One that can't be made leaves the last that could.
          var now = JSON.stringify(DESIGN);
          DESIGN = JSON.parse(drag.was); redo(); shaping = true;
          if (!(drag.what === "edge" ? SHAPE.edge(roomSel, drag.edge, p[0], p[1]) : SHAPE.move(roomSel, p[0] - drag.from[0], p[1] - drag.from[1]))) { DESIGN = JSON.parse(now); redo(); }
        }
        else if (drag.what === "item") moveItem(sel.i, p[0] + drag.off[0], p[1] + drag.off[1]);
        else moveDesk(sel.id, p[0] + drag.off[0], p[1] + drag.off[1]);
        drag.x = e.clientX; drag.y = e.clientY;
        return;
      }
      if (drag.pan) { view.panX += dx; view.panY += dy; keepIn(); }
      else { view.yaw += dx * 0.0085; view.pitch = clamp(view.pitch + dy * 0.006, 0.32, 1.45); }
      drag.x = e.clientX; drag.y = e.clientY;
    });
    function end(e) {
      var was = drag; drag = null; canvas.classList.remove("dragging");
      shaping = false;
      if (was && was.what === "draw") { if (opts.onDraft && draft) opts.onDraft(draft.ok ? draftSpot() : null, false); return; }
      if (was && (was.what === "edge" || was.what === "room")) { if (JSON.stringify(DESIGN) !== was.was) { saved(); selectRoom(roomSel); roomForAll(); } return; }
      if (was && was.what) { if (was.moved > 2) { saved(); select(sel); } return; }
      if (was && was.pick != null && was.moved < 6) return selectRoom(was.pick || null);
      if (was && e && e.type === "pointerup" && was.moved < 6 && !designOn && !drawing) {
        var r = canvas.getBoundingClientRect();
        pick(pickSeat(makeCam(view, w, h), model, e.clientX - r.left, e.clientY - r.top));
      }
    }
    canvas.addEventListener("pointerup", end); canvas.addEventListener("pointercancel", end);
    canvas.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    canvas.addEventListener("dblclick", function (e) {
      if (designOn || drawing) return;
      var r = canvas.getBoundingClientRect(), id = roomUnder(floorAt(e.clientX - r.left, e.clientY - r.top));
      if (id) flyTo(id);
    });
    // The signs and name tags lie over the office, so a scroll on one of them zooms as well.
    host.addEventListener("wheel", function (e) {
      if (e.target !== canvas && !layer.contains(e.target)) return;
      e.preventDefault();
      var r = canvas.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    canvas.addEventListener("keydown", function (e) {
      var k = e.key, used = true;
      if (k === "Escape") { if (drop()) e.preventDefault(); return; }
      if (designOn && roomSel && !sel && !armed) {
        // Half a metre at a time, the way the room is turned.
        if (!e.shiftKey && k.indexOf("Arrow") === 0 && roomSel !== "main") {
          var side = Math.round(view.yaw / (Math.PI / 2)), way = [[0.5, 0], [0, 0.5], [-0.5, 0], [0, -0.5]], at0 = { ArrowRight: 0, ArrowDown: 1, ArrowLeft: 2, ArrowUp: 3 }[k], v0 = way[(((at0 - side) % 4) + 4) % 4];
          if (SHAPE.move(roomSel, v0[0], v0[1])) { saved(); selectRoom(roomSel); }
          e.preventDefault(); return;
        }
      }
      if (designOn && (sel || armed)) {
        if (sel && (k === "Delete" || k === "Backspace")) { removeSel(); e.preventDefault(); return; }
        if (sel && (k === "r" || k === "R")) { turnSel(); e.preventDefault(); return; }
        if (sel && !e.shiftKey && k.indexOf("Arrow") === 0) {
          // Arrows move what you picked along the floor, the way the room is turned.
          var c0 = Math.cos(view.yaw), s0 = Math.sin(view.yaw), step = 0.2, mx = 0, mz = 0;
          if (k === "ArrowLeft") { mx = -c0; mz = s0; } else if (k === "ArrowRight") { mx = c0; mz = -s0; }
          else if (k === "ArrowUp") { mx = -s0; mz = -c0; } else { mx = s0; mz = c0; }
          nudge(mx * step, mz * step); e.preventDefault(); return;
        }
      }
      if (k.indexOf("Arrow") === 0 && !e.shiftKey) {
        goal = null;
        if (k === "ArrowLeft") view.panX += 40; else if (k === "ArrowRight") view.panX -= 40;
        else if (k === "ArrowUp") view.panY += 40; else view.panY -= 40;
        keepIn();
      }
      else if (k === "ArrowLeft") view.yaw -= 0.15; else if (k === "ArrowRight") view.yaw += 0.15;
      else if (k === "ArrowUp") view.pitch = clamp(view.pitch + 0.08, 0.32, 1.45);
      else if (k === "ArrowDown") view.pitch = clamp(view.pitch - 0.08, 0.32, 1.45);
      else if (k === "+" || k === "=") zoomBy(1.15); else if (k === "-") zoomBy(1 / 1.15);
      else if (k === "0") seeAll(); else used = false;
      if (used) e.preventDefault();
    });
    var ZMIN = 0.6;
    function midY() { return (h - (view.fit ? LOW : 0)) / 2; }
    function zoomBy(f) { zoomAt(f, (w - (view.right || 0)) / 2, midY()); }
    // As close as 120 pixels to a metre, however big the office is.
    function zoomMost() { return Math.max(4, 120 / (makeCam(view, w, h).s / view.zoom)); }
    // Zoom so the point under the pointer stays put.
    function zoomAt(f, sx, sy) {
      goal = null;
      var z = clamp(view.zoom * f, ZMIN, zoomMost()), k = z / view.zoom, cx = (w - (view.right || 0)) / 2;
      view.panX = sx - cx - (sx - cx - view.panX) * k;
      view.panY = sy - midY() - (sy - midY() - view.panY) * k;
      view.zoom = z;
      keepIn();
    }
    // A floor you made too big for the picture is shown whole again, unless you had zoomed in.
    function roomForAll() {
      if (view.zoom > 1.05) return;
      var cam = makeCam(view, w, h);
      if ([R.x0, R.x1].some(function (x) { return [R.z0, R.z1].some(function (z) { var p = proj(cam, [x, 0, z]); return p[0] < 4 || p[0] > w - (view.right || 0) - 4 || p[1] < 4 || p[1] > h - 4; }); })) seeAll();
    }
    // The office never leaves the screen: a part of it always stays in view.
    function keepIn() {
      var cam = makeCam(view, w, h), q = [], F = view.fit || R;
      [F.x0, F.x1].forEach(function (x) { [F.z0, F.z1].forEach(function (z) { q.push(proj(cam, [x, 0, z])); }); });
      function off(i, len) { var a = Math.min.apply(null, q.map(function (p) { return p[i]; })), b = Math.max.apply(null, q.map(function (p) { return p[i]; })), keep = Math.min(len * 0.35, (b - a) / 2); return b < keep ? keep - b : a > len - keep ? len - keep - a : 0; }
      view.panX += off(0, w - (view.right || 0)); view.panY += off(1, h);
    }
    // Another floor to fit on screen, or another width, with the picture staying where it is.
    function refit(fit, right) {
      var was = makeCam(view, w, h);
      view.fit = fit; view.right = right || 0; view.zoom *= was.s / makeCam(view, w, h).s;
      var now = makeCam(view, w, h);
      view.panX += was.ox - now.ox; view.panY += was.oy - now.oy;
    }
    function glide(g) {
      goal = g;
      if (g.yaw != null) { // the short way round
        view.yaw = view.yaw % TAU; var d = g.yaw - view.yaw; if (d > Math.PI) view.yaw += TAU; else if (d < -Math.PI) view.yaw -= TAU;
      }
      if (!motion) { Object.keys(g).forEach(function (k) { view[k] = g[k]; }); goal = null; }
    }
    var ABOVE = { yaw: 0, pitch: 1.18 };
    function isAbove() { var v = goal && goal.yaw != null ? goal : view; return Math.abs(v.yaw) < 0.01 && Math.abs(v.pitch - ABOVE.pitch) < 0.01; }
    function floorBox() { return { x0: R.x0, x1: R.x1, z0: R.z0, z1: R.z1 }; }
    function whole(yaw, pitch) { return { yaw: yaw, pitch: pitch, zoom: 1, panX: 0, panY: 0 }; }
    // Everything in view, turned as it is.
    function seeAll() { if (view.fit) refit(drawing ? yard() : floorBox(), view.right); var v = goal && goal.yaw != null ? goal : view; glide(whole(v.yaw, v.pitch)); told(); }
    function above(on) { var v = on == null ? !isAbove() : on; glide(v ? whole(ABOVE.yaw, ABOVE.pitch) : whole(DEF.yaw, DEF.pitch)); told(); }
    function turnBy(n) { var y = (goal && goal.yaw != null ? goal.yaw : view.yaw) + n * Math.PI / 4, g = { yaw: y }; if (goal) ["zoom", "panX", "panY", "pitch"].forEach(function (k) { if (goal[k] != null) g[k] = goal[k]; }); goal = g; if (!motion) { view.yaw = y; goal = null; } told(); }
    function told() { if (opts.onView) opts.onView({ above: isAbove() }); }
    // Fly to a room, close enough to fill most of the screen.
    function flyTo(id) {
      var b = id === "main" ? M : planRoom(id); if (!b) return false;
      var v = { yaw: view.yaw, pitch: view.pitch, zoom: 1, panX: 0, panY: 0, fit: view.fit, right: view.right }, cam = makeCam(v, w, h), ww = w - (view.right || 0), x = [], y = [];
      [b.x0, b.x1].forEach(function (bx) { [b.z0, b.z1].forEach(function (bz) { [0, 1.6].forEach(function (by) { var p = proj(cam, [bx, by, bz]); x.push(p[0]); y.push(p[1]); }); }); });
      var x0 = Math.min.apply(null, x), x1 = Math.max.apply(null, x), y0 = Math.min.apply(null, y), y1 = Math.max.apply(null, y);
      var z = clamp(Math.min(ww * 0.8 / (x1 - x0), h * 0.7 / (y1 - y0)), 1, zoomMost());
      glide({ zoom: z, panX: -((x0 + x1) / 2 - ww / 2) * z, panY: -((y0 + y1) / 2 - midY()) * z });
      return true;
    }
    function reset() { glide(whole(DEF.yaw, DEF.pitch)); told(); }
    // Lets go of what you are in the middle of: the room you drew, a piece to put down, or what you picked. False when there was nothing.
    function drop() {
      if (drawing) { var had = !!draft; draft = null; if (had && opts.onDraft) opts.onDraft(null, false); return had; }
      if (armed || sel) { armed = null; canvas.classList.remove("placing"); select(null); return true; }
      if (roomSel) { selectRoom(null); return true; }
      return false;
    }
    // The floor and a strip around it, to draw a new room on.
    function yard() { var g = 9; return { x0: R.x0 - 2, x1: R.x1 + g, z0: R.z0 - 2, z1: R.z1 + g }; }
    function onYard(p) { var y = view.fit; return [clamp(p[0], y.x0, y.x1), clamp(p[1], y.z0, y.z1)]; }
    // Drawing a new room: the view from above, with free ground around the office. Ends with the room kept or the office as it was.
    function setDrawing(on) {
      if (!!on === drawing) return;
      drawing = !!on; draft = null; canvas.classList.toggle("placing", drawing);
      if (drawing) {
        undrawn = JSON.stringify(DESIGN); if (sel) select(null); if (roomSel) selectRoom(null); armed = null;
        if (!isFree()) SHAPE.settle();
        refit(yard(), view.right); above(true);
      } else {
        if (undrawn) { DESIGN = JSON.parse(undrawn); redo(); undrawn = null; }
        refit(designOn ? floorBox() : null, view.right); above(designOn);
      }
    }
    // Where the room you drew is on screen, for the box that asks its name.
    function draftSpot() {
      var q = outline(null, makeCam(view, w, h), draft, 0), x = q.map(function (p) { return p[0]; }), y = q.map(function (p) { return p[1]; });
      return { x0: Math.min.apply(null, x), x1: Math.max.apply(null, x), y0: Math.min.apply(null, y), y1: Math.max.apply(null, y) };
    }
    // Glide in on one desk, keeping how the room is turned.
    // dx moves the desk right of the middle, to clear a panel on the left.
    function focus(id, dx) {
      var seat = layout(model.agents)[id];
      if (!seat) return false;
      dx = dx || 0;
      var z = Math.max(view.zoom, 1.9), cam = makeCam({ yaw: view.yaw, pitch: view.pitch, zoom: z, panX: 0, panY: 0, fit: view.fit, right: view.right }, w, h);
      var p = proj(cam, [seat.x, 1.0, -2.85 + seat.dz]);
      goal = { zoom: z, panX: w / 2 + dx - p[0], panY: h / 2 - p[1] };
      if (!motion) { view.zoom = goal.zoom; view.panX = goal.panX; view.panY = goal.panY; goal = null; }
      return true;
    }
    function ease() {
      if (!goal) return;
      var near = { zoom: 0.002, panX: 0.5, panY: 0.5, yaw: 0.002, pitch: 0.002 }, there = true;
      Object.keys(goal).forEach(function (k) { view[k] += (goal[k] - view[k]) * 0.16; if (Math.abs(goal[k] - view[k]) >= near[k]) there = false; });
      if (there) { Object.keys(goal).forEach(function (k) { view[k] = goal[k]; }); goal = null; }
    }
    // Short labels (name and usage only), for big teams. On by itself past four extra desks, or in a small office, until you choose.
    function setCompact(on) { autoCompact = false; compact = !!on; layer.classList.toggle("compact", compact); }
    function isCompact() { return compact; }
    // Short labels on their own for a big team or a small office, until you choose.
    function autoSet() { if (autoCompact && layer) { compact = extraCount > 4 || w < 760; layer.classList.toggle("compact", compact); } }
    if (win.ResizeObserver) new win.ResizeObserver(size).observe(host); else win.addEventListener("resize", size);
    size();
    var raf = win.requestAnimationFrame ? win.requestAnimationFrame.bind(win) : function (f) { return win.setTimeout(function () { f(Date.now()); }, 33); };
    // Draw only as often as the room needs: every frame while you turn, zoom or design it, about 15 times a
    // second while someone works or walks, and 5 times a second when the office is quiet. Nothing at all
    // while the office can't be seen (another page of the app, or a minimised window), so an idle office
    // doesn't keep the computer busy.
    var lastDraw = -1e9, lastInput = -1e9;
    function touched() { lastInput = (win.performance && win.performance.now()) || Date.now(); }
    ["pointerdown", "pointermove", "wheel", "keydown"].forEach(function (ev) { canvas.addEventListener(ev, touched, { passive: true }); });
    function seen() { return !doc.hidden && host.isConnected !== false && host.getClientRects().length > 0 && w > 1 && h > 1; }
    function quiet() {
      var agents = model.agents || {};
      return !Object.keys(agents).some(function (id) { return agents[id] && agents[id].state === "working"; }) && !(an.walks && an.walks.length);
    }
    function gapFor(now) {
      if (drag || goal || designOn || drawing || now - lastInput < 1500) return 0;
      return quiet() ? 200 : 66;
    }
    var still = { canvas: doc.createElement("canvas") };
    // The floor a sign belongs to: the room it names, or the main office for the office's own signs.
    function floorOf(id) { return id === "office" || id === "brain" ? M : id.indexOf("room:") === 0 ? planRoom(id.slice(5)) : null; }
    function onScreen(cam, b) {
      var q = [[b.x0, b.z0], [b.x1, b.z0], [b.x1, b.z1], [b.x0, b.z1]].map(function (c) { return proj(cam, [c[0], 0, c[1]]); }), x = q.map(function (p) { return p[0]; }), y = q.map(function (p) { return p[1]; });
      return { x0: Math.min.apply(null, x), x1: Math.max.apply(null, x), y0: Math.min.apply(null, y), y1: Math.max.apply(null, y) };
    }
    function frame(now) {
      var t = now / 1000;
      var due = seen() && now - lastDraw >= gapFor(now) - 4;
      if (due) lastDraw = now;
      if (due) {
        var cam;
        ease();
        if (ctx) { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); cam = draw(ctx, w, h, view, model, t, an, motion, { sel: sel, room: roomSel, shaping: shaping, draft: draft, grid: drawing ? view.fit : null, still: still }); }
        else cam = makeCam(view, w, h);
        var list = [], now = layout(model.agents);
        syncSigns();
        ANCHORS.office[0] = (M.x0 + M.x1) / 2; ANCHORS.office[2] = M.z0 + R.t; ANCHORS.board[2] = R.z0 + R.t;
        PLAN.rooms.forEach(function (pr) { ANCHORS["room:" + pr.id] = [(pr.x0 + pr.x1) / 2, pr.free && pr.z0 > R.z0 + 0.01 ? DIV_H + 0.5 : R.h + 0.45, pr.z0 + R.t]; });
        ["claude", "codex"].forEach(function (a) { if (now[a]) ANCHORS[a] = anchorOf(now[a]); });
        Object.keys(now).forEach(function (id) { if (id.indexOf("#") > 0) ANCHORS[id] = anchorOf(now[id]); });
        // The break timers count down once a second.
        if (Math.floor(t) !== lastTick) { lastTick = Math.floor(t); tickTimers(); }
        Object.keys(tags).forEach(function (id) { if (tags[id].classList.contains("agent")) sayAloud(tags[id], (an.talk && an.talk[id]) || ""); });
        var high = view.pitch > 1, straight = Math.abs(Math.sin(view.yaw * 2)) < 0.2;
        layer.classList.toggle("shaping", high || designOn || drawing); layer.classList.toggle("high", high);
        Object.keys(ANCHORS).forEach(function (id) {
          if (!tags[id]) return;
          var el = tags[id], walks = !!(an.at && an.at[id]), p = proj(cam, walks ? an.at[id] : ANCHORS[id]);
          // The name of an office with nobody in it lies in the middle of its floor, where nobody sits behind it.
          if (el.classList.contains("nobody")) { var f = floorOf(id); p = proj(cam, [(f.x0 + f.x1) / 2, 0, (f.z0 + f.z1) / 2]); }
          // Seen from above, a sign lies on its own room's floor, no wider than the room.
          var on = high && floorOf(id), box = on && onScreen(cam, on);
          if (el.classList.contains("sign")) { var most = box ? Math.max(48, Math.round(box.x1 - box.x0 - 6)) + "px" : ""; if (el.style.maxWidth !== most) el.style.maxWidth = most; }
          if (box) {
            if (!el.hidden && el.offsetWidth) list.push({ id: id, on: box, x: id === "brain" ? p[0] : (box.x0 + box.x1) / 2, y: id === "brain" ? proj(cam, [BRAIN.x, 0, BRAIN.z])[1] + 0.9 * cam.s * cam.sp : straight ? box.y0 + 3 : (box.y0 + box.y1 - el.offsetHeight) / 2, w: el.offsetWidth, h: el.offsetHeight, sign: true });
            return;
          }
          // The brain's own sign goes under it, clear of the people around it.
          if (id === "brain") p[1] = proj(cam, [BRAIN.x, 0, BRAIN.z])[1] + 1.75 * cam.s * cam.sp + el.offsetHeight;
          if (!el.hidden && el.offsetWidth) list.push({ id: id, x: p[0], y: p[1], w: el.offsetWidth, h: el.offsetHeight, sign: !el.classList.contains("agent"), walks: walks, talks: !!(an.talk && an.talk[id]) });
        });
        var boxes = placeTags(list, w - (view.right || 0), h, cam.s * 0.3);
        list.forEach(function (t) {
          var b = boxes[t.id];
          tags[t.id].style.transform = "translate(" + b.x0.toFixed(1) + "px," + b.y0.toFixed(1) + "px)";
          if (ctx && !t.sign) stem(ctx, t, b);
        });
        fadeOver(cam, list, boxes);
      }
      raf(frame);
    }
    raf(frame);
    // Labels step back (fade) where they would hide someone walking a hand-off over, or what they say.
    function fadeOver(cam, list, boxes) {
      var show = [];
      (an.walks || []).forEach(function (w) {
        var p = w.visit && an.at[w.seat]; if (!p) return;
        var top = proj(cam, [p[0], 1.8, p[2]]), foot = proj(cam, [p[0], 0, p[2]]), r = 0.34 * cam.s;
        show.push({ id: w.seat, x0: top[0] - r, x1: top[0] + r, y0: top[1], y1: foot[1] });
      });
      list.forEach(function (t) { var b = boxes[t.id]; if (t.talks) show.push({ id: t.id, x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 }); });
      list.forEach(function (t) {
        var b = boxes[t.id];
        tags[t.id].classList.toggle("faded", !t.talks && show.some(function (s) { return s.id !== t.id && b.x0 < s.x1 && b.x1 > s.x0 && b.y0 < s.y1 && b.y1 > s.y0; }));
      });
    }
    function anchorOf(seat) { return seat.away ? [seat.away.x, seat.away.sit ? 1.95 : 2.2, seat.away.z] : [seat.x, 2.3, DESK.chairZ + seat.dz]; }
    var lastTick = -1;
    function tickTimers() {
      Object.keys(tags).forEach(function (id) {
        var el = tags[id], lim = el._limit;
        if (!lim || el.hidden) return;
        var b = el.querySelector(".brk"); if (b) b.textContent = breakText(lim);
      });
    }
    // Under an agent at its usage limit: where it waits and when the limit resets, in place of what it last said.
    function sayOf(st, seat) {
      if (st.live) return '<div class="live"><span>' + esc(st.live.text) + "</span>" + (st.live.tokens ? '<b title="Tokens this work used so far">, ' + esc(st.live.tokens) + "</b>" : "") + "</div>";
      if (!st.limit) return '<div class="say">' + esc(st.say || st.doing || "") + "</div>";
      var br = seat && seat.away ? designRoom(seat.away.room) : null;
      return '<div class="say">' + esc(br ? "On a break in " + (br.name || "the break room") : st.doing || "Out of usage for now") + '</div><div class="brk">' + esc(breakText(st.limit)) + "</div>";
    }
    // What someone says when they walk over to hand work on, in a bubble on their tag.
    function sayAloud(el, text) {
      if ((el._talk || "") === text) return;
      var b = el.querySelector(".talk"); if (!b) return;
      el._talk = text; b.textContent = text; b.hidden = !text; el.classList.toggle("talking", !!text);
    }
    var TALK = '<div class="talk" hidden></div>';
    function meta(st) {
      var bits = [st.title || st.role, st.git ? "handles git" : null, st.model].filter(Boolean), out = bits.length ? '<div class="md">' + esc(bits.join(" · ")) + "</div>" : "";
      var sk = st.skills || [];
      if (sk.length) out += '<div class="sk" title="Skills: ' + esc(sk.join(", ")) + '">Skills: ' + esc(sk.slice(0, 3).join(", ")) + (sk.length > 3 ? " +" + (sk.length - 3) : "") + "</div>";
      if (st.about) out += '<div class="ab" title="' + esc(st.about) + '">' + esc(st.about) + "</div>";
      return out;
    }
    function update(m) {
      model = m || model;
      var seats = layout(model.agents), extra = extraSeats(seats), askId = model.waiting && model.waiting.seat;
      layer.classList.toggle("many", extra.length > 4);
      extraCount = extra.length; autoSet();
      Object.keys(tags).forEach(function (id) { if (id.indexOf("#") > 0 && !seats[id]) { tags[id].hidden = true; delete ANCHORS[id]; } });
      extra.forEach(function (id) {
        var st = model.agents[id], seat = seats[id];
        ANCHORS[id] = anchorOf(seat);
        if (!tags[id]) tag(id, "agent helper " + seat.a, "");
        tags[id]._limit = st.limit || null;
        var pct = st.percent == null ? null : Math.round(st.percent);
        tags[id].hidden = false;
        tags[id].className = "lbl agent helper " + seat.a + " " + (st.state || "waiting") + (askId === id ? " ask" : "");
        tags[id].setAttribute("aria-label", "Open " + (st.name || "this desk") + "'s desk");
        tags[id].innerHTML = '<div class="nm"><b>' + esc(st.name || (seat.a === "claude" ? "Claude " : "Codex ") + seat.n) + "</b>" +
          (model.holder === id && st.state === "working" ? '<span class="has">working now</span>' : "") +
          (askId === id ? '<span class="needs">needs you</span>' : "") +
          (pct == null ? "" : '<span class="pc ' + esc(st.level) + '">' + pct + "%</span>") + "</div>" +
          meta(st) +
          sayOf(st, seat) + TALK;
        tags[id]._talk = "";
      });
      ["claude", "codex"].forEach(function (a) {
        var st = (model.agents && model.agents[a]) || {};
        tags[a].hidden = !seats[a];
        tags[a]._limit = st.limit || null;
        var pct = st.percent == null ? null : Math.round(st.percent);
        tags[a].className = "lbl agent " + a + " " + (st.state || "waiting") + (askId === a ? " ask" : "");
        tags[a].setAttribute("aria-label", "Open " + (st.name || (a === "claude" ? "Claude" : "Codex")) + "'s desk");
        tags[a].innerHTML = '<div class="nm"><b>' + esc(st.name || (a === "claude" ? "Claude" : "Codex")) + "</b>" +
          (model.holder === a && st.state === "working" ? '<span class="has">working now</span>' : "") +
          (askId === a ? '<span class="needs">needs you</span>' : "") +
          (pct == null ? "" : '<span class="pc ' + esc(st.level) + '">' + pct + "%</span>") + "</div>" +
          meta(st) +
          (pct == null ? "" : '<div class="mb"><i class="' + esc(st.level) + '" style="width:' + Math.min(100, pct) + '%"></i></div>') +
          sayOf(st, seats[a]) + TALK;
        tags[a]._talk = "";
      });
      tags.board.innerHTML = esc(model.phaseTitle || "");
      tags.board.hidden = !model.phaseTitle;
    }
    // right is how much of the office's right side the design panel covers.
    function setDesignMode(on, right) {
      if (drawing) setDrawing(false);
      designOn = !!on; armed = null; sel = null; roomSel = null;
      layout(model.agents); refit(designOn ? floorBox() : null, designOn ? right : 0); above(designOn);
      canvas.classList.toggle("designing", designOn); canvas.classList.remove("placing");
      if (opts.onSelect) opts.onSelect(null, null);
    }
    // Shape changes from the panel: true when the change could be made.
    function shape(what, a, b, c) { layout(model.agents); var ok = SHAPE[what](a, b, c); if (ok !== false) { if (what === "arrange") seeAll(); else roomForAll(); saved(); } return ok !== false; }
    // A place for the new room without drawing it.
    function placeDraft() { var b = FP.place(boxesNow(), 8, 7); draft = SHAPE.draw([b.x0 + 0.1, b.z0 + 0.1], [b.x1, b.z1]); if (opts.onDraft && draft) opts.onDraft(draftSpot(), false); }
    // The room you drew, kept: a new room, or the office just made for it.
    function keepDraft(id) {
      if (!draft) return null;
      var b = draft; undrawn = null;
      layout(model.agents);
      var ok = id ? SHAPE.put(id, b) : (id = SHAPE.add(b));
      setDrawing(false); saved();
      return ok ? id : null;
    }
    function arm(kind) {
      armed = KINDS[kind] ? kind : null; sel = null; if (armed && roomSel) selectRoom(null);
      canvas.classList.toggle("placing", !!armed);
      if (opts.onSelect) opts.onSelect(null, armed);
    }
    function useDesign(d) { setDesign(d); layout(model.agents); sel = null; if (roomSel && indexOf(roomSel) < 0) selectRoom(null); if (opts.onSelect && designOn) opts.onSelect(null, armed); return cleanDesign(DESIGN); }
    // A piece added from a room's card in the design panel: put down at a free spot in that room and picked.
    function addItem(kind, roomId) {
      if (!KINDS[kind] || DESIGN.items.length >= MAX_ITEMS) return null;
      layout(model.agents);
      var spot = freeSpot(kind, roomId || null);
      if (!spot) return null;
      var it = { k: kind, x: 0, z: 0, r: 0 };
      placeAt(it, spot[0], spot[1]);
      DESIGN.items.push(it); STATIC = null;
      if (designOn && !roomSel) select({ type: "item", i: DESIGN.items.length - 1 });
      saved();
      return cleanDesign(DESIGN);
    }
    return {
      update: update, reset: reset, seeAll: seeAll, above: above, turnBy: turnBy, flyTo: flyTo, pickRoom: selectRoom, draw: setDrawing, drop: drop, placeDraft: placeDraft, keepDraft: keepDraft, shape: shape, zoomBy: zoomBy, focus: focus, setCompact: setCompact, isCompact: isCompact,
      hiring: function (needs) { hiring = needs || {}; }, setDesign: useDesign, design: function () { return cleanDesign(DESIGN); }, setDesignMode: setDesignMode, arm: arm, turn: turnSel, remove: removeSel, addItem: addItem, plan: plan,
      themeBackground: function () { return T.bg; }, room: function () { return room; }
    };
  }

  var KIND_LIST = Object.keys(KINDS).map(function (k) { return { id: k, name: KINDS[k].name, group: KINDS[k].group || "furniture" }; });
  var ROOM_LIST = ROOM_ORDER.map(function (k) { return { id: k, name: ROOMS[k].name, w: ROOMS[k].w, d: ROOMS[k].d, desks: capacity(k) + 2 }; });
  var THEME_LIST = Object.keys(THEMES).map(function (k) { return { id: k, name: THEMES[k].name, swatch: [THEMES[k].floor[0], THEMES[k].wallHi, THEMES[k].wallLo], top: THEMES[k].woodTop }; });
  // plan: where each room you added stands now, left to right, after the main office (main).
  // cap is how many desks a work room holds now, and over how many of its agents didn't fit and work in the main office.
  function plan() {
    return {
      main: { x0: M.x0, x1: M.x1, z0: M.z0, z1: M.z1 }, floor: { x0: R.x0, x1: R.x1, z0: R.z0, z1: R.z1 }, walls: PLAN.walls,
      rooms: PLAN.rooms.map(function (pr) {
        var o = copySeat(pr);
        if (pr.kind !== "break") o.cap = roomSpots(pr).length;
        o.over = (PLAN.over && PLAN.over[pr.id]) || 0;
        return o;
      })
    };
  }
  // ---------- shaping the floor: every change answers whether it could be made, and leaves the office as it was when not ----------
  var FLOOR_MAX = 80;
  function boxesNow() { return [mainBox(M.x1 - M.x0, M.z1 - M.z0)].concat(PLAN.rooms.map(FP.copy)); }
  function indexOf(id) { if (id === "main") return 0; for (var i = 0; i < DESIGN.rooms.length; i++) if (DESIGN.rooms[i].id === id) return i + 1; return -1; }
  function redo() { STATIC = null; layoutMemo.key = null; if (isFree()) useOwn.apply(null, PLAN.main || [0, 2]); fitRooms(PLAN.counts || {}, true); }
  function write(boxes) {
    DESIGN.main.size = [boxes[0].x1 - boxes[0].x0, boxes[0].z1 - boxes[0].z0];
    DESIGN.rooms.forEach(function (r, i) { var b = boxes[i + 1]; r.box = [b.x0, b.z0, b.x1, b.z1]; });
  }
  // Desks you moved in a room go with the room.
  function moveDesks(roomId, dx, dz) {
    var seats = layoutMemo.seats || {};
    Object.keys(DESIGN.desks).forEach(function (id) { if (seats[id] && seats[id].room === roomId) { var v = DESIGN.desks[id]; DESIGN.desks[id] = [r2(v[0] + dx), r2(v[1] + dz)]; } });
  }
  // The office as it stands now becomes the floor you shape: every room keeps its place, on the half-metre grid.
  function settle() {
    if (isFree()) PLAN.rooms.forEach(function (pr) { if (pr.sx || pr.sz) moveDesks(pr.id, pr.sx, pr.sz); });
    var boxes = boxesNow().map(function (b) { return { x0: FP.snap(b.x0), x1: FP.snap(b.x1), z0: FP.snap(b.z0), z1: FP.snap(b.z1) }; });
    DESIGN.rooms.forEach(function (r, i) {
      var b = FP.copy(boxes[i + 1]), min = minOf(r.kind);
      if (b.x1 - b.x0 < min[0]) { b.x1 = b.x0 + min[0]; boxes = FP.push(boxes, i + 1, b, "e") || boxes; }
    });
    write(boxes); DESIGN.room = "auto";
    redo();
  }
  function attempt(boxes, before) {
    if (!boxes) return false;
    var f = FP.around(boxes);
    if (f.x1 - f.x0 > FLOOR_MAX || f.z1 - f.z0 > FLOOR_MAX) return false;
    var was = JSON.stringify(DESIGN);
    if (before) before();
    write(boxes); redo();
    // A room too small for its people would only grow back.
    var fits = M.x1 - M.x0 === DESIGN.main.size[0] && M.z1 - M.z0 === DESIGN.main.size[1] && PLAN.rooms.every(function (p, i) { return Math.abs(p.z1 - p.z0 - (boxes[i + 1].z1 - boxes[i + 1].z0)) < 0.01; });
    if (!fits) { DESIGN = JSON.parse(was); redo(); }
    return fits;
  }
  // Room i becomes b, its changed edges pushing whatever stands in their way. Its furniture stays where it is on the floor.
  function reshape(i, b, edges) {
    var boxes = boxesNow(), was = boxes[i];
    edges.split("").forEach(function (e) {
      if (!boxes) return;
      var c = FP.copy(boxes[i]), k = { e: "x1", w: "x0", s: "z1", n: "z0" }[e];
      c[k] = b[k];
      if (i && FP.hit(c, boxes[0])) c[k] = boxes[0][{ e: "x0", w: "x1", s: "z0", n: "z1" }[e]];
      boxes = FP.push(boxes, i, c, e);
    });
    return attempt(boxes, function () {
      if (!i) return;
      var id = DESIGN.rooms[i - 1].id, dx = was.x0 - boxes[i].x0, dz = was.z0 - boxes[i].z0;
      DESIGN.items.forEach(function (it) { if (it.in === id) { it.x = r2(it.x + dx); it.z = r2(it.z + dz); } });
      boxes.forEach(function (o, j) { if (j && j !== i) moveDesks(DESIGN.rooms[j - 1].id, o.x0 - PLAN.rooms[j - 1].x0, o.z0 - PLAN.rooms[j - 1].z0); });
    });
  }
  var SHAPE = {
    design: function () { return cleanDesign(DESIGN); },
    settle: settle,
    // An edge or a corner ("e", "se") dragged to a spot on the floor. The main office's back left corner stays put.
    edge: function (id, edges, x, z) {
      var i = indexOf(id); if (i < 0) return false;
      if (!isFree()) settle();
      if (!i) edges = edges.replace(/[nw]/g, "");
      var boxes = boxesNow(), b = FP.copy(boxes[i]), min = minOf(i ? DESIGN.rooms[i - 1].kind : "main"), xs = FP.lines(boxes, i, "x"), zs = FP.lines(boxes, i, "z");
      if (edges.indexOf("e") >= 0) b.x1 = clamp(FP.near(x, xs, 0.4), b.x0 + min[0], b.x0 + MAX_ROOM_W);
      if (edges.indexOf("w") >= 0) b.x0 = clamp(FP.near(x, xs, 0.4), b.x1 - MAX_ROOM_W, b.x1 - min[0]);
      if (edges.indexOf("s") >= 0) b.z1 = clamp(FP.near(z, zs, 0.4), b.z0 + min[1], b.z0 + MAX_ROOM_W);
      if (edges.indexOf("n") >= 0) b.z0 = clamp(FP.near(z, zs, 0.4), b.z1 - MAX_ROOM_W, b.z1 - min[1]);
      return reshape(i, b, edges);
    },
    // A size you typed: to the right and the front first, the other way when the main office stands there.
    size: function (id, w, d) {
      var i = indexOf(id); if (i < 0) return false;
      if (!isFree()) settle();
      var b = boxesNow()[i], min = minOf(i ? DESIGN.rooms[i - 1].kind : "main");
      w = clamp(FP.snap(w), min[0], MAX_ROOM_W); d = clamp(FP.snap(d), min[1], MAX_ROOM_W);
      return (i ? ["es", "ws", "en", "wn"] : ["es"]).some(function (way) {
        var c = FP.copy(b);
        if (way[0] === "e") c.x1 = c.x0 + w; else c.x0 = c.x1 - w;
        if (way[1] === "s") c.z1 = c.z0 + d; else c.z0 = c.z1 - d;
        if (!reshape(i, c, way)) return false;
        var n = boxesNow()[i];
        return n.x1 - n.x0 === w && n.z1 - n.z0 === d;
      });
    },
    move: function (id, dx, dz) {
      var i = indexOf(id); if (i < 1) return false;
      if (!isFree()) settle();
      var boxes = boxesNow(), b = boxes[i], w = b.x1 - b.x0, d = b.z1 - b.z0, xs = FP.lines(boxes, i, "x"), zs = FP.lines(boxes, i, "z");
      // Either edge of the room may catch on another room's.
      function to(v, len, ls) { var p = FP.near(v, ls, 0.8), q = FP.near(v + len, ls, 0.8) - len; return ls.indexOf(p) >= 0 || ls.indexOf(q + len) < 0 ? p : q; }
      var x = to(b.x0 + dx, w, xs), z = to(b.z0 + dz, d, zs), sx = x - b.x0, sz = z - b.z0;
      boxes[i] = { x0: x, x1: x + w, z0: z, z1: z + d };
      if (!FP.free(boxes[i], boxes, i)) return false;
      return attempt(boxes, function () { moveDesks(id, sx, sz); });
    },
    add: function (b) {
      if (!isFree()) settle();
      if (DESIGN.rooms.length >= MAX_ROOMS || !FP.free(b, boxesNow())) return null;
      DESIGN.rooms.push({ name: "", about: "", kind: "work", agents: [], box: [b.x0, b.z0, b.x1, b.z1] });
      DESIGN.rooms = cleanRooms(DESIGN.rooms); redo();
      return DESIGN.rooms[DESIGN.rooms.length - 1].id;
    },
    // A room that exists already, like an office just made, goes to the box you drew for it.
    put: function (id, b) {
      var i = indexOf(id); if (i < 1) return false;
      if (!isFree()) settle();
      var boxes = boxesNow(); boxes[i] = FP.copy(b);
      return FP.free(boxes[i], boxes, i) && attempt(boxes);
    },
    // The room you draw from a to b, with how many desks fit. ok is false while it is too small to keep.
    draw: function (a, b) {
      var boxes = boxesNow(), tap = Math.abs(a[0] - b[0]) < 1 && Math.abs(a[1] - b[1]) < 1, r = FP.draw(a, tap ? [a[0] + 8, a[1] + 7] : b, boxes);
      if (!r) return null;
      r.x1 = Math.min(r.x1, r.x0 + MAX_ROOM_W); r.z1 = Math.min(r.z1, r.z0 + MAX_ROOM_W);
      r.ok = r.x1 - r.x0 >= 4 && r.z1 - r.z0 >= 4;
      r.desks = r.ok ? deskCount(r, Math.min(R.z0, r.z0)) : 0;
      return r;
    },
    arrange: function () {
      settle();
      var main = boxesNow()[0], rows = main.z1 - main.z0 >= 14 ? 1 : 2, want = DESIGN.rooms.map(function (r) {
        if (r.kind !== "break") return { w: Math.max(8, FP.snap(Math.ceil(((PLAN.counts || {})[r.id] || 0) / rows) * COL + 1.2)) };
        var w = 12, games = gamesOf(r);
        while (w < 30 && packGames({ side: "right", free: true, i: 98, x0: 0, x1: w, z0: 0, back: 0.8, z1: 8 }, games).left.length) w += 1;
        return { w: w, wide: true };
      });
      DESIGN.rooms.forEach(function (r) { var seats = layoutMemo.seats || {}; Object.keys(DESIGN.desks).forEach(function (id) { if (seats[id] && seats[id].room === r.id) delete DESIGN.desks[id]; }); });
      write([main].concat(FP.arrange(main, want))); redo();
    }
  };
  var GAME_LIST = GAME_ORDER.map(function (k) { return { id: k, name: GAMES[k].name }; });
  var LOOKS = {
    colors: Object.keys(ROOM_COLORS).map(function (k) { return { id: k, name: ROOM_COLORS[k].name, hex: ROOM_COLORS[k].hex }; }),
    floors: Object.keys(FLOORS).map(function (k) { return { id: k, name: FLOORS[k] }; }),
    desks: Object.keys(DESK_LOOKS).map(function (k) { return { id: k, name: DESK_LOOKS[k].name }; })
  };
  root.OfficeScene = { draw: draw, mount: mount, setDesign: setDesign, cleanDesign: cleanDesign, followOffices: followOffices, kinds: KIND_LIST, themes: THEME_LIST, rooms: ROOM_LIST, room: function () { return room; }, extraSpots: extraSpots, placeTags: placeTags, makeCam: makeCam, project: proj, newAnim: newAnim, layout: layout, pickSeat: pickSeat, walkPath: walkPath, batonPos: batonPos, walkAt: walkAt, rounded: rounded, legTime: legTime, legGo: legGo, DEF: DEF, ANCHORS: ANCHORS, plan: plan, breakText: breakText, limitOf: limitOf, placed: placedItems, breakSpots: breakSpots, maxRooms: MAX_ROOMS, games: GAME_LIST, looks: LOOKS, sides: SIDES, sizes: { min: MIN_SIZE, max: MAX_SIZE }, freeSpot: freeSpot, roomSpots: roomSpots, shape: SHAPE,
    styles: Object.keys(STYLES).map(function (k) { var o = copySeat(STYLES[k]); o.id = k; return o; }) };
})(typeof window !== "undefined" ? window : globalThis);
`;
