import { line, move, roundedRect, strokeIcon } from './path-helpers.ts';

export const alignBottomGraphic = strokeIcon(
  [move(3, 21), line(21, 21)],
  roundedRect(5, 3, 4, 14, 1),
  roundedRect(15, 8, 4, 9, 1),
);
