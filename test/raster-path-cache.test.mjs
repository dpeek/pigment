import test from "node:test";
import assert from "node:assert/strict";
import { rotation, scaling } from "../src/core/geometry.ts";
import { chevronDownGraphic } from "../src/icons/chevron-down.ts";

const { createRasterRenderer } = await import("../src/raster-renderer.ts");

async function mockRaster(t, pathBackend = "canvas") {
  const context = Object.fromEntries(
    [
      "save",
      "restore",
      "beginPath",
      "rect",
      "clip",
      "translate",
      "scale",
      "fill",
      "stroke",
      "setTransform",
      "fillText",
    ].map((method) => [method, () => {}]),
  );
  context.measureText = () => ({
    width: 1020,
    actualBoundingBoxLeft: 0,
    actualBoundingBoxRight: 1020,
    actualBoundingBoxAscent: 1020,
    actualBoundingBoxDescent: 0,
  });
  const fonts = new EventTarget();
  const globals = {
    document: { fonts },
    OffscreenCanvas: class {
      constructor(width, height) {
        this.width = width;
        this.height = height;
      }
      getContext() {
        return context;
      }
    },
    Path2D: class {
      moveTo() {}
      lineTo() {}
      bezierCurveTo() {}
      closePath() {}
    },
    GPUBufferUsage: { VERTEX: 1, COPY_DST: 2, UNIFORM: 4, STORAGE: 8 },
    GPUTextureUsage: {
      TEXTURE_BINDING: 1,
      COPY_DST: 2,
      RENDER_ATTACHMENT: 4,
      COPY_SRC: 8,
    },
  };
  const previous = Object.keys(globals).map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
    });
  t.after(() =>
    previous.forEach(([key, descriptor]) => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }),
  );
  const textures = [],
    buffers = [],
    uploads = [],
    writes = [];
  const device = {
    limits: {
      maxTextureDimension2D: 8192,
      maxStorageBufferBindingSize: 134217728,
      maxBufferSize: 268435456,
    },
    createShaderModule: () => ({}),
    createRenderPipelineAsync: async () => ({ getBindGroupLayout: () => ({}) }),
    createBindGroup: () => ({}),
    createSampler: () => ({}),
    createCommandEncoder: () => ({
      beginRenderPass: () => ({
        setPipeline() {},
        setBindGroup() {},
        draw() {},
        end() {},
      }),
      finish: () => ({}),
    }),
    createTexture(options) {
      const texture = {
        size: options.size,
        bytes: options.size[0] * options.size[1] * 4,
        destroyed: 0,
        createView: () => ({}),
        destroy() {
          this.destroyed++;
        },
      };
      textures.push(texture);
      return texture;
    },
    createBuffer() {
      const buffer = {
        destroyed: 0,
        destroy() {
          this.destroyed++;
        },
      };
      buffers.push(buffer);
      return buffer;
    },
    queue: {
      submit() {},
      copyExternalImageToTexture: (...args) => uploads.push(args),
      writeBuffer: (_buffer, _offset, data, start, length) =>
        writes.push(Array.from(data.subarray(start, start + length))),
    },
  };
  const renderer = await createRasterRenderer(
    device,
    "rgba8unorm",
    {},
    pathBackend,
  );
  t.after(() => renderer.destroy());
  return { renderer, textures, buffers, uploads, writes, fonts, device };
}

function iconFixture(width = 24, height = width, pointY = 13) {
  const graphic = {
    viewBox: { x: 0, y: 0, width: 24, height: 24 },
    shapes: [
      {
        path: [
          { type: "move", to: { x: 3, y: 7 } },
          { type: "line", to: { x: 3, y: pointY } },
        ],
        stroke: { width: 2, cap: "round", join: "round" },
      },
    ],
  };
  return {
    source: { kind: "path", graphic },
    x: 10,
    y: 20,
    width,
    height,
    color: { r: 1, g: 1, b: 1, a: 1 },
  };
}

const layer = (icons, labels = []) => ({ rectangles: [], labels, icons });

