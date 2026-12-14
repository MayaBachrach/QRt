"use strict";
/* QRt: a tiny Paint-style editor for QR codes.
   Rule number one: every accepted change must still decode to the same data. */
const $ = (id) => document.getElementById(id);
const K = QArtKit;
const WHITE = 0xFFFFFF;
const BLACK = 0x000000;
const hex = K.hexString;
const AREA_COLORS = ["#0000FF", "#FF0000", "#008000"];
const MAX_CELL = 32;

let payload = "";
let code = null;
let size = 0;
let cells = null;        // 1 = dark module
let inks = null;         // RGB override per module, -1 = none
let tool = "pencil";
let color = BLACK;
let regions = [];
let selectedRegion = null;
let editCount = 0;       // bumps on every accepted edit
let searchedAt = -1;     // editCount when the areas were last searched
let cell = 0;            // pixels per module on screen
let fitCell = 0;
let busy = false;
let working = 0;         // multi-step edits in progress (stamp, fill, stroke)
const wait = () => new Promise((resolve) => setTimeout(resolve, 25));
let searching = false;
let dirty = false;
let hover = -1;
let stampDown = false;
let stampGroup = 0, stampIndex = 0;   // which stamp is selected (QRtStamps.groups)
let marquee = null;   // fill tool: {x0, y0, x1, y1, kb} in module coordinates
let hoverTag = -1;
const kb = { draw: false, hand: false };   // Enter held = drawing, Space held = hand
let cleared = [];            // areas already cleared, kept out of later searches

const view = $("view");
const canvas = $("canvas");
const ctx = canvas.getContext("2d");
const mini = $("mini");
const mctx = mini.getContext("2d");
const linkInput = $("data");

/* ---------- small helpers ---------- */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
function status(message) { $("status").textContent = message; }
let balloonTimer = 0;
function note(message) {
  status(message);
  const balloon = $("balloon");
  balloon.textContent = message;
  balloon.hidden = false;
  clearTimeout(balloonTimer);
  balloonTimer = setTimeout(() => { balloon.hidden = true; }, 4500);
}
function colorOf(i) { return inks[i] >= 0 ? inks[i] : cells[i] ? BLACK : WHITE; }
function reserved(i) { return Boolean(code.modules.reservedBit[i]); }
function setTitle() {
  const name = code ? (payload.length > 40 ? payload.slice(0, 40) + "…" : payload) : "Untitled";
  $("title-text").textContent = name + (dirty ? " *" : "") + " - QRt";
}
function setDirty(value) { dirty = value; setTitle(); }

