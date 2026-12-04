import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutSelectPreview, SELECT_PREVIEW_STATES, SELECT_PREVIEW_VARIANTS } from '../src/screens/select-preview-layout.ts';

const metrics = { rowLabelWidth: 47, columnLabelWidth: 58, specimen: { width: 148, height: 32 } };
const zero = { x: 0, y: 0 };
const within = (inner, outer) => {
  assert.ok(inner.x >= outer.x && inner.y >= outer.y);
  assert.ok(inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height);
};

test('the Select grid reserves equal slots for the widest option beneath each header', () => {
  const viewport = { x: 224, y: 32, width: 740, height: 560 };
  const grid = layoutSelectPreview(viewport, zero, metrics);
  assert.deepEqual(grid.columnHeaders.map(({ label }) => label), ['Text only', 'Icon + text']);
  assert.deepEqual(grid.rowHeaders.map(({ label }) => label), ['Default', 'Hover', 'Focus', 'Disabled']);
  assert.equal(grid.cells.length, 8);
  assert.equal(grid.horizontal.maximum, 0);
  assert.equal(grid.scroll.maximum, 0);
  assert.equal(grid.matrixBounds.y, viewport.y + 28);
  for (const cell of grid.cells) {
    assert.equal(cell.variant, SELECT_PREVIEW_VARIANTS[cell.column]);
    assert.equal(cell.state, SELECT_PREVIEW_STATES[cell.row]);
    assert.equal(cell.bounds.x, grid.columnHeaders[cell.column].bounds.x);
    assert.equal(cell.bounds.y, grid.rowHeaders[cell.row].bounds.y);
    assert.equal(cell.slot.width, 148);
    assert.equal(cell.slot.height, 32);
    assert.equal(cell.slot.x + cell.slot.width / 2, cell.bounds.x + cell.bounds.width / 2);
    assert.equal(cell.slot.y + cell.slot.height / 2, cell.bounds.y + cell.bounds.height / 2);
    within(cell.slot, grid.bodyClip);
  }
});

test('both axes scroll to reveal the last field and the column heading on a narrow screen', () => {
  const viewport = { x: 48, y: 48, width: 212, height: 180 };
  const first = layoutSelectPreview(viewport, zero, metrics);
  const last = layoutSelectPreview(viewport, { x: 2000, y: 2000 }, metrics);
  assert.ok(last.horizontal.offset > 0 && last.horizontal.offset === last.horizontal.maximum);
  assert.ok(last.scroll.offset > 0 && last.scroll.offset === last.scroll.maximum);
  assert.equal(last.columnHeaders[1].bounds.y, viewport.y);
  assert.equal(last.rowHeaderClip.width, 0, 'the row headers pan away to expose the full specimen');
  within(last.cells.at(-1).slot, last.bodyClip);
  within(last.columnHeaders[1].bounds, last.columnHeaderClip);
  assert.equal(first.cells.at(-1).slot.width, last.cells.at(-1).slot.width);
  const wide = { ...viewport, width: 390 };
  const initial = layoutSelectPreview(wide, zero, metrics);
  const panned = layoutSelectPreview(wide, { x: 100, y: 100 }, metrics);
  assert.equal(panned.rowHeaders[0].bounds.x, initial.rowHeaders[0].bounds.x, 'row names stay pinned when the selected field fits beside them');
});

test('measured long options and theme labels have room without truncating either variant', () => {
  const viewport = { x: 0, y: 0, width: 1000, height: 600 };
  const long = { rowLabelWidth: 96, columnLabelWidth: 225, specimen: { width: 230, height: 64 } };
  const grid = layoutSelectPreview(viewport, zero, long);
  assert.ok(grid.corner.width >= long.rowLabelWidth + 24);
  assert.ok(grid.columnHeaders.every(({ bounds }) => bounds.width >= long.columnLabelWidth + 24));
  for (const { slot } of grid.cells) {
    assert.equal(slot.width, long.specimen.width);
    assert.equal(slot.height, long.specimen.height);
  }
});
