import { line, move, roundedRect, strokeIcon } from './path-helpers.ts';

export const strokeWidthGraphic = strokeIcon(
  [move(3.25, 3), line(20.75, 3)],
  roundedRect(3, 7, 18, 4, 1),
  roundedRect(3, 15, 18, 6, 1),
);
