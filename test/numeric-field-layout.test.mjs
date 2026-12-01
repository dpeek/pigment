import test from 'node:test';
import assert from 'node:assert/strict';
import { containsFieldPoint, layoutNumericField } from '../src/ui/numeric-field-layout.ts';

test('compact fields divide their background into adjacent scrub and text regions', () => {
  for (const width of [24, 56, 98, 204]) {
    const row = Object.freeze({ x: 16, y: 48, width, height: 32 });
    const { label, value } = layoutNumericField(row);
    assert.equal(label.x, row.x);
    assert.equal(label.y, value.y);
    assert.equal(label.height, row.height);
    assert.equal(value.height, row.height);
    assert.equal(label.x + label.width, value.x);
    assert.equal(value.x + value.width, row.x + row.width);
    assert.ok(label.width <= 28);
    assert.ok(value.width >= row.width * 0.7);
    const boundary = { x: value.x, y: row.y + row.height / 2 };
    assert.equal(containsFieldPoint(label, boundary), false);
    assert.equal(containsFieldPoint(value, boundary), true);
    assert.equal(containsFieldPoint(label, { x: boundary.x - 0.01, y: boundary.y }), true);
  }
});

test('adjacent compact fields keep their hit regions separate, including the gap', () => {
  const width = layoutNumericField({ x: 10, y: 20, width: 56, height: 32 });
  const height = layoutNumericField({ x: 74, y: 20, width: 56, height: 32 });
  const gap = { x: 70, y: 36 };
  for (const field of [width, height]) {
    assert.equal(containsFieldPoint(field.row, gap), false);
    assert.equal(containsFieldPoint(field.label, gap), false);
    assert.equal(containsFieldPoint(field.value, gap), false);
  }
  assert.equal(containsFieldPoint(width.value, { x: height.label.x + 1, y: 36 }), false);
  const empty = layoutNumericField({ x: 10, y: 20, width: 0, height: 32 });
  assert.equal(empty.label.width, 0);
  assert.equal(empty.value.width, 0);
  assert.equal(containsFieldPoint(empty.row, { x: 10, y: 20 }), false);
});

test('a trailing scrub handle leaves a separate value region for text and the native input', () => {
  for (const width of [48, 64, 98, 204]) {
    const row = Object.freeze({ x: 100, y: 20, width, height: 32 });
    const leading = layoutNumericField(row);
    const trailing = layoutNumericField(row, 'end');
    assert.equal(trailing.value.x, row.x);
    assert.equal(trailing.value.width, leading.value.width);
    assert.equal(trailing.label.width, leading.label.width);
    assert.equal(trailing.value.x + trailing.value.width, trailing.label.x);
    assert.equal(trailing.label.x + trailing.label.width, row.x + row.width);
    const boundary = { x: trailing.label.x, y: row.y + 16 };
    assert.equal(containsFieldPoint(trailing.value, boundary), false);
    assert.equal(containsFieldPoint(trailing.label, boundary), true);
    assert.equal(containsFieldPoint(trailing.value, { x: boundary.x - 0.01, y: boundary.y }), true);
    assert.equal(containsFieldPoint(trailing.label, { x: row.x + width, y: boundary.y }), false);
  }
});
