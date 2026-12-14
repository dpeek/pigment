import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  defaultMetric,
  metricDefinitions,
  metricIds,
  metricsRevision,
  resetMetrics,
  resolveControlGap,
  resolveControlPadding,
  restoreMetrics,
  snapshotMetrics,
  uiMetrics,
  updateMetric,
} from "../src/ui/metrics.ts";
import { layoutActionToolbar } from "../src/ui/action-toolbar-layout.ts";

afterEach(() => resetMetrics());

test("metric previews retain live identity, normalize in their own units, and keep snapshots independent", () => {
  const live = uiMetrics;
  const before = snapshotMetrics();
  const revision = metricsRevision();
  updateMetric("controlPaddingYEm", 0.846);
  assert.equal(uiMetrics, live);
  assert.equal(live.controlPaddingYEm, 0.85);
  assert.equal(before.controlPaddingYEm, 0.67);
  assert.equal(metricsRevision(), revision + 1);
  updateMetric("controlPaddingYEm", 0.851);
  assert.equal(
    metricsRevision(),
    revision + 1,
    "equivalent rounded previews do not invalidate layout",
  );
  restoreMetrics(before);
  assert.deepEqual(uiMetrics, before);
  before.controlPaddingYEm = 1.6;
  assert.equal(uiMetrics.controlPaddingYEm, defaultMetric("controlPaddingYEm"));
  updateMetric("controlRadius", 9.6);
  assert.equal(uiMetrics.controlRadius, 10);
});

test("control spacing resolves against each label size and restores both earlier pixel formats", () => {
  const {
    controlPaddingXEm,
    controlPaddingYEm,
    contentGapEm: _contentGapEm,
    listItemRadius,
    ...rest
  } = snapshotMetrics();
  assert.deepEqual(resolveControlPadding(12), { paddingX: 10, paddingY: 8 });
  assert.deepEqual(resolveControlPadding(24), { paddingX: 20, paddingY: 16 });
  assert.equal(resolveControlGap(12), 6);
  assert.equal(resolveControlGap(25), 13);
  updateMetric("listItemRadius", 0);
  restoreMetrics({
    ...rest,
    controlPadding: 18,
    controlPaddingY: 5,
    contentGap: 9,
  });
  assert.equal(uiMetrics.listItemRadius, listItemRadius);
  assert.equal(uiMetrics.controlPaddingXEm, 1.5);
  assert.equal(uiMetrics.controlPaddingYEm, 0.42);
  assert.deepEqual(resolveControlPadding(12), { paddingX: 18, paddingY: 5 });
  assert.equal(uiMetrics.contentGapEm, 0.75);
  restoreMetrics({
    ...rest,
    controlPaddingXEm,
    controlPaddingYEm,
    contentGap: 10,
  });
  assert.equal(uiMetrics.contentGapEm, 0.83);
  assert.equal(resolveControlGap(12), 10);
  assert.deepEqual(resolveControlPadding(12), { paddingX: 10, paddingY: 8 });
});

test("out-of-range updates and invalid snapshot restores leave every metric unchanged", () => {
  const before = snapshotMetrics();
  const revision = metricsRevision();
  assert.equal(new Set(metricIds).size, metricIds.length);
  for (const { id, minimum, maximum } of metricDefinitions) {
    assert.ok(defaultMetric(id) >= minimum && defaultMetric(id) <= maximum);
    for (const value of [minimum - 1, maximum + 1, NaN, Infinity]) {
      assert.throws(() => updateMetric(id, value), RangeError);
    }
  }
  assert.throws(() => updateMetric("missing", 10), RangeError);
  assert.throws(
    () =>
      restoreMetrics({
        ...before,
        controlPaddingYEm: 1,
        toolbarRadius: Infinity,
      }),
    RangeError,
  );
  assert.deepEqual(uiMetrics, before);
  assert.equal(metricsRevision(), revision);
});

test("toolbar bounds, spacing and nested radii follow metric edits at normal and narrow sizes", () => {
  updateMetric("controlPaddingYEm", 1.33);
  updateMetric("toolbarGap", 12);
  updateMetric("toolbarPadding", 8);
  updateMetric("toolbarRadius", 20);
  const groups = [{ actions: ["one", "two", "three"], gapBefore: 0 }];
  const wide = layoutActionToolbar(1280, 720, groups);
  assert.equal(wide.buttons[0].height, 48);
  assert.equal(
    wide.buttons[1].x - wide.buttons[0].x - wide.buttons[0].width,
    12,
  );
  assert.equal(wide.panel.height, 64);
  assert.equal(wide.panel.cornerRadius, 20);
  assert.equal(wide.buttons[0].cornerRadius, 12);
  for (const width of [0, 80, 180, 320]) {
    const current = layoutActionToolbar(width, 720, groups);
    assert.ok(
      current.buttons.at(-1).x + current.buttons.at(-1).width <=
        current.panel.x + current.panel.width + 1e-9,
    );
    for (const button of current.buttons) {
      assert.ok(
        button.width >= 0 && button.height >= 0 && button.cornerRadius >= 0,
      );
      assert.ok(button.cornerRadius <= button.width / 2);
    }
  }
});
