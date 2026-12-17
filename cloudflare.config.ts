import { bindings, defineConfig, exports, triggers } from "cf/config";

const legacyPath = "/pigment";

export default defineConfig({
  accountId: "2b609a00c5274938a790ba00b5a9c873",
  worker: {
    name: "pigment",
    compatibilityDate: "2026-12-02",
    entrypoint: "./worker/index.ts",
    exports: {
      Account: exports.durableObject({ storage: "sqlite" }),
      Artboard: exports.durableObject({ storage: "sqlite" }),
      BoardLink: exports.durableObject({ storage: "sqlite" }),
      BrowserSession: exports.durableObject({ storage: "sqlite" }),
      Gallery: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      ASSETS: bindings.assets(),
      GALLERY_MODERATOR_TOKEN: bindings.secret(),
      BOARD_IMAGES: bindings.r2({ name: "pigment-board-images" }),
    },
    domains: ["gpui.app"],
    // Route the old mount (including queries on the bare path) through the
    // same Worker. Unrelated dpeek.com paths fall through to the main site.
    triggers: [
      triggers.fetch({ pattern: `dpeek.com${legacyPath}*`, zone: "dpeek.com" }),
    ],
    workersDev: false,
    previewUrls: false,
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: [
        `${legacyPath}*`,
        "/agent",
        "/b/*",
        "/gallery/*",
        "/api/*",
      ],
    },
  },
});
