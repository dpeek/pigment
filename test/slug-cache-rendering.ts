import { createRenderer } from "../src/renderer";
import type { Renderer, RendererOptions } from "../src/renderer";
import type { VectorGraphic } from "../src/core/path";
import type { Color } from "../src/core/color";
import type { UiIcon } from "../src/ui";

type Stats = ReturnType<Renderer["getStats"]>;
type Backend = "canvas" | "slug";
const background = {
  type: "solid" as const,
  color: { r: 0, g: 0, b: 0, a: 1 },
};
const red = { r: 1, g: 0, b: 0, a: 1 };
const green = { r: 0, g: 1, b: 0, a: 1 };
const WIDTH = 640,
  HEIGHT = 480,
  SIZE = 16,
  COLUMNS = WIDTH / SIZE;

// Distinct, inexpensive geometry with a solid centre and a slightly varying
// clipped corner. Keep the test objects mutable to exercise an in-place edit.
function graphic(index: number, right = 14) {
  return {
    viewBox: { x: 0, y: 0, width: SIZE, height: SIZE },
    shapes: [
      {
        fill: "nonzero" as const,
        path: [
          { type: "move" as const, to: { x: 2, y: 2 } },
          { type: "line" as const, to: { x: right, y: 2 } },
          { type: "line" as const, to: { x: right, y: 10 } },
          { type: "line" as const, to: { x: right - 1 - index / 4096, y: 14 } },
          { type: "line" as const, to: { x: 2, y: 14 } },
          { type: "close" as const },
        ],
      },
    ],
  };
}

function icons(
  graphics: readonly VectorGraphic[],
  color: Color = red,
  translation = 0,
): UiIcon[] {
  return graphics.map((source, index) => ({
    source: { kind: "path", graphic: source },
    x: (index % COLUMNS) * SIZE,
    y: Math.floor(index / COLUMNS) * SIZE,
    width: SIZE,
    height: SIZE,
    color,
    transform: { a: 1, b: 0, c: 0, d: 1, tx: translation, ty: translation },
  }));
}

function equal(
  actual: number | undefined,
  expected: number,
  label: string,
): void {
  if (actual !== expected)
    throw new Error(`${label}: expected ${expected}, received ${actual}`);
}

function bounded(stats: Stats): void {
  const { raster, slug } = stats;
  if (
    raster.cacheAccountedBytes > raster.cacheBudgetBytes ||
    raster.cachedBytes > raster.cacheAccountedBytes
  ) {
    throw new Error(
      `Coverage cache exceeded its accounted byte budget: ${JSON.stringify(raster)}`,
    );
  }
  if (
    slug &&
    (slug.accountedGeometryBytes > slug.geometryBudgetBytes ||
      slug.cachedGeometryBytes > slug.accountedGeometryBytes)
  ) {
    throw new Error(
      `Geometry cache exceeded its accounted byte budget: ${JSON.stringify(slug)}`,
    );
  }
}

function prepared(
  stats: Stats,
  previous: Stats,
  count: number,
  label: string,
): void {
  equal(stats.raster.iconMasks, count, `${label}: new coverage masks`);
  if (stats.slug)
    equal(
      stats.slug.geometryUploads - previous.slug!.geometryUploads,
      count,
      `${label}: geometry uploads`,
    );
  bounded(stats);
}

async function withRenderer(
  backend: Backend,
  options: RendererOptions,
  verify: (
    renderer: Renderer,
    canvas: HTMLCanvasElement,
    errors: string[],
  ) => Promise<void>,
): Promise<void> {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = `position:fixed;left:-10000px;top:0;width:${WIDTH}px;height:${HEIGHT}px`;
  document.body.append(canvas);
  const errors: string[] = [];
  let renderer: Renderer | undefined;
  try {
    renderer = await createRenderer(
      canvas,
      (error) => errors.push(error.message),
      { pathBackend: backend, pixelRatio: 1, ...options },
    );
    await verify(renderer, canvas, errors);
    if (errors.length) throw new Error(errors.join("\n"));
  } finally {
    renderer?.destroy();
    canvas.remove();
  }
}

async function render(
  renderer: Renderer,
  values: UiIcon[],
  errors: string[],
): Promise<Stats> {
  renderer.render(
    { background, children: [] },
    { rectangles: [], labels: [], icons: values },
  );
  await renderer.whenIdle();
  if (errors.length) throw new Error(errors.join("\n"));
  const stats = renderer.getStats();
  bounded(stats);
  return stats;
}

