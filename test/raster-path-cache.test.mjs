import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register(new URL('./raster-test-loader.mjs', import.meta.url));
const { createRasterRenderer } = await import('../src/raster-renderer.ts');

async function mockRaster(t) {
  const context = Object.fromEntries(['save', 'restore', 'beginPath', 'rect', 'clip', 'translate', 'scale', 'fill', 'stroke', 'setTransform', 'fillText']
    .map((method) => [method, () => {}]));
  context.measureText = () => ({ width: 1020, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 1020, actualBoundingBoxAscent: 1020, actualBoundingBoxDescent: 0 });
  const fonts = new EventTarget();
  const globals = {
    document: { fonts },
    OffscreenCanvas: class {
      constructor(width, height) { this.width = width; this.height = height; }
      getContext() { return context; }
    },
    Path2D: class { moveTo() {} lineTo() {} bezierCurveTo() {} closePath() {} },
    GPUBufferUsage: { VERTEX: 1, COPY_DST: 2 },
    GPUTextureUsage: { TEXTURE_BINDING: 1, COPY_DST: 2, RENDER_ATTACHMENT: 4 },
  };
  const previous = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  t.after(() => previous.forEach(([key, descriptor]) => {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }));
  const textures = [], buffers = [], uploads = [], writes = [];
  const device = {
    limits: { maxTextureDimension2D: 8192 },
    createShaderModule: () => ({}),
    createRenderPipelineAsync: async () => ({ getBindGroupLayout: () => ({}) }),
    createBindGroup: () => ({}), createSampler: () => ({}),
    createTexture(options) {
      const texture = { size: options.size, bytes: options.size[0] * options.size[1] * 4, destroyed: 0, createView: () => ({}), destroy() { this.destroyed++; } };
      textures.push(texture);
      return texture;
    },
    createBuffer() {
      const buffer = { destroyed: 0, destroy() { this.destroyed++; } };
      buffers.push(buffer);
      return buffer;
    },
    queue: {
      copyExternalImageToTexture: (...args) => uploads.push(args),
      writeBuffer: (_buffer, _offset, data, start, length) => writes.push([...data.slice(start, start + length)]),
    },
  };
  const renderer = await createRasterRenderer(device, 'rgba8unorm', {});
  t.after(() => renderer.destroy());
  return { renderer, textures, buffers, uploads, writes, fonts };
}

function iconFixture(width = 24, height = width, pointY = 13) {
  const graphic = {
    viewBox: { x: 0, y: 0, width: 24, height: 24 },
    shapes: [{ path: [{ type: 'move', to: { x: 3, y: 7 } }, { type: 'line', to: { x: 3, y: pointY } }],
      stroke: { width: 2, cap: 'round', join: 'round' } }],
  };
  return { source: { kind: 'path', graphic }, x: 10, y: 20, width, height,
    color: { r: 1, g: 1, b: 1, a: 1 } };
}

const layer = (icons, labels = []) => ({ rectangles: [], labels, icons });

test('path coverage cache follows content and resolution while tint and placement remain instance data', async (t) => {
  const { renderer, textures, buffers, uploads, writes } = await mockRaster(t);
  const icon = iconFixture();
  const graphic = icon.source.graphic;
  const prepare = (value, scale = 1) => renderer.prepare([{ rectangles: [], labels: [], icons: [value] }], scale, scale);
  prepare(icon);
  assert.equal(uploads.length, 1);
  assert.deepEqual(textures[0].size, [28, 28]);
  const moved = { ...icon, x: 100, y: 80, color: { r: 0.25, g: 0.5, b: 0.75, a: 0.5 } };
  prepare(moved);
  assert.equal(uploads.length, 1, 'tint and position reuse the existing coverage texture');
  assert.deepEqual(writes.at(-1), [98, 78, 28, 28, 0.25, 0.5, 0.75, 0.5, 1, 0, 0, 1]);
  prepare({ ...icon, source: { kind: 'path', graphic: structuredClone(graphic) } });
  assert.equal(uploads.length, 1, 'equal content reuses coverage across object identities');

  graphic.shapes[0].path[1].to.y = 14;
  prepare(icon);
  assert.equal(uploads.length, 2, 'editing a point produces new coverage');
  graphic.shapes[0].stroke.width = 3;
  prepare(icon);
  assert.equal(uploads.length, 3, 'editing stroke style produces new coverage');
  graphic.viewBox.x = 1;
  prepare(icon);
  assert.equal(uploads.length, 4, 'viewBox changes affect coverage');
  prepare(icon, 2);
  assert.equal(uploads.length, 5, 'backing resolution produces new coverage');
  assert.deepEqual(textures.at(-1).size, [52, 52]);
  prepare({ ...icon, width: 32 });
  assert.equal(uploads.length, 6, 'display size also affects coverage');

  const invalid = { ...graphic, shapes: [{ ...graphic.shapes[0], path: [{ type: 'line', to: { x: 4, y: 4 } }] }] };
  const writeCount = writes.length;
  prepare({ ...icon, source: { kind: 'path', graphic: invalid } });
  assert.equal(uploads.length, 6, 'invalid paths never reach rasterization');
  assert.equal(writes.length, writeCount, 'a skipped icon produces no instance upload');
  renderer.destroy();
  renderer.destroy();
  assert.ok(textures.every((texture) => texture.destroyed === 1));
  assert.ok(buffers.every((buffer) => buffer.destroyed === 1));
});

