import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  defaultMetric, metricDefinitions, metricIds, metricsRevision, resetMetrics,
  restoreMetrics, snapshotMetrics, uiMetrics, updateMetric,
} from '../src/ui/metrics.ts';
import { layoutActionToolbar } from '../src/ui/action-toolbar-layout.ts';

afterEach(() => resetMetrics());

test('metric previews retain live identity, normalize whole pixels, and keep snapshots independent', () => {
  const live = uiMetrics;
  const before = snapshotMetrics();
  const revision = metricsRevision();
  updateMetric('controlHeight', 39.6);
  assert.equal(uiMetrics, live);
  assert.equal(live.controlHeight, 40);
  assert.equal(before.controlHeight, 32);
  assert.equal(metricsRevision(), revision + 1);
  updateMetric('controlHeight', 40.2);
  assert.equal(metricsRevision(), revision + 1, 'equivalent rounded previews do not invalidate layout');
  restoreMetrics(before);
  assert.deepEqual(uiMetrics, before);
  before.controlHeight = 48;
  assert.equal(uiMetrics.controlHeight, defaultMetric('controlHeight'));
});

test('out-of-range updates and invalid snapshot restores leave every metric unchanged', () => {
  const before = snapshotMetrics();
  const revision = metricsRevision();
  assert.equal(new Set(metricIds).size, metricIds.length);
  for (const { id, minimum, maximum } of metricDefinitions) {
    assert.ok(defaultMetric(id) >= minimum && defaultMetric(id) <= maximum);
    for (const value of [minimum - 1, maximum + 1, NaN, Infinity]) {
      assert.throws(() => updateMetric(id, value), RangeError);
    }
  }
  assert.throws(() => updateMetric('missing', 10), RangeError);
  assert.throws(() => restoreMetrics({ ...before, controlHeight: 40, toolbarRadius: Infinity }), RangeError);
  assert.deepEqual(uiMetrics, before);
  assert.equal(metricsRevision(), revision);
});

test('toolbar bounds, spacing and nested radii follow metric edits at normal and narrow sizes', () => {
  updateMetric('controlHeight', 48);
  updateMetric('toolbarGap', 12);
  updateMetric('toolbarPadding', 8);
  updateMetric('toolbarRadius', 20);
  const groups = [{ actions: ['one', 'two', 'three'], gapBefore: 0 }];
  const wide = layoutActionToolbar(1280, 720, groups);
  assert.equal(wide.buttons[0].height, 48);
  assert.equal(wide.buttons[1].x - wide.buttons[0].x - wide.buttons[0].width, 12);
  assert.equal(wide.panel.height, 64);
  assert.equal(wide.panel.cornerRadius, 20);
  assert.equal(wide.buttons[0].cornerRadius, 12);
  for (const width of [0, 80, 180, 320]) {
    const current = layoutActionToolbar(width, 720, groups);
    assert.ok(current.buttons.at(-1).x + current.buttons.at(-1).width <= current.panel.x + current.panel.width + 1e-9);
    for (const button of current.buttons) {
      assert.ok(button.width >= 0 && button.height >= 0 && button.cornerRadius >= 0);
      assert.ok(button.cornerRadius <= button.width / 2);
    }
  }
});