test("invalid backing scales clear prepared direct draws instead of replaying stale icons", async (t) => {
  const { renderer, textures, uploads } = await mockRaster(t, "slug-direct");
  let draws = 0;
  const pass = {
    setPipeline() {},
    setBindGroup() {},
    setVertexBuffer() {},
    draw() {
      draws++;
    },
  };
  renderer.prepare([layer([iconFixture()])], 1, 1);
  renderer.render(pass, 0);
  assert.equal(draws, 1);
  assert.equal(textures.length, 0);
  assert.equal(uploads.length, 0);
  renderer.prepare([layer([iconFixture()])], 0, 1);
  renderer.render(pass, 0);
  assert.equal(
    draws,
    1,
    "an invalid frame cannot draw the previous direct instance list",
  );
});

for (const backend of ["canvas", "slug", "slug-direct"]) {
  test(`${backend} reuses the 16px accordion chevron through a quarter turn at native and fractional DPR`, async (t) => {
    const { renderer } = await mockRaster(t, backend);
    const icon = {
      ...iconFixture(),
      width: 16,
      height: 16,
      source: { kind: "path", graphic: chevronDownGraphic },
    };
    const uploads = () => {
      const { raster, slug } = renderer.getStats();
      return slug ? slug.geometryUploads : raster.cacheEntries;
    };
    for (const dpr of [1, 1.25, 1.5, 2]) {
      renderer.prepare([layer([icon])], dpr, dpr);
      const warm = uploads();
      for (let step = 1; step <= 150; step++) {
        const transform = rotation((-Math.PI * step) / 300);
        renderer.prepare([layer([{ ...icon, transform }])], dpr, dpr);
        assert.equal(uploads(), warm, `rotation step ${step} at DPR ${dpr}`);
        assert.equal(renderer.getStats().raster.cacheMisses, 0);
      }
    }
    const warm = uploads();
    renderer.prepare([layer([{ ...icon, transform: scaling(4) }])], 1, 1);
    assert.ok(
      uploads() > warm,
      "magnifying the icon still requests finer coverage",
    );
  });
}

const CACHE_BUDGET = 32 * 1024 * 1024;
// Four pixels of padding produce 1020px masks. Eight leave room for cache
// metadata and content keys; nine exceed the same 32MiB retention budget.
const LARGE_ICON_SIDE = 1016;
const LARGE_MASK_BYTES = 1020 * 1020 * 4;

function assertCacheBudget(renderer, expectedEntries) {
  const stats = renderer.getStats().raster;
  assert.equal(stats.cacheBudgetBytes, CACHE_BUDGET);
  assert.ok(stats.cachedBytes >= 0);
  assert.ok(stats.cacheAccountedBytes >= stats.cachedBytes);
  assert.ok(
    stats.cacheAccountedBytes <= stats.cacheBudgetBytes,
    "payload, metadata and keys fit the retained budget",
  );
  if (stats.cacheEntries > 0)
    assert.ok(
      stats.cacheAccountedBytes > stats.cachedBytes,
      "retained keys and entries have a memory charge",
    );
  if (expectedEntries !== undefined)
    assert.equal(stats.cacheEntries, expectedEntries);
  return stats;
}

test("path coverage cache follows content and resolution while tint and placement remain instance data", async (t) => {
  const { renderer, textures, buffers, uploads, writes } = await mockRaster(t);
  const icon = iconFixture();
  const graphic = icon.source.graphic;
  const prepare = (value, scale = 1) =>
    renderer.prepare(
      [{ rectangles: [], labels: [], icons: [value] }],
      scale,
      scale,
    );
  prepare(icon);
  assert.equal(uploads.length, 1);
  assert.deepEqual(textures[0].size, [28, 28]);
  const moved = {
    ...icon,
    x: 100,
    y: 80,
    color: { r: 0.25, g: 0.5, b: 0.75, a: 0.5 },
  };
  prepare(moved);
  assert.equal(
    uploads.length,
    1,
    "tint and position reuse the existing coverage texture",
  );
  assert.deepEqual(
    writes.at(-1),
    [98, 78, 28, 28, 0.25, 0.5, 0.75, 0.5, 1, 0, 0, 1],
  );
  prepare({
    ...icon,
    source: { kind: "path", graphic: structuredClone(graphic) },
  });
  assert.equal(
    uploads.length,
    1,
    "equal content reuses coverage across object identities",
  );

  graphic.shapes[0].path[1].to.y = 14;
  prepare(icon);
  assert.equal(uploads.length, 2, "editing a point produces new coverage");
  graphic.shapes[0].stroke.width = 3;
  prepare(icon);
  assert.equal(uploads.length, 3, "editing stroke style produces new coverage");
  graphic.viewBox.x = 1;
  prepare(icon);
  assert.equal(uploads.length, 4, "viewBox changes affect coverage");
  prepare(icon, 2);
  assert.equal(uploads.length, 5, "backing resolution produces new coverage");
  assert.deepEqual(textures.at(-1).size, [52, 52]);
  prepare({ ...icon, width: 32 });
  assert.equal(uploads.length, 6, "display size also affects coverage");

  const invalid = {
    ...graphic,
    shapes: [
      { ...graphic.shapes[0], path: [{ type: "line", to: { x: 4, y: 4 } }] },
    ],
  };
  const writeCount = writes.length;
  prepare({ ...icon, source: { kind: "path", graphic: invalid } });
  assert.equal(uploads.length, 6, "invalid paths never reach rasterization");
  assert.equal(
    writes.length,
    writeCount,
    "a skipped icon produces no instance upload",
  );
  renderer.destroy();
  renderer.destroy();
  assert.ok(textures.every((texture) => texture.destroyed === 1));
  assert.ok(buffers.every((buffer) => buffer.destroyed === 1));
});

