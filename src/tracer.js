/* Konturverfolgung und Kurvenglättung für 1-Bit-Bitmaps (Eigenentwicklung).
 *
 *   Tracer.trace(mask, w, h, opts) -> Array von Konturen (Polygone in Pixelkoordinaten)
 *       mask: Uint8Array der Länge w*h, 1 = schwarz, 0 = weiß
 *       opts: { minArea: 2, tolerance: 0.6 }
 *   Tracer.toPathData(contours, opts) -> SVG-Pfad "d" (für fill-rule="evenodd")
 *       opts: { scale, ox, oy, smooth (0 … 1.33), decimals }
 *
 * Ablauf:
 *   1. Kanten zwischen schwarzen und weißen Pixeln werden zu geschlossenen
 *      Schleifen auf dem Pixelgitter verkettet (Schwarz liegt immer rechts).
 *   2. Die Treppenstufen werden leicht geglättet und mit Douglas-Peucker zu
 *      einem Polygon vereinfacht.
 *   3. An jeder Polygonecke entscheidet der Knickwinkel: flache Ecken werden
 *      zu kubischen Bézierkurven zwischen den Kantenmitten, spitze bleiben Ecken.
 */
var Tracer = (function () {
  'use strict';

  // Richtungen: 0 = rechts, 1 = unten, 2 = links, 3 = oben
  var DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];

  function buildEdges(mask, w, h) {
    var W1 = w + 1, out = new Uint8Array(W1 * (h + 1)), x, y, i;
    function black(xx, yy) { return xx >= 0 && yy >= 0 && xx < w && yy < h && mask[yy * w + xx] === 1; }
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        i = y * w + x;
        if (mask[i] !== 1) continue;
        if (!black(x, y - 1)) out[y * W1 + x] |= 1;               // oben: (x,y) → (x+1,y)
        if (!black(x + 1, y)) out[y * W1 + x + 1] |= 2;           // rechts: (x+1,y) → (x+1,y+1)
        if (!black(x, y + 1)) out[(y + 1) * W1 + x + 1] |= 4;     // unten: (x+1,y+1) → (x,y+1)
        if (!black(x - 1, y)) out[(y + 1) * W1 + x] |= 8;         // links: (x,y+1) → (x,y)
      }
    }
    return out;
  }

  function extractLoops(mask, w, h, minArea) {
    var W1 = w + 1, edges = buildEdges(mask, w, h), loops = [], n = edges.length;
    for (var start = 0; start < n; start++) {
      while (edges[start]) {
        var sx = start % W1, sy = (start - sx) / W1;
        var dir = edges[start] & 1 ? 0 : edges[start] & 2 ? 1 : edges[start] & 4 ? 2 : 3;
        var pts = [], x = sx, y = sy, area = 0, guard = 0;
        do {
          var vi = y * W1 + x;
          edges[vi] &= ~(1 << dir);
          pts.push(x, y);
          var nx = x + DX[dir], ny = y + DY[dir];
          area += x * ny - nx * y;
          x = nx; y = ny;
          var m = edges[y * W1 + x];
          if (!m) break;
          // an Sattelpunkten rechts abbiegen (Schwarz bleibt 4er-zusammenhängend)
          var right = (dir + 1) & 3, straight = dir, left = (dir + 3) & 3;
          if (m & (1 << right)) dir = right;
          else if (m & (1 << straight)) dir = straight;
          else if (m & (1 << left)) dir = left;
          else break;
        } while (!(x === sx && y === sy) && ++guard < 4 * n);
        if (Math.abs(area) / 2 >= minArea && pts.length >= 8) loops.push(pts);
      }
    }
    return loops;
  }

  // Treppen glätten: zweimal gleitender Mittelwert über drei Punkte (zyklisch)
  function relax(pts) {
    var n = pts.length / 2, a = new Float64Array(pts), b = new Float64Array(pts.length);
    for (var pass = 0; pass < 2; pass++) {
      for (var i = 0; i < n; i++) {
        var p = (i + n - 1) % n, q = (i + 1) % n;
        b[2 * i] = (a[2 * p] + 2 * a[2 * i] + a[2 * q]) / 4;
        b[2 * i + 1] = (a[2 * p + 1] + 2 * a[2 * i + 1] + a[2 * q + 1]) / 4;
      }
      var t = a; a = b; b = t;
    }
    return a;
  }

  function simplifyClosed(p, tol) {
    var n = p.length / 2;
    if (n < 4) return Array.prototype.slice.call(p);
    // zweiter Ankerpunkt: der am weitesten vom ersten entfernte Punkt
    var far = 0, best = -1;
    for (var i = 1; i < n; i++) {
      var d = (p[2 * i] - p[0]) * (p[2 * i] - p[0]) + (p[2 * i + 1] - p[1]) * (p[2 * i + 1] - p[1]);
      if (d > best) { best = d; far = i; }
    }
    var keep = new Uint8Array(n + 1);
    keep[0] = keep[far] = keep[n] = 1;
    var tol2 = tol * tol, stack = [0, far, far, n];
    while (stack.length) {
      var e = stack.pop(), s = stack.pop();
      if (e - s < 2) continue;
      var ax = p[2 * (s % n)], ay = p[2 * (s % n) + 1], bx = p[2 * (e % n)], by = p[2 * (e % n) + 1];
      var vx = bx - ax, vy = by - ay, len2 = vx * vx + vy * vy, maxD = -1, idx = -1;
      for (var k = s + 1; k < e; k++) {
        var px = p[2 * (k % n)] - ax, py = p[2 * (k % n) + 1] - ay, dd;
        if (len2 > 1e-12) {
          var cr = px * vy - py * vx;
          dd = cr * cr / len2;
        } else dd = px * px + py * py;
        if (dd > maxD) { maxD = dd; idx = k; }
      }
      if (maxD > tol2) {
        keep[idx] = 1;
        stack.push(s, idx, idx, e);
      }
    }
    var out = [];
    for (var j = 0; j < n; j++) if (keep[j]) out.push(p[2 * j], p[2 * j + 1]);
    return out;
  }

  function trace(mask, w, h, opts) {
    opts = opts || {};
    var minArea = opts.minArea === undefined ? 2 : opts.minArea;
    var tol = opts.tolerance === undefined ? 0.6 : opts.tolerance;
    var loops = extractLoops(mask, w, h, minArea), out = [];
    for (var i = 0; i < loops.length; i++) {
      var poly = simplifyClosed(relax(loops[i]), tol);
      if (poly.length >= 6) out.push(poly);
    }
    return out;
  }

  function toPathData(contours, opts) {
    opts = opts || {};
    var sc = opts.scale || 1, ox = opts.ox || 0, oy = opts.oy || 0;
    var dec = opts.decimals === undefined ? 2 : opts.decimals;
    // smooth 0 → nur Ecken; 1.33 → fast alles rund
    var smooth = opts.smooth === undefined ? 1 : opts.smooth;
    var cosLimit = Math.cos(Math.min(Math.PI, smooth / 1.33 * Math.PI * 0.85)); // Knick, ab dem eine Ecke bleibt
    var k = 0.55 + 0.12 * Math.min(1, smooth);                                  // Kontrollpunkt-Faktor
    function X(v) { return (v * sc + ox).toFixed(dec); }
    function Y(v) { return (v * sc + oy).toFixed(dec); }
    var out = [];
    for (var c = 0; c < contours.length; c++) {
      var p = contours[c], n = p.length / 2, segs = [];
      for (var i = 0; i < n; i++) {
        var a = (i + n - 1) % n, b = (i + 1) % n;
        var vx = p[2 * i], vy = p[2 * i + 1];
        var m1x = (p[2 * a] + vx) / 2, m1y = (p[2 * a + 1] + vy) / 2;
        var m2x = (vx + p[2 * b]) / 2, m2y = (vy + p[2 * b + 1]) / 2;
        var e1x = vx - p[2 * a], e1y = vy - p[2 * a + 1], e2x = p[2 * b] - vx, e2y = p[2 * b + 1] - vy;
        var l1 = Math.hypot(e1x, e1y), l2 = Math.hypot(e2x, e2y);
        var cosT = l1 && l2 ? (e1x * e2x + e1y * e2y) / (l1 * l2) : 1;     // 1 = gerade, -1 = Umkehr
        if (i === 0) out.push('M' + X(m1x) + ' ' + Y(m1y));
        if (cosT < cosLimit || smooth <= 0) {
          out.push('L' + X(vx) + ' ' + Y(vy) + ' ' + X(m2x) + ' ' + Y(m2y));
        } else {
          out.push('C' + X(m1x + k * (vx - m1x)) + ' ' + Y(m1y + k * (vy - m1y)) + ' ' +
            X(m2x + k * (vx - m2x)) + ' ' + Y(m2y + k * (vy - m2y)) + ' ' + X(m2x) + ' ' + Y(m2y));
        }
      }
      out.push('Z');
    }
    return out.join('');
  }

  return { trace: trace, toPathData: toPathData };
})();
