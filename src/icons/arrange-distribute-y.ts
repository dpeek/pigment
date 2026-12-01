import { line, move, roundedRect, strokeIcon } from './path-helpers.ts';

export const distributeYGraphic = strokeIcon(
  roundedRect(7, 2, 10, 4, 1),
  roundedRect(4, 10, 16, 4, 1),
  roundedRect(7, 18, 10, 4, 1),
  [move(12, 6), line(12, 10), move(12, 14), line(12, 18)],
);
