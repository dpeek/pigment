import { line, move, roundedRect, strokeIcon } from './path-helpers.ts';

export const alignRightGraphic = strokeIcon(
  [move(21, 3), line(21, 21)],
  roundedRect(3, 5, 14, 4, 1),
  roundedRect(8, 15, 9, 4, 1),
);
