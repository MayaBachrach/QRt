"use strict";
// Reuse the exact generator/decoder and bounded region-search implementation.
// Rasterize whole modules at the same 8px scale and palette as UI validation,
// including any colours already painted by the user.
self.window = self; // The unchanged browser bundle exports through window.
importScripts("qart-kit.js?v=20261210-2", "qr-engine.js?v=20261210-2", "regions.js?v=20261210-2");
self.onmessage = async ({ data: { size, reserved: baseReserved, cells, inks, payload, cleared = [] } }) => {
  try {
    // Areas the user already cleared are off limits, so new areas never overlap them.
    const reserved = Uint8Array.from(baseReserved, (v) => (v ? 1 : 0));
    for (const r of cleared) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) reserved[y * size + x] = 1;
    // A module counts as "occupied" (worth clearing) when it is dark or painted.
    const dark = new Uint8Array(size * size);
    for (let i = 0; i < dark.length; i++) dark[i] = cells[i] || inks[i] >= 0 ? 1 : 0;
    function verify(region) {
      const image = QArtKit.raster(size, cells, inks, 8, region);
      return QREngine.decode(image.data, image.width, image.width)?.data === payload;
    }
    if (!verify(null)) throw new Error("Current QR is not readable");
    const result = await QRRegions.search({
      size, reserved, dark, verify, max: 30,
      progress: count => { if (count % 12 === 0) self.postMessage({ progress: count }); }
    });
    // Offer up to three areas that overlap as little as possible; the number tag of each
    // area is its own button, so overlaps stay unambiguous.
    const overlap = (a, b) => {
      const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      return w > 0 && h > 0 ? w * h / Math.min(a.w * a.h, b.w * b.h) : 0;
    };
    const chosen = [];
    for (const limit of [.15, .4, 1.01]) {
      for (const region of result.regions) {
        if (chosen.length < 3 && !chosen.includes(region) && chosen.every(c => overlap(c, region) <= limit)) chosen.push(region);
      }
    }
    chosen.sort((a, b) => b.w * b.h - a.w * a.h);
    self.postMessage({ result: { regions: chosen, tested: result.tested } });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
