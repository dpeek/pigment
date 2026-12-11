import { DurableObject } from 'cloudflare:workers';

type Env = { SPIKE_TOKEN?: string };
const PORT = 8080;

export class Renderer extends DurableObject<Env> {
  private starting: Promise<void> | undefined;

  private async start(): Promise<void> {
    const container = this.ctx.container!;
    if (!container.running) {
      container.start({ image: container.images.base, instance: 'standard-2', enableInternet: false });
      this.ctx.waitUntil(container.monitor().catch(error => console.error('Renderer stopped', error)));
    }
    await container.setInactivityTimeout(45_000);
    const port = container.getTcpPort(PORT);
    for (let attempt = 0; attempt < 150; attempt++) {
      try {
        const response = await port.fetch('http://container/health', { signal: AbortSignal.timeout(1_000) });
        await response.body?.cancel();
        if (response.ok) return;
      } catch {
        // The container may still be starting.
      }
      await scheduler.wait(200);
    }
    throw new Error('Renderer failed to become ready.');
  }

  async fetch(): Promise<Response> {
    const container = this.ctx.container!;
    const started = Date.now();
    this.starting ??= this.start().finally(() => { this.starting = undefined; });
    await this.starting;
    const readyMs = Date.now() - started;
    const rendered = await container.getTcpPort(PORT).fetch('http://container/render.png');
    const response = new Response(rendered.body, rendered);
    response.headers.append('Server-Timing', `container-ready;dur=${readyMs}`);
    return response;
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (!env.SPIKE_TOKEN || request.headers.get('Authorization') !== `Bearer ${env.SPIKE_TOKEN}` ||
        url.pathname !== '/render.png' || request.method !== 'GET') return new Response('Not found', { status: 404 });
    const run = url.searchParams.get('run') ?? '1';
    if (!['1', '2', '3'].includes(run)) return new Response('Invalid run', { status: 400 });
    try {
      const { Renderer: renderers } = ctx.exports as { Renderer: DurableObjectNamespace<Renderer> };
      return await renderers.getByName(run).fetch(request);
    } catch (error) {
      console.error(error);
      return new Response('Renderer unavailable', { status: 503 });
    }
  },
};