// Read only a handful of interior pixels. These are GPU canvas results; Canvas2D
// here is a readback adapter, never an alternate path renderer for Slug.
function probe(
  canvas: HTMLCanvasElement,
  index: number,
  expected: Color,
  translation = 0,
  localX = 8,
): void {
  const context = new OffscreenCanvas(1, 1).getContext("2d")!;
  const x =
    (((index % COLUMNS) * SIZE + localX + translation) * canvas.width) / WIDTH;
  const y =
    ((Math.floor(index / COLUMNS) * SIZE + 8 + translation) * canvas.height) /
    HEIGHT;
  context.drawImage(canvas, x, y, 1, 1, 0, 0, 1, 1);
  const pixel = context.getImageData(0, 0, 1, 1).data;
  for (const [channel, expectedValue] of [
    expected.r,
    expected.g,
    expected.b,
    expected.a,
  ].entries()) {
    if (Math.abs(pixel[channel] - expectedValue * 255) > 3) {
      throw new Error(
        `Icon ${index} pixel (${localX}, 8): expected ${JSON.stringify(expected)}, received ${Array.from(pixel)}`,
      );
    }
  }
}

async function verifyLargeWorkingSet(backend: Backend): Promise<void> {
  const sources: VectorGraphic[] = Array.from({ length: 1000 }, (_, index) =>
    graphic(index),
  );
  await withRenderer(backend, {}, async (renderer, canvas, errors) => {
    // Establish the mandatory per-instance upload independently of the ABI.
    // It is still required on a warm frame; source pixels and geometry are not.
    const repeated = icons(Array.from({ length: 1000 }, () => graphic(-1)));
    await render(renderer, repeated, errors);
    const instanceOnly = await render(renderer, repeated, errors);
    equal(
      instanceOnly.raster.iconMasks,
      0,
      "Repeated equivalent graphics share one mask",
    );

    const cold = await render(renderer, icons(sources), errors);
    prepared(cold, instanceOnly, 1000, "1,000 unique paths, cold");
    equal(cold.raster.transientMasks, 0, "Small working set remains resident");
    if (cold.raster.cacheEntries < 1000)
      throw new Error(
        "Coverage cache did not retain the 1,000-path working set",
      );
    if (cold.slug && cold.slug.geometryEntries < 1000)
      throw new Error(
        "Geometry cache did not retain the 1,000-path working set",
      );

    const warm = await render(renderer, icons(sources, green, 1), errors);
    prepared(warm, cold, 0, "1,000 translated and tinted paths, warm");
    equal(
      warm.raster.uploadedBytes,
      instanceOnly.raster.uploadedBytes,
      "Warm frame uploads only instances",
    );
    if (warm.slug)
      equal(
        warm.slug.uploadedBytes,
        cold.slug!.uploadedBytes,
        "Warm frame uploads no geometry bytes",
      );
    for (const index of [0, 39, 137, 999]) probe(canvas, index, green, 1);

    const cloned = await render(
      renderer,
      icons(structuredClone(sources), green),
      errors,
    );
    prepared(cloned, warm, 0, "Equivalent cloned graphics");

    const changedIndex = 413;
    const edited = graphic(1001, 6);
    sources[changedIndex] = edited;
    const edit = await render(renderer, icons(sources, green), errors);
    prepared(edit, cloned, 1, "One replaced graphic");
    probe(canvas, changedIndex, green, 0, 4);
    probe(canvas, changedIndex, background.color, 0, 10);

    for (const command of edited.shapes[0].path) {
      if (command.type !== "close" && command.to.x > 2) command.to.x += 8;
    }
    const mutation = await render(renderer, icons(sources, green), errors);
    prepared(mutation, edit, 1, "In-place geometry mutation");
    probe(canvas, changedIndex, green, 0, 10);

    // An empty viewport and a disjoint small working set must not discard an
    // earlier working set while all entries still fit the byte budgets.
    await render(renderer, [], errors);
    const away = await render(
      renderer,
      icons(Array.from({ length: 80 }, (_, index) => graphic(index + 2000))),
      errors,
    );
    prepared(away, mutation, 80, "Different visible working set");
    const returned = await render(renderer, icons(sources), errors);
    prepared(returned, away, 0, "Return to the original working set");
    equal(returned.raster.transientMasks, 0, "Returning paths remain resident");
    for (const index of [0, changedIndex, 999]) probe(canvas, index, red);
  });
}

