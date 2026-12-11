import { resolve } from 'node:path';
import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => {
  const root = import.meta.dirname;
  return mode === 'hosted' ? {
    root, publicDir: false, build: { outDir: 'dist/hosted' },
    plugins: [cloudflare({ configPath: resolve(root, 'cloudflare.config.ts'), types: { generate: false } })],
  } : {
    root, publicDir: resolve(root, '../../public'), build: { outDir: 'dist/browser' },
  };
});
