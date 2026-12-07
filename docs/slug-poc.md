# Slug vector rendering POC

Pigment renders icons with TypeScript preprocessing and a WGSL coverage shader
directly in the final target by default, without Canvas2D path rasterization or
WASM. Canvas2D and cached Slug masks remain available for comparison. The
measurements below describe their tradeoffs, not a universal performance advantage
over Canvas2D.

## Try it

Run `bun install` and `bun run dev`, then open:

- `/#icons` — the live catalogue and path editor using direct Slug rendering.
- `/?paths=canvas#icons` — comparison override using Canvas2D masks.
- `/?paths=slug#icons` — comparison override using cached Slug masks.
- `/?paths=slug-direct#icons` — explicitly selects the default direct renderer.
- `/test/slug.html` — Canvas2D/cached Slug/direct Slug comparisons, shaped glyphs,
  edge magnification, zoom, rotation, opacity, correctness checks and CPU/GPU benchmarks.
- `/test/slug.html?dpr=1` or `?dpr=2` — fixed backing scales.
- `/test/gpu.html` — the existing GPU suite plus Slug rendering checks at both
  backing scales.

The default path backend is `slug-direct`. Ordinary editor/UI text still uses
browser layout and rasterization in all modes. There is no silent Canvas2D
fallback for Slug paths: preparation/rendering failures are surfaced.

## Pipeline

1. `src/core/slug-path.ts` converts Pigment's line/cubic path commands into
   quadratic curves. Cubic subdivision has an explicit positional error bound.
   Fills support nonzero and even-odd rules, including implicit closure.
2. Strokes become compact right/left boundaries around an adaptively flattened
   centreline. Butt, square and round caps and miter, bevel and round joins are
   supported. Inner overlaps are trimmed only when the removed region lies inside
   both adjacent finite segment rectangles. Unsafe folds retain a centre detour,
   and each closed contour retains one seam to prevent false holes in wide or
   self-crossing strokes. The result uses nonzero coverage.
3. `src/slug-renderer.ts` normalizes coordinates, builds horizontal/vertical curve
   bands, uploads storage buffers and caches prepared geometry. Resolution chooses
   an approximation tolerance of at most 0.125 backing pixels; sufficiently fine
   geometry can be reused when zooming out.
4. `src/shaders/slug-coverage.wgsl` evaluates curve intersections and antialiased
   coverage on the GPU. The cached adapter (`slug.wgsl`) renders white coverage
   textures; the direct adapter (`slug-direct.wgsl`) evaluates all of a graphic's
   components in one fragment invocation. Both clip to the local viewport and
   combine overlapping paths and fill/stroke before tinting.
5. The cached backend transforms and tints the texture in the existing raster
   compositor. The direct backend transforms a geometry quad and applies tint and
   opacity in the final render pass, preserving the same layer order and scissor.

The `slug` backend is GPU vector **mask generation**, followed by texture compositing.
It retains resolution-dependent masks, texture sampling and per-mask render passes.
Transformed document icons retain the existing 2048px mask-side cap, so a
single large icon fits the cache instead of reallocating a huge texture on every
frame. At extreme zoom this magnifies the bounded mask; it is not yet a fully
resolution-independent final-target renderer. Untransformed UI masks remain
bounded by the GPU's maximum texture dimension.

The `slug-direct` backend retains geometry but allocates no path coverage textures.
Its tolerance uses the largest singular value of the full source-to-backing-pixel
transform, including shear, reflection and nonuniform scale. It dilates geometry
bounds by the inverse-projected half-pixel footprint and calculates coverage in the
final pixel grid, so it has no mask-resolution cap. Each graphic still requires
one draw and bind-group change, and evaluates vector coverage on every frame.
This can trade mask memory and zoom rebuilds for greater steady-state GPU work.
Transient geometry survives until the final frame has been submitted and retires
at the next preparation. Retention budgets do not bound a frame's transient memory.

The pure path conversion has no DOM dependencies. GPU resource management uses
WebGPU, so a native port would need a compatible host/device layer. This POC does
not emit OpenGL calls or make the surrounding editor portable by itself.

