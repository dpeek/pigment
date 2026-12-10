import { bindings, defineConfig, exports } from 'cf/config';

export default defineConfig({
  accountId: '2b609a00c5274938a790ba00b5a9c873',
  worker: {
    name: 'pigment',
    compatibilityDate: '2026-12-02',
    entrypoint: './worker/index.ts',
    exports: { Artboard: exports.durableObject({ storage: 'sqlite' }) },
    env: { ASSETS: bindings.assets() },
    assets: { notFoundHandling: 'single-page-application', runWorkerFirst: ['/b/*', '/api/*'] },
  },
});
