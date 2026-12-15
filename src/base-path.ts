export const legacyPath = "/pigment";
export const legacyHost = "dpeek.com";
export const appHost = "gpui.app";

// Vite builds for the domain root. The old site's Recent list and the
// development runner both use paths stored under the original mount.
export const basePath =
  import.meta.env?.BASE_URL === "/" &&
  globalThis.location?.hostname !== legacyHost
    ? ""
    : legacyPath;
