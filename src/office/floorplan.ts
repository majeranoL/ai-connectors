// Where rooms you draw stand: boxes { x0, x1, z0, z1 } in metres on a half-metre grid. Plain browser JavaScript in a
// string, like the scene it is part of. The first box is always the main office, which never moves.
export const FLOOR_PLAN = String.raw`
  var FP = (function () {
    var GRID = 0.5;
    function snap(v) { return Math.round(v / GRID) * GRID; }
    function box(x0, z0, x1, z1) { return { x0: x0, z0: z0, x1: x1, z1: z1 }; }
    function copy(b) { return box(b.x0, b.z0, b.x1, b.z1); }
    function hit(a, b) { return a.x0 < b.x1 - 0.01 && a.x1 > b.x0 + 0.01 && a.z0 < b.z1 - 0.01 && a.z1 > b.z0 + 0.01; }
    function free(b, boxes, but) { return !boxes.some(function (o, i) { return i !== but && hit(b, o); }); }
    function around(boxes) {
      var r = copy(boxes[0]);
      boxes.forEach(function (b) { r.x0 = Math.min(r.x0, b.x0); r.z0 = Math.min(r.z0, b.z0); r.x1 = Math.max(r.x1, b.x1); r.z1 = Math.max(r.z1, b.z1); });
      return r;
    }
    // Box i becomes b, and every box in its way moves over in one direction (e, w, s or n), as do the ones behind those.
    // Null when that would move the main office.
    function push(boxes, i, b, way) {
      var out = boxes.map(copy), todo = [i];
      out[i] = copy(b);
      while (todo.length) {
        var k = todo.shift(), me = out[k];
        for (var j = 0; j < out.length; j++) {
          var o = out[j];
          if (j === k || !hit(me, o)) continue;
          if (j === 0 || j === i) return null;
          var by = way === "e" ? me.x1 - o.x0 : way === "w" ? me.x0 - o.x1 : way === "s" ? me.z1 - o.z0 : me.z0 - o.z1;
          if (way === "e" || way === "w") { o.x0 += by; o.x1 += by; } else { o.z0 += by; o.z1 += by; }
          todo.push(j);
        }
      }
      return out;
    }
    // An edge close to another room's edge (or in line with one) goes right to it, so no thin gap is left.
    function near(v, lines, reach) {
      var best = snap(v), d = reach;
      lines.forEach(function (l) { if (Math.abs(l - v) <= d) { d = Math.abs(l - v); best = l; } });
      return best;
    }
    function lines(boxes, but, axis) {
      var out = [];
      boxes.forEach(function (b, i) { if (i !== but) out.push(b[axis + "0"], b[axis + "1"]); });
      return out;
    }
    // How big a floor looks on a wide screen: smaller is easier to see.
    function look(r) { return Math.max(r.x1 - r.x0, (r.z1 - r.z0) * 1.6); }
    // A free place for a room of w by d, against the others, that keeps the whole office compact.
    function place(boxes, w, d) {
      var best = null, score = 1e9;
      lines(boxes, -1, "x").forEach(function (lx) { [lx, lx - w].forEach(function (x) {
        lines(boxes, -1, "z").forEach(function (lz) { [lz, lz - d].forEach(function (z) {
          var b = box(x, z, x + w, z + d);
          if (!free(b, boxes)) return;
          // To the right and the front before the left and the back, as rooms always grew.
          var s = look(around(boxes.concat([b]))) + (z < boxes[0].z0 ? 0.3 : 0) + (x < boxes[0].x0 ? 0.3 : 0) + (Math.abs(x) + Math.abs(z)) * 0.01;
          if (s < score - 1e-6) { score = s; best = b; }
        }); });
      }); });
      return best;
    }
    // The box you draw from a to b, cut back where it runs into another room. Null when you start inside one.
    function draw(a, b, boxes) {
      var xs = lines(boxes, -1, "x"), zs = lines(boxes, -1, "z"), px = near(a[0], xs, 0.8), pz = near(a[1], zs, 0.8);
      if (boxes.some(function (o) { return a[0] > o.x0 && a[0] < o.x1 && a[1] > o.z0 && a[1] < o.z1; })) return null;
      var qx = near(b[0], xs, 0.8), qz = near(b[1], zs, 0.8), r = box(Math.min(px, qx), Math.min(pz, qz), Math.max(px, qx), Math.max(pz, qz));
      for (var n = 0; n < 40; n++) {
        var o = boxes.filter(function (q) { return hit(r, q); })[0], best = null;
        if (!o) break;
        [box(r.x0, r.z0, o.x0, r.z1), box(o.x1, r.z0, r.x1, r.z1), box(r.x0, r.z0, r.x1, o.z0), box(r.x0, o.z1, r.x1, r.z1)].forEach(function (c) {
          var on = a[0] >= c.x0 - 0.8 && a[0] <= c.x1 + 0.8 && a[1] >= c.z0 - 0.8 && a[1] <= c.z1 + 0.8, size = (c.x1 - c.x0) * (c.z1 - c.z0);
          if (on && c.x1 > c.x0 && c.z1 > c.z0 && (!best || size > (best.x1 - best.x0) * (best.z1 - best.z0))) best = c;
        });
        if (!best) return null;
        r = best;
      }
      return r;
    }
    // Everyone in one block: a row of rooms right of the main office with a hallway in front of it, and a row along the front.
    // want lists each room as { w: how wide it has to be, wide: whether it goes last }. Answers a box for each, in the same order.
    function arrange(main, want) {
      var HALL = 3, DEEP = 8, md = main.z1 - main.z0, two = md >= 14, d = two ? snap((md - HALL) / 2) : md - HALL;
      var order = want.map(function (w, i) { return i; }).sort(function (a, b) { return (want[a].wide ? 1 : 0) - (want[b].wide ? 1 : 0) || a - b; });
      var best = null, score = 1e9;
      function sum(list) { return list.reduce(function (s, i) { return s + want[i].w; }, 0); }
      for (var r = 0; r <= order.length; r++) {
        var top = order.slice(0, r), front = order.slice(r), t1 = two ? top.filter(function (x, i) { return i % 2 === 0; }) : top, t2 = two ? top.filter(function (x, i) { return i % 2; }) : [];
        var W = Math.max(main.x1 - main.x0 + Math.max(sum(t1), sum(t2)), sum(front)), s = Math.max(W, (md + (front.length ? DEEP : 0)) * 1.6);
        if (s < score - 0.01) { score = s; best = { rows: [t1, t2, front], W: W }; }
      }
      var out = [], left = main.x1, end = main.x0 + best.W;
      // Each row fills its whole width, the spare half metres going to its rooms in turn.
      function row(list, x, z, deep) {
        var spare = list.length ? Math.round((end - x - sum(list)) / GRID) : 0;
        list.forEach(function (i, n) { var w = want[i].w + Math.floor((spare + list.length - 1 - n) / list.length) * GRID; out[i] = box(x, z, x + w, z + deep); x += w; });
      }
      row(best.rows[0], left, main.z0, d);
      row(best.rows[1], left, main.z1 - d, d);
      row(best.rows[2], main.x0, main.z1, DEEP);
      return out;
    }
    // The walls between the rooms: straight runs where two different rooms, or a room and a hallway, meet, each with a
    // doorway when it is long enough. a is the room before the run (above it or left of it), b the one after; -1 is a hallway.
    function walls(boxes, floor, cost) {
      var nx = Math.round((floor.x1 - floor.x0) / GRID), nz = Math.round((floor.z1 - floor.z0) / GRID), who = new Int8Array(nx * nz).fill(-1), out = [];
      boxes.forEach(function (b, i) {
        for (var z = Math.round((b.z0 - floor.z0) / GRID); z < Math.round((b.z1 - floor.z0) / GRID); z++) for (var x = Math.round((b.x0 - floor.x0) / GRID); x < Math.round((b.x1 - floor.x0) / GRID); x++) who[z * nx + x] = i;
      });
      function scan(vert) {
        var nv = vert ? nx : nz, nu = vert ? nz : nx, u0 = vert ? floor.z0 : floor.x0, v0 = vert ? floor.x0 : floor.z0;
        for (var v = 1; v < nv; v++) {
          var cur = null;
          for (var u = 0; u <= nu; u++) {
            var a = -1, b = -1;
            if (u < nu) { a = vert ? who[u * nx + v - 1] : who[(v - 1) * nx + u]; b = vert ? who[u * nx + v] : who[v * nx + u]; }
            if (cur && (a === b || cur.a !== a || cur.b !== b)) { out.push(cur); cur = null; }
            if (a !== b) { if (!cur) cur = { vert: vert, v: v0 + v * GRID, u0: u0 + u * GRID, a: a, b: b, door: null }; cur.u1 = u0 + (u + 1) * GRID; }
          }
        }
      }
      scan(false); scan(true);
      out.forEach(function (w) {
        var L = w.u1 - w.u0, wide = L >= 2.4 ? 1.6 : 1, mid = (w.u0 + w.u1) / 2, best = 1e9;
        if (L < 1.5) return;
        // Halfway along, or as near to that as nothing stands in the way.
        for (var u = w.u0 + wide / 2 + 0.2; u <= w.u1 - wide / 2 - 0.2 + 0.01; u += 0.25) {
          var c = cost(w, u, wide) * 100 + Math.abs(u - mid);
          if (c < best) { best = c; w.door = [u - wide / 2, u + wide / 2]; }
        }
      });
      return out;
    }
    return { snap: snap, copy: copy, hit: hit, free: free, around: around, push: push, near: near, lines: lines, place: place, draw: draw, arrange: arrange, walls: walls };
  })();
`;
