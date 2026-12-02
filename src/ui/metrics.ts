/** Built-in control dimensions in CSS pixels. */
const defaults = {
  controlHeight: 32,
  iconSize: 20,
  inlineIconSize: 16,
  controlRadius: 3,
  controlPadding: 10,
  contentGap: 6,
  toolbarPadding: 7,
  toolbarGap: 4,
  toolbarRadius: 10,
} as const;

export type MetricId = keyof typeof defaults;
export type MetricsSnapshot = Record<MetricId, number>;
export type MetricDefinition = { id: MetricId; label: string; minimum: number; maximum: number };
export const metricDefinitions: readonly MetricDefinition[] = [
  { id: 'controlHeight', label: 'Control height', minimum: 24, maximum: 48 },
  { id: 'iconSize', label: 'Icon size', minimum: 12, maximum: 32 },
  { id: 'inlineIconSize', label: 'Inline icon size', minimum: 10, maximum: 24 },
  { id: 'controlRadius', label: 'Control radius', minimum: 0, maximum: 20 },
  { id: 'controlPadding', label: 'Control padding', minimum: 0, maximum: 24 },
  { id: 'contentGap', label: 'Icon / text gap', minimum: 0, maximum: 24 },
  { id: 'toolbarPadding', label: 'Toolbar padding', minimum: 0, maximum: 24 },
  { id: 'toolbarGap', label: 'Toolbar gap', minimum: 0, maximum: 24 },
  { id: 'toolbarRadius', label: 'Toolbar radius', minimum: 0, maximum: 20 },
];
export const metricIds = metricDefinitions.map(({ id }) => id) as readonly MetricId[];
const values: MetricsSnapshot = { ...defaults };
/** Stable live values; all changes go through updateMetric so layouts can track revisions. */
export const uiMetrics: Readonly<MetricsSnapshot> = values;
let revision = 0;

export function metricsRevision(): number { return revision; }
export function defaultMetric(id: MetricId): number { return defaults[id]; }

function normalized(id: MetricId, value: number): number {
  const definition = metricDefinitions.find((candidate) => candidate.id === id);
  if (!definition || !Number.isFinite(value) || value < definition.minimum || value > definition.maximum) {
    throw new RangeError('Invalid UI metric.');
  }
  return Math.round(value);
}

/** Controls edit whole pixels, including previews produced by fine scrubbing. */
export function updateMetric(id: MetricId, value: number): void {
  const next = normalized(id, value);
  if (values[id] === next) return;
  values[id] = next;
  revision++;
}

export function snapshotMetrics(): MetricsSnapshot { return { ...values }; }
export function restoreMetrics(snapshot: MetricsSnapshot): void {
  // Validate the complete snapshot first so an invalid restore cannot partly apply.
  const next = metricIds.map((id) => [id, normalized(id, snapshot[id])] as const);
  for (const [id, value] of next) updateMetric(id, value);
}
export function resetMetrics(): void { restoreMetrics(defaults); }