/* ---------- pixel icons for the three tools ---------- */
const ICONS = {
  pencil: [
    "..........KKK...",
    ".........KYYYK..",
    "........KYYYYK..",
    ".......KYYYYK...",
    "......KYYYYK....",
    ".....KYYYYK.....",
    "....KYYYYK......",
    "...KYYYYK.......",
    "..KYYYYK........",
    ".KKYYYK.........",
    ".KWKYK..........",
    "KWWWKK..........",
    "KWWK............",
    "KKK............."
  ],
  eraser: [
    "................",
    "......KKKKKK....",
    ".....KPPPPPPK...",
    "....KPPPPPPKK...",
    "...KPPPPPPKWK...",
    "..KPPPPPPKWWK...",
    ".KPPPPPPKWWK....",
    "KPPPPPPKWWK.....",
    "KPPPPPKWWK......",
    ".KKKKKKKK......."
  ],
  area: [
    "K.K.K.K.K.K.K.K.",
    "................",
    "K.PPPPPPPPPPP.K.",
    "..PPPPPPPPPPP...",
    "K.PPPPPPPPPPP.K.",
    "..PPPPPPPPPPP...",
    "K.PPPPPPPPPPP.K.",
    "..PPPPPPPPPPP...",
    "K.PPPPPPPPPPP.K.",
    "................",
    "K.K.K.K.K.K.K.K."
  ],
  fill: [   // paint roller
    "................",
    ".KKKKKKKKKKKK...",
    "KRRRRRRRRRRRRK..",
    "KRWWRRRRRRRRRKK.",
    "KRRRRRRRRRRRRK.K",
    ".KKKKKKKKKKKK..K",
    "...............K",
    "........KKKKKKK.",
    "........K.......",
    ".......KKK......",
    ".......KGK......",
    ".......KGK......",
    ".......KGK......",
    ".......KGK......",
    ".......KGK......",
    ".......KKK......"
  ]

};
const grid = (n, on) => Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => (on(x, y) ? "K" : ".")).join(""));
ICONS.stamp = [
  "................",
  ".......KK.......",
  "......KWWK......",
  "......KWWK......",
  "......KWWK......",
  ".....KKWWKK.....",
  "..KKKKKKKKKKKK..",
  "..KBBBBBBBBBBK..",
  "..KBBBBBBBBBBK..",
  "..KKKKKKKKKKKK..",
  "....KKKKKKKK....",
  "....KBBBBBBK....",
  "....KKKKKKKK....",
  ".KKKKKKKKKKKKKK.",
  "................"
];
ICONS.save = [
  "KKKKKKKKKKKKKK",
  "KBBGGGGGGGBBBK",
  "KBBGGGGKGGBBBK",
  "KBBGGGGGGGBBBK",
  "KBBBBBBBBBBBBK",
  "KBBBBBBBBBBBBK",
  "KBWWWWWWWWWWBK",
  "KBWKKKKKKKKWBK",
  "KBWWWWWWWWWWBK",
  "KBWKKKKKKKKWBK",
  "KBWWWWWWWWWWBK",
  "KBBBBBBBBBBBBK",
  "KKKKKKKKKKKKKK"
];
ICONS.hand = grid(13, (x, y) => (x === 6 && y >= 1 && y <= 11) || (y === 6 && x >= 1 && x <= 11) || (Math.abs(x - 6) <= y - 1 && y <= 3) || (Math.abs(x - 6) <= 11 - y && y >= 9) || (Math.abs(y - 6) <= x - 1 && x <= 3) || (Math.abs(y - 6) <= 11 - x && x >= 9));
ICONS.undo = [
  "..K..........",
  ".KK..KKKKK...",
  "KKKKKK...KK..",
  ".KK.......KK.",
  "..K........K.",
  "...........K.",
  "..........KK.",
  "....KKKKKKK.."
];
ICONS.redo = ICONS.undo.map((row) => [...row].reverse().join(""));
ICONS.plus = grid(11, (x, y) => (x >= 4 && x <= 6) || (y >= 4 && y <= 6));
ICONS.minus = grid(11, (x, y) => y >= 4 && y <= 6);
ICONS.fit = grid(12, (x, y) => (x < 4 || x > 7) && (y < 4 || y > 7) && (x === 0 || x === 11 || y === 0 || y === 11));
const ICON_COLORS = { K: "#000", R: "#E00000", Y: "#FFE000", W: "#FFF", P: "#F08080", B: "#0000C0", G: "#808080" };
function iconSvg(rows) {
  const rects = [];
  let x0 = 99, x1 = -1, y0 = 99, y1 = -1;       // centre the drawing inside the 16 x 16 box
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ICON_COLORS[ch]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }));
  const ox = Math.floor((16 - (x1 - x0 + 1)) / 2) - x0, oy = Math.floor((16 - (y1 - y0 + 1)) / 2) - y0;
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ICON_COLORS[ch]) rects.push('<rect x="' + (x + ox) + '" y="' + (y + oy) + '" width="1" height="1" fill="' + ICON_COLORS[ch] + '"/>');
  }));
  return '<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">' + rects.join("") + "</svg>";
}
for (const button of document.querySelectorAll("[data-icon]")) {
  if (button.classList.contains("tool")) button.innerHTML = iconSvg(ICONS[button.dataset.icon]);
  else button.insertAdjacentHTML("afterbegin", '<span class="mi" aria-hidden="true">' + iconSvg(ICONS[button.dataset.icon]) + "</span>");
}
const MENU_KEYS = { "new": "N", "save-png": "Ctrl+S", "save-svg": "Ctrl+Shift+S", undo: "Ctrl+Z", redo: "Ctrl+Y", "zoom-in": "+", "zoom-out": "-", "zoom-all": "0", help: "F1" };
for (const button of document.querySelectorAll(".menu [data-action]")) {
  const keys = MENU_KEYS[button.dataset.action];
  if (keys) button.insertAdjacentHTML("beforeend", '<span class="k">' + keys + "</span>");
}
/* ---------- palette ---------- */
for (const colour of K.PALETTE.filter((c) => K.isDarkEnough(c.hex))) {
  const swatch = document.createElement("button");
  swatch.type = "button";
  swatch.className = "swatch";
  swatch.style.background = hex(colour.hex);
  swatch.dataset.rgb = String(colour.hex);
  swatch.title = colour.name;
  swatch.setAttribute("aria-label", "Colour " + colour.name);
  swatch.setAttribute("aria-pressed", String(colour.hex === color));
  swatch.addEventListener("click", () => setColor(colour.hex));
  $("swatches").append(swatch);
}
/* ---------- stamps ---------- */
const G = window.QRtStamps.groups;
const currentStamp = () => G[stampGroup].stamps[stampIndex];
function stampSvg(rows) {
  const w = rows[0].length, h = rows.length;
  let rects = "";
  rows.forEach((row, y) => [...row].forEach((c, x) => { if (c === "#") rects += '<rect x="' + x + '" y="' + y + '" width="1" height="1"/>'; }));
  return '<svg viewBox="-1 -1 ' + (w + 2) + " " + (h + 2) + '" shape-rendering="crispEdges" aria-hidden="true">' + rects + "</svg>";
}
function selectStamp(group, index) {
  stampGroup = group; stampIndex = index;
  buildStamps();
  revealSelectedStamp();
  redraw();
  status("Stamp " + currentStamp().name + ". Click the code to place it.");
}
function buildStamps() {
  // The group tabs stay put; only the stamps of the chosen group scroll.
  const tabs = $("stamp-tabs");
  tabs.replaceChildren();
  G.forEach((group, g) => {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.className = "swatch stamp tab";
    tab.innerHTML = stampSvg(group.stamps[0].rows);
    tab.title = group.label;
    tab.setAttribute("aria-label", group.label);
    tab.setAttribute("aria-pressed", String(g === stampGroup));
    // On narrow screens only the current group shows; pressing it moves to the next group.
    tab.addEventListener("click", () => selectStamp(g === stampGroup ? (g + 1) % G.length : g, 0));
    tabs.append(tab);
  });
  const box = $("stamps");
  box.replaceChildren();
  // Hebrew reads right to left: aleph sits at the right edge and the letters run leftwards.
  box.dir = G[stampGroup].id === "hebrew" ? "rtl" : "ltr";
  G[stampGroup].stamps.forEach((s, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "swatch stamp";
    b.innerHTML = stampSvg(s.rows);
    b.title = s.name;
    b.setAttribute("aria-label", "Stamp " + s.name);
    b.setAttribute("aria-pressed", String(i === stampIndex));
    b.addEventListener("click", () => selectStamp(stampGroup, i));
    box.append(b);
  });
}
// Keep the chosen stamp in view inside the scrolling strip (works in both directions).
function revealSelectedStamp() {
  const box = $("stamps");
  const chosen = box.querySelector('.swatch.stamp[aria-pressed="true"]');
  if (!chosen || box.hidden) return;
  const c = chosen.getBoundingClientRect(), b = box.getBoundingClientRect();
  box.scrollLeft += (c.left + c.width / 2) - (b.left + b.width / 2);
}
// Colour and stamp strips scroll with a mouse drag or the wheel (touch already swipes natively).
for (const strip of [$("swatches"), $("stamps")]) {
  let drag = null, moved = false;
  strip.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    drag = { x: event.clientX, left: strip.scrollLeft };
    moved = false;
  });
  strip.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    if (!moved && Math.abs(dx) < 4) return;
    moved = true;
    strip.scrollLeft = drag.left - dx;
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) strip.addEventListener(type, () => { drag = null; });
  // A drag should not also press the stamp or colour it ended on.
  strip.addEventListener("click", (event) => {
    if (!moved) return;
    event.stopPropagation(); event.preventDefault();
    moved = false;
  }, true);
  strip.addEventListener("wheel", (event) => {
    if (strip.scrollWidth <= strip.clientWidth || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
    strip.scrollLeft += event.deltaY;
    event.preventDefault();
  }, { passive: false });
}
function cycleStamp(step) {
  const all = G.flatMap((group, g) => group.stamps.map((_, i) => [g, i]));
  const at = all.findIndex(([g, i]) => g === stampGroup && i === stampIndex);
  const [g, i] = all[(at + step + all.length) % all.length];
  selectStamp(g, i);
}
function stampOrigin(cx, cy, s) {
  const w = s.rows[0].length, h = s.rows.length;
  return {
    x: Math.max(0, Math.min(size - w, cx - (w >> 1))),
    y: Math.max(0, Math.min(size - h, cy - (h >> 1)))
  };
}
async function placeStamp(cx, cy) {
  if (!code) return;
  working++;
  try { await placeStampNow(cx, cy); } finally { working--; }
}
async function placeStampNow(cx, cy) {
  const s = currentStamp();
  const w = s.rows[0].length, h = s.rows.length;
  const o = stampOrigin(cx, cy, s);
  const on = [], inner = [], halo = [];
  for (let y = -1; y <= h; y++) for (let x = -1; x <= w; x++) {
    const gx = o.x + x, gy = o.y + y;
    if (gx < 0 || gy < 0 || gx >= size || gy >= size) continue;
    const i = gy * size + gx;
    const inside = x >= 0 && y >= 0 && x < w && y < h;
    if (inside && s.rows[y][x] === "#") { if (!reserved(i) || cells[i] === 1) on.push(i); }
    else if (!reserved(i)) (inside ? inner : halo).push(i);
  }
  while (busy) await new Promise((r) => setTimeout(r, 25));
  const before = snap();
  const apply = (darkList, lightList) => () => {
    darkList.forEach((i) => applyColor(i, color));
    lightList.forEach((i) => applyColor(i, WHITE));
  };
  let how = "";
  if (await edit(apply(on, inner.concat(halo)))) how = "all";
  else if (await edit(apply(on, inner))) how = "all";
  else {
    let kept = 0;
    for (const i of on) if (await edit(apply([i], []))) kept++;
    for (const i of inner) if (await edit(apply([], [i]))) kept++;
    how = kept ? "part" : "none";
  }
  if (how === "none") { note("Can't stamp here: the code would no longer scan. Try another spot or a cleared area."); return; }
  remember(before);
  editCount++;
  setDirty(true);
  if (how === "all") status("Stamped " + s.name + ". The code still scans.");
  else note("Part of " + s.name + " was refused so the code still scans. Try a cleared area.");
}
function setColor(rgb) {
  if (!K.isDarkEnough(rgb)) {
    note("That colour is too light to scan. Only dark colours are allowed; use the eraser to go back to white.");
    return false;
  }
  color = rgb;
  $("current").style.background = hex(rgb);
  for (const swatch of document.querySelectorAll(".swatch")) {
    swatch.setAttribute("aria-pressed", String(Number(swatch.dataset.rgb) === rgb));
  }
  return true;
}
setColor(BLACK);
buildStamps();
const toolCursor = (name) => (name === "stamp" ? "crosshair" : name === "fill" ? "crosshair" : name === "area" ? "default" : name === "hand" ? "grab" : "crosshair");
function setTool(name) {
  const leavingArea = tool === "area" && name !== "area" && code && cleared.length && cell === fitCell;
  tool = name;
  marquee = null;
  stampDown = false;
  $("swatches").hidden = name === "stamp";
  $("stamps").hidden = name !== "stamp";
  $("stamp-tabs").hidden = name !== "stamp";
  if (name === "stamp") revealSelectedStamp();
  if (leavingArea) zoomTo(cleared[cleared.length - 1]);
  for (const button of document.querySelectorAll("[data-tool]")) {
    button.setAttribute("aria-pressed", String(button.dataset.tool === name));
  }
  canvas.style.cursor = toolCursor(name);
  if (code) status({
    pencil: "Pencil: click a square to colour it.",
    eraser: "Eraser: turns a square back to white.",
    stamp: "Stamp: pick a stamp below, then click the code. Works best inside cleared areas.",
    fill: "Fill: drag a box. Every black square inside takes the chosen colour.",
    area: "Click an area number.",
    hand: "Hand: drag to move around the zoomed code. Arrow keys work too."
  }[name]);
  if (name === "area" && code && !searching && (searchedAt !== editCount || !regions.length)) findRegions();
  redraw();
}
for (const button of document.querySelectorAll("[data-tool]")) {
  button.addEventListener("click", () => setTool(button.dataset.tool));
}

