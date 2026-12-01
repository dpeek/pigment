import { line, move, roundedRect, strokeIcon } from './path-helpers.ts';

export const alignTopGraphic = strokeIcon(
  [move(3, 3), line(21, 3)],
  roundedRect(5, 7, 4, 14, 1),
  roundedRect(15, 7, 4, 9, 1),
);
