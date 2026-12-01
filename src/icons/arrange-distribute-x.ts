import { line, move, roundedRect, strokeIcon } from './path-helpers.ts';

export const distributeXGraphic = strokeIcon(
  roundedRect(2, 7, 4, 10, 1),
  roundedRect(10, 4, 4, 16, 1),
  roundedRect(18, 7, 4, 10, 1),
  [move(6, 12), line(10, 12), move(14, 12), line(18, 12)],
);