type Budgets = { masks: number; geometry: number };

/** Measure accounting instead of baking the implementation's key/metadata costs into tests. */
async function threeEntryBudgets(
  backend: Backend,
  sources: readonly VectorGraphic[],
): Promise<Budgets> {
  const masks: number[] = [],
    geometry: number[] = [];
  await withRenderer(backend, {}, async (renderer, _canvas, errors) => {
    let previous = renderer.getStats();
    for (const source of sources) {
      const current = await render(renderer, icons([source]), errors);
      masks.push(
        current.raster.cacheAccountedBytes -
          previous.raster.cacheAccountedBytes,
      );
      if (current.slug)
        geometry.push(
          current.slug.accountedGeometryBytes -
            previous.slug!.accountedGeometryBytes,
        );
      previous = current;
    }
  });
  const budget = (costs: number[]): number => {
    if (!costs.length) return 0;
    costs.sort((a, b) => a - b);
    const largestThree = costs.slice(-3).reduce((sum, value) => sum + value, 0);
    const smallestFour = costs
      .slice(0, 4)
      .reduce((sum, value) => sum + value, 0);
    if (!(largestThree > 0 && largestThree < smallestFour))
      throw new Error(
        "Pressure fixtures do not isolate a three-entry byte budget",
      );
    return largestThree;
  };
  return { masks: budget(masks), geometry: budget(geometry) };
}

async function verifyMaskPressure(
  backend: Backend,
  sources: VectorGraphic[],
  budget: number,
): Promise<void> {
  const [a, b, c, d, e] = sources;
  await withRenderer(
    backend,
    { rasterCacheBytes: budget },
    async (renderer, canvas, errors) => {
      let previous = await render(renderer, icons([a, b, c]), errors);
      equal(
        previous.raster.cacheEntries,
        3,
        "Three masks fit the measured budget",
      );
      for (const [label, next] of [
        ["New entry before protected hits", [d, b, c]],
        ["Old inactive entry is evicted", [a, b, c]],
        ["Refresh a subset", [a, b]],
        ["Least recently used inactive entry is evicted", [e, a, b]],
        ["Recover an evicted entry", [c, a, b]],
      ] as const) {
        const current = await render(renderer, icons(next), errors);
        equal(current.raster.iconMasks, next.length === 2 ? 0 : 1, label);
        equal(current.raster.transientMasks, 0, `${label}: active subset fits`);
        if (
          next.length === 3 &&
          current.raster.cacheEvictions !== previous.raster.cacheEvictions + 1
        ) {
          throw new Error(`${label}: expected one inactive mask eviction`);
        }
        for (let index = 0; index < next.length; index++)
          probe(canvas, index, red);
        previous = current;
      }

      // Two missing entries cannot evict any of the three entries visible later
      // in this same frame. Duplicate D must share its one transient mask.
      const pressure = await render(
        renderer,
        icons([d, e, c, a, b, d]),
        errors,
      );
      equal(
        pressure.raster.iconMasks,
        2,
        "Overbudget frame prepares only missing unique masks",
      );
      equal(
        pressure.raster.transientMasks,
        2,
        "Overbudget masks are transient",
      );
      equal(
        pressure.raster.cacheEntries,
        3,
        "Pressure retains the protected working set",
      );
      equal(
        pressure.raster.cacheEvictions,
        previous.raster.cacheEvictions,
        "Pressure does not evict active masks",
      );
      if (pressure.raster.transientBytes <= 0)
        throw new Error("Transient mask bytes were not reported");
      for (let index = 0; index < 6; index++) probe(canvas, index, red);
      const empty = await render(renderer, [], errors);
      equal(
        empty.raster.transientMasks,
        0,
        "An empty frame retires transient masks",
      );
      equal(
        empty.raster.transientBytes,
        0,
        "An empty frame retires transient bytes",
      );
      const returned = await render(renderer, icons([c, a, b]), errors);
      equal(
        returned.raster.iconMasks,
        0,
        "Protected masks survive overbudget pressure",
      );
    },
  );
}

