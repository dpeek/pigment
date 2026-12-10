import { test, expect } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { createMergeableStore } from 'tinybase/mergeable-store';
import { createWsSynchronizer } from 'tinybase/synchronizers/synchronizer-ws-client';

async function waitFor(check) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await Bun.sleep(10);
  }
  throw new Error('Timed out waiting for the synchronized board.');
}

test('edit and view links share durable board updates and enforce role-specific HTTP access', async () => {
  const files = await Bun.build({ entrypoints: ['worker/index.ts'], target: 'browser', external: ['cloudflare:workers'] });
  if (!files.success) throw new AggregateError(files.logs, 'Could not bundle worker');
  const appHtml = await Bun.file('index.html').text();
  const config = {
    name: 'pigment', compatibilityDate: '2026-12-02',
    manifest: { mainModule: 'index.js', modulesRoot: process.cwd(), modules: {
      'index.js': { type: 'esm', contents: await files.outputs[0].text() },
    } },
    exports: { Artboard: { type: 'durable-object', storage: 'sqlite' } },
    env: { ASSETS: { type: 'node-handler', handler(request, response) {
      if (request.url !== '/pigment/') { response.writeHead(404).end(); return; }
      response.setHeader('Content-Type', 'text/html');
      response.end(appHtml);
    } } },
  };
  const directory = await mkdtemp(join(tmpdir(), 'pigment-worker-'));
  const start = () => new Miniflare({ resourcePersistencePath: directory, workers: [{ config, dev: {} }] });
  let runtime = start();
  let origin = (await runtime.ready).origin;
  const store = createMergeableStore();
  let socket, sync;
  async function connect(path) {
    socket = new WebSocket(origin.replace('http:', 'ws:') + path);
    sync = await createWsSynchronizer(store, socket);
    await sync.startSync();
  }
  async function disconnect() {
    await sync?.destroy();
    socket?.close();
    sync = undefined;
  }
  const post = (path, body) => fetch(origin + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const browse = (path) => fetch(origin + path, { headers: { Accept: 'text/html' } });
  try {
    const home = await fetch(origin + '/pigment?demo=glass', { redirect: 'manual' });
    expect(home.status).toBe(308);
    expect(home.headers.get('location')).toBe(origin + '/pigment/?demo=glass');
    expect((await post('/api/boards')).status).toBe(404);
    const create = await post('/pigment/api/boards');
    expect(create.status).toBe(201);
    const { url } = await create.json();
    expect(url).toMatch(/^\/pigment\/b\//);
    expect(create.headers.get('location')).toBe(url);
    const snapshot = await (await fetch(origin + url)).json();
    expect(snapshot.schemaVersion).toBe(2);
    expect(snapshot.access).toBe('edit');
    expect(snapshot.layers).toEqual([]);
    expect(snapshot.schemaUrl).toBe('/pigment/api/boards/schema');
    expect((await fetch(origin + snapshot.schemaUrl)).status).toBe(200);
    const otherToken = url.slice(0, url.lastIndexOf('/') + 1) + crypto.randomUUID();
    expect((await fetch(origin + otherToken)).status).toBe(404);
    expect((await post(otherToken + '/operations', {})).status).toBe(404);
    expect((await browse(otherToken + '?view=agent')).status).toBe(404);
    const editHtml = await browse(url);
    expect(editHtml.headers.get('link')).toContain(`<${url}?view=agent>; rel="help"`);
    expect(await editHtml.text()).toContain('<div id="board-header">');
    const editGuide = await browse(url + '?view=agent');
    expect(editGuide.headers.get('content-type')).toContain('text/html');
    expect(editGuide.headers.get('referrer-policy')).toBe('no-referrer');
    const instructions = await editGuide.text();
    expect(instructions).toContain('This link grants edit access');
    expect(instructions).toContain(`href="${snapshot.schemaUrl}"`);
    expect(instructions).toContain('operationsUrl');
    expect(instructions).toContain(`href="${url}?format=json"`);
    expect(await (await browse(url + '?format=json')).json()).toEqual(snapshot);
    await connect(snapshot.syncUrl);
    await waitFor(() => store.getValue('revision') === 0);
    await disconnect();
    const [firstShare, secondShare] = await Promise.all([post(snapshot.viewLinkUrl), post(snapshot.viewLinkUrl)]);
    const { url: viewerUrl } = await firstShare.json();
    expect(await secondShare.json()).toEqual({ url: viewerUrl });
    expect(viewerUrl).toMatch(/^\/pigment\/b\//);
    expect(viewerUrl).not.toBe(url);
    const viewer = await (await fetch(origin + viewerUrl)).json();
    expect(viewer).toMatchObject({ access: 'view', layers: [] });
    expect(viewer.operationsUrl).toBeUndefined();
    expect(viewer.viewLinkUrl).toBeUndefined();
    expect(JSON.stringify(viewer)).not.toContain(url.split('/').pop());
    const html = await browse(viewerUrl);
    expect(html.status).toBe(200);
    expect(html.headers.get('content-type')).toContain('text/html');
    expect(html.headers.get('link')).not.toContain(url.split('/').pop());
    expect(html.headers.get('link')).toContain(`<${viewerUrl}?view=agent>; rel="help"`);
    expect(await html.text()).toContain('href="?view=agent"');
    const viewerGuide = await (await browse(viewerUrl + '?view=agent')).text();
    expect(viewerGuide).toContain('This link grants read-only access');
    expect(viewerGuide).toContain(`href="${viewerUrl}?view=scene&amp;format=json"`);
    expect(viewerGuide).not.toContain('operationsUrl');
    expect(viewerGuide).not.toContain(url.split('/').pop());
    expect(await (await browse(viewer.sceneUrl + '&format=json')).json()).toMatchObject({ access: 'view', scene: { children: [] } });
    expect((await post(viewerUrl + '/view-link')).status).toBe(403);
    await connect(viewer.syncUrl);
    const insert = { requestId: 'insert', baseRevision: 0, operations: [
      { op: 'create', parentId: null, node: { type: 'frame', id: 'card-frame', x: 320, y: 160, width: 180, height: 100 } },
      { op: 'create', parentId: 'card-frame', node: { type: 'rect', id: 'card', x: 16, y: 16 } },
    ] };
    const { operationsUrl } = snapshot;
    expect((await post(viewerUrl + '/operations', insert)).status).toBe(403);
    const inserted = await post(operationsUrl, insert);
    expect(inserted.status).toBe(200);
    expect((await inserted.json()).scene.children[0]).toMatchObject({ x: 320, y: 160, children: [{ x: 16, y: 16 }] });
    await waitFor(() => store.getCell('layers', ':card', 'width') === 100);
    expect(store.getCell('layers', ':card-frame', 'transform')).toMatchObject({ tx: 320, ty: 160 });
    expect((await post(operationsUrl, insert)).status).toBe(200);
    expect((await post(operationsUrl, { ...insert, requestId: 'stale' })).status).toBe(409);
    const edits = [{ x: 48 }, { name: 'Label' }];
    const concurrent = await Promise.all(edits.map((values, i) => post(operationsUrl, {
      requestId: `edit-${i}`, operations: [{ op: 'set', id: 'card', values }],
    })));
    expect(concurrent.map(response => response.status)).toEqual([200, 200]);
    const { scene } = await (await fetch(origin + snapshot.sceneUrl)).json();
    expect(scene.children[0].children[0]).toMatchObject({ x: 48, name: 'Label' });
    const remove = { requestId: 'remove', operations: [{ op: 'delete', id: 'card-frame' }] };
    expect((await post(operationsUrl, { ...remove, requestId: 'insert' })).status).toBe(409);
    const invalid = { requestId: 'bad', operations: [...remove.operations, { op: 'delete', id: 'missing' }] };
    expect((await post(operationsUrl, invalid)).status).toBe(422);
    expect((await (await fetch(origin + snapshot.sceneUrl)).json()).scene.children).toHaveLength(1);
    // A direct socket edit is refused on the server and corrected on the originating peer.
    store.setCell('layers', ':card', 'width', 999);
    await waitFor(() => store.getCell('layers', ':card', 'width') === 100);
    await disconnect();
    expect((await post(operationsUrl, remove)).status).toBe(200);
    await runtime.dispose();
    runtime = start();
    origin = (await runtime.ready).origin;
    // The stale client retains the deleted row until it sees the persisted deletion stamp.
    expect(store.hasRow('layers', ':card')).toBe(true);
    expect((await (await post(snapshot.viewLinkUrl)).json()).url).toBe(viewerUrl);
    expect(await (await fetch(origin + viewer.sceneUrl)).json()).toMatchObject({ access: 'view', scene: { children: [] } });
    await connect(viewer.syncUrl);
    await waitFor(() => store.getValue('revision') === 4 && !store.hasRow('layers', ':card'));
    const retried = await fetch(origin + operationsUrl, { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(insert) });
    expect(await retried.json()).toEqual({ revision: 4, appliedRevision: 1 });
    expect((await (await fetch(origin + snapshot.sceneUrl)).json()).scene.children).toEqual([]);
  } finally {
    await disconnect();
    await runtime.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}, 15000);