The shader adapts Eric Lengyel's MIT-licensed
[reference implementation](https://github.com/EricLengyel/Slug/tree/be3c13eb7d63f9e8aa5c583e42d92c374cb91d98).
The pinned revision and license are in [licenses/slug.txt](licenses/slug.txt).

## Font specimen

The comparison page loads bundled Inter font bytes and uses `text-shaper@0.1.28`
to obtain glyph IDs, advances, offsets and outlines. The text
“office · Ä é · Pigment” produces 17 drawable instances of 13 reusable outlines,
shown at 14, 28 and 42px through the same path backend as the shape fixtures.
Quadratic font outlines are elevated exactly into Pigment's cubic path format.
This specimen uses no DOM text measurement or Canvas2D glyph rasterization.

It demonstrates shaping and outline rendering, not a replacement for editor text
layout. Font fallback, bidirectional paragraphs, wrapping, caret/selection,
font loading policy and small-text quality still need their own integration and
tests. The existing editor text path is intentionally unchanged. Font provenance,
checksum and OFL license are in [../public/fonts/README.md](../public/fonts/README.md).

## Verification

Verified in the desktop app's WebGPU browser on 2 December 2026:

- 504 CPU tests passed, including path geometry tests covering approximation,
  winding, degenerates, stroke construction, independent distance-to-centreline
  coverage oracles, compact geometry size and input/resource limits.
- TypeScript checking and the production build passed.
- All 405 existing CPU/GPU numerical cases passed, along with the existing
  gradient, text and icon rendering checks.
- Slug checks passed at DPR 1 and 2: holes, compound opacity, cap extents, rotated
  local clipping, layer clipping, rectangle/icon/text order, tint/translation
  cache reuse, zoom-out geometry reuse, high-zoom mask retention and invalidation
  after path edits.
- The Slug path check replaces `Path2D` with a throwing constructor while producing
  a fresh mask, proving that this path does not fall back to browser rasterization.
- All 12 fixture silhouettes were compared against Canvas2D at 72px and 144px
  sizes. Comparisons allow a two-backing-pixel edge neighbourhood and 8% coverage
  mass difference; they catch substantial missing/extra ink, not subpixel equality.
- Nine additional stroke regressions cover self-crossings, retracing, wide loops,
  collapsed inner offsets in both winding directions, a tight cubic turn,
  reflection and the miter-limit threshold. These use a one-backing-pixel edge
  allowance, at most two unmatched ink pixels, and at most two pixel-equivalents
  of coverage difference outside the reference edge band. The same checks passed
  both the original and compact implementations at DPR 1 and 2.
- Cache checks render 1,000 unique paths with both backends, verify warm frames
  upload only instance data, and verify that replacing or mutating one path
  rebuilds exactly that path. Small configurable budgets exercise inactive LRU
  eviction, whole-frame protection, transient deduplication/retirement, and
  geometry reuse even when the earlier frame used cached masks. GPU pixel probes
  check the resulting output. CPU tests separately cover ownership, font-only
  invalidation and exact texture-size caps.
- The live Slug catalogue and the comparison page rendered without GPU validation
  warnings or errors. The comparison was exercised from 10% to 800% zoom and at
  45° rotation/50% opacity.

Canvas2D and Slug have different edge coverage. These checks are representative,
not proof of equivalence for every path. Stroke flattening is an approximation,
particularly around tight curves and sharp joins.

## Initial CPU measurements

These measurements describe the original component-based stroke expansion,
before the compact stroke follow-up below. One exploratory run in the desktop
app's browser, with a 575 × 480 CSS-pixel
surface at DPR 2 (1150 × 960 backing pixels). Values are milliseconds measured
around `renderer.render()`. Each row starts with a fresh renderer, then samples
20 further frames. GPU queue completion is awaited between samples but excluded
from these timings. Renderer/pipeline creation, font parsing and fixture object
construction are also excluded. These numbers are CPU preparation/submission
costs, **not GPU execution time or achievable frame rate**.

| Instances | Workload | Canvas cold | Slug cold | Canvas subsequent median / p95 | Slug subsequent median / p95 |
| ---: | --- | ---: | ---: | ---: | ---: |
| 100 | Repeated filled path | 0.7 | 0.8 | 0.2 / 0.4 | 0.4 / 0.6 |
| 100 | Unique filled + stroked paths | 3.9 | 81.3 | 0.4 / 0.6 | 0.5 / 1.4 |
| 100 | One shared path edited each frame | 0.5 | 1.6 | 0.6 / 0.7 | 2.1 / 2.7 |
| 1,000 | Repeated filled path | 1.9 | 2.1 | 0.9 / 1.5 | 1.8 / 2.5 |
| 1,000 | Unique filled + stroked paths | 142.0 | 284.1 | 118.5 / 128.3 | 228.8 / 264.6 |
| 1,000 | One shared path edited each frame | 1.3 | 1.0 | 1.5 / 2.4 | 2.0 / 3.6 |

The unique-path and edit workloads include strokes; the repeated-path workload
is fill-only. Instances shrink to fit the surface as count increases, changing
the curve approximation tolerance. Comparing the 100 and 1,000 cold rows is
therefore not a fixed-size scaling experiment. Sub-millisecond results are noisy,
and the backends run sequentially without controlling JIT/driver warmup.

Three useful findings:

1. Cached drawing works. Tint and translation reuse coverage, and repeated
   instances share geometry and masks. The Slug path avoids CPU mask-pixel uploads;
   it uploads curve data on misses and instance data per frame.
2. Cold stroke preparation is expensive. The 100 unique shapes generated 87,410
   quadratic/line segments across 200 prepared fill/stroke paths. Geometry
   preparation accounted for about 77.3ms of the 81.3ms cold CPU sample. Improving
   stroke representation and preprocessing matters before considering WASM.
3. The original 1,000-unique case exposed cache churn in both backends. Its mask
   cache retained at most 128 entries/32MiB; the Slug geometry cache retained at most
   128 entries/16MiB. Each subsequent frame regenerated 872 masks, so those rows
   are not fully cached draws. In the Slug run, all 872 also missed the geometry
   cache. The byte-budget retention follow-up below removes that entry-count limit.

`Renderer.getStats()` exposes per-frame raster preparation, hits/misses, masks and
upload bytes, plus cumulative Slug preparation, curve counts, geometry bytes,
draw calls and mask encoding/submission time. `maskEncodeMs` measures CPU work
only. Add raster and Slug upload counters with attention to their different
per-frame versus cumulative scopes; neither includes driver-internal transfers.

## Compact stroke follow-up

The compact implementation preserves the original centreline and circular-arc
tolerances. It removes redundant internal edges instead of lowering geometric
accuracy. A smooth round joint formerly contributed roughly four rectangle edges
plus three sector edges; the compact outline usually needs two boundary edges and
one arc. The measured reduction is about 2.3×; the initial 4× aspiration would
require a further change to subdivision or curved offset approximation.

Use **Benchmark fixed-size strokes** on `/test/slug.html?dpr=2` to run 100 unique
open, stroked cubic paths at a fixed 72px size, on an 800 × 800 CSS-pixel surface.
The entire working set fits both caches. The benchmark uses three fresh renderers
per backend and checks that subsequent translated frames generate no new masks
or geometry uploads. Fixture construction and pipeline creation are excluded.

Before/after results in the same desktop browser on 2 December 2026:

| Metric | Original expansion | Compact boundaries |
| --- | ---: | ---: |
| Prepared stroke curves | 114,708 | 49,210 |
| Geometry storage-buffer uploads | 5,474,096 bytes | 2,078,004 bytes |
| Cold CPU submission, median of three | 91.8ms | 36.1ms |
| Geometry preparation + packing, median of three | 88.3ms | 32.7ms |
| Cached-frame CPU median, median of trials | 0.4ms | 0.4ms |
| Cached-frame geometry uploads / new masks | 0 / 0 | 0 / 0 |

Original cold CPU trials were 113.2, 91.8 and 90.8ms; compact trials were 41.1,
35.7 and 36.1ms. This is about 57% fewer curves, 62% fewer geometry upload bytes,
and 61% lower median cold CPU cost. Coverage textures still occupy 8,761,600 bytes
in either version. Canvas2D's cold median on the final run was 4.8ms, so Slug's
cold preparation remains substantially slower on this workload. These are CPU
measurements; GPU execution time is still unmeasured, and three trials do not
establish a cross-device performance guarantee.

`bun run bench:slug-strokes` separately measures pure geometry preparation,
using the original closed-cubic corpus at a fixed 72px/DPR-2 tolerance (1/64 source
unit). It excludes GPU packing, caching and rendering. After five warmup batches,
20 measured batches of 100 graphics gave the following results under Node:

| Workload | Original curves | Compact curves | Original median | Compact median |
| --- | ---: | ---: | ---: | ---: |
| Fill only | 900 | 900 | 0.258ms | 0.239ms |
| Stroke only | 86,510 | 37,426 | 5.500ms | 4.691ms |
| Fill + stroke | 87,410 | 38,326 | 5.651ms | 4.790ms |

The Node and browser corpora differ; compare before/after within each table.
The smaller pure-preparation gain also shows why curve counts, packed bytes and
the full renderer's preparation cost are measured separately. The script accepts
an optional path to a prior `slug-path.ts` module for comparison with the same
fixtures. Timings are diagnostic; the CPU regression test enforces a geometry
budget rather than a machine-dependent timing threshold.

## Byte-budget retention follow-up

Both coverage and geometry caches now retain resources by accounted bytes, with
the same default budgets of 32MiB and 16MiB. The fixed 128-entry limit is gone.
`src/core/resource-cache.ts` implements shared LRU ownership, accounting for the
resource payload, UTF-16 key storage and a 256-byte metadata allowance per entry.
The geometry cache also accounts for its canonical source-key index. These are
retention charges, not measurements of browser/driver overhead.

The complete submitted frame is protected before admitting any new resource.
An early cache miss can evict inactive data, but cannot evict an entry needed
later in that frame. Slug geometry is protected even when the coverage mask is
already cached. Repeated instances share one protection lookup per mask, and
finer geometry is found through a source/scale index. Content-based keys still
detect mutable edits and recognize equivalent cloned graphics; stable IDs and
revisions are not required by this change.

Admission first checks whether enough unprotected space can be reclaimed. A
candidate that cannot fit leaves the existing cache untouched. Overflow masks
remain alive for their submitted frame and retire on the next preparation;
overflow geometry buffers are released after mask submission. The retained
budgets do not cap all transient memory for an oversized frame. Such working
sets can still cause repeated preparation, now exposed through transient and
eviction counters.

`RendererOptions.rasterCacheBytes` and `slugGeometryCacheBytes` permit explicit
budgets; zero disables retention. `getStats()` distinguishes retained GPU payload
from accounted bytes, and reports entry counts, pressure evictions and transient
work. Icon resolution keys now use the exact bounded pixel dimensions, avoiding
both redundant masks above the document cap and a floating-point rounding case
that could allocate an extra row or column past a texture limit.

Before/after measurements used the **compact stroke implementation in both
runs**, with the existing 1,000-instance benchmark at 575 × 480 CSS pixels/DPR 2.
As above, these are CPU preparation/submission timings, excluding GPU completion.

| Workload | Before median / p95 | After median / p95 |
| --- | ---: | ---: |
| Canvas2D: 1,000 unique paths | 124.9 / 130.3ms | 2.5 / 2.7ms |
| Slug: 1,000 unique paths | 105.1 / 118.3ms | 3.0 / 3.3ms |
| Canvas2D: 1,000 instances of one path | 1.0 / 1.7ms | 1.2 / 2.0ms |
| Slug: 1,000 instances of one path | 1.0 / 1.3ms | 1.6 / 2.1ms |
| Canvas2D: shared path edited each frame | 1.0 / 1.3ms | 1.2 / 1.4ms |
| Slug: shared path edited each frame | 1.4 / 2.0ms | 1.4 / 2.0ms |

For the unique-path workload, each warm frame now has 1,000 mask hits and zero
mask misses, geometry uploads, evictions or transient masks. Previously it
regenerated 872 masks and, for Slug, 872 geometries per frame. The final retained
working set is:

| Cache | Entries | GPU payload | Accounted retention | Budget |
| --- | ---: | ---: | ---: | ---: |
| Coverage, either backend | 1,000 | 4,356,000 bytes | 5,107,354 bytes | 33,554,432 bytes |
| Slug geometry | 1,000 | 8,662,776 bytes | 9,519,484 bytes | 16,777,216 bytes |

The cold unique-path render still creates all 1,000 resources: Canvas2D measured
171.4ms and Slug 151.2ms in the final run, versus 168.8ms and 153.7ms before.
This change removes repeated work once the scene is retained; it does not remove
startup preparation. The repeated-path case also shows some CPU overhead from
working-set protection. Timings are exploratory single-machine samples; the
zero-rebuild assertions are the stronger cache-behaviour guarantee.

## Direct rendering and GPU timing follow-up

`RendererOptions.pathBackend` defaults to `'slug-direct'` for final-target vector
coverage; `'canvas'` and `'slug'` remain explicit comparison options.
The comparison page now runs all three backends on equal 640 × 480 CSS-pixel
benchmark surfaces, independent of pane width. It includes repeated fills, unique
filled/stroked paths, a shared path edited every frame, and 1×–3× zoom. The fixed
stroke benchmark remains 100 unique 72px shapes on an 800 × 800 surface.

`RendererOptions.gpuTiming: true` requests `timestamp-query` only when supported;
the live app also accepts `?gpuTiming=1`. `getStats().gpuTiming` separates requested
and available states, current/completed frame IDs, GPU milliseconds, pass count
and dropped samples. `whenIdle()` waits for the current readback. Normal rendering
never waits for timings. Three reusable slots and 2,048 passes per sample bound
timer resources; saturation or invalid intervals drop the whole sample. Pending,
unsupported and failed samples report `null`, never a stale previous duration.
Queries follow the [WebGPU timestamp API](https://www.w3.org/TR/webgpu/#timestamp-query).

GPU numbers sum render-pass durations: all Slug mask-generation passes plus the
final pass, or just the final pass for direct rendering. They exclude uploads,
readback, queue gaps, presentation and CPU work. In particular, the Canvas2D
column does not include the browser's internal raster/copy cost. These numbers
cannot be added to CPU times or interpreted as end-to-end frame rates.

One desktop-browser run on 2 December 2026, DPR 2, with 20 subsequent frames per
row, produced the following results for **1,000 unique filled/stroked paths**:

| Backend | Cold CPU | Cold GPU pass sum | Warm CPU median / p95 | Warm GPU median / p95 | Retained mask / geometry bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Canvas2D | 201.6ms | 5.374ms | 2.5 / 3.1ms | 2.032 / 3.408ms | 4,900,000 / 0 |
| Slug masks | 161.2ms | 106.693ms | 3.1 / 3.2ms | 1.507 / 3.539ms | 4,900,000 / 8,662,776 |
| Slug direct | 107.7ms | 5.308ms | 2.7 / 3.2ms | 2.949 / 3.408ms | 0 / 8,662,776 |

The cold cached-Slug sample measured 1,001 passes; direct measured one. Both
reused all geometry afterward with no rebuilds. Every row captured 20 GPU samples
with no drops. The 100-unique-path run showed the same tradeoff: cached Slug warm
GPU median 0.524ms versus direct 2.032ms, with 4,579,600 mask bytes removed.
For the 1,000-instance zoom workload, direct retained two geometry variants and
zero masks, versus three geometry/mask variants and 86,840 mask bytes for Slug.

The fixed 72px stroke run retained 2,078,004 geometry bytes in both Slug modes;
direct removed another 8,761,600 mask bytes. Across three fresh-renderer trials,
cached-Slug warm GPU medians ranged 1.507–2.294ms and direct 3.604–8.389ms.
CPU cold ranges were 33.0–36.8ms and 27.8–35.5ms respectively. GPU samples were
coarse and variable, and backends ran sequentially without controlled driver/JIT
warmup. Treat these as diagnostic observations, not universal speed ratios.

Direct-specific GPU checks pass at DPR 1 and 2: rotation, shear, reflection,
nonuniform scale, local clipping, a 6,144px-wide shape with a sharp final-pixel
edge, compound opacity and painter order, zero-budget transient buffer lifetime,
zero icon masks, and current-frame timestamp completion. Fresh direct path draws
also pass while both `Path2D` construction and Canvas2D context creation throw.
The existing fill/stroke/cache/edit checks run against both Slug modes. CPU tests
cover affine error bounds/dilation and timing lifecycle, including ring overflow,
out-of-order readbacks, errors, device loss and cleanup.

## Next steps

Direct rendering is the default for icons. Cached coverage remains available for
comparison and can be useful for static stroke-heavy scenes. The
next optimization target is reducing draw/bind-group overhead through batching
without changing painter order. Stable geometry IDs and revisions could also
avoid repeated content serialization. Measure representative fill, stroke and
glyph workloads on more devices before considering an automatic backend policy.
Portable editor text layout remains a separate milestone beyond the shaped
outline specimen.

WASM is not needed to demonstrate the renderer or cached interaction. It could
help CPU preprocessing if that remains a bottleneck after reducing curve counts,
allocation and cache churn. It would not fix an unsuitable stroke representation,
mask-cache policy or excessive GPU submissions. Porting the small preprocessing
boundary later remains possible without replacing the shader or scene model.