async function verifyGeometryPressure(
  sources: VectorGraphic[],
  budget: number,
): Promise<void> {
  const [a, b, c, d, e] = sources;
  // Disabling mask retention makes every frame exercise the geometry cache.
  await withRenderer(
    "slug",
    { rasterCacheBytes: 0, slugGeometryCacheBytes: budget },
    async (renderer, canvas, errors) => {
      const initial = await render(renderer, icons([a, b, c]), errors);
      equal(
        initial.slug!.geometryEntries,
        3,
        "Three geometries fit the measured budget",
      );
      equal(
        initial.raster.cacheEntries,
        0,
        "Zero mask budget disables mask retention",
      );
      const replaced = await render(renderer, icons([d, b, c]), errors);
      equal(
        replaced.slug!.geometryUploads - initial.slug!.geometryUploads,
        1,
        "Geometry protects later visible hits",
      );
      equal(
        replaced.slug!.geometryEvictions - initial.slug!.geometryEvictions,
        1,
        "Geometry evicts only inactive data",
      );
      const pressure = await render(
        renderer,
        icons([a, e, d, b, c, a]),
        errors,
      );
      equal(
        pressure.slug!.geometryUploads - replaced.slug!.geometryUploads,
        2,
        "Overbudget frame uploads two unique geometries",
      );
      equal(
        pressure.slug!.transientGeometryUploads -
          replaced.slug!.transientGeometryUploads,
        2,
        "Overbudget geometry uploads are transient",
      );
      equal(
        pressure.slug!.geometryEntries,
        3,
        "Pressure retains protected geometries",
      );
      equal(
        pressure.slug!.geometryEvictions,
        replaced.slug!.geometryEvictions,
        "Pressure does not evict active geometry",
      );
      for (let index = 0; index < 6; index++) probe(canvas, index, red);
      await render(renderer, [], errors);
      const returned = await render(renderer, icons([d, b, c]), errors);
      equal(
        returned.slug!.geometryUploads,
        pressure.slug!.geometryUploads,
        "Protected geometry survives overbudget pressure",
      );
      equal(
        returned.raster.cacheEntries,
        0,
        "Mask budget stays bounded after pressure",
      );
      for (let index = 0; index < 3; index++) probe(canvas, index, red);
    },
  );

  // Cached coverage skips geometry lookup altogether. Those visible paths must
  // still be pinned before a new mask can evict an inactive geometry entry.
  await withRenderer(
    "slug",
    { slugGeometryCacheBytes: budget },
    async (renderer, canvas, errors) => {
      const initial = await render(renderer, icons([a, b, c]), errors);
      const replaced = await render(renderer, icons([d, b, c]), errors);
      equal(
        replaced.raster.iconMasks,
        1,
        "Visible B/C coverage masks are cache hits",
      );
      equal(
        replaced.slug!.geometryUploads - initial.slug!.geometryUploads,
        1,
        "New D uploads one geometry",
      );
      const smaller = await render(
        renderer,
        icons([b, c]).map((icon) => ({ ...icon, width: 12, height: 12 })),
        errors,
      );
      equal(
        smaller.raster.iconMasks,
        2,
        "Smaller B/C views need new coverage masks",
      );
      equal(
        smaller.slug!.geometryUploads,
        replaced.slug!.geometryUploads,
        "Mask-cache hits protect geometry for later finer-data reuse",
      );
      equal(
        smaller.slug!.geometryEvictions,
        replaced.slug!.geometryEvictions,
        "Smaller masks do not evict reusable geometry",
      );
      probe(canvas, 0, red);
      probe(canvas, 1, red);
    },
  );
}

/** Cache behavior, invalidation, byte pressure and GPU output at a deterministic backing scale. */
export async function verifySlugCacheRendering(): Promise<void> {
  for (const backend of ["canvas", "slug"] as const) {
    try {
      await verifyLargeWorkingSet(backend);
      const sources = Array.from({ length: 5 }, (_, index) =>
        graphic(index + 10),
      );
      const budgets = await threeEntryBudgets(backend, sources);
      await verifyMaskPressure(backend, sources, budgets.masks);
      if (backend === "slug")
        await verifyGeometryPressure(sources, budgets.geometry);
    } catch (error) {
      throw new Error(
        `${backend} path cache: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
