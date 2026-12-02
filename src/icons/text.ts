import { line, move, strokeIcon } from './path-helpers.ts';

export const textGraphic = strokeIcon(
  [move(4, 7), line(4, 4), line(20, 4), line(20, 7)],
  [move(12, 4), line(12, 20)],
  [move(8, 20), line(16, 20)],
);
