import assert from "node:assert/strict";
import test from "node:test";
import { createImageAssets } from "../src/image-assets.ts";

test("image IDs reuse their uploads and a failed replacement leaves the previous texture live", (t) => {
  if (!globalThis.GPUTextureUsage) {
    globalThis.GPUTextureUsage = {
      COPY_DST: 2,
      TEXTURE_BINDING: 4,
      RENDER_ATTACHMENT: 16,
    };
    t.after(() => {
      delete globalThis.GPUTextureUsage;
    });
  }
  const textures = [];
  const device = {
    limits: { maxTextureDimension2D: 256 },
    queue: { copyExternalImageToTexture: t.mock.fn() },
    createSampler: () => ({}),
    createTexture() {
      const texture = { createView: () => ({}), destroy: t.mock.fn() };
      textures.push(texture);
      return texture;
    },
    createBindGroup: () => ({}),
  };
  const registry = createImageAssets(device, {});
  const bitmap = { width: 16, height: 32, close: t.mock.fn() };
  registry.register("cover", bitmap);
  const original = registry.get("cover");
  assert.ok(original);
  assert.equal(registry.get("cover"), original);
  const upload = device.queue.copyExternalImageToTexture.mock;
  assert.equal(upload.callCount(), 1);
  assert.deepEqual(upload.calls[0].arguments, [
    { source: bitmap },
    { texture: textures[0], colorSpace: "srgb", premultipliedAlpha: true },
    [16, 32],
  ]);

  upload.mockImplementationOnce(() => {
    throw new Error("Image copy failed");
  });
  assert.throws(() => registry.register("cover", bitmap), /Image copy failed/);
  assert.equal(textures[1].destroy.mock.callCount(), 1);
  assert.equal(textures[0].destroy.mock.callCount(), 0);
  assert.equal(registry.get("cover"), original);

  registry.register("cover", bitmap);
  assert.notEqual(registry.get("cover"), original);
  assert.equal(textures[0].destroy.mock.callCount(), 1);
  registry.remove("cover");
  assert.equal(registry.get("cover"), undefined);
  assert.equal(textures[2].destroy.mock.callCount(), 1);

  registry.register("poster", bitmap);
  registry.destroy();
  registry.destroy();
  assert.equal(registry.get("poster"), undefined);
  assert.equal(textures[3].destroy.mock.callCount(), 1);
  assert.throws(() => registry.register("cover", bitmap), /destroyed/);
  assert.equal(bitmap.close.mock.callCount(), 0);
});
