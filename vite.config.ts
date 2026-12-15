import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";
import { legacyPath } from "./src/base-path.ts";

export default defineConfig(({ mode }) => ({
  base: mode === "development" ? legacyPath + "/" : "/",
  plugins: [cloudflare()],
}));
