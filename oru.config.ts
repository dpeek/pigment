import { defineConfig } from "@orumai/devtools";

export default defineConfig({
  // Keep generated assets and standalone experiments outside the app checks.
  files: [
    "src",
    "test",
    "worker",
    "tools/runner-session.ts",
    "index.html",
    "package.json",
    "tsconfig.json",
    "cloudflare.config.ts",
    "vite.config.ts",
    "oru.config.ts",
  ],
  // Pigment checks the app and Worker separately and isolates each test file.
  scripts: { check: "check", test: "test" },
  verify: { append: ["build:app"] },
});
