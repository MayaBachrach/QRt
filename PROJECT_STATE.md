# PROJECT_STATE — QRt

## Current version
Single-screen "old Windows Paint" editor for QR codes (2026-12-10). Replaces the pink/black keyboard console.

## Flow
- The window is always visible. Before a link exists the canvas says "new file".
- Enter a link, then Create. The code is generated (error correction H, mask 0) and the worker searches for areas that can be cleared.
- The 4th tool, "erase large areas", marks up to 3 areas at once on the barcode, loudly (striped fill, thick frame, big number badges, a "delete area N" label under the pointer). The worker offers the least-overlapping three. Clicking one clears it (verified), zooms in, shows a white grid and switches to the pencil. After link creation this tool is active automatically; selecting it again re-searches if the code changed.
- Before a link exists the window shows a blank white sheet on the grey workspace, like a new Paint file; there is no notice box.
- Zoom +/- and View > Whole barcode let the user draw anywhere. Ctrl+wheel zooms.
- Tools: pencil, eraser (back to white), fill bucket (drag a box: black squares inside take the chosen colour), large-area eraser, stamps (stamps.js: shapes and Hebrew/English letters; the palette swaps to the stamp picker). Pencil/eraser/bucket. The palette offers only colours dark enough to stay readable on white (luma <= 115 of the 28 Paint colours; measured with the decoder). Light colours are refused with a note.
- Every stroke is verified by decoding; batches fall back to module-by-module. Rejected edits are rolled back and a balloon/status note explains why (protected module, or code would stop scanning).
- A live preview square shows the finished barcode while drawing.
- Save as PNG/SVG (File menu). Changing the link or File > New while there are unsaved changes asks: save / don't save / cancel. The title shows * when unsaved; the browser also warns on closing.

## Files
- index.html, app.js: UI and logic. search-worker.js: area search (paint-aware). regions.js, qr-engine.js: unchanged search algorithm and bundled generator/decoder.
- qart-kit.js: palette, rasteriser (white background), plus paused shape/dirt/AI helpers.

## Known limits
- No keyboard drawing in this version. Touch can draw and zoom, but there is no pan gesture; choosing an area centres it.
- Coloured codes may scan worse on some phones than the decoder suggests. Test saved files with the intended device.
- test.cjs/test-browser.cjs target older versions and need updating; they need npm install.

## Run checks
node --check app.js; node --check search-worker.js; node --check qart-kit.js
node test-regions.cjs
node test-draw.cjs
