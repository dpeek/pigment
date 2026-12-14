import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { resetTheme, snapshotTheme, updateThemeColor } from "../src/theme.ts";
import {
  resetMetrics,
  snapshotMetrics,
  updateMetric,
} from "../src/ui/metrics.ts";
import {
  resetTypography,
  snapshotTypography,
  updateTypography,
} from "../src/ui/typography.ts";
import {
  loadThemeOverrides,
  saveThemeOverrides,
} from "../src/ui/theme-overrides.ts";

const key = "pigment.theme.overrides";
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const accent = { r: 0.4, g: 0.2, b: 0.8, a: 0 };
let storage;

function reset() {
  resetTheme();
  resetMetrics();
  resetTypography();
}
function theme() {
  return {
    colors: snapshotTheme(),
    metrics: snapshotMetrics(),
    typography: snapshotTypography(),
  };
}

beforeEach(() => {
  const entries = new Map();
  storage = {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, String(value)),
    removeItem: (key) => entries.delete(key),
  };
  globalThis.window = { localStorage: storage };
});

afterEach(() => {
  reset();
  if (originalWindow)
    Object.defineProperty(globalThis, "window", originalWindow);
  else delete globalThis.window;
});

test("only edited values round-trip and returning to defaults clears their overrides", () => {
  storage.setItem("unrelated", "keep");
  const typography = { baseSize: 20, interval: "subtle" };
  updateThemeColor("accent", accent);
  updateMetric("contentGapEm", 0);
  updateTypography(typography);
  const edited = theme();
  saveThemeOverrides();
  assert.deepEqual(JSON.parse(storage.getItem(key)), {
    colors: { accent },
    metrics: { contentGapEm: 0 },
    typography,
  });
  reset();
  loadThemeOverrides();
  assert.deepEqual(theme(), edited);

  resetTheme();
  resetTypography();
  updateTypography({ baseSize: 21 });
  saveThemeOverrides();
  assert.deepEqual(JSON.parse(storage.getItem(key)), {
    metrics: { contentGapEm: 0 },
    typography: { baseSize: 21 },
  });
  resetMetrics();
  resetTypography();
  saveThemeOverrides();
  assert.equal(storage.getItem(key), null);
  assert.equal(storage.getItem("unrelated"), "keep");
});

test("restoration skips retired keys and invalid individual values while applying valid siblings", () => {
  const expected = theme();
  storage.setItem(
    key,
    JSON.stringify({
      colors: {
        hover: null,
        border: { r: 1, g: 0, b: 0, a: 2 },
        retiredColor: accent,
        accent,
      },
      metrics: {
        controlPadding: 10,
        contentGap: 8,
        controlRadius: "12",
        toolbarPadding: -1,
        toolbarGap: 0,
      },
      typography: {
        bodyFamily: "system-sans",
        headingFamily: "katagami-serif",
        monoFamily: "system-mono",
        baseSize: 30,
        interval: "subtle",
      },
    }),
  );
  expected.colors.accent = accent;
  expected.metrics.toolbarGap = 0;
  expected.typography.interval = "subtle";
  loadThemeOverrides();
  assert.deepEqual(theme(), expected);
});

test("missing or malformed storage leaves defaults usable and malformed groups do not mask valid groups", () => {
  const defaults = theme();
  loadThemeOverrides();
  for (const raw of ["{", "null", "2", "[]", '"broken"']) {
    storage.setItem(key, raw);
    loadThemeOverrides();
    assert.deepEqual(theme(), defaults);
  }
  storage.setItem(
    key,
    JSON.stringify({
      colors: null,
      typography: [],
      metrics: { controlPaddingXEm: 1.25 },
    }),
  );
  loadThemeOverrides();
  assert.deepEqual(theme(), {
    ...defaults,
    metrics: { ...defaults.metrics, controlPaddingXEm: 1.25 },
  });
});

test("blocked storage reads, writes, and removals leave the live theme usable", () => {
  const blocked = () => {
    throw new Error("Storage unavailable");
  };
  for (const unavailable of [
    {
      get localStorage() {
        return blocked();
      },
    },
    {
      localStorage: { getItem: blocked, setItem: blocked, removeItem: blocked },
    },
  ]) {
    globalThis.window = unavailable;
    const defaults = theme();
    loadThemeOverrides();
    assert.deepEqual(theme(), defaults);
    updateMetric("contentGapEm", 1.3);
    saveThemeOverrides();
    assert.equal(snapshotMetrics().contentGapEm, 1.3);
    reset();
    saveThemeOverrides();
    assert.deepEqual(theme(), defaults);
  }
});
