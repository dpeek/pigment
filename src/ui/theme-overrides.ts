import type { Color } from "../core/color.ts";
import {
  colorTokenIds,
  defaultThemeColor,
  snapshotTheme,
  updateThemeColor,
} from "../theme.ts";
import {
  defaultMetric,
  metricIds,
  uiMetrics,
  updateMetric,
} from "./metrics.ts";
import {
  defaultTypographySettings,
  typographySettings,
  updateTypography,
  type TypographySettings,
} from "./typography.ts";

const storageKey = "pigment.theme.overrides";
const typographyIds = Object.keys(
  defaultTypographySettings,
) as (keyof TypographySettings)[];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function applyKnownOverrides<Key extends string>(
  group: unknown,
  keys: readonly Key[],
  apply: (key: Key, value: unknown) => void,
) {
  if (!isRecord(group)) return;
  for (const key of keys) {
    if (!Object.hasOwn(group, key)) continue;
    try {
      apply(key, group[key]);
    } catch (error) {
      // Model validators reject out-of-range values and choices removed since the edit.
      if (!(error instanceof RangeError)) throw error;
    }
  }
}

/** Apply compatible edits to the current defaults before creating any UI. */
export function loadThemeOverrides(): void {
  let stored: unknown;
  try {
    const json = window.localStorage.getItem(storageKey);
    if (json === null) return;
    stored = JSON.parse(json);
  } catch {
    return;
  }
  if (!isRecord(stored)) return;

  applyKnownOverrides(stored.colors, colorTokenIds, (id, value) => {
    if (!isRecord(value)) return;
    const { r, g, b, a } = value;
    if (
      typeof r === "number" &&
      typeof g === "number" &&
      typeof b === "number" &&
      typeof a === "number"
    ) {
      updateThemeColor(id, { r, g, b, a });
    }
  });
  applyKnownOverrides(stored.metrics, metricIds, (id, value) => {
    if (typeof value === "number") updateMetric(id, value);
  });
  applyKnownOverrides(stored.typography, typographyIds, (id, value) =>
    updateTypography({ [id]: value }),
  );
}

function differences<Key extends string, Value>(
  keys: readonly Key[],
  values: Readonly<Record<Key, Value>>,
  defaultValue: (key: Key) => Value,
  equal: (a: Value, b: Value) => boolean = Object.is,
) {
  return Object.fromEntries(
    keys
      .filter((key) => !equal(values[key], defaultValue(key)))
      .map((key) => [key, values[key]]),
  );
}

function sameColor(left: Color, right: Color): boolean {
  return (
    left.r === right.r &&
    left.g === right.g &&
    left.b === right.b &&
    left.a === right.a
  );
}

/** Persist the committed values that differ from this build's theme. */
export function saveThemeOverrides(): void {
  const colors = differences(
    colorTokenIds,
    snapshotTheme(),
    defaultThemeColor,
    sameColor,
  );
  const metrics = differences(metricIds, uiMetrics, defaultMetric);
  const typography = differences(
    typographyIds,
    typographySettings,
    (id) => defaultTypographySettings[id],
  );
  const groups = Object.entries({ colors, metrics, typography }).filter(
    ([, values]) => Object.keys(values).length > 0,
  );
  try {
    if (groups.length === 0) window.localStorage.removeItem(storageKey);
    else
      window.localStorage.setItem(
        storageKey,
        JSON.stringify(Object.fromEntries(groups)),
      );
  } catch {
    /* The live theme still works when browser storage is unavailable. */
  }
}