/* ---------- drawing the canvas ---------- */
function updateFit() {
  if (!code) return;
  const room = Math.min(view.clientWidth, view.clientHeight) - 4;
  fitCell = Math.max(3, Math.min(MAX_CELL, Math.floor(room / (size + 8))));
}
function resizeCanvas() {
  const side = (size + 8) * cell;
  if (canvas.width !== side) {
    canvas.width = canvas.height = side;
    canvas.style.width = canvas.style.height = side + "px";
  }
}
function blankMini() {
  mini.width = mini.height = 148;
  mini.style.width = mini.style.height = "148px";
  mctx.fillStyle = "#fff";
  mctx.fillRect(0, 0, 148, 148);
}
function drawMini() {
  const n = size + 8;
  const px = Math.max(1, Math.floor(Math.min(180, mini.parentElement.clientWidth || 150) / n));
  mini.width = mini.height = n * px;
  mini.style.width = mini.style.height = n * px + "px";
  mctx.fillStyle = "#fff";
  mctx.fillRect(0, 0, n * px, n * px);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const c = colorOf(y * size + x);
    if (c !== WHITE) { mctx.fillStyle = hex(c); mctx.fillRect((x + 4) * px, (y + 4) * px, px, px); }
  }
}
const stripes = {};
function stripePattern(color) {
  if (!stripes[color]) {
    const tile = document.createElement("canvas");
    tile.width = tile.height = 8;
    const g = tile.getContext("2d");
    g.strokeStyle = color;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(-2, 10); g.lineTo(10, -2);
    g.moveTo(-2, 2); g.lineTo(2, -2);
    g.moveTo(6, 10); g.lineTo(10, 6);
    g.stroke();
    stripes[color] = ctx.createPattern(tile, "repeat");
  }
  return stripes[color];
}
// Softer marking styles, picked with ?areas=a|b|c|d while we choose one.
let dimLayer = null;
const SOFT = ["#000080", "#008080", "#800080"];
const AREA_STYLE = new URLSearchParams(location.search).get("areas") || "c";
function tooltip(x, y, text) {      // Windows-style yellow tooltip
  const fs = Math.max(13, Math.min(18, Math.round(cell * .9)));
  ctx.font = fs + "px Tahoma, Arial";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const w = ctx.measureText(text).width + 14, h = fs + 10;
  ctx.fillStyle = "#FFFFE1";
  ctx.fillRect(x - w / 2, y - h / 2, w, h);
  ctx.strokeStyle = "#000";
  ctx.lineWidth = 1;
  ctx.strokeRect(x - w / 2 + .5, y - h / 2 + .5, w - 1, h - 1);
  ctx.fillStyle = "#000";
  ctx.fillText(text, x, y + 1);
}
function numTag(bx, by, k, tag, on) {
  ctx.fillStyle = on ? "#FFFF00" : SOFT[k];
  ctx.fillRect(bx, by, tag, tag);
  ctx.fillStyle = on ? "#000" : "#fff";
  ctx.font = "bold " + Math.round(tag * .72) + "px Tahoma, Arial";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(k + 1), bx + tag / 2, by + tag / 2 + 1);
}
function drawAreas() {
  if (AREA_STYLE === "loud") return drawAreasLoud();
  const hot = hotRegion();
  const box = (r) => [(r.x + 4) * cell, (r.y + 4) * cell, r.w * cell, r.h * cell];
  const tag = Math.max(18, Math.round(cell * 1.3));
  const side = (size + 8) * cell;
  if (AREA_STYLE === "c") {          // spotlight: dim everything outside the areas
    if (!dimLayer) dimLayer = document.createElement("canvas");
    dimLayer.width = side; dimLayer.height = side;
    const g = dimLayer.getContext("2d");   // overlapping areas are all cut out, none cancel
    g.fillStyle = "rgba(0,0,0,.35)";
    g.fillRect(0, 0, side, side);
    g.globalCompositeOperation = "destination-out";
    g.fillStyle = "#000";
    for (const r of regions.concat(cleared)) { const [x, y, w, h] = box(r); g.fillRect(x, y, w, h); }
    ctx.drawImage(dimLayer, 0, 0);
  }
  ctx.save();
  ctx.strokeStyle = "#000080"; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
  for (const r of cleared) { const [x, y, w, h] = box(r); ctx.strokeRect(x, y, w, h); }
  ctx.restore();
  regions.forEach((r, k) => {
    const [x, y, w, h] = box(r);
    const on = k === hot;
    if (AREA_STYLE === "a") {        // dashed selection rectangle, like Explorer
      ctx.fillStyle = SOFT[k]; ctx.globalAlpha = on ? .22 : .08;
      ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1;
      ctx.lineWidth = 2; ctx.strokeStyle = "#fff"; ctx.setLineDash([]);
      ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
      ctx.strokeStyle = SOFT[k]; ctx.setLineDash([5, 4]);
      ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
      ctx.setLineDash([]);
    } else if (AREA_STYLE === "b") { // light tint with a thin frame
      ctx.fillStyle = SOFT[k]; ctx.globalAlpha = on ? .35 : .2;
      ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1;
      ctx.lineWidth = on ? 3 : 1; ctx.strokeStyle = SOFT[k];
      ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
    } else if (AREA_STYLE === "c") { // clear window, thin white frame, coloured corners
      ctx.lineWidth = 1; ctx.strokeStyle = on ? "#FFFF00" : "rgba(255,255,255,.8)";
      ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
      const L = Math.max(8, Math.min(w, h) / 3);
      ctx.lineWidth = on ? 6 : 4; ctx.strokeStyle = on ? "#FFFF00" : SOFT[k];
      ctx.beginPath();
      for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) {
        ctx.moveTo(cx + dx * L, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy + dy * L);
      }
      ctx.stroke();
    } else {                         // d: corner handles only
      const L = Math.max(8, Math.min(w, h) / 3);
      ctx.lineWidth = on ? 5 : 3; ctx.strokeStyle = SOFT[k];
      ctx.beginPath();
      for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) {
        ctx.moveTo(cx + dx * L, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy + dy * L);
      }
      ctx.stroke();
      if (on) { ctx.fillStyle = SOFT[k]; ctx.globalAlpha = .15; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1; }
    }
    const [tx, ty, tt] = tagRect(k);
    numTag(tx, ty, k, tt, on);
  });
  if (hot >= 0) {
    const [x, y, w, h] = box(regions[hot]);
    tooltip(x + w / 2, y + h / 2, "Erase area " + (hot + 1));
  }
}
// Loud on purpose: striped fill, thick black-and-colour frame, big number,
// and a "delete" label on the area under the pointer.
function drawAreasLoud() {
  const hot = hotRegion();
  const order = regions.map((_, k) => k).sort((a, b) => (a === hot) - (b === hot));
  const box = (r) => [(r.x + 4) * cell, (r.y + 4) * cell, r.w * cell, r.h * cell];
  for (const k of order) {          // fills and frames first
    const [x, y, w, h] = box(regions[k]);
    ctx.save();
    ctx.globalAlpha = k === hot ? .95 : .6;
    ctx.fillStyle = stripePattern(AREA_COLORS[k]);
    ctx.fillRect(x, y, w, h);
    ctx.restore();
    const frame = Math.max(5, Math.round(cell / 2.5));
    ctx.lineWidth = frame + 4;
    ctx.strokeStyle = "#000";
    ctx.strokeRect(x, y, w, h);
    ctx.lineWidth = frame;
    ctx.strokeStyle = AREA_COLORS[k];
    ctx.strokeRect(x, y, w, h);
  }
  const tag = Math.max(26, Math.round(cell * 2));
  regions.forEach((r, k) => {       // number badges on top of everything, one per corner
    const [x, y, w, h] = box(r);
    const bx = k === 1 ? x + w - tag : x;
    const by = k === 2 ? y + h - tag : y;
    ctx.fillStyle = "#000";
    ctx.fillRect(bx - 2, by - 2, tag + 4, tag + 4);
    ctx.fillStyle = AREA_COLORS[k];
    ctx.fillRect(bx, by, tag, tag);
    ctx.fillStyle = "#fff";
    ctx.font = "bold " + Math.round(tag * .8) + "px Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(k + 1), bx + tag / 2, by + tag / 2 + 1);
  });
  if (hot >= 0) {
    const [x, y, w, h] = box(regions[hot]);
    const label = "Erase area " + (hot + 1);
    ctx.font = "bold " + Math.max(16, Math.round(cell * 1.3)) + "px Tahoma, Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const textW = ctx.measureText(label).width + 20;
    const textH = Math.max(28, Math.round(cell * 2));
    ctx.fillStyle = "#000";
    ctx.fillRect(x + w / 2 - textW / 2 - 2, y + h / 2 - textH / 2 - 2, textW + 4, textH + 4);
    ctx.fillStyle = "#FFFF00";
    ctx.fillRect(x + w / 2 - textW / 2, y + h / 2 - textH / 2, textW, textH);
    ctx.fillStyle = "#000";
    ctx.fillText(label, x + w / 2, y + h / 2 + 1);
  }
}
function draw() {
  if (!code) return;
  resizeCanvas();
  const n = size + 8;
  const side = n * cell;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, side, side);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const c = colorOf(y * size + x);
    if (c !== WHITE) { ctx.fillStyle = hex(c); ctx.fillRect((x + 4) * cell, (y + 4) * cell, cell, cell); }
  }
  if (cell >= 8) {
    ctx.strokeStyle = "#A0A0A0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let k = 0; k <= size; k++) {
      const p = (k + 4) * cell + .5;
      ctx.moveTo(p, 4 * cell); ctx.lineTo(p, (size + 4) * cell);
      ctx.moveTo(4 * cell, p); ctx.lineTo((size + 4) * cell, p);
    }
    ctx.stroke();
  }
  ctx.strokeStyle = "#808080";
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(4 * cell - 2.5, 4 * cell - 2.5, size * cell + 5, size * cell + 5);
  ctx.setLineDash([]);
  if (tool === "area") {
    drawAreas();
  } else if (selectedRegion) {
    const r = selectedRegion;
    ctx.strokeStyle = "#000080";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect((r.x + 4) * cell - 1, (r.y + 4) * cell - 1, r.w * cell + 2, r.h * cell + 2);
    ctx.setLineDash([]);
  }
  if (marquee) {
    const x = Math.min(marquee.x0, marquee.x1), y = Math.min(marquee.y0, marquee.y1);
    const w = Math.abs(marquee.x1 - marquee.x0) + 1, h = Math.abs(marquee.y1 - marquee.y0) + 1;
    ctx.fillStyle = "rgba(0, 0, 128, .12)";
    ctx.fillRect((x + 4) * cell, (y + 4) * cell, w * cell, h * cell);
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#FFFFFF";
    ctx.setLineDash([]);
    ctx.strokeRect((x + 4) * cell, (y + 4) * cell, w * cell, h * cell);
    ctx.strokeStyle = "#000080";
    ctx.setLineDash([6, 4]);
    ctx.strokeRect((x + 4) * cell, (y + 4) * cell, w * cell, h * cell);
    ctx.setLineDash([]);
  } else if (tool === "stamp" && hover >= 0) {
    const s = currentStamp(), o = stampOrigin(hover % size, Math.floor(hover / size), s);
    const w = s.rows[0].length, h = s.rows.length;
    ctx.fillStyle = "rgba(255, 255, 255, .55)";
    ctx.fillRect((o.x + 4) * cell, (o.y + 4) * cell, w * cell, h * cell);
    ctx.fillStyle = hex(color);
    s.rows.forEach((row, y) => [...row].forEach((c, x) => {
      if (c === "#") ctx.fillRect((o.x + x + 4) * cell, (o.y + y + 4) * cell, cell, cell);
    }));
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#0000FF";
    ctx.setLineDash([6, 4]);
    ctx.strokeRect((o.x + 4) * cell, (o.y + 4) * cell, w * cell, h * cell);
    ctx.setLineDash([]);
  } else if (hover >= 0 && tool !== "area") {
    const x = hover % size, y = Math.floor(hover / size);
    ctx.lineWidth = 2;
    ctx.strokeStyle = reserved(hover) ? "#FF0000" : "#0000FF";
    ctx.strokeRect((x + 4) * cell + 1, (y + 4) * cell + 1, cell - 2, cell - 2);
  }
  drawMini();
  $("zoomtxt").textContent = "Zoom: " + Math.round(cell / fitCell * 100) + "%";
}
let drawQueued = false;
function redraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => { drawQueued = false; draw(); });
}

