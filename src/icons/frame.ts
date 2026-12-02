import { line, move, strokeIcon } from './path-helpers.ts';

/** Fixed bounds extend beyond the four frame edges. */
export const frameGraphic = strokeIcon(
  [move(7, 3), line(7, 21)],
  [move(17, 3), line(17, 21)],
  [move(3, 7), line(21, 7)],
  [move(3, 17), line(21, 17)],
);

/** Separated corners show the frame opening around its retained contents. */
export const unframeGraphic = strokeIcon(
  [move(8, 3), line(3, 3), line(3, 8)],
  [move(16, 3), line(21, 3), line(21, 8)],
  [move(21, 16), line(21, 21), line(16, 21)],
  [move(8, 21), line(3, 21), line(3, 16)],
);
