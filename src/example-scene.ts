import type { Scene } from './scene';
import { compose, rotation, translation } from './core/geometry';

export const scene: Scene = {
  background: {
    type: 'linear-gradient',
    start: { x: 0, y: 0 },
    end: { x: 600, y: 800 },
    colors: [
      { r: 0.06, g: 0.12, b: 0.22, a: 1 },
      { r: 0.18, g: 0.3, b: 0.38, a: 1 },
    ],
  },
  children: [
    {
      type: 'rect',
      id: 'orange-rectangle',
      x: 100,
      y: 100,
      width: 240,
      height: 160,
      cornerRadius: 24,
      fill: {
        type: 'linear-gradient',
        start: { x: 0, y: 0 },
        end: { x: 240, y: 160 },
        colors: [
          { r: 1, g: 0.78, b: 0.3, a: 1 },
          { r: 0.95, g: 0.22, b: 0.12, a: 1 },
        ],
      },
      stroke: {
        width: 6,
        paint: {
          type: 'linear-gradient',
          start: { x: 0, y: 0 },
          end: { x: 240, y: 160 },
          colors: [
            { r: 1, g: 0.94, b: 0.72, a: 1 },
            { r: 0.7, g: 0.12, b: 0.3, a: 1 },
          ],
        },
      },
    },
    {
      type: 'rect',
      id: 'translucent-rectangle',
      x: 0,
      y: 0,
      width: 180,
      height: 160,
      cornerRadius: 16,
      // Rotate around the local origin, then place the rectangle in the scene.
      transform: compose(translation(220, 180), rotation(Math.PI / 12)),
      fill: {
        type: 'linear-gradient',
        start: { x: 0, y: 0 },
        end: { x: 180, y: 0 },
        colors: [
          { r: 0.2, g: 0.8, b: 1, a: 0.65 },
          { r: 0.2, g: 0.8, b: 1, a: 0.1 },
        ],
      },
      stroke: {
        width: 3,
        paint: { type: 'solid', color: { r: 0.5, g: 0.92, b: 1, a: 0.8 } },
      },
    },
    {
      type: 'rect',
      id: 'gradient-outline',
      x: 100,
      y: 410,
      width: 240,
      height: 100,
      cornerRadius: 32,
      // With no fill, the center remains transparent.
      stroke: {
        width: 8,
        paint: {
          type: 'linear-gradient',
          start: { x: 0, y: 0 },
          end: { x: 240, y: 100 },
          colors: [
            { r: 0.3, g: 0.95, b: 1, a: 1 },
            { r: 1, g: 0.4, b: 0.65, a: 0.9 },
          ],
        },
      },
    },
  ],
};
