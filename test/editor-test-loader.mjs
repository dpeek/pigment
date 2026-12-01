import { extname } from 'node:path';
import { readFile } from 'node:fs/promises';

const editorUrl = new URL('../src/editor/editor.ts', import.meta.url).href;

// Scoped to the controller test's Node worker; other suites keep normal imports.
export function resolve(specifier, context, nextResolve) {
  if (context.parentURL === editorUrl && specifier === './view') {
    return { url: new URL('./editor-view-stub.mjs', import.meta.url).href, shortCircuit: true };
  }
  // Vite resolves these source imports; Node's type stripper needs the extension.
  if (specifier.startsWith('.') && !extname(specifier)) return nextResolve(`${specifier}.ts`, context);
  return nextResolve(specifier, context);
}

// Match Vite's raw SVG imports so controller tests use the real cursor artwork.
export async function load(url, context, nextLoad) {
  if (url.endsWith('.svg?raw')) {
    const file = new URL(url);
    file.search = '';
    const source = await readFile(file, 'utf8');
    return { format: 'module', source: `export default ${JSON.stringify(source)};`, shortCircuit: true };
  }
  return nextLoad(url, context);
}