/* ---------- zoom ---------- */
function centerModule() {
  return {
    x: (view.scrollLeft + view.clientWidth / 2 - canvas.offsetLeft) / cell,
    y: (view.scrollTop + view.clientHeight / 2 - canvas.offsetTop) / cell
  };
}
function scrollToModule(mx, my) {
  view.scrollLeft = mx * cell + canvas.offsetLeft - view.clientWidth / 2;
  view.scrollTop = my * cell + canvas.offsetTop - view.clientHeight / 2;
}
function setCell(next, focus) {
  if (!code) return;
  const middle = focus || centerModule();
  cell = Math.max(fitCell, Math.min(MAX_CELL, Math.round(next)));
  draw();
  scrollToModule(middle.x, middle.y);
}
function zoomIn() { setCell(Math.max(cell + 1, cell * 1.4)); }
function zoomOut() { setCell(cell / 1.4); }
function zoomAll() { setCell(fitCell); }
function zoomTo(r) {
  const target = Math.floor(Math.min(view.clientWidth, view.clientHeight) / (Math.max(r.w, r.h) + 4));
  setCell(Math.max(fitCell, target), { x: r.x + 4 + r.w / 2, y: r.y + 4 + r.h / 2 });
}

/* ---------- validation ---------- */
async function verifies() {
  await tick();
  const image = K.raster(size, cells, inks, 8);
  return QREngine.decode(image.data, image.width, image.width)?.data === payload;
}
async function edit(mutate) {
  if (busy || !cells) return false;
  busy = true;
  const cellsBefore = Uint8Array.from(cells);
  const inksBefore = Int32Array.from(inks);
  let accepted = false;
  try {
    mutate();
    accepted = await verifies();
  } catch (_) {
    accepted = false;
  }
  if (!accepted) { cells = cellsBefore; inks = inksBefore; }
  busy = false;
  draw();
  return accepted;
}
function applyColor(i, rgb) {
  if (rgb === BLACK) { cells[i] = 1; inks[i] = -1; }
  else if (rgb === WHITE) { cells[i] = 0; inks[i] = -1; }
  else inks[i] = rgb;
}
async function paintCells(list, rgb) {
  const unique = [...new Set(list)];
  // The big squares, lines and border must stay dark, but they may take any dark colour.
  const free = unique.filter((i) => !reserved(i) || (cells[i] === 1 && rgb !== WHITE));
  if (!free.length) {
    note(rgb === WHITE
      ? "Can't erase this part: the big squares, lines and border are needed for scanning."
      : "Can't change this part: it has to stay dark for scanning.");
    return;
  }
  if (rgb !== WHITE && !K.isDarkEnough(rgb)) {
    note("That colour is too light to scan. Pick a darker one.");
    return;
  }
  const ids = free.filter((i) => colorOf(i) !== rgb);
  if (!ids.length) return;
  const erasing = tool === "eraser";
  if (await edit(() => ids.forEach((i) => applyColor(i, rgb)))) {
    editCount++;
    setDirty(true);
    status("OK. The code still scans.");
    return;
  }
  let kept = 0;
  if (ids.length > 1) for (const i of ids) if (await edit(() => applyColor(i, rgb))) kept++;
  if (kept) {
    editCount++;
    setDirty(true);
    note("Some squares were refused: " + (ids.length - kept) + " of " + ids.length + " would have broken scanning.");
  } else {
    note(erasing
      ? "Can't erase here: the code would no longer scan."
      : "Can't draw here in this colour: the code would no longer scan. Try another colour or square.");
  }
}

