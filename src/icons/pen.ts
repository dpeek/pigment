import { circle, close, line, move, strokeIcon } from './path-helpers.ts';

/** Original pen-nib diagram in the catalog's editable monochrome path format. */
export const penGraphic = strokeIcon(
  [move(3, 21), line(6, 10), line(14, 4), line(20, 10), line(14, 18), close()],
  [move(14, 4), line(17, 2), line(22, 7), line(20, 10)],
  [move(3, 21), line(10, 14)],
  circle(11, 13, 1.5),
);