test("large edited icon coverage evicts by accounted bytes and reuses idle frames", async (t) => {
  const { renderer, textures, uploads } = await mockRaster(t);
  const icons = Array.from({ length: 32 }, (_, index) =>
    iconFixture(LARGE_ICON_SIDE, LARGE_ICON_SIDE, index),
  );
  const prepare = (value) => renderer.prepare([layer([value])], 1, 1);
  const liveBytes = () =>
    textures
      .filter((texture) => !texture.destroyed)
      .reduce((sum, texture) => sum + texture.bytes, 0);
  for (const value of icons.slice(0, 8)) prepare(value);
  assert.equal(
    liveBytes(),
    8 * LARGE_MASK_BYTES,
    "texture padding counts toward retained payload bytes",
  );
  assert.equal(assertCacheBudget(renderer, 8).cachedBytes, liveBytes());
  prepare(icons[0]);
  assert.equal(
    uploads.length,
    8,
    "reuse refreshes the least-recently-used ordering",
  );
  prepare(icons[8]);
  assert.equal(textures[0].destroyed, 0);
  assert.equal(
    textures[1].destroyed,
    1,
    "the oldest unused entry is evicted when another mask exceeds the byte budget",
  );
  assert.equal(assertCacheBudget(renderer, 8).cacheEvictions, 1);
  for (const value of icons.slice(9)) {
    prepare(value);
    assert.equal(assertCacheBudget(renderer, 8).cachedBytes, liveBytes());
  }
  const count = uploads.length;
  for (let frame = 0; frame < 5; frame++) prepare(icons.at(-1));
  assert.equal(
    uploads.length,
    count,
    "an unchanged enlarged preview does not upload again",
  );
  renderer.destroy();
  renderer.destroy();
  assert.ok(textures.every((texture) => texture.destroyed === 1));
});

test("visible entries are protected and overflow textures live only for their frame", async (t) => {
  const { renderer, textures, uploads } = await mockRaster(t);
  const cached = Array.from({ length: 8 }, (_, index) =>
    iconFixture(LARGE_ICON_SIDE, LARGE_ICON_SIDE, index),
  );
  const prepare = (icons) => renderer.prepare([layer(icons)], 1, 1);
  prepare(cached);
  const retained = assertCacheBudget(renderer, 8).cacheAccountedBytes;
  const overflow = iconFixture(LARGE_ICON_SIDE, LARGE_ICON_SIDE, 50);
  // The miss comes first: protection must include cached entries used LATER in
  // this frame, rather than accumulating only as drawing visits each entry.
  prepare([overflow, ...cached, overflow]);
  assert.equal(
    uploads.length,
    9,
    "duplicate transient coverage still shares one upload within its frame",
  );
  assert.ok(
    textures.every((texture) => texture.destroyed === 0),
    "no texture used by this frame is evicted",
  );
  const overflowing = assertCacheBudget(renderer, 8);
  assert.equal(overflowing.cacheAccountedBytes, retained);
  assert.equal(overflowing.cacheEvictions, 0);
  assert.equal(overflowing.transientMasks, 1);
  assert.equal(overflowing.transientBytes, LARGE_MASK_BYTES);
  prepare(cached);
  assert.equal(
    textures[8].destroyed,
    1,
    "transient coverage retires on the following prepare",
  );
  assert.equal(
    uploads.length,
    9,
    "all protected cached entries remain reusable",
  );
  assert.equal(assertCacheBudget(renderer, 8).transientBytes, 0);

  const oversized = iconFixture(3000);
  prepare([oversized, oversized]);
  assert.equal(uploads.length, 10);
  assert.ok(
    textures.slice(0, 8).every((texture) => texture.destroyed === 0),
    "an uncacheable asset does not flush useful cache entries",
  );
  assert.ok(textures[9].bytes > CACHE_BUDGET);
  const oversizedStats = assertCacheBudget(renderer, 8);
  assert.equal(oversizedStats.cacheAccountedBytes, retained);
  assert.equal(oversizedStats.transientMasks, 1);
  assert.equal(oversizedStats.transientBytes, textures[9].bytes);
  prepare([]);
  assert.equal(
    textures[9].destroyed,
    1,
    "an individual oversized texture also remains transient",
  );
  renderer.destroy();
  renderer.destroy();
  assert.ok(textures.every((texture) => texture.destroyed === 1));
});

