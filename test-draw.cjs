"use strict";
// Drawing features: colours, shapes, speckle and the matrix/AI format.
// Runs under plain Node with the bundled engine (no browser needed).
globalThis.window = globalThis;
require("./qr-engine.js");
require("./qart-kit.js");
require("./regions.js");
const assert = require("node:assert");
const K = globalThis.QArtKit;
const E = globalThis.QREngine;

const payload = "https://example.com";
const code = E.create(payload, { errorCorrectionLevel: "H", maskPattern: 0 });
const size = code.modules.size;
const reserved = code.modules.reservedBit;
const cells = Uint8Array.from(code.modules.data);
const inks = new Int32Array(size * size).fill(-1);
const reads = (c, p, erase) => {
  const image = K.raster(size, c, p, 8, erase);
  return E.decode(image.data, image.width, image.width)?.data === payload;
};
const apply = (p, list) => { const q = Int32Array.from(p); for (const [i, rgb] of list) q[i] = rgb; return q; };

assert(reads(cells, inks), "baseline QR must decode");

// --- canvas search with the shared rasteriser ---
let region;
(async () => {
  const dark = Uint8Array.from(cells);
  const { regions } = await globalThis.QRRegions.search({
    size, reserved, dark, verify: (r) => reads(cells, inks, r)
  });
  assert(regions.length > 0, "at least one canvas expected");
  region = regions[0];
  console.log("canvas", region.w + "x" + region.h, "at", region.x + "," + region.y, "of", regions.length);
  for (const r of regions) {
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) assert(!reserved[y * size + x], "canvas covers a protected module");
  }
  const cleared = Uint8Array.from(cells);
  for (let y = region.y; y < region.y + region.h; y++) for (let x = region.x; x < region.x + region.w; x++) cleared[y * size + x] = 0;
  assert(reads(cleared, inks), "cleared canvas must decode");

  // --- which colours may paint a 3x3 patch in the middle of the canvas ---
  const cx = region.x + Math.floor(region.w / 2), cy = region.y + Math.floor(region.h / 2);
  const patch = [];
  for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) patch.push(y * size + x);
  const ok = K.PALETTE.map((c) => ({ name: c.name, ok: reads(cleared, apply(inks, patch.map((i) => [i, c.hex]))) }));
  console.log("colours:", ok.map((c) => c.name + (c.ok ? "+" : "-")).join(" "));
  assert(ok.some((c) => c.ok), "at least one colour should be usable");

  // --- dark-only palette: every allowed colour must still decode when it replaces ALL dark modules ---
  const allowed = K.PALETTE.filter((c) => K.isDarkEnough(c.hex));
  assert(allowed.length >= 12, "enough dark colours remain");
  for (const c of allowed) {
    const all = new Int32Array(size * size).fill(-1);
    for (let i = 0; i < all.length; i++) if (cells[i]) all[i] = c.hex;
    assert(reads(cells, all), "dark colour " + c.name + " must stay readable");
  }
  assert(!K.isDarkEnough(0xFFFFFF) && !K.isDarkEnough(0x808080) && K.isDarkEnough(0x000000));
  console.log("dark colours offered:", allowed.length, "of", K.PALETTE.length);

  // --- shapes: every size that fits the canvas, in colour and in one colour ---
  let placed = 0, rejected = 0;
  for (const shape of K.SHAPES) {
    for (const n of shape.sizes) {
      const m = shape.matrix(n);
      if (m.w > region.w || m.h > region.h) continue;
      const x0 = Math.max(region.x, Math.min(region.x + region.w - m.w, cx - Math.floor(m.w / 2)));
      const y0 = Math.max(region.y, Math.min(region.y + region.h - m.h, cy - Math.floor(m.h / 2)));
      for (const oneColor of [false, true]) {
        const list = K.stamp(m, x0, y0, size, reserved, region, shape.colors, oneColor, 0x000000);
        assert(list.length > 0, shape.id + " produced no pixels");
        for (const [i] of list) assert(!reserved[i], "stamp touched a protected module");
        reads(cleared, apply(inks, list)) ? placed++ : rejected++;
      }
    }
  }
  console.log("shape placements readable:", placed, "rejected by decoder:", rejected);
  assert(placed > 0, "some shapes must fit and decode");

  // --- stamps never leave their bounds or touch protected modules ---
  const edge = K.stamp(K.SHAPES[0].matrix(9), region.x - 3, region.y - 3, size, reserved, region, {}, true, 0);
  for (const [i] of edge) {
    const x = i % size, y = Math.floor(i / size);
    assert(x >= region.x && y >= region.y && x < region.x + region.w && y < region.y + region.h, "stamp left the canvas");
  }

  // --- speckle ---
  let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const dots = K.speckle(10, size, reserved, region, null, rand);
  assert.strictEqual(new Set(dots).size, dots.length, "speckle indices unique");
  for (const i of dots) assert(!reserved[i]);

  // --- matrix / AI formats ---
  const good = K.parseAiReply('Sure! {"shapes":[{"name":"קפה","size":7,"pixels":[[1,1],[2,1],[3,1],[1,2],[2,2],[3,2],[2,3]]}]}');
  assert.strictEqual(good.length, 1);
  assert.strictEqual(good[0].matrix.w, 7);
  assert.deepStrictEqual(K.parseAiReply("no json here"), []);
  assert.deepStrictEqual(K.parseAiReply('{"shapes":[{"name":"x","size":7,"pixels":[[9,9]]}]}'), []);
  assert.deepStrictEqual(K.parseAiReply('{"shapes":[{"name":"x","size":99,"pixels":[[1,1]]}]}'), []);
  assert.deepStrictEqual(K.parseAiReply('{"shapes":[{"name":"x","size":7,"pixels":"abc"}]}'), []);
  assert.deepStrictEqual(K.parseAiReply('{"shapes":[{"name":"x","size":7,"pixels":[]}]}'), []);
  const scaled = K.scaleMatrix(good[0].matrix, 11, 11);
  assert.strictEqual(scaled.px.length, 121);
  assert(scaled.px.some(Boolean));
  assert(K.aiPrompt("bakery", 4).includes("bakery"));
  console.log("draw tests passed");
})().catch((error) => { console.error(error); process.exit(1); });
