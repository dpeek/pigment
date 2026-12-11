import puppeteer from 'puppeteer-core';

type CapturedFrame = { png: string; adapter: string; coldPage: boolean; initMs: number; readbackMs: number; renderMs: number };
const port = Number(Bun.env.PORT ?? 8080);
const executablePath = Bun.env.PIGMENT_SPIKE_CHROMIUM ?? '/usr/bin/chromium';
const linux = process.platform === 'linux';
const software = [
  '--enable-features=Vulkan', '--use-angle=vulkan', '--use-vulkan=swiftshader',
  '--use-webgpu-adapter=swiftshader', '--disable-vulkan-surface',
];

async function startBrowser() {
  const started = performance.now();
  const browser = await puppeteer.launch({
    executablePath, headless: true, pipe: true, timeout: 30_000, protocolTimeout: 45_000,
    args: ['--enable-unsafe-webgpu', ...(linux ? software : []), ...(linux && process.getuid?.() === 0 ? ['--no-sandbox'] : [])],
  });
  try {
    const page = await browser.newPage();
    page.on('pageerror', error => console.error(error));
    await page.goto(`http://127.0.0.1:${port}/fixture`, { waitUntil: 'load' });
    await page.waitForFunction(() => 'renderFixture' in window);
    return { browser, page, browserMs: performance.now() - started };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

let activeBrowser: Awaited<ReturnType<typeof startBrowser>> | undefined;
let rendering = false;
const server = Bun.serve({
  hostname: '0.0.0.0', port, idleTimeout: 65,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/health') return new Response('ready');
    if (pathname === '/fixture') return new Response(Bun.file('./dist/index.html'));
    if (pathname.startsWith('/assets/') || pathname.startsWith('/fonts/')) {
      const file = Bun.file(`./dist${pathname}`);
      if (await file.exists()) return new Response(file);
    }
    if (pathname !== '/render.png') return new Response('Not found', { status: 404 });
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
    if (rendering) return new Response('Renderer occupied', { status: 429 });
    rendering = true;
    try {
      if (!activeBrowser?.browser.connected) activeBrowser = await startBrowser();
      const captured = await activeBrowser.page.evaluate(() => (window as unknown as {
        renderFixture(): Promise<CapturedFrame>;
      }).renderFixture());
      const timings = [
        ...(captured.coldPage ? [['browser', activeBrowser.browserMs], ['init', captured.initMs]] as const : []),
        ['render', captured.renderMs], ['readback', captured.readbackMs],
      ] as const;
      return new Response(Buffer.from(captured.png, 'base64'), { headers: {
        'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'X-WebGPU-Adapter': captured.adapter,
        'X-Render-State': captured.coldPage ? 'cold' : 'warm',
        'Server-Timing': timings.map(([name, duration]) => `${name};dur=${duration.toFixed(1)}`).join(', '),
      } });
    } catch (error) {
      console.error(error);
      await activeBrowser?.browser.close().catch(() => {});
      activeBrowser = undefined;
      return new Response(String(error), { status: 500 });
    } finally {
      rendering = false;
    }
  },
});
console.log(`Pigment render spike listening on ${server.port}`);
