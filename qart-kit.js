/* qArt kit: shared by the page, the search worker and the tests.
   Pure functions only (no DOM), so everything here can run under Node.

   Matrix format used everywhere (library shapes, AI answers, saved shapes):
     { w, h, px: Array(w*h) }   px[i] is null (empty) or a colour key "a" | "b" | "c".
   Text form (what the AI is asked for): { "size": 9, "pixels": [[x,y], ...] }
   Only coordinates travel from an external service; colours are chosen here. */
(function (root) {
  "use strict";
  const BASE_LIGHT = 0xFFFFFF; // background / light modules
  const BASE_DARK = 0x000000;  // dark modules

  // The classic 28-colour Paint palette. Which colours keep a given QR
  // readable is decided at run time by decoding the result, never by this list.
  const PALETTE = [
    0x000000, 0x808080, 0x800000, 0x808000, 0x008000, 0x008080, 0x000080, 0x800080, 0x808040, 0x004040, 0x0080FF, 0x004080, 0x4000FF, 0x804000,
    0xFFFFFF, 0xC0C0C0, 0xFF0000, 0xFFFF00, 0x00FF00, 0x00FFFF, 0x0000FF, 0xFF00FF, 0xFFFF80, 0x00FF80, 0x80FFFF, 0x8080FF, 0xFF0080, 0xFF8040,
    // Extra dark colours beyond Paint's own 28, so the palette fills two rows of 14.
    0x404040, 0x400000, 0x004000, 0x000040, 0x400040, 0x404000, 0x8000FF, 0xFF4000, 0x0040FF, 0x00A000, 0xFF0040, 0xA00000, 0x006060
  ].map((hex) => ({ name: "#" + hex.toString(16).padStart(6, "0").toUpperCase(), hex }));

  // Painted modules take the place of black ones on a white background, so a
  // colour is only offered when it is dark enough to still read as "dark".
  // Measured with the bundled decoder: recolouring every dark module works up
  // to a luma of 123 and fails from 128; 115 keeps a safety margin.
  const DARK_LIMIT = 115;
  const luma = (rgb) => .2126 * (rgb >> 16 & 255) + .7152 * (rgb >> 8 & 255) + .0722 * (rgb & 255);
  const isDarkEnough = (rgb) => luma(rgb) <= DARK_LIMIT;

  const hexString = (rgb) => "#" + rgb.toString(16).padStart(6, "0").toUpperCase();

  /* RGBA raster, `scale` pixels per module, 4-module quiet zone.
     paint[i] >= 0 overrides a module with that RGB value.
     erase = {x,y,w,h} renders that rectangle as plain light modules. */
  function raster(size, cells, paint, scale = 8, erase = null) {
    const width = (size + 8) * scale;
    const pixels = new Uint8ClampedArray(width * width * 4);
    for (let py = 0; py < width; py++) {
      const y = Math.floor(py / scale) - 4;
      for (let px = 0; px < width; px++) {
        const x = Math.floor(px / scale) - 4;
        let rgb = BASE_LIGHT;
        if (x >= 0 && y >= 0 && x < size && y < size &&
            !(erase && x >= erase.x && x < erase.x + erase.w && y >= erase.y && y < erase.y + erase.h)) {
          const i = y * size + x;
          if (paint && paint[i] >= 0) rgb = paint[i];
          else if (cells[i]) rgb = BASE_DARK;
        }
        const o = (py * width + px) * 4;
        pixels[o] = rgb >> 16 & 255;
        pixels[o + 1] = rgb >> 8 & 255;
        pixels[o + 2] = rgb & 255;
        pixels[o + 3] = 255;
      }
    }
    return { data: pixels, width };
  }

  // ---------- matrices ----------
  function makeMatrix(w, h, fn) {
    const px = new Array(w * h).fill(null);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px[y * w + x] = fn(x, y) || null;
    return { w, h, px };
  }

  /* Accepts the AI/saved format: {size|w,h, pixels:[[x,y],...]} or rows of
     "#"/"." strings. Returns a matrix or throws with a short reason. */
  function parseMatrix(input) {
    const data = typeof input === "string" ? JSON.parse(input) : input;
    if (!data || typeof data !== "object") throw new Error("not an object");
    if (Array.isArray(data.rows)) {
      const h = data.rows.length, w = Math.max(...data.rows.map((r) => String(r).length));
      if (!h || w < 1 || w > 40 || h > 40) throw new Error("bad rows size");
      return makeMatrix(w, h, (x, y) => /[#1xX]/.test(String(data.rows[y])[x] || "") ? "a" : null);
    }
    const w = Math.floor(Number(data.w ?? data.size)), h = Math.floor(Number(data.h ?? data.size));
    if (!(w >= 3 && h >= 3 && w <= 40 && h <= 40)) throw new Error("bad size");
    if (!Array.isArray(data.pixels) || data.pixels.length > w * h) throw new Error("bad pixels");
    const px = new Array(w * h).fill(null);
    for (const p of data.pixels) {
      if (!Array.isArray(p) || p.length < 2) throw new Error("bad pixel");
      const x = Number(p[0]), y = Number(p[1]);
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= w || y >= h) {
        throw new Error("pixel out of range");
      }
      px[y * w + x] = "a";
    }
    if (!px.some(Boolean)) throw new Error("empty shape");
    return { w, h, px };
  }

  // Nearest-neighbour scaling to a new square-ish size.
  function scaleMatrix(m, nw, nh) {
    return makeMatrix(nw, nh, (x, y) => m.px[Math.min(m.h - 1, Math.floor(y * m.h / nh)) * m.w + Math.min(m.w - 1, Math.floor(x * m.w / nw))]);
  }

  // ---------- built-in shapes (procedural, several fixed sizes each) ----------
  const SIZES = [5, 7, 9, 11, 13, 15];
  const norm = (x, y, n) => [(x + .5) / n * 2 - 1, (y + .5) / n * 2 - 1];
  function inPoly(px, py, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  const starPts = (() => {
    const pts = [];
    for (let k = 0; k < 10; k++) {
      const r = (k % 2 ? .5 : 1) * 1.05, a = -Math.PI / 2 + k * Math.PI / 5;
      pts.push([r * Math.cos(a), r * Math.sin(a) + .095]);
    }
    return pts;
  })();
  const SHAPE_FUNCS = {
    star: { name: "כוכב", color: 0xFFD400, min: 7, fn: (x, y, n) => { const [u, v] = norm(x, y, n); return inPoly(u, v, starPts) ? "a" : null; } },
    heart: { name: "לב", color: 0xE00000, fn: (x, y, n) => { const [u, v] = norm(x, y, n); const X = u * 1.25, Y = -v * 1.25 + .1; return Math.pow(X * X + Y * Y - 1, 3) - X * X * Y * Y * Y <= 0 ? "a" : null; } },
    circle: { name: "עיגול", color: 0x1E50FF, fn: (x, y, n) => { const [u, v] = norm(x, y, n); return u * u + v * v <= 1 ? "a" : null; } },
    ring: { name: "טבעת", color: 0x8A2BE2, fn: (x, y, n) => { const [u, v] = norm(x, y, n), d = u * u + v * v; return d <= 1 && d >= (n < 9 ? .2 : .35) ? "a" : null; } },
    diamond: { name: "יהלום", color: 0x00C8FF, fn: (x, y, n) => { const [u, v] = norm(x, y, n); return Math.abs(u) + Math.abs(v) <= 1 ? "a" : null; } },
    plus: { name: "פלוס", color: 0x00B050, fn: (x, y, n) => { const [u, v] = norm(x, y, n); return Math.abs(u) <= .36 || Math.abs(v) <= .36 ? "a" : null; } },
    arrow: { name: "חץ", color: 0xFF7A00, fn: (x, y, n) => { const [u, v] = norm(x, y, n); return (v < .1 && Math.abs(u) <= (v + 1) * .55) || (v >= .1 && Math.abs(u) <= .24) ? "a" : null; } },
    smiley: {
      name: "סמיילי", color: 0xFFD400, min: 7,
      fn: (x, y, n) => {
        const [u, v] = norm(x, y, n);
        if (u * u + v * v > 1) return null;
        const eye = (ex) => Math.abs(u - ex) <= .17 && v >= -.5 && v <= -.18;
        if (eye(-.38) || eye(.38)) return "b";
        const d = Math.hypot(u, v - .05);
        if (v > .2 && d >= .5 && d <= .72) return "b";
        return "a";
      }
    }
  };
  const SHAPES = Object.keys(SHAPE_FUNCS).map((id) => {
    const s = SHAPE_FUNCS[id];
    const sizes = SIZES.filter((n) => n >= (s.min || 5));
    return {
      id, name: s.name, sizes,
      colors: { a: s.color, b: BASE_DARK, c: BASE_DARK },
      matrix: (n) => makeMatrix(n, n, (x, y) => s.fn(x, y, n))
    };
  });

  /* Pixels to paint for a matrix placed with its top-left at (x0,y0).
     Returns [[moduleIndex, rgb], ...]; skips anything outside `bounds` or
     reserved. oneColor ignores colour keys and uses `brush`. */
  function stamp(m, x0, y0, size, reserved, bounds, colors, oneColor, brush) {
    const out = [];
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
      const key = m.px[y * m.w + x];
      if (!key) continue;
      const gx = x0 + x, gy = y0 + y;
      if (gx < 0 || gy < 0 || gx >= size || gy >= size) continue;
      if (bounds && (gx < bounds.x || gy < bounds.y || gx >= bounds.x + bounds.w || gy >= bounds.y + bounds.h)) continue;
      const i = gy * size + gx;
      if (reserved[i]) continue;
      out.push([i, oneColor ? brush : (colors[key] ?? brush)]);
    }
    return out;
  }

  /* Random "accidental" speckle positions: non-reserved modules in `bounds`
     that are not in `skip`. rand() in [0,1). Returns module indices. */
  function speckle(count, size, reserved, bounds, skip, rand) {
    const pool = [];
    for (let y = bounds.y; y < bounds.y + bounds.h; y++) for (let x = bounds.x; x < bounds.x + bounds.w; x++) {
      const i = y * size + x;
      if (!reserved[i] && !(skip && skip.has(i))) pool.push(i);
    }
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, Math.min(count, pool.length));
  }

  /* Shared system prompt for an external text model: it must return
     coordinates only, as JSON. */
  function aiPrompt(description, count) {
    return "You design tiny pixel-art shapes for decorating a QR code. " +
      "Business or topic: " + description + ". " +
      "Suggest " + count + " simple, recognisable, solid silhouettes related to it. " +
      "Answer with JSON only, no prose: " +
      "{\"shapes\":[{\"name\":\"<short Hebrew name>\",\"size\":<integer 7..15>," +
      "\"pixels\":[[x,y],...]}]}. " +
      "pixels are the filled cells of a size x size grid, x to the right, y downward, origin top-left. " +
      "No colours, no text, no extra fields.";
  }

  /* Pull the JSON object out of a model reply and validate it. Returns
     [{name, matrix}] (never throws; bad entries are dropped). */
  function parseAiReply(text) {
    const start = text.indexOf("{"), end = text.lastIndexOf("}");
    if (start < 0 || end <= start) return [];
    let data;
    try { data = JSON.parse(text.slice(start, end + 1)); } catch (_) { return []; }
    const list = Array.isArray(data) ? data : data && data.shapes;
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const item of list.slice(0, 6)) {
      try { out.push({ name: String(item.name || "צורה").slice(0, 20), matrix: parseMatrix(item) }); } catch (_) { /* drop */ }
    }
    return out;
  }

  root.QArtKit = { BASE_LIGHT, BASE_DARK, PALETTE, DARK_LIMIT, luma, isDarkEnough, SHAPES, SIZES, hexString, raster, makeMatrix, parseMatrix, scaleMatrix, stamp, speckle, aiPrompt, parseAiReply };
})(typeof window === "undefined" ? globalThis : window);