/* ---------- canvases (areas that can be cleared) ---------- */
function searchInWorker() {
  return new Promise((resolve, reject) => {
    let worker;
    let timer;
    const finish = (error, result) => {
      clearTimeout(timer);
      worker?.terminate();
      error ? reject(error) : resolve(result);
    };
    try {
      worker = new Worker("search-worker.js?v=20261210-2");
      timer = setTimeout(() => finish(new Error("Search timeout")), 60000);
      worker.onerror = () => finish(new Error("Search worker failed"));
      worker.onmessage = ({ data }) => {
        if (data.progress !== undefined) status("Looking for areas to clear… " + data.progress + " checks");
        else if (data.error) finish(new Error(data.error));
        else finish(null, data.result);
      };
      worker.postMessage({ size, reserved: code.modules.reservedBit, cells, inks, payload, cleared });
    } catch (error) { finish(error); }
  });
}
async function findRegions() {
  if (!code || searching) return;
  searching = true;
  regions = [];
  selectedRegion = null;
  const stamp = editCount;
  redraw();
  status("Looking for areas to clear…");
  const mine = payload;
  try {
    const result = await searchInWorker();
    if (mine !== payload) return;
    regions = result.regions;
    searchedAt = stamp;
    if (regions.length) {
      status("Click an area number.");
    } else {
      note(cleared.length ? "No more areas can be cleared. Use the pencil to draw." : "No large areas can be cleared here. You can still draw square by square.");
      setTool("pencil");
    }
  } catch (_) {
    status("The search failed. You can still draw.");
  } finally {
    searching = false;
    draw();
    if (mine !== payload && code && tool === "area") findRegions();
  }
}
async function chooseRegion(index) {
  const region = regions[index];
  if (!region || busy) return;
  status("Clearing the area and checking the code still scans…");
  const size0 = size;
  const before = snap();
  const ok = await edit(() => {
    for (let y = region.y; y < region.y + region.h; y++) for (let x = region.x; x < region.x + region.w; x++) {
      cells[y * size0 + x] = 0;
      inks[y * size0 + x] = -1;
    }
  });
  if (!ok) {
    note("Can't clear this area: the code would no longer scan. Pick another area.");
    return;
  }
  remember(before);
  cleared.push({ x: region.x, y: region.y, w: region.w, h: region.h });
  selectedRegion = region;
  regions = [];
  editCount++;
  setDirty(true);
  zoomAll();
  findRegions();            // look for more areas to clear, next to the one just cleared
}

