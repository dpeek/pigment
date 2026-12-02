# Inter comparison specimen

`Inter-variable.ttf` is used by `/test/slug.html` to demonstrate font outlines passing through Pigment's generic path backend. It is not registered as the editor's UI font.

- Source: https://github.com/google/fonts/blob/main/ofl/inter/Inter%5Bopsz%2Cwght%5D.ttf
- Download: https://raw.githubusercontent.com/google/fonts/main/ofl/inter/Inter%5Bopsz,wght%5D.ttf
- Copyright: The Inter Project Authors, https://github.com/rsms/inter
- License: SIL Open Font License 1.1, reproduced in `Inter-OFL.txt`.
- SHA-256: `29160a80ff49ddcab2c97711247e08b1fab27a484a329ce8b813d820dc559031`

The specimen uses `text-shaper` to obtain glyph IDs, positions and outlines. Quadratic outlines are elevated exactly to cubic commands so they can use the same Pigment path representation as editable artwork.