test("font invalidation releases retained byte accounting without evicting icon coverage", async (t) => {
  const { renderer, textures, uploads, fonts } = await mockRaster(t);
  const cached = Array.from({ length: 8 }, (_, index) =>
    iconFixture(LARGE_ICON_SIDE, LARGE_ICON_SIDE, index),
  );
  const label = {
    text: "large",
    font: "12px sans-serif",
    x: 0,
    y: 20,
    color: { r: 1, g: 1, b: 1, a: 1 },
  };
  renderer.prepare([layer(cached.slice(0, 7), [label])], 1, 1);
  assert.equal(uploads.length, 8);
  assert.equal(
    assertCacheBudget(renderer, 8).cachedBytes,
    7 * LARGE_MASK_BYTES + textures[7].bytes,
  );
  fonts.dispatchEvent(new Event("loadingdone"));
  renderer.prepare([layer(cached)], 1, 1);
  assert.equal(textures[7].destroyed, 1, "the stale font coverage is released");
  assert.ok(textures.slice(0, 7).every((texture) => texture.destroyed === 0));
  const refreshed = assertCacheBudget(renderer, 8);
  assert.equal(refreshed.cachedBytes, 8 * LARGE_MASK_BYTES);
  assert.equal(
    refreshed.cacheEvictions,
    0,
    "font invalidation does not pressure-evict unrelated icons",
  );
  assert.equal(refreshed.transientBytes, 0);
  renderer.prepare([layer(cached)], 1, 1);
  assert.equal(
    uploads.length,
    9,
    "the freed bytes allow the eighth icon to stay cached",
  );
  renderer.destroy();
  assert.ok(textures.every((texture) => texture.destroyed === 1));
});

test("one thousand small icon masks remain retained and warm regardless of draw order", async (t) => {
  const { renderer, textures, uploads } = await mockRaster(t);
  const icons = Array.from({ length: 1000 }, (_, index) =>
    iconFixture(24, 24, index),
  );
  renderer.prepare([layer(icons)], 1, 1);
  assert.equal(uploads.length, 1000);
  assertCacheBudget(renderer, 1000);
  for (const order of [[...icons].reverse(), icons, [...icons].reverse()]) {
    renderer.prepare([layer(order)], 1, 1);
    const stats = assertCacheBudget(renderer, 1000);
    assert.equal(stats.cacheHits, 1000);
    assert.equal(stats.cacheMisses, 0);
    assert.equal(stats.iconMasks, 0);
    assert.equal(stats.cacheEvictions, 0);
    assert.equal(stats.transientMasks, 0);
    assert.equal(stats.transientBytes, 0);
  }
  assert.equal(
    uploads.length,
    1000,
    "warm frames do not recreate masks beyond the old entry count",
  );
  assert.ok(textures.every((texture) => texture.destroyed === 0));
  renderer.destroy();
  assert.ok(textures.every((texture) => texture.destroyed === 1));
});

