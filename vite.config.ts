import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';
import { basePath } from './src/base-path.ts';

export default defineConfig({ base: `${basePath}/`, plugins: [cloudflare()] });
