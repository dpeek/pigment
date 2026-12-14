import { invalidateAppearance } from "../app-invalidation.ts";

export const minimumControlSize = 24;
const defaults = {
  controlRadius: 3,
  listItemRadius: 2,
  controlPaddingXEm: 0.83,
  controlPaddingYEm: 0.67,
  contentGapEm: 0.5,
  toolbarPadding: 7,
  toolbarGap: 4,
  // Toolbar layouts clamp this to a pill and derive circular tool buttons inside.
  toolbarRadius: 999,
} as const;

export type MetricId = keyof typeof defaults;
export type MetricsSnapshot = Record<MetricId, number>;
export type MetricDefinition = {
  id: MetricId;
  label: string;
  minimum: number;
  maximum: number;
  unit: "px" | "em";
};
export const metricDefinitions: readonly MetricDefinition[] = [
  {
    id: "controlRadius",
    label: "Control radius",
    minimum: 0,
    maximum: 20,
    unit: "px",
  },
  {
    id: "listItemRadius",
    label: "List item radius",
    minimum: 0,
    maximum: 20,
    unit: "px",
  },
  {
    id: "controlPaddingXEm",
    label: "Horizontal padding",
    minimum: 0,
    maximum: 2,
    unit: "em",
  },
  {
    id: "controlPaddingYEm",
    label: "Vertical padding",
    minimum: 0,
    maximum: 2,
    unit: "em",
  },
  {
    id: "contentGapEm",
    label: "Icon / label gap",
    minimum: 0,
    maximum: 2,
    unit: "em",
  },
  {
    id: "toolbarPadding",
    label: "Toolbar padding",
    minimum: 0,
    maximum: 24,
    unit: "px",
  },
  {
    id: "toolbarGap",
    label: "Toolbar gap",
    minimum: 0,
    maximum: 24,
    unit: "px",
  },
  {
    id: "toolbarRadius",
    label: "Toolbar radius",
    minimum: 0,
    maximum: 999,
    unit: "px",
  },
];
export const metricIds = metricDefinitions.map(
  ({ id }) => id,
) as readonly MetricId[];
const values: MetricsSnapshot = { ...defaults };
/** Stable live values; all changes go through updateMetric so layouts can track revisions. */
export const uiMetrics: Readonly<MetricsSnapshot> = values;
let revision = 0;

export function metricsRevision(): number {
  return revision;
}
export function defaultMetric(id: MetricId): number {
  return defaults[id];
}

/** Resolve em insets against the control's own font, snapping each edge to a CSS pixel. */
export function resolveControlPadding(fontSize: number) {
  return {
    paddingX: Math.round(fontSize * values.controlPaddingXEm),
    paddingY: Math.round(fontSize * values.controlPaddingYEm),
  };
}

export function resolveControlGap(fontSize: number): number {
  return Math.round(fontSize * values.contentGapEm);
}

export function controlIconSize(fontSize: number): number {
  return Math.round((fontSize * 4) / 3);
}

export function paddedControlHeight(
  contentHeight: number,
  paddingY: number,
): number {
  return Math.max(minimumControlSize, Math.ceil(contentHeight + 2 * paddingY));
}

function normalized(id: MetricId, value: number): number {
  const definition = metricDefinitions.find((candidate) => candidate.id === id);
  if (
    !definition ||
    !Number.isFinite(value) ||
    value < definition.minimum ||
    value > definition.maximum
  ) {
    throw new RangeError("Invalid UI metric.");
  }
  return definition.unit === "em"
    ? Math.round(value * 100) / 100
    : Math.round(value);
}

export function updateMetric(id: MetricId, value: number): void {
  const next = normalized(id, value);
  if (values[id] === next) return;
  values[id] = next;
  revision++;
  invalidateAppearance();
}

export function snapshotMetrics(): MetricsSnapshot {
  return { ...values };
}
type RestorableMetrics = Omit<MetricsSnapshot, "listItemRadius"> & {
  listItemRadius?: number;
};
type PixelGapSnapshot = Omit<RestorableMetrics, "contentGapEm"> & {
  contentGap: number;
};
type PixelPaddingSnapshot = Omit<
  PixelGapSnapshot,
  "controlPaddingXEm" | "controlPaddingYEm"
> & { controlPadding: number; controlPaddingY: number };

export function restoreMetrics(
  snapshot: RestorableMetrics | PixelGapSnapshot | PixelPaddingSnapshot,
): void {
  // Earlier pixel values were designed for the default 12px label.
  const padding =
    "controlPaddingXEm" in snapshot
      ? snapshot
      : {
          ...snapshot,
          controlPaddingXEm: snapshot.controlPadding / 12,
          controlPaddingYEm: snapshot.controlPaddingY / 12,
        };
  const metrics = {
    listItemRadius: defaults.listItemRadius,
    ...padding,
    contentGapEm:
      "contentGapEm" in padding
        ? padding.contentGapEm
        : padding.contentGap / 12,
  };
  // Validate the complete snapshot first so an invalid restore cannot partly apply.
  const next = metricIds.map(
    (id) => [id, normalized(id, metrics[id])] as const,
  );
  for (const [id, value] of next) updateMetric(id, value);
}
export function resetMetrics(): void {
  restoreMetrics(defaults);
}
