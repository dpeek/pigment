import type { VectorGraphic } from '../core/path.ts';

/**
 * Undo arrow's two paths, expressed as editable geometry in a 24×24 viewBox.
 * Each circular arc is approximated by a cubic using 4/3 * tan(sweep / 4).
 * The 90° arc's maximum radial error is below 0.0025 local units; the second
 * arc's is below 0.000025. Endpoints and endpoint tangents are preserved.
 */
export const undoGraphic: VectorGraphic = {
  viewBox: { x: 0, y: 0, width: 24, height: 24 },
  shapes: [
    {
      path: [
        { type: 'move', to: { x: 3, y: 7 } },
        { type: 'line', to: { x: 3, y: 13 } },
        { type: 'line', to: { x: 9, y: 13 } },
      ],
      stroke: { width: 2, cap: 'round', join: 'round' },
    },
    {
      path: [
        { type: 'move', to: { x: 21, y: 17 } },
        {
          type: 'cubic',
          control1: { x: 21, y: 12.02943725152286 },
          control2: { x: 16.970562748477143, y: 8 },
          to: { x: 12, y: 8 },
        },
        {
          type: 'cubic',
          control1: { x: 9.785122259956266, y: 8.002255454948944 },
          control2: { x: 7.648853135222425, y: 8.82115861943025 },
          to: { x: 6, y: 10.3 },
        },
        { type: 'line', to: { x: 3, y: 13 } },
      ],
      stroke: { width: 2, cap: 'round', join: 'round' },
    },
  ],
};
