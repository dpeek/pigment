import { line, move, strokeIcon } from './path-helpers.ts';

/** Lucide list-collapse (ISC): https://lucide.dev/icons/list-collapse. See LICENSE. */
export const listCollapseGraphic = strokeIcon(
  [move(10, 5), line(21, 5)],
  [move(10, 12), line(21, 12)],
  [move(10, 19), line(21, 19)],
  [move(3, 10), line(6, 7), line(3, 4)],
  [move(3, 20), line(6, 17), line(3, 14)],
);