/* ---------- pointer input ---------- */
function moduleAt(event) {
  const box = canvas.getBoundingClientRect();
  const x = Math.floor((event.clientX - box.left) / cell) - 4;
  const y = Math.floor((event.clientY - box.top) / cell) - 4;
  return x < 0 || y < 0 || x >= size || y >= size ? -1 : y * size + x;
}
function moduleXY(event) {   // like moduleAt, but clamped to the code so a drag may leave it
  const box = canvas.getBoundingClientRect();
  const clamp = (v) => Math.max(0, Math.min(size - 1, v));
  return { x: clamp(Math.floor((event.clientX - box.left) / cell) - 4), y: clamp(Math.floor((event.clientY - box.top) / cell) - 4) };
}
async function applyFill() {
  working++;
  try { await applyFillNow(); } finally { working--; }
}
async function applyFillNow() {
  const m = marquee;
  marquee = null;
  redraw();
  if (!m || !code) return;
  if (color === BLACK) { note("Pick a colour other than black first."); return; }
  const list = [];
  for (let y = Math.min(m.y0, m.y1); y <= Math.max(m.y0, m.y1); y++)
    for (let x = Math.min(m.x0, m.x1); x <= Math.max(m.x0, m.x1); x++)
      if (colorOf(y * size + x) === BLACK) list.push(y * size + x);
  if (!list.length) { note("There are no black squares in that box."); return; }
  while (busy) await new Promise((r) => setTimeout(r, 25));
  const before = snap();
  await paintCells(list, color);
  remember(before);
}
function regionsAt(index) {
  const x = index % size, y = Math.floor(index / size);
  const list = [];
  regions.forEach((r, k) => { if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) list.push(k); });
  return list;
}
// The number tag of each area is its own button, so overlapping areas can
// always be told apart: tag 1 top-left, 2 top-right, 3 bottom-left.
function tagSize() { return Math.max(22, Math.round(cell * 1.6)); }
function tagRect(k) {
  const r = regions[k], t = tagSize();
  const x = (r.x + 4) * cell, y = (r.y + 4) * cell, w = r.w * cell, h = r.h * cell;
  return [k === 1 ? x + w - t : x, k === 2 ? y + h - t : y, t];
}
function tagAt(event) {
  const box = canvas.getBoundingClientRect();
  const px = event.clientX - box.left, py = event.clientY - box.top;
  for (let k = regions.length - 1; k >= 0; k--) {
    const [x, y, t] = tagRect(k);
    if (px >= x && px < x + t && py >= y && py < y + t) return k;
  }
  return -1;
}
function hotRegion() {
  return regions[hoverTag] ? hoverTag : -1;
}
/* ---------- undo / redo ---------- */
const past = [], future = [];
const snap = () => ({ cells: Uint8Array.from(cells), inks: Int32Array.from(inks), cleared: cleared.map((r) => ({ ...r })) });
const same = (a, b) => a.cells.every((v, i) => v === b.cells[i]) && a.inks.every((v, i) => v === b.inks[i]);
function syncHistoryButtons() {
  for (const b of document.querySelectorAll('[data-action="undo"]')) b.disabled = !past.length;
  for (const b of document.querySelectorAll('[data-action="redo"]')) b.disabled = !future.length;
}
function remember(before) {
  if (!before || same(before, { cells, inks })) return;
  past.push(before);
  if (past.length > 100) past.shift();
  future.length = 0;
  syncHistoryButtons();
}
function restore(state) {
  cells = Uint8Array.from(state.cells);
  inks = Int32Array.from(state.inks);
  cleared = state.cleared.map((r) => ({ ...r }));
  selectedRegion = null; regions = [];
  editCount++; searchedAt = -1;
  setDirty(true);
  draw(); drawMini(); syncHistoryButtons();
  if (tool === "area") findRegions();
}
function undo() {
  if (busy || working || stroke.active || !past.length) return;
  future.push(snap());
  restore(past.pop());
  status("Undo.");
}
function redo() {
  if (busy || working || stroke.active || !future.length) return;
  past.push(snap());
  restore(future.pop());
  status("Redo.");
}
const stroke = { active: false, last: -1, pending: [], draining: false, rgb: BLACK };
async function drain() {
  if (stroke.draining) return;
  stroke.draining = true;
  working++;
  try {
    while (stroke.pending.length) {
      if (busy) { await new Promise((resolve) => setTimeout(resolve, 25)); continue; }
      await paintCells(stroke.pending.splice(0), stroke.rgb);
    }
  } finally { stroke.draining = false; working--; }
}
function strokeTo(index) {
  if (index < 0 || index === stroke.last) return;
  stroke.last = index;
  stroke.pending.push(index);
  drain();
}
const touches = new Map();     // fingers currently down: two fingers always move the view
let pan = null;
canvas.addEventListener("pointerdown", (event) => {
  if (!code || event.button !== 0) return;
  if (event.pointerType === "touch") {
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touches.size >= 2) {
      event.preventDefault();
      stampDown = false;
      if (stroke.active && stroke.before) {   // the first finger was only the start of a pan
        stroke.active = false; stroke.pending.length = 0;
        const before = stroke.before, forCode = code;
        (async () => {
          while (stroke.draining || busy) await wait();
          if (code !== forCode) return;
          cells = Uint8Array.from(before.cells); inks = Int32Array.from(before.inks);
          draw(); drawMini();
        })();
      }
      return;
    }
  }
  if (tool === "hand" || kb.hand) {
    event.preventDefault();
    canvas.setPointerCapture?.(event.pointerId);
    pan = { x: event.clientX, y: event.clientY, l: view.scrollLeft, t: view.scrollTop };
    canvas.style.cursor = "grabbing";
    return;
  }
  const index = moduleAt(event);
  if (index < 0) return;
  event.preventDefault();
  document.activeElement?.blur?.();
  if (tool === "area") {
    const t = tagAt(event);
    if (t >= 0) chooseRegion(t);
    else note("Click an area number.");
    return;
  }
  if (tool === "stamp") {
    canvas.setPointerCapture?.(event.pointerId);
    stampDown = true;
    hover = index;
    redraw();
    return;
  }
  if (tool === "fill") {
    canvas.setPointerCapture?.(event.pointerId);
    const p = moduleXY(event);
    marquee = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, kb: false };
    redraw();
    return;
  }
  canvas.setPointerCapture?.(event.pointerId);
  stroke.active = true;
  stroke.last = -1;
  stroke.before = snap();
  stroke.rgb = tool === "eraser" ? WHITE : color;
  strokeTo(index);
});
canvas.addEventListener("pointermove", (event) => {
  if (!code) return;
  if (event.pointerType === "touch" && touches.has(event.pointerId)) {
    const before = touches.get(event.pointerId);
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touches.size >= 2) {      // two fingers: move the view by the average movement
      view.scrollLeft -= (event.clientX - before.x) / 2;
      view.scrollTop -= (event.clientY - before.y) / 2;
      return;
    }
  }
  if (pan) {
    view.scrollLeft = pan.l - (event.clientX - pan.x);
    view.scrollTop = pan.t - (event.clientY - pan.y);
    return;
  }
  if (marquee && !marquee.kb) { const p = moduleXY(event); marquee.x1 = p.x; marquee.y1 = p.y; redraw(); }
  const index = moduleAt(event);
  const tg = tool === "area" ? tagAt(event) : -1;
  if (tg !== hoverTag) { hoverTag = tg; canvas.style.cursor = tool === "area" ? (tg >= 0 ? "pointer" : "default") : canvas.style.cursor; redraw(); }
  if (index !== hover) {
    hover = index;
    $("coords").textContent = index < 0 ? "—" : "X: " + (index % size + 1) + "  Y: " + (Math.floor(index / size) + 1);
    redraw();
  }
  if (stroke.active) strokeTo(index);
});
canvas.addEventListener("pointerleave", () => { hover = -1; hoverTag = -1; $("coords").textContent = "—"; redraw(); });
async function finishStroke() {
  if (!stroke.active) return;
  stroke.active = false;
  const before = stroke.before;
  while (stroke.draining || stroke.pending.length || busy) await new Promise((r) => setTimeout(r, 25));
  remember(before);
}
for (const name of ["pointerup", "pointercancel"]) canvas.addEventListener(name, (event) => {
  touches.delete(event.pointerId);
  if (pan) { pan = null; canvas.style.cursor = "grab"; return; }
  if (stampDown) {
    stampDown = false;
    const at = hover;
    if (event.pointerType === "touch") { hover = -1; redraw(); }
    if (event.type === "pointerup" && at >= 0) placeStamp(at % size, Math.floor(at / size));
    return;
  }
  if (marquee && !marquee.kb) { event.type === "pointerup" ? applyFill() : (marquee = null, redraw()); return; }
  finishStroke();
});
view.addEventListener("wheel", (event) => {
  if (!event.ctrlKey || !code) return;
  event.preventDefault();
  event.deltaY < 0 ? zoomIn() : zoomOut();
}, { passive: false });
/* ---------- saving, dialogs, new work ---------- */
async function saveFile(ext) {
  if (!code) { note("Nothing to save yet. Enter a link first."); return false; }
  try {
    const scale = Math.ceil(800 / (size + 8));   // whole pixels per module
    const side = (size + 8) * scale;
    let blob;
    if (ext === "svg") {
      const rects = [];
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const c = colorOf(y * size + x);
        if (c !== WHITE) rects.push('<rect x="' + x + '" y="' + y + '" width="1" height="1" fill="' + hex(c) + '"/>');
      }
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" viewBox="-4 -4 ' + (size + 8) + " " + (size + 8) +
        '" width="' + side + '" height="' + side + '"><rect x="-4" y="-4" width="' + (size + 8) + '" height="' + (size + 8) + '" fill="#FFFFFF"/>' + rects.join("") + "</svg>";
      blob = new Blob([svg], { type: "image/svg+xml" });
    } else {
      const out = document.createElement("canvas");
      out.width = out.height = side;
      const g = out.getContext("2d");
      g.fillStyle = "#fff";
      g.fillRect(0, 0, side, side);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const c = colorOf(y * size + x);
        if (c !== WHITE) { g.fillStyle = hex(c); g.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale); }
      }
      blob = await new Promise((resolve) => out.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("PNG unavailable");
    }
    const fileName = "QRt." + ext;
    // Phones: the share sheet offers "Save Image" / "Save to Files". Desktop: plain download.
    const touchDevice = matchMedia("(pointer: coarse)").matches;
    if (touchDevice && navigator.canShare && navigator.share) {
      const file = new File([blob], fileName, { type: blob.type });
      if (navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: "QRt" }); }
        catch (error) { if (error && error.name === "AbortError") { status("Save cancelled."); return false; } throw error; }
        setDirty(false);
        status("Saved as " + ext.toUpperCase() + " file.");
        return true;
      }
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    setDirty(false);
    status("Saved as " + ext.toUpperCase() + " file.");
    return true;
  } catch (_) {
    note("Could not save the file.");
    return false;
  }
}
function openDialog(id, defaultAnswer) {
  const dialog = $(id);
  return new Promise((resolve) => {
    const opener = document.activeElement;
    const close = (answer) => {
      dialog.hidden = true;
      dialog.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey, true);
      opener?.focus?.();
      resolve(answer);
    };
    const onClick = (event) => {
      const answer = event.target.closest("[data-answer]")?.dataset.answer;
      if (answer) close(answer);
    };
    const onKey = (event) => {
      if (event.key === "Escape") { event.preventDefault(); close(defaultAnswer); }
    };
    dialog.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey, true);
    dialog.hidden = false;
    dialog.querySelector("[data-answer]").focus();
  });
}
// true = fine to continue (saved, discarded, or nothing to lose)
async function leaveWork() {
  if (!dirty) return true;
  const answer = await openDialog("save-dialog", "cancel");
  if (answer === "cancel") return false;
  if (answer === "save") return saveFile("png");
  return true;
}
async function newFile() {
  if (busy || working) { status("Still checking the last change. Try again in a moment."); return; }
  if (!(await leaveWork())) return;
  code = null; cells = null; inks = null; payload = "";
  regions = []; selectedRegion = null; hover = -1;
  past.length = 0; future.length = 0; cleared = []; syncHistoryButtons();
  canvas.hidden = true;
  $("sheet").hidden = false;
  blankMini();
  linkInput.value = "";
  setDirty(false);
  $("coords").textContent = "—";
  $("zoomtxt").textContent = "—";
  status("New file. Enter a link to begin.");
  linkInput.focus();
}
async function generate(raw) {
  if (busy || working) { status("Still checking the last change. Try again in a moment."); return; }
  const text = raw.trim();
  if (!text) { note("Enter a link or some text to make a code."); return; }
  if (code && text === payload) { status("That is already the current link."); return; }
  if (code && !(await leaveWork())) { linkInput.value = payload; return; }
  let next;
  try {
    next = QREngine.create(text, { errorCorrectionLevel: "H", maskPattern: 0 });
  } catch (_) {
    note("Can't make a code from that text. Try a shorter link.");
    return;
  }
  code = next;
  payload = text;
  size = code.modules.size;
  cells = Uint8Array.from(code.modules.data);
  inks = new Int32Array(cells.length).fill(-1);
  regions = []; selectedRegion = null; hover = -1;
  editCount = 0; searchedAt = -1;
  past.length = 0; future.length = 0; cleared = []; syncHistoryButtons();
  $("sheet").hidden = true;
  canvas.hidden = false;
  updateFit();
  cell = fitCell;
  setDirty(false);
  draw();
  view.scrollLeft = view.scrollTop = 0;
  linkInput.blur();
  setTool("area");
}

