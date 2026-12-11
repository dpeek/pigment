import { decodeBoardScene } from '../../src/board/scene.ts';
import { createBundledGlyphFonts } from '../../src/bundled-glyph-fonts.ts';
import type { SolidPaint } from '../../src/core/paint.ts';
import { createRenderer } from '../../src/renderer.ts';
import { mapNodes } from '../../src/editor/scene-tree.ts';
import { refreshTextBounds, setDocumentTextFaces } from '../../src/text-layout.ts';

const WIDTH = 960;
const HEIGHT = 540;
const solid = (r: number, g: number, b: number): SolidPaint => ({ type: 'solid', color: { r: r / 255, g: g / 255, b: b / 255, a: 1 } });
const paper = solid(244, 234, 216);
const pale = solid(231, 250, 236);
const mint = solid(141, 235, 197);
const imageId = 'fixture';

const scene = decodeBoardScene({ background: paper, children: [{
  id: 'frame', type: 'frame', x: 32, y: 32, width: 896, height: 476, cornerRadius: 36, clipContent: true,
  fill: { type: 'linear-gradient', start: { x: 0, y: 0 }, end: { x: 896, y: 476 },
    colors: [solid(25, 72, 63).color, solid(16, 29, 56).color] },
  children: [
    { id: 'cover', type: 'rect', x: 496, y: -16, width: 416, height: 508,
      fill: { type: 'image', assetId: imageId, fit: 'cover' } },
    { id: 'glass', type: 'rect', x: 560, y: 250, width: 248, height: 134, cornerRadius: 25,
      fill: { type: 'liquid-glass', color: pale.color, lens: { frost: 3, rim: 0.65 } } },
    { id: 'mark', type: 'icon', iconId: 'rotation', x: 50, y: 42, width: 28, height: 28, fill: mint },
    { id: 'edition', type: 'text', text: 'FIELD NOTES   /   008', x: 91, y: 49, width: 280, height: 30,
      fontFamily: 'katagami-mono', fontSize: 17, fontWeight: 650, fill: mint },
    { id: 'title', type: 'text', text: 'Tidal\nAtlas', x: 49, y: 120, width: 400, height: 204,
      fontFamily: 'katagami-serif', fontSize: 102, lineHeight: 97, fontWeight: 550, fill: pale },
    { id: 'caption', type: 'text', text: 'Patterns from a changing coast', x: 54, y: 391, width: 410, height: 34,
      fontSize: 23, fill: pale },
    { id: 'plate', type: 'text', text: 'PLATE 02', x: 588, y: 277, width: 180, height: 30,
      fontFamily: 'katagami-mono', fontSize: 24, fontWeight: 650, fill: solid(16, 29, 56) },
  ],
}] });

// Supply an owned render target to the existing renderer so capture never depends on the compositor.
function textureCanvas(canvas: HTMLCanvasElement) {
  let config: GPUCanvasConfiguration;
  let texture: GPUTexture | undefined;
  const context = {
    configure(next: GPUCanvasConfiguration) { config = next; },
    getCurrentTexture() {
      return texture ??= config.device.createTexture({
        size: [WIDTH, HEIGHT], format: config.format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });
    },
    unconfigure() { texture?.destroy(); texture = undefined; },
  };
  return {
    canvas: new Proxy(canvas, {
      get(target, key) { return key === 'getContext' ? () => context : Reflect.get(target, key, target); },
      set(target, key, value) { return Reflect.set(target, key, value, target); },
    }),
    async read(): Promise<ImageData> {
      if (!texture) throw new Error('The renderer did not produce a texture.');
      const { device, format } = config;
      const stride = Math.ceil(WIDTH * 4 / 256) * 256;
      const buffer = device.createBuffer({ size: stride * HEIGHT, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      try {
        const commands = device.createCommandEncoder();
        commands.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: stride }, [WIDTH, HEIGHT]);
        device.queue.submit([commands.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const data = new ImageData(WIDTH, HEIGHT);
        const bytes = new Uint8Array(buffer.getMappedRange());
        for (let y = 0; y < HEIGHT; y++) data.data.set(bytes.subarray(y * stride, y * stride + WIDTH * 4), y * WIDTH * 4);
        if (format === 'bgra8unorm') {
          for (let i = 0; i < data.data.length; i += 4) {
            const blue = data.data[i];
            data.data[i] = data.data[i + 2];
            data.data[i + 2] = blue;
          }
        }
        return data;
      } finally {
        buffer.destroy();
      }
    },
  };
}

async function coverImage(): Promise<ImageBitmap> {
  const source = new OffscreenCanvas(416, 508);
  const paint = source.getContext('2d')!;
  paint.fillStyle = '#e4ae70';
  paint.fillRect(0, 0, 416, 508);
  for (const [radius, color] of [[316, '#cf745d'], [262, '#edc67f'], [214, '#4f947e'], [162, '#254b5e'], [112, '#a5ca98'], [65, '#eed79a']] as const) {
    paint.beginPath();
    paint.fillStyle = color;
    paint.ellipse(227, 254, radius, radius * 0.78, -0.71, 0, 2 * Math.PI);
    paint.fill();
  }
  return createImageBitmap(await source.convertToBlob());
}

async function initialize() {
  const started = performance.now();
  let adapter: GPUAdapter | null = null;
  for (let attempt = 0; attempt < 20 && !adapter; attempt++) {
    adapter = await navigator.gpu?.requestAdapter() ?? null;
    if (!adapter) await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!adapter) throw new Error('Chromium did not expose a WebGPU adapter.');
  const fonts = createBundledGlyphFonts(new AbortController().signal, () => {});
  const families = ['katagami-sans', 'katagami-mono', 'katagami-serif'] as const;
  await Promise.all(families.map(family => fonts.load(family)));
  if (families.some(family => !fonts.faces[family])) throw new Error('A bundled outline font did not load.');
  setDocumentTextFaces(fonts.faces);
  const laidOut = { ...scene, children: mapNodes(scene.children, node => node.type === 'text' ? refreshTextBounds(node) : node) };
  const target = textureCanvas(document.querySelector('canvas')!);
  const errors: string[] = [];
  const renderer = await createRenderer(target.canvas, error => errors.push(error.message), { pixelRatio: 1 });
  const cover = await coverImage();
  try { renderer.registerImage(imageId, cover); } finally { cover.close(); }
  return { adapter: adapter.info.architecture, target, renderer, laidOut, errors, initMs: performance.now() - started };
}

let ready: ReturnType<typeof initialize> | undefined;
Object.assign(window, {
  async renderFixture() {
    const coldPage = !ready;
    const { adapter, target, renderer, laidOut, errors, initMs } = await (ready ??= initialize());
    const started = performance.now();
    renderer.render(laidOut);
    const pixels = await target.read();
    if (errors.length) throw new Error(errors.join('\n'));
    const readbackMs = performance.now() - started;
    const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
    canvas.getContext('2d')!.putImageData(pixels, 0, 0);
    const png = await canvas.convertToBlob();
    const bytes = new Uint8Array(await png.arrayBuffer());
    return { png: bytes.toBase64(), adapter, coldPage, initMs, readbackMs, renderMs: performance.now() - started };
  },
});
