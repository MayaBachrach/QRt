# AGENTS.md — QRt project instructions

Read PROJECT_STATE.md before making changes. The source of truth is this GitHub repository.

Purpose: let people make creative QR codes that still scan. One screen styled like an old Windows 9x Paint window: link bar on top, the barcode in the middle, three tools (pencil, eraser, color picker) plus a classic palette, a small live preview of the finished barcode, and a list of areas that can be cleared and zoomed into.

Hard rule: every accepted change (pixel, colour, clearing an area) must still decode to the same data; otherwise it is rejected with a visible note. Protected QR modules can never change. Keep PNG/SVG saving and the unsaved-work prompt when the link changes.

Look: deliberately vintage and limited (Windows 9x bevels, navy title bar, pixel icons, teal desktop). Do not make it look like a generic AI-generated site: no rounded cards, soft shadows or modern gradients beyond the title bar.

Paused on purpose (kept in qart-kit.js, not in the UI): built-in shapes ("stamps"), random dirt, AI-suggested shapes. Only bring them back when asked. If AI returns, services may only return coordinates and no API key may be placed in the page.

After changes run: node --check on each .js file, node test-regions.cjs, node test-draw.cjs, and check the page in a browser (desktop and a 390px viewport). Report what was and was not verified.
