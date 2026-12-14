import shader from "./shaders/glass-prefilter.wgsl?raw";
import type { Rect } from "./core/geometry";
import type { GpuTimer } from "./gpu-timer";

/** Work back from the coarsest bilinear reads to every texel the pyramid needs. */
function mipScissors(
  lens: Rect,
  footprint: number,
  width: number,
  height: number,
  last: number,
): Rect[] {
  const scissors: Rect[] = [];
  // Magnification pulls coordinates toward the center of the untrimmed lens.
  // Allow one footprint for refraction/dispersion and frost tap offsets, one
  // for anisotropic filtering and two backing pixels for edge coverage.
  const halo = 2 * footprint + 2;
  let left = lens.x - halo,
    top = lens.y - halo;
  let right = lens.x + lens.width + halo,
    bottom = lens.y + lens.height + halo;
  let sourceWidth = width,
    sourceHeight = height;
  for (let level = last; level >= 1; level--) {
    const mipWidth = Math.max(1, Math.floor(width / 2 ** level));
    const mipHeight = Math.max(1, Math.floor(height / 2 ** level));
    // Use the actual dimension ratio for odd-sized attachments. The extra texel
    // covers bilinear reads, including the downsample shader's ±0.75 texel taps.
    left = Math.max(
      0,
      Math.min(mipWidth - 1, Math.floor((left * mipWidth) / sourceWidth) - 1),
    );
    top = Math.max(
      0,
      Math.min(mipHeight - 1, Math.floor((top * mipHeight) / sourceHeight) - 1),
    );
    right = Math.min(
      mipWidth,
      Math.max(1, Math.ceil((right * mipWidth) / sourceWidth) + 1),
    );
    bottom = Math.min(
      mipHeight,
      Math.max(1, Math.ceil((bottom * mipHeight) / sourceHeight) + 1),
    );
    if (left === 0 && top === 0 && right === mipWidth && bottom === mipHeight)
      break;
    scissors[level] = {
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
    };
    sourceWidth = mipWidth;
    sourceHeight = mipHeight;
  }
  return scissors;
}

/** Each lens samples the current painter-ordered snapshot, including earlier lenses. */
export async function createGlassBackdrop(
  device: GPUDevice,
  format: GPUTextureFormat,
  layout: GPUBindGroupLayout,
) {
  const module = device.createShaderModule({
    label: "Glass backdrop prefilter",
    code: shader,
  });
  const pipeline = await device.createRenderPipelineAsync({
    label: "Prefilter glass backdrop",
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: "fullscreen" },
    fragment: { module, entryPoint: "downsample", targets: [{ format }] },
  });
  const linear = device.createSampler({
    minFilter: "linear",
    magFilter: "linear",
  });
  const filtered = device.createSampler({
    minFilter: "linear",
    magFilter: "linear",
    mipmapFilter: "linear",
    maxAnisotropy: 8,
  });
  const bind = (view: GPUTextureView, sampler: GPUSampler) =>
    device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: view },
        { binding: 1, resource: sampler },
      ],
    });
  let texture: GPUTexture | undefined;
  const levels: {
    view: GPUTextureView;
    source: GPUBindGroup;
    glass: GPUBindGroup;
  }[] = [];

  return {
    /** lensBounds is the whole transformed lens in target pixels, before viewport or frame clipping. */
    capture(
      encoder: GPUCommandEncoder,
      target: GPUTexture,
      footprint: number,
      timer: GpuTimer,
      lensBounds?: Rect,
    ): GPUBindGroup {
      const { width, height } = target;
      if (texture?.width !== width || texture.height !== height) {
        texture?.destroy();
        levels.length = 0;
        texture = device.createTexture({
          label: "Liquid glass backdrop",
          size: [width, height],
          format,
          mipLevelCount: 1 + Math.floor(Math.log2(Math.max(width, height))),
          usage:
            GPUTextureUsage.COPY_DST |
            GPUTextureUsage.TEXTURE_BINDING |
            GPUTextureUsage.RENDER_ATTACHMENT,
        });
      }
      const last =
        footprint > 1
          ? Math.min(texture.mipLevelCount - 1, Math.ceil(Math.log2(footprint)))
          : 0;
      while (levels.length <= last) {
        const index = levels.length;
        const view = texture.createView({
          baseMipLevel: index,
          mipLevelCount: 1,
        });
        // Limit sampling to the levels refreshed for this lens. Higher levels can
        // still contain an earlier lens's snapshot.
        const glassView = texture.createView({ mipLevelCount: index + 1 });
        levels.push({
          view,
          source: bind(view, linear),
          glass: bind(glassView, index === 0 ? linear : filtered),
        });
      }
      encoder.copyTextureToTexture({ texture: target }, { texture }, [
        width,
        height,
      ]);
      const scissors =
        lensBounds && mipScissors(lensBounds, footprint, width, height, last);
      for (let index = 1; index <= last; index++) {
        const scissor = scissors?.[index];
        const pass = encoder.beginRenderPass({
          label: "Downsample glass backdrop",
          timestampWrites: timer.timestampWrites(),
          colorAttachments: [
            {
              view: levels[index].view,
              loadOp: scissor ? "load" : "clear",
              clearValue: [0, 0, 0, 0],
              storeOp: "store",
            },
          ],
        });
        if (scissor)
          pass.setScissorRect(
            scissor.x,
            scissor.y,
            scissor.width,
            scissor.height,
          );
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, levels[index - 1].source);
        pass.draw(3);
        pass.end();
      }
      return levels[last].glass;
    },
    destroy() {
      texture?.destroy();
      levels.length = 0;
    },
  };
}
