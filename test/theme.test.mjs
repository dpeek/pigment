import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  colorTokenIds,
  defaultThemeColor,
  isColorTokenId,
  resetTheme,
  restoreTheme,
  snapshotTheme,
  themeColor,
  themeRevision,
  updateThemeColor,
} from "../src/theme.ts";

afterEach(() => resetTheme());

test("semantic tokens have valid defaults and live references survive editing and reset", () => {
  assert.equal(new Set(colorTokenIds).size, colorTokenIds.length);
  for (const id of colorTokenIds) {
    assert.match(id, /^[a-z]+(?:-[a-z]+)*$/);
    assert.equal(isColorTokenId(id), true);
    assert.deepEqual(themeColor(id), defaultThemeColor(id));
  }
  assert.equal(isColorTokenId("toString"), false);
  const live = themeColor("accent");
  const before = themeRevision();
  updateThemeColor("accent", { r: 1, g: 0.1, b: 0.2, a: 0.8 });
  assert.equal(themeColor("accent"), live);
  assert.deepEqual(live, { r: 1, g: 0.1, b: 0.2, a: 0.8 });
  assert.equal(themeRevision(), before + 1);
  updateThemeColor("accent", { ...live });
  assert.equal(themeRevision(), before + 1);
  resetTheme();
  assert.equal(themeColor("accent"), live);
  assert.deepEqual(live, defaultThemeColor("accent"));
});

test("history snapshots and copied paint colors remain independent from live tokens", () => {
  const snapshot = snapshotTheme();
  const copiedPaint = { type: "solid", color: { ...themeColor("accent") } };
  const original = defaultThemeColor("accent");
  updateThemeColor("accent", { r: 1, g: 0, b: 0, a: 0.4 });
  assert.deepEqual(snapshot.accent, original);
  assert.deepEqual(copiedPaint.color, original);
  restoreTheme(snapshot);
  assert.deepEqual(themeColor("accent"), original);
  snapshot.accent.r = 0.9;
  assert.deepEqual(themeColor("accent"), original);
  const independentDefault = defaultThemeColor("accent");
  independentDefault.g = 0.2;
  assert.deepEqual(defaultThemeColor("accent"), original);
});

test("invalid theme updates cannot poison rendering or advance the revision", () => {
  const before = themeRevision();
  const original = { ...themeColor("accent") };
  for (const channel of ["r", "g", "b", "a"]) {
    for (const value of [-0.1, 1.1, NaN, Infinity]) {
      assert.throws(
        () => updateThemeColor("accent", { ...original, [channel]: value }),
        RangeError,
      );
    }
  }
  assert.throws(() => updateThemeColor("missing-token", original), RangeError);
  assert.deepEqual(themeColor("accent"), original);
  assert.equal(themeRevision(), before);
});
