# QRt — ברקוד שאפשר לצייר עליו

A small Paint-style editor for QR codes that still scan.

1. Paste a link and press Create.
2. Pick one of the loudly marked areas (large-area eraser tool); it is cleared and zoomed in with a drawing grid.
3. Draw with the pencil, eraser and fill bucket (drag a box to recolour the black squares inside) and stamps (star, heart, crown, music note, all Hebrew and English letters) (only colours dark enough to scan are offered). Zoom out to draw anywhere on the code.
4. A live preview shows how the finished code will look. Save as PNG or SVG from the File menu.

Every change is checked with the built-in decoder and refused if the code would stop scanning. Protected QR modules cannot change. Test saved files with the phone that will scan them.

Static site: `python -m http.server 8765`, or GitHub Pages. Checks: `node test-regions.cjs`, `node test-draw.cjs`.
