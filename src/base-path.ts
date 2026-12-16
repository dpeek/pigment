export const legacyPath = "/pigment";
export const legacyHost = "dpeek.com";
export const appHost = "gpui.app";

// Only the old site's Recent recovery page still runs under a subpath.
export const basePath =
  globalThis.location?.hostname === legacyHost ? legacyPath : "";
