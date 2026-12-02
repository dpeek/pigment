import assert from 'node:assert/strict';
import test from 'node:test';
import { BUTTON_STATES, BUTTON_VARIANTS, layoutComponents } from '../src/screens/components-layout.ts';
import { appSidebarBounds, appWorkspaceBounds } from '../src/app-layout.ts';
import { restoreMetrics, snapshotMetrics, updateMetric } from '../src/ui/metrics.ts';

const widths = { text: 38, 'icon-text': 55 };
const within = (inner, outer) => {
  assert.ok(inner.x >= outer.x - 1e-8);
  assert.ok(inner.x + inner.width <= outer.x + outer.width + 1e-8);
  assert.ok(inner.y >= outer.y - 1e-8);
  assert.ok(inner.y + inner.height <= outer.y + outer.height + 1e-8);
};

test('button specimens reflow without overlaps and keep native targets in their cards', () => {
  for (const width of [180, 320, 348, 349, 480, 768, 1280, 1920]) {
    const current = layoutComponents(width, 720, 0, widths);
    assert.ok(current.columns >= 1 && current.columns <= 6);
    assert.deepEqual(current.interactive.map((example) => example.variant), BUTTON_VARIANTS);
    const viewport = appWorkspaceBounds(width, 720);
    assert.deepEqual(current.scroll.viewport, viewport);
    assert.equal(viewport.x + viewport.width, appSidebarBounds(width, 720).x);
    const fullWidth = { ...viewport, y: -1e6, height: 2e6 };
    for (const example of current.interactive) {
      within(example.bounds, fullWidth); within(example.button, example.bounds); within(example.label, example.bounds);
      within(example.status, example.bounds);
    }
    for (const group of current.cards) {
      within(group.bounds, fullWidth);
      assert.deepEqual(group.examples.map((example) => example.state), BUTTON_STATES);
      for (const example of group.examples) { within(example.bounds, group.bounds); within(example.button, example.bounds); within(example.label, example.bounds); }
      for (let index = 1; index < group.examples.length; index++) {
        const previous = group.examples[index - 1].bounds, next = group.examples[index].bounds;
        if (index % current.columns) assert.ok(next.x >= previous.x + previous.width);
        else assert.ok(next.y >= previous.y + previous.height);
      }
    }
    for (let index = 1; index < current.cards.length; index++) {
      const previous = current.cards[index - 1].bounds, next = current.cards[index].bounds;
      assert.ok(next.y >= previous.y + previous.height);
    }
  }
});

test('scroll reaches the final state card and clamps after viewport expansion', () => {
  const start = layoutComponents(640, 300, 0, widths);
  const end = layoutComponents(640, 300, 1e6, widths);
  assert.ok(start.scroll.maximum > 0);
  assert.equal(end.scroll.offset, end.scroll.maximum);
  const last = end.cards.at(-1).bounds;
  assert.equal(last.y + last.height, 300 - 16);
  assert.equal(end.scroll.thumb.y + end.scroll.thumb.height, 300);
  within(end.scroll.thumb, end.scroll.viewport);
  assert.equal(start.heading.y - end.heading.y, end.scroll.maximum);
  assert.equal(layoutComponents(1920, 1080, end.scroll.offset, widths).scroll.offset, 0);
});

test('empty and nonfinite viewports retain finite nonnegative sizes', () => {
  for (const [width, height] of [[0, 0], [12, 20], [NaN, Infinity]]) {
    const current = layoutComponents(width, height, NaN, widths);
    for (const rect of [current.scroll.viewport, current.heading, ...current.interactive.flatMap((item) => [item.bounds, item.button]), ...current.cards.map((card) => card.bounds)]) {
      assert.ok(Object.values(rect).every(Number.isFinite));
      assert.ok(rect.width >= 0 && rect.height >= 0);
    }
  }
});

test('large controls and spacing reflow specimens without overlapping their labels', () => {
  const before = snapshotMetrics();
  try {
    updateMetric('controlHeight', 48);
    updateMetric('controlPadding', 24);
    updateMetric('inlineIconSize', 24);
    updateMetric('contentGap', 24);
    const desiredWidth = 55 + 48 + 24 + 24;
    for (const width of [320, 480, 768, 1280]) {
      const current = layoutComponents(width, 720, 0, widths);
      for (const group of current.cards) {
        for (const example of group.examples) {
          within(example.button, example.bounds);
          within(example.label, example.bounds);
          assert.equal(example.button.height, 48);
          assert.ok(example.label.y >= example.button.y + example.button.height);
          if (example.bounds.width >= desiredWidth && example.variant === 'icon-text') {
            assert.equal(example.button.width, desiredWidth);
          }
        }
      }
    }
  } finally { restoreMetrics(before); }
});
