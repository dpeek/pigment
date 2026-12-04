import { circle, line, move, strokeIcon } from './path-helpers.ts';

export const searchGraphic = strokeIcon(
  circle(10.5, 10.5, 6.5),
  [move(15.1, 15.1), line(20.5, 20.5)],
);
