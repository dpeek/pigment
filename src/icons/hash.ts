import { line, move, strokeIcon } from './path-helpers.ts';

/** Lucide hash (ISC): https://lucide.dev/icons/hash. See LICENSE. */
export const hashGraphic = strokeIcon(
  [move(4, 9), line(20, 9)],
  [move(4, 15), line(20, 15)],
  [move(10, 3), line(8, 21)],
  [move(16, 3), line(14, 21)],
);