/* ---------- menus ---------- */
const menuButtons = document.querySelectorAll("[data-menu]");
function closeMenus() {
  for (const button of menuButtons) {
    button.setAttribute("aria-expanded", "false");
    $("menu-" + button.dataset.menu).hidden = true;
  }
}
for (const button of menuButtons) {
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    const menu = $("menu-" + button.dataset.menu);
    const open = menu.hidden;
    closeMenus();
    if (open) {
      menu.hidden = false;
      menu.style.insetInlineStart = button.offsetLeft + "px";
      button.setAttribute("aria-expanded", "true");
    }
  });
}
document.addEventListener("click", closeMenus);
/* ---------- keyboard: everything works without a mouse ---------- */
const dialogOpen = () => Boolean(document.querySelector(".backdrop:not([hidden])"));
const typing = (t) => ["INPUT", "SELECT", "TEXTAREA"].includes(t.tagName);
function openMenu(name) {
  closeMenus();
  const button = document.querySelector('[data-menu="' + name + '"]');
  const menu = $("menu-" + name);
  menu.hidden = false;
  menu.style.insetInlineStart = button.offsetLeft + "px";
  button.setAttribute("aria-expanded", "true");
  menu.querySelector("button:not(:disabled)")?.focus();
}
function openMenuName() {
  return [...menuButtons].find((b) => b.getAttribute("aria-expanded") === "true")?.dataset.menu;
}
function ensureVisible() {
  if (hover < 0) return;
  const x = (hover % size + 4) * cell + canvas.offsetLeft, y = (Math.floor(hover / size) + 4) * cell + canvas.offsetTop;
  const m = cell * 2;
  if (x < view.scrollLeft + m) view.scrollLeft = x - m;
  if (x + cell > view.scrollLeft + view.clientWidth - m) view.scrollLeft = x + cell - view.clientWidth + m;
  if (y < view.scrollTop + m) view.scrollTop = y - m;
  if (y + cell > view.scrollTop + view.clientHeight - m) view.scrollTop = y + cell - view.clientHeight + m;
}
function moveCursor(dx, dy) {
  if (tool === "hand" || kb.hand) {            // the hand just moves the view
    view.scrollBy({ left: dx * cell * 3, top: dy * cell * 3 });
    return;
  }
  const base = hover >= 0 ? hover : (size >> 1) * size + (size >> 1);
  const x = Math.max(0, Math.min(size - 1, base % size + dx));
  const y = Math.max(0, Math.min(size - 1, Math.floor(base / size) + dy));
  hover = y * size + x;
  hoverTag = -1;
  $("coords").textContent = "X: " + (x + 1) + "  Y: " + (y + 1);
  ensureVisible();
  redraw();
  if (marquee && marquee.kb) { marquee.x1 = x; marquee.y1 = y; }
  if (kb.draw) strokeTo(hover);
}
function enterDown() {
  if (hover < 0) hover = (size >> 1) * size + (size >> 1);
  if (tool === "stamp") {
    placeStamp(hover % size, Math.floor(hover / size));
  } else if (tool === "fill") {
    const x = hover % size, y = Math.floor(hover / size);
    if (!marquee) { marquee = { x0: x, y0: y, x1: x, y1: y, kb: true }; status("Corner set. Move with the arrow keys, Enter to fill, Esc to cancel."); redraw(); }
    else applyFill();
  } else if (tool === "area") {
    note("Press 1, 2 or 3 to clear that area.");
  } else if (tool !== "hand" && !kb.draw) {
    kb.draw = true;
    stroke.active = true; stroke.last = -1; stroke.before = snap();
    stroke.rgb = tool === "eraser" ? WHITE : color;
    strokeTo(hover);
  }
}
function cycleColour(step) {
  if (tool === "stamp") { cycleStamp(step); return; }
  const list = K.PALETTE.filter((c) => K.isDarkEnough(c.hex));
  const at = Math.max(0, list.findIndex((c) => c.hex === color));
  const next = list[(at + step + list.length) % list.length];
  setColor(next.hex);
  status("Colour " + next.name + ".");
}
const KEY_TOOLS = { p: "pencil", b: "pencil", e: "eraser", f: "fill", s: "stamp", a: "area", h: "hand" };
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && marquee) { marquee = null; redraw(); status("Fill cancelled."); return; }
  if (event.key === "Escape") {
    const name = openMenuName();
    closeMenus();
    if (name) document.querySelector('[data-menu="' + name + '"]').focus();
    else if (typing(event.target)) event.target.blur();
    return;
  }
  if (dialogOpen()) return;
  const menu = openMenuName();
  if (menu) {                                   // arrow keys inside an open menu
    const items = [...$("menu-" + menu).querySelectorAll("button:not(:disabled)")];
    const at = items.indexOf(document.activeElement);
    const names = [...menuButtons].map((b) => b.dataset.menu);
    if (event.key === "ArrowDown") { items[(at + 1) % items.length]?.focus(); event.preventDefault(); return; }
    if (event.key === "ArrowUp") { items[(at - 1 + items.length) % items.length]?.focus(); event.preventDefault(); return; }
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      const d = event.key === "ArrowRight" ? 1 : -1;
      openMenu(names[(names.indexOf(menu) + d + names.length) % names.length]);
      event.preventDefault();
      return;
    }
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey) {      // Alt+F / E / V / H open the menus
    const name = { KeyF: "file", KeyE: "edit", KeyV: "view", KeyH: "help" }[event.code];
    if (name) { event.preventDefault(); openMenu(name); return; }
  }
  if (event.key === "F10") { event.preventDefault(); openMenu("file"); return; }
  if (event.key === "F12") { event.preventDefault(); saveFile("svg"); return; }
  if (event.key === "F1") { event.preventDefault(); actions.help(); return; }
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    const k = event.key.toLowerCase();
    if (k === "l") { event.preventDefault(); linkInput.focus(); linkInput.select(); return; }
    if (typing(event.target)) return;
    if (k === "z" && !event.shiftKey) { event.preventDefault(); undo(); }
    else if (k === "y" || (k === "z" && event.shiftKey)) { event.preventDefault(); redo(); }
    else if (k === "s") { event.preventDefault(); saveFile(event.shiftKey ? "svg" : "png"); }
    else if (k === "+" || k === "=" || k === "pageup") { event.preventDefault(); zoomIn(); ensureVisible(); }
    else if (k === "-" || k === "_" || k === "pagedown") { event.preventDefault(); zoomOut(); ensureVisible(); }
    else if (k === "0") { event.preventDefault(); zoomAll(); }
    return;
  }
  if (typing(event.target) || event.altKey || event.metaKey) return;
  const inMenubar = event.target.closest?.(".menubar");
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key === "?") { actions.help(); return; }
  if (key === "n") { event.preventDefault(); newFile(); return; }
  if (key === "l") { event.preventDefault(); linkInput.focus(); linkInput.select(); return; }
  if (!code) return;
  if (key.startsWith("Arrow") && !inMenubar) {
    const step = event.shiftKey ? 5 : 1;
    moveCursor(key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0, key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0);
    event.preventDefault();
  } else if (key === "Enter" && event.target === document.body) {
    event.preventDefault();
    if (!event.repeat) enterDown();
  } else if (key === " " && !inMenubar && event.target === document.body) {
    event.preventDefault();             // hold Space: the hand, like in most drawing programs
    if (!kb.hand) { kb.hand = true; canvas.style.cursor = "grab"; }
  } else if (KEY_TOOLS[key]) {
    setTool(KEY_TOOLS[key]);
  } else if (key === "+" || key === "=") { zoomIn(); ensureVisible(); }
  else if (key === "-" || key === "_") { zoomOut(); ensureVisible(); }
  else if (key === "0") { zoomAll(); }
  else if (key === "[") { cycleColour(-1); }
  else if (key === "]") { cycleColour(1); }
  else if (tool === "area" && ["1", "2", "3"].includes(key)) {
    if (regions[Number(key) - 1]) chooseRegion(Number(key) - 1);
    else note("There is no area " + key + ".");
  }
});
function releaseKeys() {
  if (kb.draw) { kb.draw = false; finishStroke(); }
  if (kb.hand) { kb.hand = false; canvas.style.cursor = toolCursor(tool); }
}
document.addEventListener("keyup", (event) => {
  if (event.key === "Enter" && kb.draw) { event.preventDefault(); releaseKeys(); }
  if (event.key === " " && kb.hand) { event.preventDefault(); releaseKeys(); }
});
window.addEventListener("blur", releaseKeys);
document.addEventListener("click", (event) => { event.target.closest?.(".toolbox button")?.blur(); });

