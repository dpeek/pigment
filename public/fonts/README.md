# Pigment fonts

## Pigment Sans, Serif and Mono

Pigment preloads its default upright Sans face. Serif and Mono are available on demand. Once a face has loaded, it supplies every weight in its range.

| Family | Weight range | WOFF2 size |
| --- | --- | ---: |
| Pigment Sans | 100–900 | 96,224 bytes |
| Pigment Serif | 100–900 | 110,320 bytes |
| Pigment Mono | 100–700 | 99,616 bytes |

The build selects the available Basic Latin, Latin-1 and Latin Extended-A characters, their 13 combining marks for decomposed accents, general punctuation, € and ™, and the editor’s → ⇧ ⌘ ⌥ ⌫ glyphs. The generated `pigment-fonts.css` declares each face’s actual character map. Characters outside it use the next face in the application’s fallback stack.

The three unmodified upright source WOFF2 files are vendored in `tools/fonts/source/` from the `files/` directory of the [Katagami 1.9.1 npm package](https://registry.npmjs.org/@katagami/fonts/-/fonts-1.9.1.tgz). Pigment subsets each source, keeps applicable OpenType layout features and variable weights, and renames the derived font and its named instances. The upstream copyright notices and SIL Open Font License 1.1 accompany all faces. [License](Katagami-OFL.txt) · [Upstream release](https://github.com/Kevin-Liu-01/Katagami/releases/tag/v1.9.1)

The derived fonts and stylesheet are checked in. To rebuild them, run this command from the repository root with [uv](https://docs.astral.sh/uv/) and Python 3.10 or newer installed.

```sh
uv run tools/fonts/build.py
```

The script pins the SHA-256 of every source file and the versions of fontTools and Brotli. Once those build dependencies have been cached, `uv run --offline tools/fonts/build.py` rebuilds without network access. Add `--check` after the script name to verify all outputs byte for byte and print their SHA-256 checksums.

## Inter comparison specimen

`Inter-variable.ttf` is used by `/test/slug.html` to demonstrate font outlines passing through Pigment's generic path backend. It is not registered as the editor's UI font.

- Source: https://github.com/google/fonts/blob/main/ofl/inter/Inter%5Bopsz%2Cwght%5D.ttf
- Download: https://raw.githubusercontent.com/google/fonts/main/ofl/inter/Inter%5Bopsz,wght%5D.ttf
- Copyright: The Inter Project Authors, https://github.com/rsms/inter
- License: SIL Open Font License 1.1, reproduced in `Inter-OFL.txt`.
- SHA-256: `29160a80ff49ddcab2c97711247e08b1fab27a484a329ce8b813d820dc559031`

The specimen uses `text-shaper` to obtain glyph IDs, positions and outlines. Quadratic outlines are elevated exactly to cubic commands so they can use the same Pigment path representation as editable artwork.
