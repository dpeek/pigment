import { line, move, roundedRect, strokeIcon } from './path-helpers.ts';

export const alignLeftGraphic = strokeIcon(
  [move(3, 3), line(3, 21)],
  roundedRect(7, 5, 14, 4, 1),
  roundedRect(7, 15, 9, 4, 1),
);