const actions = {
  "undo": undo,
  "redo": redo,
  "new": newFile,
  "save-png": () => saveFile("png"),
  "save-svg": () => saveFile("svg"),
  "zoom-in": zoomIn,
  "zoom-out": zoomOut,
  "zoom-all": zoomAll,
  "help": () => openDialog("help-dialog", "ok")
};
document.addEventListener("click", (event) => {
  const name = event.target.closest("[data-action]")?.dataset.action;
  if (name && actions[name]) actions[name]();
});

/* ---------- link field ---------- */
$("prompt").addEventListener("submit", (event) => {
  event.preventDefault();
  generate(linkInput.value);
});
window.addEventListener("beforeunload", (event) => {
  if (dirty) { event.preventDefault(); event.returnValue = ""; }
});
function onViewResize() {
  if (!code) return;
  const wasFit = cell === fitCell;
  updateFit();
  if (wasFit || cell < fitCell) cell = fitCell;
  draw();
}
// The drawing area changes size with the window and with the layout around it
if (window.ResizeObserver) new ResizeObserver(onViewResize).observe(view);
else window.addEventListener("resize", onViewResize);

setTitle();
blankMini();
syncHistoryButtons();
linkInput.focus();

// iOS Safari ignores touch-action for pinch; stop the page zooming while drawing on the canvas.
for (const type of ["gesturestart", "gesturechange"]) canvas.addEventListener(type, (event) => event.preventDefault());
