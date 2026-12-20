/* Schäublone-Generator – Anwendungslogik.
 * Alles läuft lokal im Browser: kein Upload, keine Netzwerkanfragen.
 */
(function () {
  'use strict';

  // ------------------------------------------------------------------
  // Grundwerte
  // ------------------------------------------------------------------
  var PAGE_W = 1000;                       // interne Seitenbreite (Einheiten)
  var ASPECTS = { portrait: 4 / 3, a4: Math.SQRT2, square: 1 };
  var ASPECT_MM = { portrait: [210, 280], a4: [210, 297], square: [210, 210] };
  var STORE_KEY = 'schaeublone.settings.v1';
  var MAX_SRC = 2600;                      // größere Fotos werden verkleinert

  var DEFAULTS = {
    zoom: 1, panX: 0, panY: 0, rotate: 0, ghost: true,
    threshold: 120, brightness: 0, contrast: 15, blur: 4, despeckle: 6,
    detail: 700, smooth: 1, invert: false,
    levels: 1, t2: 165, t3: 205,
    bridges: false, bridgeWidth: 8,
    line1: 'Stasi 2.0', line2: '', line3: '',
    font: 'stardos', fit: true, size: 16, lineHeight: 1.1, tracking: 0,
    textPos: 'below', sideMode: 'rotated', rotDir: 'ccw', gap: 3,
    aspect: 'portrait', margin: 7,
    pngWidth: 2000, png1bit: true,
    sheetGrid: '2x3', sheetMargin: 8, sheetGap: 0, sheetRotate: true, cropMarks: true, cutLines: false,
    remember: false
  };
  // nicht dauerhaft speichern (fotobezogen)
  var VOLATILE = { zoom: 1, panX: 1, panY: 1, rotate: 1 };

  var TONES = {
    1: ['#000000'],
    2: ['#000000', '#8c8c8c'],
    3: ['#000000', '#5a5a5a', '#b4b4b4']
  };

  var FMT = {
    zoom: function (v) { return v.toFixed(2) + '×'; },
    rotate: function (v) { return v.toFixed(1) + '°'; },
    lineHeight: function (v) { return v.toFixed(2); },
    smooth: function (v) { return v.toFixed(2); },
    detail: function (v) { return String(v); },
    sheetMargin: function (v) { return num(v, 1) + ' mm'; },
    sheetGap: function (v) { return num(v, 1) + ' mm'; }
  };

  var S = {};
  var img = null;          // ImageBitmap oder Canvas des Fotos
  var cache = { aKey: '', a: null, bKey: '', b: null, cKey: '', c: null, layout: null };

  // ------------------------------------------------------------------
  // Hilfsfunktionen
  // ------------------------------------------------------------------
  function $(sel) { return document.querySelector(sel); }
  function $all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v, d) { return Number(v).toFixed(d === undefined ? 2 : d).replace(/\.?0+$/, '') || '0'; }

  function b64ToBuffer(b64) {
    var bin = atob(b64), len = bin.length, bytes = new Uint8Array(len);
    for (var i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  var toastTimer = 0;
  function toast(msg, ms) {
    var t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, ms || 2600);
  }

  // ------------------------------------------------------------------
  // Schriften (eingebettet, werden aus Base64 geparst – kein Netzwerk)
  // ------------------------------------------------------------------
  var fonts = {};
  function getFont(key) {
    if (!FONT_DATA[key]) key = 'stardos';
    if (!fonts[key]) fonts[key] = opentype.parse(b64ToBuffer(FONT_DATA[key].data));
    return fonts[key];
  }

  function installLogoFont() {
    try {
      if (typeof FontFace === 'undefined') return;
      var ff = new FontFace('Schablone', b64ToBuffer(FONT_DATA.stardos.data));
      ff.load().then(function (f) { document.fonts.add(f); }, function () {});
    } catch (e) { /* egal – nur Deko */ }
  }

  // ------------------------------------------------------------------
  // Einstellungen
  // ------------------------------------------------------------------
  function loadSettings() {
    var k;
    for (k in DEFAULTS) S[k] = DEFAULTS[k];
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        var saved = JSON.parse(raw);
        for (k in saved) {
          if (Object.prototype.hasOwnProperty.call(DEFAULTS, k) && !VOLATILE[k] &&
              typeof saved[k] === typeof DEFAULTS[k]) S[k] = saved[k];
        }
        S.remember = true;
      }
    } catch (e) { /* localStorage nicht verfügbar */ }
  }

  var saveTimer = 0;
  function saveSettings() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try {
        if (!S.remember) { localStorage.removeItem(STORE_KEY); return; }
        var out = {};
        for (var k in DEFAULTS) if (!VOLATILE[k]) out[k] = S[k];
        localStorage.setItem(STORE_KEY, JSON.stringify(out));
      } catch (e) { /* ignorieren */ }
    }, 300);
  }

  // ------------------------------------------------------------------
  // Layout: Seite, Bildrahmen, Text
  // ------------------------------------------------------------------
  // Pfad eines opentype-Objekts als SVG-"d"; tf bildet lokale auf Seitenkoordinaten ab
  function pathToD(path, tf) {
    var out = [], cmds = path.commands, c, a, b, e;
    function f(v) { return (Math.round(v * 100) / 100).toString(); }
    function P(x, y) { var q = tf(x, y); return f(q[0]) + ' ' + f(q[1]); }
    for (var i = 0; i < cmds.length; i++) {
      c = cmds[i];
      switch (c.type) {
        case 'M': out.push('M' + P(c.x, c.y)); break;
        case 'L': out.push('L' + P(c.x, c.y)); break;
        case 'Q': out.push('Q' + P(c.x1, c.y1) + ' ' + P(c.x, c.y)); break;
        case 'C': out.push('C' + P(c.x1, c.y1) + ' ' + P(c.x2, c.y2) + ' ' + P(c.x, c.y)); break;
        case 'Z': out.push('Z'); break;
      }
    }
    return out.join('');
  }

  // ------------------------------------------------------------------
  // Druckbogen A4: Zellen-Geometrie (Maße in mm, Ursprung oben links)
  // ------------------------------------------------------------------
  var SHEET_W = 210, SHEET_H = 297;
  var ROTATE_GAIN = 1.15;   // nur drehen, wenn das Motiv dadurch mindestens 15 % größer wird
  var GRIDS = { '1x1': [1, 1], '2x3': [2, 3], '2x4': [2, 4] };

  function sheetCells() {
    var g = GRIDS[S.sheetGrid] || GRIDS['2x3'], cols = g[0], rows = g[1];
    var m = S.sheetMargin, gap = S.sheetGap;
    var cw = (SHEET_W - 2 * m - (cols - 1) * gap) / cols;
    var ch = (SHEET_H - 2 * m - (rows - 1) * gap) / rows;
    return { cols: cols, rows: rows, m: m, gap: gap, cw: cw, ch: ch };
  }

  // Seitenverhältnis (Höhe/Breite) des Motivs
  function aspectRatio() {
    if (S.aspect === 'sheet') {
      var c = sheetCells(), r = c.ch / c.cw;
      // deutlich quer liegende Zellen werden (mit Drehoption) mit einem Hochformat-Motiv gedreht befüllt
      return S.sheetRotate && r < 1 / ROTATE_GAIN ? 1 / r : r;
    }
    return ASPECTS[S.aspect] || ASPECTS.portrait;
  }

  function designMM() {
    if (S.aspect === 'sheet') {
      var c = sheetCells(), r = aspectRatio(), w = r * c.cw > c.ch + 0.01 ? c.ch : c.cw;
      return [Math.round(w * 100) / 100, Math.round(w * r * 100) / 100];
    }
    return ASPECT_MM[S.aspect] || ASPECT_MM.portrait;
  }

  // Platzierung des Motivs (L.W × L.H Einheiten) in jeder Zelle
  function sheetGeometry(L) {
    var c = sheetCells();
    var s0 = Math.min(c.cw / L.W, c.ch / L.H), s1 = Math.min(c.cw / L.H, c.ch / L.W);
    var rot = S.sheetRotate && s1 > s0 * ROTATE_GAIN;
    var s = rot ? s1 : s0;
    var w = (rot ? L.H : L.W) * s, h = (rot ? L.W : L.H) * s;
    var cells = [];
    for (var r = 0; r < c.rows; r++) {
      for (var k = 0; k < c.cols; k++) {
        var cx = c.m + k * (c.cw + c.gap), cy = c.m + r * (c.ch + c.gap);
        cells.push({ cx: cx, cy: cy, x: cx + (c.cw - w) / 2, y: cy + (c.ch - h) / 2 });
      }
    }
    c.s = s; c.rot = rot; c.w = w; c.h = h; c.cells = cells; c.L = L;
    return c;
  }

  // Schnittmarken und -linien (Liste von Strecken in mm)
  function sheetMarks(G) {
    var xs = [], ys = [], marks = [], lines = [], i;
    for (i = 0; i < G.cols; i++) {
      var x0 = G.m + i * (G.cw + G.gap);
      xs.push(x0, x0 + G.cw);
    }
    for (i = 0; i < G.rows; i++) {
      var y0 = G.m + i * (G.ch + G.gap);
      ys.push(y0, y0 + G.ch);
    }
    function uniq(a) { return a.filter(function (v, j) { return a.findIndex(function (u) { return Math.abs(u - v) < 0.01; }) === j; }); }
    xs = uniq(xs); ys = uniq(ys);
    var off = 1, len = Math.min(5, G.m - 1.5);
    if (S.cropMarks && len > 0.8) {
      xs.forEach(function (x) {
        marks.push([x, G.m - off - len, x, G.m - off]);
        marks.push([x, SHEET_H - G.m + off, x, SHEET_H - G.m + off + len]);
      });
      ys.forEach(function (y) {
        marks.push([G.m - off - len, y, G.m - off, y]);
        marks.push([SHEET_W - G.m + off, y, SHEET_W - G.m + off + len, y]);
      });
    }
    if (S.cutLines) {
      xs.forEach(function (x) { if (x > G.m + 0.01 && x < SHEET_W - G.m - 0.01) lines.push([x, G.m, x, SHEET_H - G.m]); });
      ys.forEach(function (y) { if (y > G.m + 0.01 && y < SHEET_H - G.m - 0.01) lines.push([G.m, y, SHEET_W - G.m, y]); });
    }
    return { marks: marks, lines: lines };
  }

  function isSide() { return S.textPos === 'left' || S.textPos === 'right'; }

  // Textblock in lokalen Koordinaten aufbauen. Ergebnis: Zeilen aus Teilstücken
  // (opentype-Pfad + Versatz) und Gesamtrahmen. "length" ist die Ausdehnung in
  // Leserichtung, "thick" die Ausdehnung quer dazu (vor einer Drehung).
  function buildText(font, texts, size, stacked) {
    var lines = [], x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    function addBox(bb, dx, dy) {
      x1 = Math.min(x1, bb.x1 + dx); x2 = Math.max(x2, bb.x2 + dx);
      y1 = Math.min(y1, bb.y1 + dy); y2 = Math.max(y2, bb.y2 + dy);
    }
    if (!stacked) {
      var opts = { kerning: true, letterSpacing: S.tracking / 100 }, lh = size * S.lineHeight, row = 0;
      texts.forEach(function (t) {
        var p = font.getPath(t, 0, 0, size, opts), bb = p.getBoundingBox();
        if (bb.isEmpty && bb.isEmpty()) return;
        var dx = -(bb.x1 + bb.x2) / 2, dy = row * lh;
        lines.push({ text: t, pieces: [{ path: p, dx: dx, dy: dy }] });
        addBox(bb, dx, dy);
        row++;
      });
      return { lines: lines, x1: x1, y1: y1, x2: x2, y2: y2, length: x2 - x1, thick: y2 - y1 };
    }
    // gestapelt: Buchstaben aufrecht untereinander, jede Zeile eine Spalte
    var upm = font.unitsPerEm;
    var capH = (font.tables.os2 && font.tables.os2.sCapHeight || upm * 0.7) / upm;
    var step = size * (capH + 0.3 + S.tracking / 100);
    var maxAdv = 0;
    texts.forEach(function (t) {
      Array.from(t).forEach(function (ch) { maxAdv = Math.max(maxAdv, font.charToGlyph(ch).advanceWidth || 0); });
    });
    var pitch = size * ((maxAdv / upm) * S.lineHeight + 0.2), col = 0;
    texts.forEach(function (t) {
      var pieces = [], cx = col * pitch, j = 0;
      Array.from(t).forEach(function (ch) {
        if (/\s/.test(ch)) { j += 0.6; return; }
        var p = font.getPath(ch, 0, 0, size), bb = p.getBoundingBox();
        if (!(bb.isEmpty && bb.isEmpty())) {
          var dx = cx - (bb.x1 + bb.x2) / 2, dy = j * step;
          pieces.push({ path: p, dx: dx, dy: dy });
          addBox(bb, dx, dy);
        }
        j++;
      });
      if (pieces.length) { lines.push({ text: t, pieces: pieces }); col++; }
    });
    return { lines: lines, x1: x1, y1: y1, x2: x2, y2: y2, length: y2 - y1, thick: x2 - x1 };
  }

  function computeLayout() {
    var W = PAGE_W, H = Math.round(W * aspectRatio());
    var m = S.margin * W / 100, cw = W - 2 * m, chh = H - 2 * m;
    var font = getFont(S.font);
    var texts = [S.line1, S.line2, S.line3].filter(function (t) { return t && t.trim(); });
    var side = isSide(), stacked = side && S.sideMode === 'stacked';
    var rot = side && !stacked ? (S.rotDir === 'cw' ? 1 : -1) : 0;
    var size = 0, block = null;

    if (texts.length) {
      if (S.fit) {
        var probe = buildText(font, texts, 100, stacked);
        var target = side ? chh : cw, maxThick = side ? W * 0.35 : H * 0.35;
        size = probe.length > 0 ? target / probe.length * 100 : 100;
        if (probe.thick * size / 100 > maxThick) size = maxThick / probe.thick * 100;
      } else {
        size = S.size * W / 100;
      }
      block = buildText(font, texts, size, stacked);
      if (!block.lines.length) block = null;
    }

    // Drehung um 90°: im Uhrzeigersinn (x,y) → (−y, x), dagegen (x,y) → (y, −x)
    function rotate(x, y) { return rot === 1 ? [-y, x] : rot === -1 ? [y, -x] : [x, y]; }
    var bw = 0, bh = 0, bx1 = 0, by1 = 0;
    if (block) {
      var c1 = rotate(block.x1, block.y1), c2 = rotate(block.x2, block.y2);
      bx1 = Math.min(c1[0], c2[0]); by1 = Math.min(c1[1], c2[1]);
      bw = Math.abs(c2[0] - c1[0]); bh = Math.abs(c2[1] - c1[1]);
    }
    var gap = block ? S.gap * W / 100 : 0;
    var ix = m, iy = m, iw = cw, ih = chh, tx = 0, ty = 0;
    if (block) {
      if (side) {
        iw = Math.max(W * 0.2, cw - bw - gap);
        if (S.textPos === 'left') { ix = W - m - iw; tx = m; }
        else { ix = m; tx = ix + iw + gap; }
        ty = m + (chh - bh) / 2;
      } else {
        ih = Math.max(H * 0.2, chh - bh - gap);
        if (S.textPos === 'above') { iy = H - m - ih; ty = m; }
        else { iy = m; ty = iy + ih + gap; }
        tx = (W - bw) / 2;
      }
    }

    var textItems = !block ? [] : block.lines.map(function (l) {
      var d = l.pieces.map(function (pc) {
        return pathToD(pc.path, function (x, y) {
          var r = rotate(x + pc.dx, y + pc.dy);
          return [r[0] - bx1 + tx, r[1] - by1 + ty];
        });
      }).join('');
      return { text: l.text, d: d, p2d: new Path2D(d) };
    });

    return { W: W, H: H, m: m, ix: ix, iy: iy, iw: iw, ih: ih, text: textItems, fontSize: size };
  }

  // ------------------------------------------------------------------
  // Bildverarbeitung
  // ------------------------------------------------------------------
  var work = document.createElement('canvas');
  var workCtx = work.getContext('2d', { willReadFrequently: true });

  function photoTransform(ctx, L, k) {
    // k: Pixel pro Seiteneinheit; Ursprung = linke obere Ecke des Bildrahmens
    var iw = img.width, ih = img.height;
    var base = Math.max(L.iw / iw, L.ih / ih);
    var sc = base * S.zoom;
    ctx.translate((L.iw / 2 + S.panX * L.iw) * k, (L.ih / 2 + S.panY * L.iw) * k);
    ctx.rotate(S.rotate * Math.PI / 180);
    ctx.scale(sc * k, sc * k);
    ctx.translate(-iw / 2, -ih / 2);
  }

  function boxesForGauss(sigma, n) {
    var wIdeal = Math.sqrt((12 * sigma * sigma / n) + 1);
    var wl = Math.floor(wIdeal); if (wl % 2 === 0) wl--;
    var wu = wl + 2;
    var mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
    var mm = Math.round(mIdeal), sizes = [];
    for (var i = 0; i < n; i++) sizes.push(i < mm ? wl : wu);
    return sizes;
  }

  function boxBlurH(src, dst, w, h, r) {
    var iarr = 1 / (r + r + 1);
    for (var y = 0; y < h; y++) {
      var ti = y * w, li = ti, ri = ti + r;
      var fv = src[ti], lv = src[ti + w - 1], val = (r + 1) * fv, j;
      for (j = 0; j < r; j++) val += src[ti + Math.min(j, w - 1)];
      for (j = 0; j < w; j++) {
        val += (ri < y * w + w ? src[ri] : lv) - (j - r - 1 >= 0 ? src[li] : fv);
        if (j - r - 1 >= 0) li++;
        ri++;
        dst[ti + j] = val * iarr;
      }
    }
  }
  function boxBlurV(src, dst, w, h, r) {
    var iarr = 1 / (r + r + 1);
    for (var x = 0; x < w; x++) {
      var fv = src[x], lv = src[x + w * (h - 1)], val = (r + 1) * fv, j;
      for (j = 0; j < r; j++) val += src[x + Math.min(j, h - 1) * w];
      for (j = 0; j < h; j++) {
        var addI = j + r, subI = j - r - 1;
        val += (addI < h ? src[x + addI * w] : lv) - (subI >= 0 ? src[x + subI * w] : fv);
        dst[x + j * w] = val * iarr;
      }
    }
  }
  function gaussBlur(data, w, h, sigma) {
    if (sigma < 0.3) return data;
    var tmp = new Float32Array(data.length), boxes = boxesForGauss(sigma, 3);
    for (var i = 0; i < 3; i++) {
      var r = (boxes[i] - 1) / 2;
      if (r < 1) continue;
      boxBlurH(data, tmp, w, h, r);
      boxBlurV(tmp, data, w, h, r);
    }
    return data;
  }

  // Stufe A: Ausschnitt → Graustufen → Helligkeit/Kontrast → Invertieren → Glättung
  function stageA(L) {
    var pw = Math.round(S.detail), ph = Math.max(8, Math.round(pw * L.ih / L.iw));
    var key = [img ? img.__id : 0, pw, ph, L.iw.toFixed(2), L.ih.toFixed(2), S.zoom, S.panX, S.panY, S.rotate,
      S.brightness, S.contrast, S.blur, S.invert].join('|');
    if (cache.aKey === key) return cache.a;

    work.width = pw; work.height = ph;
    workCtx.setTransform(1, 0, 0, 1, 0, 0);
    workCtx.fillStyle = '#fff';
    workCtx.fillRect(0, 0, pw, ph);
    if (img) {
      workCtx.save();
      workCtx.imageSmoothingEnabled = true;
      workCtx.imageSmoothingQuality = 'high';
      photoTransform(workCtx, L, pw / L.iw);
      workCtx.drawImage(img, 0, 0);
      workCtx.restore();
    }
    var px = workCtx.getImageData(0, 0, pw, ph).data;
    var n = pw * ph, g = new Float32Array(n);
    var C = clamp(S.contrast * 2.55, -254, 254);
    var cf = (259 * (C + 255)) / (255 * (259 - C));
    var b = S.brightness * 1.28;
    for (var i = 0, j = 0; i < n; i++, j += 4) {
      var v = 0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2];
      v = (v - 128) * cf + 128 + b;
      v = v < 0 ? 0 : v > 255 ? 255 : v;
      if (S.invert) v = 255 - v;
      g[i] = v;
    }
    gaussBlur(g, pw, ph, S.blur * pw / 1000);
    cache.aKey = key;
    cache.a = { gray: g, w: pw, h: ph };
    cache.bKey = '';
    return cache.a;
  }

  // Zusammenhangskomponenten (4er-Nachbarschaft) für Pixel mit mask==val
  function components(mask, w, h, val) {
    var n = w * h, labels = new Int32Array(n).fill(-1);
    var sizes = [], border = [], stack = new Int32Array(n), count = 0;
    for (var s = 0; s < n; s++) {
      if (mask[s] !== val || labels[s] !== -1) continue;
      var sp = 0, size = 0, touches = false;
      stack[sp++] = s; labels[s] = count;
      while (sp) {
        var p = stack[--sp], x = p % w, y = (p - x) / w;
        size++;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches = true;
        if (x > 0 && mask[p - 1] === val && labels[p - 1] === -1) { labels[p - 1] = count; stack[sp++] = p - 1; }
        if (x < w - 1 && mask[p + 1] === val && labels[p + 1] === -1) { labels[p + 1] = count; stack[sp++] = p + 1; }
        if (y > 0 && mask[p - w] === val && labels[p - w] === -1) { labels[p - w] = count; stack[sp++] = p - w; }
        if (y < h - 1 && mask[p + w] === val && labels[p + w] === -1) { labels[p + w] = count; stack[sp++] = p + w; }
      }
      sizes.push(size); border.push(touches); count++;
    }
    return { labels: labels, sizes: sizes, border: border, count: count };
  }

  function removeSmall(mask, w, h, val, minArea, keepBorder) {
    if (minArea < 1) return;
    var cc = components(mask, w, h, val), small = new Uint8Array(cc.count), any = false;
    for (var c = 0; c < cc.count; c++) {
      if (cc.sizes[c] < minArea && !(keepBorder && cc.border[c])) { small[c] = 1; any = true; }
    }
    if (!any) return;
    for (var i = 0, n = w * h; i < n; i++) {
      var l = cc.labels[i];
      if (l >= 0 && small[l]) mask[i] = 1 - val;
    }
  }

  // Automatische Stege: jede weiße Insel wird über den kürzesten Weg durch
  // Schwarz mit dem Außenbereich (oder einer bereits verbundenen Insel) verbunden.
  function addBridges(mask, w, h, bw) {
    var cc = components(mask, w, h, 0), labels = cc.labels, count = cc.count;
    var OUT = count, parent = new Int32Array(count + 1), i;
    for (i = 0; i <= count; i++) parent[i] = i;
    function find(a) { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; }
    function union(a, b) { a = find(a); b = find(b); if (a !== b) parent[a] = b; return b; }

    var islands = [], members = {};
    for (i = 0; i < count; i++) {
      if (cc.border[i]) union(i, OUT);
      else islands.push(i);
    }
    if (!islands.length) return 0;

    // Pixellisten je Komponente
    var n = w * h, start = new Int32Array(count + 1), pos, list = new Int32Array(n);
    for (i = 0; i < n; i++) if (labels[i] >= 0) start[labels[i] + 1]++;
    for (i = 0; i < count; i++) start[i + 1] += start[i];
    pos = start.slice(0, count);
    for (i = 0; i < n; i++) if (labels[i] >= 0) list[pos[labels[i]]++] = i;
    islands.forEach(function (c) { members[c] = [c]; });

    var stamp = new Uint32Array(n), origin = new Int32Array(n), queue = new Int32Array(n);
    var round = 0, made = 0, r = bw / 2;
    var dx8 = [-1, 1, 0, 0, -1, 1, -1, 1], dy8 = [0, 0, -1, 1, -1, -1, 1, 1];

    function cut(x0, y0, x1, y1) {
      var len = Math.hypot(x1 - x0, y1 - y0), ux = len ? (x1 - x0) / len : 0, uy = len ? (y1 - y0) / len : 0;
      // etwas über beide Enden hinaus, damit der Steg sicher anschließt
      var ext = r + 1, sx = x0 - ux * ext, sy = y0 - uy * ext, total = len + 2 * ext;
      var steps = Math.max(1, Math.ceil(total * 2)), rr = r * r, comp = labelOfCut;
      for (var st = 0; st <= steps; st++) {
        var cx = sx + ux * total * st / steps, cy = sy + uy * total * st / steps;
        var xa = Math.max(0, Math.floor(cx - r)), xb = Math.min(w - 1, Math.ceil(cx + r));
        var ya = Math.max(0, Math.floor(cy - r)), yb = Math.min(h - 1, Math.ceil(cy + r));
        for (var yy = ya; yy <= yb; yy++) {
          for (var xx = xa; xx <= xb; xx++) {
            var ddx = xx + 0.5 - cx, ddy = yy + 0.5 - cy;
            if (ddx * ddx + ddy * ddy <= rr + 0.25) {
              var q = yy * w + xx;
              if (mask[q]) { mask[q] = 0; labels[q] = comp; }
            }
          }
        }
      }
    }
    var labelOfCut = 0;

    for (var ii = 0; ii < islands.length; ii++) {
      var isl = islands[ii];
      var guard = 0;
      while (find(isl) !== find(OUT) && guard++ < 1000) {
        var grp = find(isl);
        // Quellen: alle Pixel aller Komponenten dieser Gruppe
        round++;
        var qh = 0, qt = 0, comps = members[grp] || [isl];
        for (var ci = 0; ci < comps.length; ci++) {
          var cid = comps[ci];
          for (var k = start[cid]; k < start[cid + 1]; k++) {
            var p0 = list[k];
            stamp[p0] = round; origin[p0] = p0; queue[qt++] = p0;
          }
        }
        var found = -1, foundFrom = -1, foundGroup = -1, tx = 0, ty = 0;
        while (qh < qt && found < 0) {
          var p = queue[qh++], x = p % w, y = (p - x) / w;
          if (mask[p] === 1 && (x === 0 || y === 0 || x === w - 1 || y === h - 1)) {
            found = p; foundFrom = origin[p]; foundGroup = find(OUT);
            tx = x === 0 ? -2 : x === w - 1 ? w + 1 : x;
            ty = y === 0 ? -2 : y === h - 1 ? h + 1 : y;
            break;
          }
          for (var d = 0; d < 8; d++) {
            var nx = x + dx8[d], ny = y + dy8[d];
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            var q = ny * w + nx;
            if (stamp[q] === round) continue;
            stamp[q] = round;
            if (mask[q] === 0) {
              var lg = labels[q] >= 0 ? find(labels[q]) : -1;
              if (lg !== grp && lg !== -1) {
                found = q; foundFrom = origin[p]; foundGroup = lg; tx = nx; ty = ny;
                break;
              }
              continue;
            }
            origin[q] = origin[p];
            queue[qt++] = q;
          }
        }
        if (found < 0) break; // sollte nicht vorkommen
        var fx = foundFrom % w, fy = (foundFrom - fx) / w;
        labelOfCut = isl;
        cut(fx + 0.5, fy + 0.5, tx + 0.5, ty + 0.5);
        var a = grp, bgrp = foundGroup;
        var root = union(a, bgrp);
        // Mitgliederlisten zusammenführen (die Außengruppe braucht keine Liste)
        var ma = members[a] || [], mb = members[bgrp] || [];
        if (root === find(OUT)) { delete members[a]; delete members[bgrp]; }
        else { members[root] = ma.concat(mb); if (root !== a) delete members[a]; if (root !== bgrp) delete members[bgrp]; }
        made++;
      }
    }
    return made;
  }

  // Stufe B: Schwellwert(e) → Masken je Tonstufe → Despeckle → Stege
  function thresholds() {
    var t = [S.threshold];
    if (S.levels >= 2) t.push(Math.max(S.t2, S.threshold + 1));
    if (S.levels >= 3) t.push(Math.max(S.t3, t[1] + 1));
    return t;
  }

  function stageB(A) {
    var ts = thresholds();
    var key = [cache.aKey, ts.join(','), S.despeckle, S.bridges, S.bridgeWidth].join('|');
    if (cache.bKey === key) return cache.b;
    var w = A.w, h = A.h, n = w * h, g = A.gray, masks = [], k, i;
    var minArea = Math.round(S.despeckle * S.despeckle * w * w / 1e5);
    for (k = 0; k < ts.length; k++) {
      var m = new Uint8Array(n), t = ts[k];
      for (i = 0; i < n; i++) m[i] = g[i] < t ? 1 : 0;
      removeSmall(m, w, h, 1, minArea, false);
      removeSmall(m, w, h, 0, minArea, true);
      masks.push(m);
    }
    // hellere Stufen enthalten die dunkleren (gestapelte Schablonen)
    for (k = 1; k < masks.length; k++) {
      var a = masks[k], b = masks[k - 1];
      for (i = 0; i < n; i++) if (b[i]) a[i] = 1;
    }
    var bridgeCount = 0;
    if (S.bridges) {
      var bw = Math.max(1.5, S.bridgeWidth * w / 1000);
      for (k = 0; k < masks.length; k++) bridgeCount += addBridges(masks[k], w, h, bw);
    }
    // Rasterbild für die schnelle Vorschau
    var tones = TONES[masks.length], rgb = tones.map(function (hex) {
      return [parseInt(hex.substr(1, 2), 16), parseInt(hex.substr(3, 2), 16), parseInt(hex.substr(5, 2), 16)];
    });
    var cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    var cctx = cv.getContext('2d'), id = cctx.createImageData(w, h), d = id.data;
    for (i = 0; i < n; i++) {
      var col = null;
      for (k = 0; k < masks.length; k++) if (masks[k][i]) { col = rgb[k]; break; }
      var j = i * 4;
      if (col) { d[j] = col[0]; d[j + 1] = col[1]; d[j + 2] = col[2]; }
      else { d[j] = d[j + 1] = d[j + 2] = 255; }
      d[j + 3] = 255;
    }
    cctx.putImageData(id, 0, 0);
    cache.bKey = key;
    cache.b = { masks: masks, w: w, h: h, raster: cv, bridges: bridgeCount, tones: tones };
    cache.cKey = '';
    return cache.b;
  }

  // Stufe C: Vektorisieren (eigener Tracer, siehe tracer.js)
  function stageC(B, L) {
    var key = [cache.bKey, S.smooth, L.ix, L.iy, L.iw].join('|');
    if (cache.cKey === key) return cache.c;
    var scale = L.iw / B.w, layers = [];
    for (var k = 0; k < B.masks.length; k++) {
      var curves = Tracer.trace(B.masks[k], B.w, B.h, { minArea: 2, tolerance: 0.6 });
      var d = Tracer.toPathData(curves, { scale: scale, ox: L.ix, oy: L.iy, smooth: S.smooth, decimals: 2 });
      layers.push({ d: d, p2d: new Path2D(d), color: B.tones[k], count: curves.length });
    }
    cache.cKey = key;
    cache.c = { layers: layers };
    return cache.c;
  }

  function otsu(gray) {
    var hist = new Float64Array(256), n = gray.length, i;
    for (i = 0; i < n; i++) hist[gray[i] | 0]++;
    var sum = 0; for (i = 0; i < 256; i++) sum += i * hist[i];
    var sumB = 0, wB = 0, best = 0, th = 128;
    for (i = 0; i < 256; i++) {
      wB += hist[i]; if (!wB) continue;
      var wF = n - wB; if (!wF) break;
      sumB += i * hist[i];
      var mB = sumB / wB, mF = (sum - sumB) / wF, between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; th = i; }
    }
    return clamp(th + 1, 1, 254);
  }

  // ------------------------------------------------------------------
  // Vorschau
  // ------------------------------------------------------------------
  var view = $('#view'), vctx = view.getContext('2d');
  var dragging = false, vectorTimer = 0, rafPending = false, fullDirty = true;

  function fitCanvas(L) {
    var stage = $('#stage');
    var isMobile = window.matchMedia('(max-width: 860px)').matches;
    var availW = stage.clientWidth;
    var availH = isMobile ? Math.max(260, window.innerHeight * 0.62) : Math.max(300, window.innerHeight - 170);
    var cssW = Math.min(availW, availH * L.W / L.H);
    var cssH = cssW * L.H / L.W;
    var dpr = Math.min(window.devicePixelRatio || 1, 3);
    var pw = Math.round(cssW * dpr), ph = Math.round(cssH * dpr);
    if (view.width !== pw || view.height !== ph) { view.width = pw; view.height = ph; }
    view.style.width = cssW + 'px';
    view.style.height = cssH + 'px';
  }

  function drawPage(ctx, L, k, opts) {
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, L.W, L.H);
    var C = opts.vector, B = opts.raster;
    if (C) {
      for (var i = C.layers.length - 1; i >= 0; i--) {
        ctx.fillStyle = C.layers[i].color;
        ctx.fill(C.layers[i].p2d, 'evenodd');
      }
    } else if (B) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(B.raster, L.ix, L.iy, L.iw, L.ih);
    }
    ctx.fillStyle = '#000';
    L.text.forEach(function (t) { ctx.fill(t.p2d, 'nonzero'); });
  }

  function render() {
    rafPending = false;
    var L = computeLayout();
    cache.layout = L;
    fitCanvas(L);
    var k = view.width / L.W;
    var showVector = false, A = null, B = null, C = null;
    if (img) {
      A = stageA(L);
      B = stageB(A);
      if (cache.cKey && cache.c && cache.cKey === [cache.bKey, S.smooth, L.ix, L.iy, L.iw].join('|')) {
        C = cache.c; showVector = true;
      }
    }
    drawPage(vctx, L, k, { vector: showVector ? C : null, raster: B });
    renderSheetPreview(L, showVector ? C : null, B);

    if (!img) drawPlaceholder(L, k);
    if (img && dragging && S.ghost) {
      vctx.save();
      vctx.setTransform(k, 0, 0, k, 0, 0);
      vctx.beginPath(); vctx.rect(L.ix, L.iy, L.iw, L.ih); vctx.clip();
      vctx.globalAlpha = 0.35;
      vctx.translate(L.ix, L.iy);
      photoTransform(vctx, L, 1);
      vctx.drawImage(img, 0, 0);
      vctx.restore();
    }
    if (img && (dragging || frameHover)) {
      vctx.save();
      vctx.setTransform(k, 0, 0, k, 0, 0);
      vctx.strokeStyle = 'rgba(200,16,46,.8)';
      vctx.lineWidth = 1.5 / k * (window.devicePixelRatio || 1);
      vctx.setLineDash([6 / k * (window.devicePixelRatio || 1), 4 / k * (window.devicePixelRatio || 1)]);
      vctx.strokeRect(L.ix, L.iy, L.iw, L.ih);
      vctx.restore();
    }
    view.classList.toggle('empty', !img);

    // Infos
    var bi = $('#bridgeInfo');
    if (bi) bi.textContent = !img ? '' : B && B.bridges ? B.bridges + ' Steg' + (B.bridges === 1 ? '' : 'e') + ' gesetzt.' : 'Keine eingeschlossenen Inseln gefunden.';
    var pngW = Number(S.pngWidth), pngH = Math.round(pngW * L.H / L.W);
    $('#pngInfo').textContent = pngW + ' × ' + pngH + ' px' + ' (bei A4-Breite ≈ ' + Math.round(pngW / (210 / 25.4)) + ' dpi)';

    // Vektorvorschau nachziehen, sobald Ruhe ist
    clearTimeout(vectorTimer);
    if (img && !showVector) {
      vectorTimer = setTimeout(function () {
        if (dragging) return;
        $('#busy').hidden = false;
        setTimeout(function () {
          try { stageC(cache.b, cache.layout); } finally { $('#busy').hidden = true; }
          schedule();
        }, 20);
      }, dragging ? 600 : 250);
    }
  }

  function drawPlaceholder(L, k) {
    vctx.save();
    vctx.setTransform(k, 0, 0, k, 0, 0);
    vctx.fillStyle = '#f3f3f3';
    vctx.fillRect(L.ix, L.iy, L.iw, L.ih);
    vctx.strokeStyle = '#bbb';
    vctx.lineWidth = 3;
    vctx.setLineDash([14, 10]);
    vctx.strokeRect(L.ix + 1.5, L.iy + 1.5, L.iw - 3, L.ih - 3);
    // stilisierter Kopf
    var cx = L.ix + L.iw / 2, cy = L.iy + L.ih * 0.45, r = Math.min(L.iw, L.ih) * 0.2;
    vctx.setLineDash([]);
    vctx.fillStyle = '#d6d6d6';
    vctx.beginPath(); vctx.ellipse(cx, cy, r * 0.8, r, 0, 0, Math.PI * 2); vctx.fill();
    vctx.beginPath(); vctx.ellipse(cx, cy + r * 2.1, r * 1.9, r * 0.9, 0, Math.PI, 0); vctx.fill();
    vctx.fillStyle = '#555';
    vctx.textAlign = 'center';
    vctx.textBaseline = 'middle';
    vctx.font = '600 ' + Math.round(L.iw * 0.045) + 'px system-ui, sans-serif';
    vctx.fillText('Foto hierher ziehen', cx, L.iy + L.ih * 0.84);
    vctx.font = Math.round(L.iw * 0.035) + 'px system-ui, sans-serif';
    vctx.fillText('oder antippen / klicken zum Auswählen', cx, L.iy + L.ih * 0.84 + L.iw * 0.06);
    vctx.restore();
  }

  function schedule() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(render);
  }

  // ------------------------------------------------------------------
  // Foto laden
  // ------------------------------------------------------------------
  var imgCounter = 0;
  function loadFile(file) {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name || '')) {
      toast('Bitte ein JPG-, PNG- oder WebP-Bild wählen.');
      return;
    }
    decode(file).then(function (bmp) {
      var w = bmp.width, h = bmp.height, s = Math.min(1, MAX_SRC / Math.max(w, h));
      var src = bmp;
      if (s < 1) {
        var c = document.createElement('canvas');
        c.width = Math.round(w * s); c.height = Math.round(h * s);
        var cx = c.getContext('2d');
        cx.imageSmoothingQuality = 'high';
        cx.drawImage(bmp, 0, 0, c.width, c.height);
        if (bmp.close) bmp.close();
        src = c;
      }
      src.__id = ++imgCounter;
      if (img && img.close) img.close();
      img = src;
      S.zoom = 1; S.panX = 0; S.panY = 0; S.rotate = 0;
      syncControls();
      cache.aKey = ''; cache.cKey = '';
      setEnabled();
      schedule();
    }).catch(function () {
      toast('Das Bild konnte nicht gelesen werden.');
    });
  }

  function decode(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () {
        return createImageBitmap(file);
      }).catch(function () { return decodeViaImg(file); });
    }
    return decodeViaImg(file);
  }
  function decodeViaImg(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        var c = document.createElement('canvas');
        c.width = im.naturalWidth; c.height = im.naturalHeight;
        c.getContext('2d').drawImage(im, 0, 0);
        URL.revokeObjectURL(url);
        resolve(c);
      };
      im.onerror = function () { URL.revokeObjectURL(url); reject(new Error('decode')); };
      im.src = url;
    });
  }

  function clearPhoto() {
    if (img && img.close) img.close();
    img = null;
    cache.aKey = cache.bKey = cache.cKey = '';
    cache.a = cache.b = cache.c = null;
    $('#file').value = '';
    setEnabled();
    schedule();
  }

  function setEnabled() {
    ['#btnPng', '#btnSvg', '#btnPng2', '#btnSvg2', '#btnPrint', '#btnSheetPdf', '#btnAuto', '#btnClear', '#btnCenter'].forEach(function (s) {
      $(s).disabled = !img;
    });
    $('#hint').textContent = img
      ? 'Foto ziehen zum Verschieben · Mausrad / zwei Finger zum Zoomen'
      : 'Wähle ein Porträtfoto – es wird nur lokal verarbeitet.';
  }

  // ------------------------------------------------------------------
  // Interaktion: Verschieben, Zoomen (Maus, Touch, Tastatur)
  // ------------------------------------------------------------------
  var pointers = {}, frameHover = false, pinch = null;

  function pagePoint(ev) {
    var r = view.getBoundingClientRect(), L = cache.layout;
    return { x: (ev.clientX - r.left) / r.width * L.W, y: (ev.clientY - r.top) / r.height * L.H };
  }

  // Zoomt um einen Punkt (in Seitenkoordinaten), sodass dieser stillsteht
  function zoomAt(factor, pt) {
    var L = cache.layout;
    var nz = clamp(S.zoom * factor, 0.3, 6);
    factor = nz / S.zoom;
    var cx = L.ix + L.iw / 2, cy = L.iy + L.ih / 2;
    var qx = pt ? pt.x - cx : 0, qy = pt ? pt.y - cy : 0;
    var ox = S.panX * L.iw, oy = S.panY * L.iw;
    ox = qx - (qx - ox) * factor;
    oy = qy - (qy - oy) * factor;
    S.zoom = nz; S.panX = ox / L.iw; S.panY = oy / L.iw;
    syncControls(['zoom']);
    schedule();
  }

  function inFrame(pt) {
    var L = cache.layout;
    return pt.x >= L.ix && pt.x <= L.ix + L.iw && pt.y >= L.iy && pt.y <= L.iy + L.ih;
  }

  view.addEventListener('pointerdown', function (ev) {
    if (!img) { $('#file').click(); return; }
    view.setPointerCapture(ev.pointerId);
    pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
    var ids = Object.keys(pointers);
    if (ids.length === 2) {
      var a = pointers[ids[0]], b = pointers[ids[1]];
      pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    }
    dragging = true;
    view.classList.add('dragging');
    schedule();
  });
  view.addEventListener('pointermove', function (ev) {
    if (!img) return;
    if (!pointers[ev.pointerId]) {
      var h = inFrame(pagePoint(ev));
      if (h !== frameHover) { frameHover = h; schedule(); }
      return;
    }
    var L = cache.layout, r = view.getBoundingClientRect(), unit = L.W / r.width;
    var prev = pointers[ev.pointerId];
    var ids = Object.keys(pointers);
    if (ids.length >= 2 && pinch) {
      pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
      var a = pointers[ids[0]], b = pointers[ids[1]];
      var dist = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      S.panX += (mx - pinch.mx) * unit / L.iw;
      S.panY += (my - pinch.my) * unit / L.iw;
      if (pinch.dist > 10) zoomAt(dist / pinch.dist, pagePoint({ clientX: mx, clientY: my }));
      pinch = { dist: dist, mx: mx, my: my };
    } else {
      S.panX += (ev.clientX - prev.x) * unit / L.iw;
      S.panY += (ev.clientY - prev.y) * unit / L.iw;
      pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
    }
    schedule();
  });
  function endPointer(ev) {
    if (!pointers[ev.pointerId]) return;
    delete pointers[ev.pointerId];
    if (Object.keys(pointers).length < 2) pinch = null;
    if (!Object.keys(pointers).length) {
      dragging = false;
      view.classList.remove('dragging');
      schedule();
    }
  }
  view.addEventListener('pointerup', endPointer);
  view.addEventListener('pointercancel', endPointer);
  view.addEventListener('pointerleave', function () { if (frameHover) { frameHover = false; schedule(); } });
  view.addEventListener('wheel', function (ev) {
    if (!img) return;
    ev.preventDefault();
    var delta = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY;
    zoomAt(Math.exp(-delta * 0.0015), pagePoint(ev));
  }, { passive: false });
  view.addEventListener('keydown', function (ev) {
    if (!img) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); $('#file').click(); } return; }
    var step = ev.shiftKey ? 0.05 : 0.01, handled = true;
    switch (ev.key) {
      case 'ArrowLeft': S.panX -= step; break;
      case 'ArrowRight': S.panX += step; break;
      case 'ArrowUp': S.panY -= step; break;
      case 'ArrowDown': S.panY += step; break;
      case '+': case '=': zoomAt(1.05); break;
      case '-': case '_': zoomAt(1 / 1.05); break;
      default: handled = false;
    }
    if (handled) { ev.preventDefault(); schedule(); }
  });

  // Drag & Drop auf die ganze Seite
  var stage = $('#stage'), dragDepth = 0;
  window.addEventListener('dragenter', function (ev) { ev.preventDefault(); dragDepth++; stage.classList.add('drop'); });
  window.addEventListener('dragleave', function () { if (--dragDepth <= 0) { dragDepth = 0; stage.classList.remove('drop'); } });
  window.addEventListener('dragover', function (ev) { ev.preventDefault(); if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy'; });
  window.addEventListener('drop', function (ev) {
    ev.preventDefault();
    dragDepth = 0; stage.classList.remove('drop');
    var f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
    if (f) loadFile(f);
  });
  // Einfügen aus der Zwischenablage
  window.addEventListener('paste', function (ev) {
    var items = ev.clipboardData && ev.clipboardData.items;
    if (!items) return;
    for (var i = 0; i < items.length; i++) {
      if (items[i].kind === 'file' && /^image\//.test(items[i].type)) {
        loadFile(items[i].getAsFile());
        ev.preventDefault();
        return;
      }
    }
  });

  // ------------------------------------------------------------------
  // Export
  // ------------------------------------------------------------------
  function ensureAll() {
    var L = computeLayout();
    cache.layout = L;
    var A = stageA(L), B = stageB(A), C = stageC(B, L);
    return { L: L, B: B, C: C };
  }

  function baseName() {
    var t = [S.line1, S.line2, S.line3].join(' ').toLowerCase()
      .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    return 'schaeublone' + (t ? '-' + t : '');
  }

  function download(blob, name) {
    var url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function withBusy(fn) {
    if (!img) { toast('Bitte zuerst ein Foto laden.'); return; }
    $('#busy').hidden = false;
    setTimeout(function () {
      try { fn(); } catch (e) { console.error(e); toast('Export fehlgeschlagen: ' + e.message); }
      finally { $('#busy').hidden = true; }
    }, 30);
  }

  function exportPNG() {
    withBusy(function () {
      var R = ensureAll(), L = R.L;
      var W = Number(S.pngWidth), H = Math.round(W * L.H / L.W);
      var c = document.createElement('canvas');
      c.width = W; c.height = H;
      var ctx = c.getContext('2d', { willReadFrequently: true });
      drawPage(ctx, L, W / L.W, { vector: R.C });
      if (S.png1bit) quantize(ctx, W, H, R.B.tones);
      c.toBlob(function (blob) {
        if (!blob) { toast('PNG konnte nicht erzeugt werden (zu groß?).'); return; }
        download(blob, baseName() + '.png');
        toast('PNG gespeichert (' + W + ' × ' + H + ' px).');
      }, 'image/png');
    });
  }

  // jedes Pixel auf die nächste Palettenfarbe setzen (keine Kantenglättung)
  function quantize(ctx, W, H, tones) {
    var pal = [255].concat(tones.map(function (hex) { return parseInt(hex.substr(1, 2), 16); }));
    var lut = new Uint8Array(256);
    for (var v = 0; v < 256; v++) {
      var best = pal[0], bd = 999;
      for (var p = 0; p < pal.length; p++) { var dd = Math.abs(pal[p] - v); if (dd < bd) { bd = dd; best = pal[p]; } }
      lut[v] = best;
    }
    var band = 512;
    for (var y = 0; y < H; y += band) {
      var hh = Math.min(band, H - y), id = ctx.getImageData(0, y, W, hh), d = id.data;
      for (var i = 0; i < d.length; i += 4) {
        var q = lut[d[i + 1]];
        d[i] = d[i + 1] = d[i + 2] = q; d[i + 3] = 255;
      }
      ctx.putImageData(id, 0, y);
    }
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function buildSVG(forPrint) {
    var R = ensureAll(), L = R.L, mm = designMM();
    var names = TONES[R.C.layers.length].length === 1 ? ['Schwarz'] :
      R.C.layers.length === 2 ? ['Schwarz', 'Grau'] : ['Schwarz', 'Dunkelgrau', 'Hellgrau'];
    var fontName = FONT_DATA[S.font] ? FONT_DATA[S.font].name : '';
    var out = [];
    if (!forPrint) out.push('<?xml version="1.0" encoding="UTF-8" standalone="no"?>');
    out.push('<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"' +
      ' version="1.1" width="' + mm[0] + 'mm" height="' + mm[1] + 'mm" viewBox="0 0 ' + L.W + ' ' + L.H + '">');
    out.push('<title>' + esc([S.line1, S.line2, S.line3].filter(Boolean).join(' / ') || 'Schäublone') + '</title>');
    out.push('<desc>Erzeugt mit dem Schäublone-Generator. Schrift: ' + esc(fontName) + ' (SIL OFL 1.1), als Pfade.</desc>');
    out.push('<g id="hintergrund" inkscape:groupmode="layer" inkscape:label="Hintergrund">' +
      '<rect x="0" y="0" width="' + L.W + '" height="' + L.H + '" fill="#ffffff"/></g>');
    out.push('<g id="bild" inkscape:groupmode="layer" inkscape:label="Bild">');
    for (var i = R.C.layers.length - 1; i >= 0; i--) {
      var ly = R.C.layers[i];
      out.push('<path id="bild-' + names[i].toLowerCase() + '" inkscape:label="Bild ' + names[i] + '" fill="' + ly.color +
        '" fill-rule="evenodd" d="' + ly.d + '"/>');
    }
    out.push('</g>');
    out.push('<g id="text" inkscape:groupmode="layer" inkscape:label="Text">');
    L.text.forEach(function (t, j) {
      out.push('<path id="text-zeile-' + (j + 1) + '" inkscape:label="' + esc(t.text) + '" fill="#000000" d="' + t.d + '"/>');
    });
    out.push('</g>');
    out.push('</svg>');
    return out.join('\n');
  }

  function exportSVG() {
    withBusy(function () {
      var svg = buildSVG(false);
      download(new Blob([svg], { type: 'image/svg+xml' }), baseName() + '.svg');
      toast('SVG gespeichert.');
    });
  }

  // Motiv-Inhalt ohne Hintergrund als SVG-Elemente (für den Bogen)
  function motifSVG(R) {
    var out = [];
    for (var i = R.C.layers.length - 1; i >= 0; i--) {
      out.push('<path fill="' + R.C.layers[i].color + '" fill-rule="evenodd" d="' + R.C.layers[i].d + '"/>');
    }
    R.L.text.forEach(function (t) { out.push('<path fill="#000000" d="' + t.d + '"/>'); });
    return out.join('\n');
  }

  function f2(v) { return (Math.round(v * 1000) / 1000).toString(); }

  function buildSheetSVG() {
    var R = ensureAll(), G = sheetGeometry(R.L), M = sheetMarks(G), out = [];
    out.push('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1"' +
      ' width="210mm" height="297mm" viewBox="0 0 210 297">');
    out.push('<defs><g id="motiv">' + motifSVG(R) + '</g></defs>');
    G.cells.forEach(function (c) {
      var tf = G.rot
        ? 'translate(' + f2(c.x + R.L.H * G.s) + ' ' + f2(c.y) + ') rotate(90) scale(' + f2(G.s) + ')'
        : 'translate(' + f2(c.x) + ' ' + f2(c.y) + ') scale(' + f2(G.s) + ')';
      out.push('<use href="#motiv" xlink:href="#motiv" transform="' + tf + '"/>');
    });
    M.lines.forEach(function (l) {
      out.push('<line x1="' + f2(l[0]) + '" y1="' + f2(l[1]) + '" x2="' + f2(l[2]) + '" y2="' + f2(l[3]) +
        '" stroke="#b0b0b0" stroke-width="0.2" stroke-dasharray="1.5 1.5"/>');
    });
    M.marks.forEach(function (l) {
      out.push('<line x1="' + f2(l[0]) + '" y1="' + f2(l[1]) + '" x2="' + f2(l[2]) + '" y2="' + f2(l[3]) +
        '" stroke="#000000" stroke-width="0.15"/>');
    });
    out.push('</svg>');
    return out.join('\n');
  }

  function printSheet() {
    withBusy(function () {
      var area = $('#printArea');
      area.innerHTML = buildSheetSVG();
      var done = function () { area.innerHTML = ''; window.removeEventListener('afterprint', done); };
      window.addEventListener('afterprint', done);
      window.print();
    });
  }

  // ---------- PDF (eigener, minimaler Schreiber: Vektorpfade in Graustufen) ----------

  // SVG-Pfad (M, L, C, Q, Z, absolute Koordinaten) → PDF-Pfadoperatoren
  function svgPathToPdf(d) {
    var tokens = d.match(/[MLCQZ]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || [], out = [], i = 0, cmd = '', cx = 0, cy = 0;
    function n() { return parseFloat(tokens[i++]); }
    while (i < tokens.length) {
      var t = tokens[i];
      if (/^[MLCQZ]$/i.test(t)) { cmd = t.toUpperCase(); i++; if (cmd === 'Z') { out.push('h'); continue; } }
      if (cmd === 'M') { cx = n(); cy = n(); out.push(f2(cx) + ' ' + f2(cy) + ' m'); cmd = 'L'; }
      else if (cmd === 'L') { cx = n(); cy = n(); out.push(f2(cx) + ' ' + f2(cy) + ' l'); }
      else if (cmd === 'C') {
        var a = n(), b = n(), c = n(), e = n(); cx = n(); cy = n();
        out.push(f2(a) + ' ' + f2(b) + ' ' + f2(c) + ' ' + f2(e) + ' ' + f2(cx) + ' ' + f2(cy) + ' c');
      } else if (cmd === 'Q') {
        var qx = n(), qy = n(), x = n(), y = n();
        out.push(f2(cx + 2 / 3 * (qx - cx)) + ' ' + f2(cy + 2 / 3 * (qy - cy)) + ' ' +
          f2(x + 2 / 3 * (qx - x)) + ' ' + f2(y + 2 / 3 * (qy - y)) + ' ' + f2(x) + ' ' + f2(y) + ' c');
        cx = x; cy = y;
      } else { i++; }
    }
    return out.join('\n');
  }

  function grayOf(hex) { return parseInt(hex.substr(1, 2), 16) / 255; }

  function deflate(str) {
    if (typeof CompressionStream === 'undefined') return Promise.resolve(null);
    try {
      var cs = new CompressionStream('deflate');
      var stream = new Blob([str]).stream().pipeThrough(cs);
      return new Response(stream).arrayBuffer().then(function (b) { return new Uint8Array(b); }, function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  }

  function pdfHexString(str) {
    var h = 'FEFF';
    for (var i = 0; i < str.length; i++) h += ('000' + str.charCodeAt(i).toString(16)).slice(-4).toUpperCase();
    return '<' + h + '>';
  }

  function buildSheetPDF() {
    var R = ensureAll(), L = R.L, G = sheetGeometry(L), M = sheetMarks(G), k = 72 / 25.4;
    // Motiv als Form-XObject (Koordinaten in Motiv-Einheiten, y nach unten)
    var motif = [];
    for (var i = R.C.layers.length - 1; i >= 0; i--) {
      motif.push(f2(grayOf(R.C.layers[i].color)) + ' g', svgPathToPdf(R.C.layers[i].d), 'f*');
    }
    if (L.text.length) {
      motif.push('0 g');
      L.text.forEach(function (t) { motif.push(svgPathToPdf(t.d)); });
      motif.push('f');
    }
    var page = [];
    G.cells.forEach(function (c) {
      var ks = k * G.s, top = k * (SHEET_H - c.y);
      var mtx = G.rot ? [0, -ks, -ks, 0, k * (c.x + L.H * G.s), top] : [ks, 0, 0, -ks, k * c.x, top];
      page.push('q ' + mtx.map(f2).join(' ') + ' cm /M0 Do Q');
    });
    function seg(l) { return f2(k * l[0]) + ' ' + f2(k * (SHEET_H - l[1])) + ' m ' + f2(k * l[2]) + ' ' + f2(k * (SHEET_H - l[3])) + ' l S'; }
    if (M.lines.length) page.push('q 0.69 G 0.57 w [4.25 4.25] 0 d', M.lines.map(seg).join('\n'), 'Q');
    if (M.marks.length) page.push('q 0 G 0.43 w', M.marks.map(seg).join('\n'), 'Q');

    var motifStr = motif.join('\n'), pageStr = page.join('\n');
    var title = [S.line1, S.line2, S.line3].filter(Boolean).join(' / ') || 'Schäublone';
    return Promise.all([deflate(motifStr), deflate(pageStr)]).then(function (z) {
      var enc = new TextEncoder(), parts = [], offsets = [], len = 0;
      function add(x) { var b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; }
      function obj(num, dict, stream, zipped) {
        offsets[num] = len;
        if (stream === undefined) { add(num + ' 0 obj\n' + dict + '\nendobj\n'); return; }
        var data = zipped || enc.encode(stream);
        add(num + ' 0 obj\n' + dict.replace(/>>$/, '/Length ' + data.length + (zipped ? ' /Filter /FlateDecode' : '') + ' >>') + '\nstream\n');
        add(data);
        add('\nendstream\nendobj\n');
      }
      add('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
      obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
      obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
      obj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.276 841.89] /Resources << /XObject << /M0 5 0 R >> >> /Contents 4 0 R >>');
      obj(4, '<< >>', pageStr, z[1]);
      obj(5, '<< /Type /XObject /Subtype /Form /BBox [0 0 ' + L.W + ' ' + L.H + '] /Resources << >> >>', motifStr, z[0]);
      obj(6, '<< /Title ' + pdfHexString(title) + ' /Producer (Schaeublone-Generator) >>');
      var xref = len, x = 'xref\n0 7\n0000000000 65535 f \n';
      for (var n = 1; n <= 6; n++) x += ('0000000000' + offsets[n]).slice(-10) + ' 00000 n \n';
      add(x + 'trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
      return new Blob(parts, { type: 'application/pdf' });
    });
  }

  function exportSheetPDF() {
    if (!img) { toast('Bitte zuerst ein Foto laden.'); return; }
    $('#busy').hidden = false;
    setTimeout(function () {
      buildSheetPDF().then(function (blob) {
        download(blob, baseName() + '-bogen-' + S.sheetGrid + '.pdf');
        toast('PDF gespeichert (A4, ' + sheetCells().cols * sheetCells().rows + ' Bilder).');
      }).catch(function (e) {
        console.error(e); toast('PDF-Export fehlgeschlagen: ' + e.message);
      }).then(function () { $('#busy').hidden = true; });
    }, 30);
  }

  // kleine Vorschau des Bogens
  function renderSheetPreview(L, C, B) {
    var cv = $('#sheetView');
    if (!cv || cv.offsetParent === null) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2), cssW = cv.clientWidth || 150;
    var pw = Math.round(cssW * dpr), ph = Math.round(pw * SHEET_H / SHEET_W);
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
    var ctx = cv.getContext('2d'), k = pw / SHEET_W, G = sheetGeometry(L), M = sheetMarks(G);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, pw, ph);
    G.cells.forEach(function (c) {
      ctx.save();
      if (G.rot) {
        ctx.setTransform(0, k * G.s, -k * G.s, 0, k * (c.x + L.H * G.s), k * c.y);
      } else {
        ctx.setTransform(k * G.s, 0, 0, k * G.s, k * c.x, k * c.y);
      }
      ctx.beginPath(); ctx.rect(0, 0, L.W, L.H); ctx.clip();
      if (C) {
        for (var i = C.layers.length - 1; i >= 0; i--) { ctx.fillStyle = C.layers[i].color; ctx.fill(C.layers[i].p2d, 'evenodd'); }
      } else if (B) {
        ctx.drawImage(B.raster, L.ix, L.iy, L.iw, L.ih);
      } else {
        ctx.fillStyle = '#e6e6e6'; ctx.fillRect(L.ix, L.iy, L.iw, L.ih);
      }
      ctx.fillStyle = '#000';
      L.text.forEach(function (t) { ctx.fill(t.p2d); });
      ctx.restore();
    });
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.lineWidth = 0.4;
    ctx.strokeStyle = '#aaa'; ctx.setLineDash([1.5, 1.5]);
    M.lines.forEach(function (l) { ctx.beginPath(); ctx.moveTo(l[0], l[1]); ctx.lineTo(l[2], l[3]); ctx.stroke(); });
    ctx.strokeStyle = '#000'; ctx.setLineDash([]);
    M.marks.forEach(function (l) { ctx.beginPath(); ctx.moveTo(l[0], l[1]); ctx.lineTo(l[2], l[3]); ctx.stroke(); });

    var mm = function (v) { return v.toFixed(1).replace('.', ','); };
    $('#sheetInfo').textContent = 'Zelle ' + mm(G.cw) + ' × ' + mm(G.ch) + ' mm · Motiv ' +
      mm(G.rot ? G.h : G.w) + ' × ' + mm(G.rot ? G.w : G.h) + ' mm' + (G.rot ? ' (um 90° gedreht)' : '') +
      (S.aspect !== 'sheet' && Math.abs(G.w * G.h - G.cw * G.ch) > 0.05 * G.cw * G.ch ? ' · Tipp: Format „Passend zur Zelle“ nutzt die Fläche voll aus.' : '');
  }

  // ------------------------------------------------------------------
  // Steuerelemente
  // ------------------------------------------------------------------
  function controlValue(el) {
    var key = el.dataset.key;
    if (el.type === 'checkbox') return el.checked;
    if (typeof DEFAULTS[key] === 'number') return Number(el.value);
    return el.value;
  }

  function syncControls(only) {
    $all('[data-key]').forEach(function (el) {
      var key = el.dataset.key;
      if (only && only.indexOf(key) < 0) return;
      if (el.type === 'checkbox') el.checked = !!S[key];
      else if (document.activeElement !== el || el.type === 'range') el.value = S[key];
    });
    $all('[data-out]').forEach(function (o) {
      var key = o.dataset.out, v = S[key];
      if (only && only.indexOf(key) < 0) return;
      o.textContent = FMT[key] ? FMT[key](v) : num(v, 1);
    });
    function test(cond) {
      var m = /^(\w+)>=(\d+)$/.exec(cond), eq = /^(\w+)=([\w|]+)$/.exec(cond);
      if (m) return Number(S[m[1]]) >= Number(m[2]);
      if (eq) return eq[2].split('|').indexOf(String(S[eq[1]])) >= 0;
      if (cond.charAt(0) === '!') return !S[cond.slice(1)];
      return !!S[cond];
    }
    $all('[data-show]').forEach(function (el) {
      el.hidden = !el.dataset.show.split('&').every(test);
    });
  }

  function onControl(ev) {
    var el = ev.target;
    if (!el.dataset || !el.dataset.key) return;
    var key = el.dataset.key;
    S[key] = controlValue(el);
    if (key === 'remember' && S.remember) toast('Einstellungen werden in diesem Browser gespeichert.');
    syncControls();
    saveSettings();
    schedule();
  }

  function bind() {
    var controls = $('.controls');
    controls.addEventListener('input', onControl);
    controls.addEventListener('change', onControl);
    controls.addEventListener('toggle', function () { schedule(); }, true);
    $('#file').addEventListener('change', function (ev) { loadFile(ev.target.files[0]); });
    $('#btnPng').addEventListener('click', exportPNG);
    $('#btnPng2').addEventListener('click', exportPNG);
    $('#btnSvg').addEventListener('click', exportSVG);
    $('#btnSvg2').addEventListener('click', exportSVG);
    $('#btnPrint').addEventListener('click', printSheet);
    $('#btnSheetPdf').addEventListener('click', exportSheetPDF);
    $('#btnCenter').addEventListener('click', function () {
      S.zoom = 1; S.panX = 0; S.panY = 0; S.rotate = 0;
      syncControls(); schedule();
    });
    $('#btnClear').addEventListener('click', clearPhoto);
    $('#btnAuto').addEventListener('click', function () {
      if (!img) return;
      var L = computeLayout();
      var A = stageA(L);
      S.threshold = otsu(A.gray);
      syncControls(); saveSettings(); schedule();
    });
    $('#btnReset').addEventListener('click', function () {
      var remember = S.remember;
      for (var k in DEFAULTS) S[k] = DEFAULTS[k];
      S.remember = remember;
      syncControls(); saveSettings(); schedule();
      toast('Alle Einstellungen zurückgesetzt.');
    });
    var resizeTimer = 0;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(schedule, 60);
    });
  }

  // ------------------------------------------------------------------
  // Start
  // ------------------------------------------------------------------
  loadSettings();
  installLogoFont();
  bind();
  syncControls();
  setEnabled();
  schedule();

  // für Tests / Entwickler
  window.Schaeublone = {
    state: S,
    loadFile: loadFile,
    buildSVG: function () { return buildSVG(false); },
    buildSheetSVG: buildSheetSVG,
    buildSheetPDF: buildSheetPDF,
    ensureAll: ensureAll
  };
})();
