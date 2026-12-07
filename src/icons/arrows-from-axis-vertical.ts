import { line, move, strokeIcon } from './path-helpers.ts';

/** Lucide arrows-from-axis-vertical (ISC): https://lucide.dev/icons/arrows-from-axis-vertical. See LICENSE. */
export const arrowsFromAxisVerticalGraphic = strokeIcon(
  [move(12, 22), line(12, 2)],
  [move(19, 15), line(22, 12), line(19, 9)],
  [move(22, 12), line(16, 12)],
  [move(5, 15), line(2, 12), line(5, 9)],
  [move(8, 12), line(2, 12)],
);
