import test from 'node:test';
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { writeBoardStore } from '../src/board/store.ts';
import { emptyBoardScene } from '../src/board/document.ts';

let transport, replica, latest;
class TestSocket extends EventTarget {
  constructor(url) {
    super();
    this.url = url;
    transport = this;
  }
  close() { this.dispatchEvent(new Event('close')); }
}
mock.module('partysocket/ws', () => ({ default: TestSocket }));
mock.module('tinybase/synchronizers/synchronizer-ws-client', () => ({
  async createWsSynchronizer(store) {
    replica = store;
    return {
      async startAutoLoad() { writeBoardStore(store, latest.scene, latest.revision); },
      destroy() {},
    };
  },
}));
const { connectBoard, openBoard, requestViewLink, subscribeBoardView } = await import('../src/board/client.ts');

function installGlobal(t, key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  });
}

test('a view session ignores queued edits and catches up after a reconnect', async (t) => {
  const origin = 'https://pigment.test';
  const pathname = '/b/board/view-token';
  installGlobal(t, 'location', new URL(pathname, origin));
  const pending = JSON.stringify([{ requestId: 'old-edit', operations: [{ op: 'delete', id: 'shape' }] }]);
  const storageCalls = [];
  installGlobal(t, 'sessionStorage', {
    getItem(key) { storageCalls.push(key); return pending; },
    setItem(key) { storageCalls.push(key); }, removeItem(key) { storageCalls.push(key); },
  });
  const requests = [];
  const scene = emptyBoardScene();
  const syncUrl = pathname + '/sync';
  installGlobal(t, 'fetch', async (url, options) => {
    requests.push([url, options?.method ?? 'GET']);
    return Response.json({ access: 'view', scene, revision: 2, syncUrl });
  });
  const board = await openBoard();
  assert.deepEqual(board, { access: 'view', scene, revision: 2, syncUrl });
  const published = [], statuses = [];
  const controller = new AbortController();
  t.after(() => controller.abort());
  assert.throws(() => connectBoard(board, () => {}, () => {}, controller.signal), /edit link/);
  const subscription = subscribeBoardView(board, value => published.push(value), value => statuses.push(value), controller.signal);
  assert.equal(subscription, undefined);
  assert.equal(transport.url, 'wss://pigment.test' + syncUrl);
  assert.deepEqual(statuses, ['Connecting…']);

  latest = { scene, revision: 2 };
  transport.dispatchEvent(new Event('open'));
  await Bun.sleep(0);
  assert.deepEqual(statuses, ['Connecting…', 'Live']);
  assert.deepEqual(published, []);
  const added = { ...scene, children: [{ id: 'a', type: 'rect', x: 0, y: 0, width: 30, height: 30 }] };
  writeBoardStore(replica, added, 3);
  assert.deepEqual(published, [added]);
  transport.close();
  assert.equal(statuses.at(-1), 'Reconnecting…');
  latest = { scene, revision: 4 };
  transport.dispatchEvent(new Event('open'));
  await Bun.sleep(0);
  assert.deepEqual(published, [added, scene]);
  assert.equal(statuses.at(-1), 'Live');

  controller.abort();
  writeBoardStore(replica, added, 5);
  assert.deepEqual(published, [added, scene]);
  assert.deepEqual(requests, [[pathname + '?view=scene', 'GET']]);
  assert.deepEqual(storageCalls, []);
});

test('requesting a view link uses the edit capability and returns an absolute same-origin URL', async (t) => {
  const origin = 'https://pigment.test';
  installGlobal(t, 'location', new URL('/b/board/edit-token', origin));
  const board = { access: 'edit', viewLinkUrl: '/b/board/edit-token/view-link' };
  const requests = [];
  let url = '/b/board/view-token';
  installGlobal(t, 'fetch', async (endpoint, options) => {
    requests.push([endpoint, options.method]);
    return Response.json({ url });
  });
  assert.equal(await requestViewLink(board), origin + url);
  assert.deepEqual(requests, [[origin + board.viewLinkUrl, 'POST']]);
  url = 'https://elsewhere.test/b/id/token';
  await assert.rejects(requestViewLink(board), /different site/);
});