test('large edited icon coverage evicts by retained bytes before the entry limit and reuses idle frames', async (t) => {
  const { renderer, textures, uploads } = await mockRaster(t);
  const icons = Array.from({ length: 32 }, (_, index) => iconFixture(1020, 1020, index));
  const prepare = (value) => renderer.prepare([layer([value])], 1, 1);
  const liveBytes = () => textures.filter(texture => !texture.destroyed).reduce((sum, texture) => sum + texture.bytes, 0);
  for (const value of icons.slice(0, 8)) prepare(value);
  assert.equal(liveBytes(), 32 * 1024 * 1024, 'texture padding counts toward the byte budget');
  prepare(icons[0]);
  assert.equal(uploads.length, 8, 'reuse refreshes the least-recently-used ordering');
  prepare(icons[8]);
  assert.equal(textures[0].destroyed, 0);
  assert.equal(textures[1].destroyed, 1, 'the oldest unused entry is evicted despite fewer than 128 entries');
  for (const value of icons.slice(9)) {
    prepare(value);
    assert.ok(liveBytes() <= 32 * 1024 * 1024);
  }
  const count = uploads.length;
  for (let frame = 0; frame < 5; frame++) prepare(icons.at(-1));
  assert.equal(uploads.length, count, 'an unchanged enlarged preview does not upload again');
  renderer.destroy();
  renderer.destroy();
  assert.ok(textures.every(texture => texture.destroyed === 1));
});

test('visible entries are protected and overflow textures live only for their frame', async (t) => {
  const { renderer, textures, uploads } = await mockRaster(t);
  const cached = Array.from({ length: 8 }, (_, index) => iconFixture(1020, 1020, index));
  const prepare = (icons) => renderer.prepare([layer(icons)], 1, 1);
  prepare(cached);
  const overflow = iconFixture(1020, 1020, 50);
  prepare([...cached, overflow, overflow]);
  assert.equal(uploads.length, 9, 'duplicate transient coverage still shares one upload within its frame');
  assert.ok(textures.every(texture => texture.destroyed === 0), 'no texture used by this frame is evicted');
  prepare(cached);
  assert.equal(textures[8].destroyed, 1, 'transient coverage retires on the following prepare');
  assert.equal(uploads.length, 9, 'all protected cached entries remain reusable');

  const oversized = iconFixture(3000);
  prepare([oversized, oversized]);
  assert.equal(uploads.length, 10);
  assert.ok(textures.slice(0, 8).every(texture => texture.destroyed === 0), 'an uncacheable asset does not flush useful cache entries');
  assert.ok(textures[9].bytes > 32 * 1024 * 1024);
  prepare([]);
  assert.equal(textures[9].destroyed, 1, 'an individual oversized texture also remains transient');
  renderer.destroy();
  renderer.destroy();
  assert.ok(textures.every(texture => texture.destroyed === 1));
});

test('font invalidation releases retained byte accounting without evicting icon coverage', async (t) => {
  const { renderer, textures, uploads, fonts } = await mockRaster(t);
  const cached = Array.from({ length: 8 }, (_, index) => iconFixture(1020, 1020, index));
  const label = { text: 'large', font: '12px sans-serif', x: 0, y: 20, color: { r: 1, g: 1, b: 1, a: 1 } };
  renderer.prepare([layer(cached.slice(0, 7), [label])], 1, 1);
  assert.equal(uploads.length, 8);
  fonts.dispatchEvent(new Event('loadingdone'));
  renderer.prepare([layer(cached)], 1, 1);
  assert.equal(textures[7].destroyed, 1, 'the stale font coverage is released');
  assert.ok(textures.slice(0, 7).every(texture => texture.destroyed === 0));
  renderer.prepare([layer(cached)], 1, 1);
  assert.equal(uploads.length, 9, 'the freed bytes allow the eighth icon to stay cached');
  renderer.destroy();
  assert.ok(textures.every(texture => texture.destroyed === 1));
});

test('document text reuses coverage across camera movement and bounds its texture at high zoom', async (t) => {
  const { renderer, textures, writes } = await mockRaster(t);
  const label = { text: 'Title', font: '24px system-ui', x: 8, y: 12, color: { r: 1, g: 0, b: 0, a: 1 } };
  const prepare = (transform) => renderer.prepare([layer([], [{ ...label, transform }])], 2, 2);
  const rotated = { a: 0, b: 1, c: -1, d: 0, tx: 100, ty: 50 };
  prepare(rotated);
  const first = writes.at(-1);
  assert.deepEqual(first.slice(-4), [0, 1, -1, 0]);
  prepare({ ...rotated, tx: 110, ty: 45 });
  assert.equal(textures.length, 1);
  assert.deepEqual(writes.at(-1), [first[0] + 10, first[1] - 5, ...first.slice(2)]);
  const zoomed = { ...rotated, b: 8, c: -8 };
  prepare(zoomed);
  assert.equal(textures.length, 2);
  assert.ok(textures[1].size.every((extent) => extent <= 8192));
  assert.ok(textures[1].bytes <= 32 * 1024 * 1024);
  prepare(zoomed);
  assert.equal(textures.length, 2, 'the zoomed run stays cached on the next frame');
});

test('a very large canvas icon keeps its full size and reuses a bounded texture at high zoom', async (t) => {
  const { renderer, textures, writes } = await mockRaster(t);
  const icon = { ...iconFixture(1_000_000), transform: { a: 0, b: 8, c: -8, d: 0, tx: 12, ty: 4 } };
  renderer.prepare([layer([icon])], 2, 2);
  const first = writes.at(-1);
  assert.deepEqual(first.slice(-4), [0, 8, -8, 0]);
  assert.ok(first[2] >= icon.width && first[3] >= icon.height, 'the full local quad includes texture padding');
  assert.ok(textures[0].bytes <= 32 * 1024 * 1024);
  renderer.prepare([layer([{ ...icon, transform: { ...icon.transform, tx: 112 } }])], 2, 2);
  assert.equal(textures.length, 1);
  assert.deepEqual(writes.at(-1), [first[0] + 100, ...first.slice(1)]);
});