test("document text reuses coverage across camera movement and bounds its texture at high zoom", async (t) => {
  const { renderer, textures, writes } = await mockRaster(t);
  const label = {
    text: "Title",
    font: "24px system-ui",
    x: 8,
    y: 12,
    color: { r: 1, g: 0, b: 0, a: 1 },
  };
  const prepare = (transform) =>
    renderer.prepare([layer([], [{ ...label, transform }])], 2, 2);
  const rotated = { a: 0, b: 1, c: -1, d: 0, tx: 100, ty: 50 };
  prepare(rotated);
  const first = writes.at(-1);
  assert.deepEqual(first.slice(-4), [0, 1, -1, 0]);
  prepare({ ...rotated, tx: 110, ty: 45 });
  assert.equal(textures.length, 1);
  assert.deepEqual(writes.at(-1), [
    first[0] + 10,
    first[1] - 5,
    ...first.slice(2),
  ]);
  const zoomed = { ...rotated, b: 8, c: -8 };
  prepare(zoomed);
  assert.equal(textures.length, 2);
  assert.ok(textures[1].size.every((extent) => extent <= 8192));
  assert.ok(textures[1].bytes <= 32 * 1024 * 1024);
  prepare(zoomed);
  assert.equal(
    textures.length,
    2,
    "the zoomed run stays cached on the next frame",
  );
});

test("a very large canvas icon keeps its full size and reuses a bounded texture at high zoom", async (t) => {
  const { renderer, textures, writes } = await mockRaster(t);
  const icon = {
    ...iconFixture(1_000_000),
    transform: { a: 0, b: 8, c: -8, d: 0, tx: 12, ty: 4 },
  };
  renderer.prepare([layer([icon])], 2, 2);
  const first = writes.at(-1);
  assert.deepEqual(first.slice(-4), [0, 8, -8, 0]);
  assert.ok(
    first[2] >= icon.width && first[3] >= icon.height,
    "the full local quad includes texture padding",
  );
  assert.ok(textures[0].bytes <= 32 * 1024 * 1024);
  renderer.prepare(
    [layer([{ ...icon, transform: { ...icon.transform, tx: 112 } }])],
    2,
    2,
  );
  assert.equal(textures.length, 1);
  assert.deepEqual(writes.at(-1), [first[0] + 100, ...first.slice(1)]);
});

test("document icon zoom beyond the resolution cap reuses the actual bounded mask", async (t) => {
  const { renderer, textures, uploads, writes } = await mockRaster(t);
  // 2044 / 15 * 15 rounds above 2044 in binary floating point. The retained
  // dimensions must stay at the exact cap instead of allocating a 2049px mask.
  const icon = iconFixture(15);
  const prepare = (zoom) =>
    renderer.prepare(
      [
        layer([
          {
            ...icon,
            transform: { a: zoom, b: 0, c: 0, d: zoom, tx: 0, ty: 0 },
          },
        ]),
      ],
      1,
      1,
    );
  prepare(256);
  assert.deepEqual(textures[0].size, [2048, 2048]);
  for (const zoom of [512, 1024, 2048]) {
    prepare(zoom);
    assert.equal(
      uploads.length,
      1,
      "a larger requested scale cannot create a duplicate capped texture",
    );
    assert.deepEqual(writes.at(-1).slice(-4), [zoom, 0, 0, zoom]);
    const stats = assertCacheBudget(renderer, 1);
    assert.equal(stats.cacheHits, 1);
    assert.equal(stats.cacheMisses, 0);
    assert.equal(stats.iconMasks, 0);
  }
  prepare(64);
  assert.equal(
    uploads.length,
    2,
    "dropping below the cap requests a genuinely different backing resolution",
  );
  assert.deepEqual(textures[1].size, [964, 964]);
  prepare(512);
  assert.equal(
    uploads.length,
    2,
    "the previous capped mask remains available after a smaller view",
  );
  assertCacheBudget(renderer, 2);
});

test("floating-point scale conversion cannot allocate beyond the device texture limit", async (t) => {
  const { renderer, textures, device } = await mockRaster(t);
  device.limits.maxTextureDimension2D = 16384;
  renderer.prepare([layer([iconFixture(25)])], 1000, 1000);
  assert.deepEqual(textures[0].size, [16384, 16384]);
  const stats = assertCacheBudget(renderer, 0);
  assert.equal(stats.transientMasks, 1);
  assert.equal(stats.transientBytes, 16384 * 16384 * 4);
});
