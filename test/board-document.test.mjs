import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBoardOperations, diffBoardScenes, emptyBoardScene } from '../src/board/document.ts';

const create = (node, parentId = null, beforeId = null) => ({ op: 'create', parentId, beforeId, node });
const rect = (id) => ({ id, type: 'rect' });
const frame = (id) => ({ id, type: 'frame', x: 0, y: 0, width: 100, height: 100 });
const gold = { type: 'solid', color: { r: 1, g: 0.8, b: 0.3, a: 1 } };

test('create, set, move and delete apply atomically without sharing mutable input', () => {
  const empty = emptyBoardScene();
  const scene = applyBoardOperations(empty, [create(frame('card')), create(rect('stripe'), 'card')]);
  const board = applyBoardOperations(scene, [
    { op: 'set', id: 'stripe', values: { width: 12, fill: gold } },
    { op: 'move', id: 'stripe', parentId: null, beforeId: 'card' },
    { op: 'delete', id: 'card' },
    { op: 'set', id: null, values: { background: gold } },
  ]);
  assert.deepEqual(board.children.map(({ id }) => id), ['stripe']);
  assert.deepEqual(board.children[0].fill, gold);
  assert.deepEqual(board.background, gold);
  assert.notEqual(board.background, gold);
  assert.equal(board.children[0].width, 12);
  assert.equal(scene.children[0].children[0].width, 100);
  assert.deepEqual(empty.children, []);

  assert.throws(() => applyBoardOperations(scene, [
    { op: 'delete', id: 'card' },
    { op: 'set', id: 'stripe', values: { name: 'after delete' } },
  ]), /unknown layer/i);
  assert.deepEqual(scene.children[0].children.map(({ id }) => id), ['stripe']);
});

test('diff round-trips nested reparenting while adding and removing frames', () => {
  const before = applyBoardOperations(emptyBoardScene(), [create(frame('old')), create(frame('child'), 'old'),
    create(rect('moving'), 'child'), create(rect('untouched'))]);
  const after = applyBoardOperations(before, [
    { op: 'move', id: 'child', parentId: null, beforeId: 'untouched' },
    { op: 'move', id: 'old', parentId: 'child' }, create(frame('new'), 'child', 'old'),
    { op: 'move', id: 'moving', parentId: 'new' }, { op: 'delete', id: 'old' },
    { op: 'set', id: 'moving', values: { fill: null, name: 'Bar' } },
  ]);
  assert.deepEqual(applyBoardOperations(before, diffBoardScenes(before, after)), after);
  assert.deepEqual(applyBoardOperations(after, diffBoardScenes(after, before)), before);
  assert.deepEqual(applyBoardOperations(emptyBoardScene(), diffBoardScenes(emptyBoardScene(), after)), after);
});

test('moving a single layer to either end emits one anchored placement operation', () => {
  const before = applyBoardOperations(emptyBoardScene(), [...'abcde'].map((id) => create(rect(id))));
  const front = applyBoardOperations(before, [{ op: 'move', id: 'a', parentId: null }]);
  assert.deepEqual(diffBoardScenes(before, front), [{ op: 'move', id: 'a', parentId: null, beforeId: null }]);
  assert.deepEqual(diffBoardScenes(front, before), [{ op: 'move', id: 'a', parentId: null, beforeId: 'b' }]);
});

test('undoing a translation preserves a later fill change and an unrelated newly inserted layer', () => {
  const before = applyBoardOperations(emptyBoardScene(), [create(rect('card'))]);
  const moved = applyBoardOperations(before, [{ op: 'set', id: 'card', values: { x: 90 } }]);
  const concurrent = applyBoardOperations(moved, [
    { op: 'set', id: 'card', values: { fill: gold } }, create(rect('peer'), null, 'card'),
  ]);
  const inverse = diffBoardScenes(moved, before);
  assert.deepEqual(inverse, [{ op: 'set', id: 'card', values: { x: 0 } }]);
  const undone = applyBoardOperations(concurrent, inverse);
  assert.deepEqual(undone.children.map(({ id }) => id), ['peer', 'card']);
  assert.equal(undone.children[1].x, 0);
  assert.deepEqual(undone.children[1].fill, gold);
});

test('reject non-document fields, invalid values and inconsistent tree edits', () => {
  const scene = applyBoardOperations(emptyBoardScene(), [create(frame('root')), create(rect('leaf'), 'root')]);
  const invalid = [
    { op: 'set', id: null, values: { background: null } },
    { op: 'set', id: 'root', values: { children: [] } },
    { op: 'set', id: 'root', values: { id: 'other' } },
    { op: 'set', id: 'root', values: { fontSize: 32 } },
    { op: 'set', id: 'leaf', values: { width: -4 } },
    { op: 'set', id: 'leaf', values: { x: Infinity } },
    { op: 'set', id: 'leaf', values: { fill: { type: 'solid', color: {} } } },
    { op: 'set', id: 'leaf', values: { fill: { type: 'image', assetId: 'missing' } } },
    create(rect('leaf')), create(rect('bad'), 'leaf'), create(rect('other'), null, 'leaf'),
    { op: 'move', id: 'root', parentId: 'root' },
  ];
  for (const op of invalid) assert.throws(() => applyBoardOperations(scene, [op]), JSON.stringify(op));
});
