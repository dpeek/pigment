import { defineConfig, defineContainer, exports } from 'cf/config';

const name = process.env.PIGMENT_SPIKE_NAME;
if (!name || !/^pigment-render-spike-[a-z0-9-]+$/.test(name)) throw new Error('Set a unique PIGMENT_SPIKE_NAME.');

const renderer = defineContainer({
  name, schedulingPolicy: 'durable-object', images: { base: { dockerfile: './Dockerfile' } },
});

export default defineConfig({
  containers: [renderer],
  worker: {
    name, entrypoint: './worker.ts', compatibilityDate: '2026-12-02', workersDev: true, previewUrls: false,
    assets: { runWorkerFirst: true },
    exports: { Renderer: exports.durableObject({ storage: 'sqlite', container: renderer }) },
  },
});
