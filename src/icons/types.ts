import type { VectorGraphic } from '../core/path';

/** An icon's editable source is independent of its placement, tint, and GPU cache. */
export type IconSource = Readonly<{ kind: 'path'; graphic: VectorGraphic }>;
