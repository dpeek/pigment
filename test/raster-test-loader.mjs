import { extname } from 'node:path';
import { readFile } from 'node:fs/promises';

export function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && !extname(specifier)) return nextResolve(`${specifier}.ts`, context);
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.endsWith('.wgsl?raw')) {
    const file = new URL(url);
    file.search = '';
    return { format: 'module', source: `export default ${JSON.stringify(await readFile(file, 'utf8'))};`, shortCircuit: true };
  }
  return nextLoad(url, context);
}
