import { bindings, defineConfig, exports, triggers } from "cf/config";

const basePath = "/pigment";

export default defineConfig({
  accountId: "2b609a00c5274938a790ba00b5a9c873",
  worker: {
    name: "pigment",
    compatibilityDate: "2026-12-02",
    entrypoint: "./worker/index.ts",
    exports: {
      Artboard: exports.durableObject({ storage: "sqlite" }),
      Gallery: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      ASSETS: bindings.assets(),
      GALLERY_MODERATOR_TOKEN: bindings.secret(),
      BOARD_IMAGES: bindings.r2({ name: "pigment-board-images" }),
    },
    // The wildcard also matches the bare path with a query string. The Worker
    // forwards other paths that happen to start with the same characters.
    triggers: [
      triggers.fetch({ pattern: `dpeek.com${basePath}*`, zone: "dpeek.com" }),
    ],
    workersDev: false,
    previewUrls: false,
    assets: {
      basePath,
      notFoundHandling: "single-page-application",
      runWorkerFirst: [
        basePath,
        `${basePath}/b/*`,
        `${basePath}/gallery/*`,
        `${basePath}/api/*`,
      ],
    },
  },
});
