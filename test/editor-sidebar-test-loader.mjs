import { readFile } from 'node:fs/promises';
export { resolve } from './raster-test-loader.mjs';

export async function load(url, context, nextLoad) {
  if (url.endsWith('?raw')) {
    const file = new URL(url);
    file.search = '';
    return { format: 'module', source: `export default ${JSON.stringify(await readFile(file, 'utf8'))};`, shortCircuit: true };
  }
  return nextLoad(url, context);
}
