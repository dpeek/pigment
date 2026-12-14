/** Owns one GPU texture per registered image ID. The caller owns the source bitmaps. */
export function createImageAssets(
  device: GPUDevice,
  layout: GPUBindGroupLayout,
) {
  const entries = new Map<
    string,
    { texture: GPUTexture; bindGroup: GPUBindGroup }
  >();
  const sampler = device.createSampler({
    minFilter: "linear",
    magFilter: "linear",
  });
  let destroyed = false;

  return {
    register(assetId: string, source: ImageBitmap): void {
      if (destroyed)
        throw new Error("Cannot register an image on a destroyed renderer.");
      const { width, height } = source;
      const limit = device.limits.maxTextureDimension2D;
      if (width === 0 || height === 0 || width > limit || height > limit) {
        throw new RangeError(
          `Image dimensions must be between 1 and ${limit} pixels per side.`,
        );
      }

      const texture = device.createTexture({
        label: `Image: ${assetId}`,
        size: [width, height],
        format: "rgba8unorm",
        usage:
          GPUTextureUsage.COPY_DST |
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.RENDER_ATTACHMENT,
      });
      let bindGroup: GPUBindGroup;
      try {
        device.queue.copyExternalImageToTexture(
          { source },
          { texture, colorSpace: "srgb", premultipliedAlpha: true },
          [width, height],
        );
        bindGroup = device.createBindGroup({
          layout,
          entries: [
            { binding: 0, resource: texture.createView() },
            { binding: 1, resource: sampler },
          ],
        });
      } catch (error) {
        texture.destroy();
        throw error;
      }

      entries.get(assetId)?.texture.destroy();
      entries.set(assetId, { texture, bindGroup });
    },
    get(assetId: string): GPUBindGroup | undefined {
      return entries.get(assetId)?.bindGroup;
    },
    remove(assetId: string): void {
      entries.get(assetId)?.texture.destroy();
      entries.delete(assetId);
    },
    destroy(): void {
      destroyed = true;
      for (const { texture } of entries.values()) texture.destroy();
      entries.clear();
    },
  };
}
