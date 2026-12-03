import { line, move, strokeIcon } from './path-helpers.ts';

/** Lucide sliders-horizontal (ISC): https://lucide.dev/icons/sliders-horizontal. See LICENSE. */
export const slidersHorizontalGraphic = strokeIcon(
  [move(10, 5), line(3, 5)],
  [move(12, 19), line(3, 19)],
  [move(14, 3), line(14, 7)],
  [move(16, 17), line(16, 21)],
  [move(21, 12), line(12, 12)],
  [move(21, 19), line(16, 19)],
  [move(21, 5), line(14, 5)],
  [move(8, 10), line(8, 14)],
  [move(8, 12), line(3, 12)],
);
