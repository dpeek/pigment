import { close, cubic, fillIcon, line, move } from './path-helpers.ts';

export const playGraphic = fillIcon([
  move(5, 4.5),
  cubic(5, 3.3, 5.9, 2.8, 7, 3.4),
  line(20.2, 10.9),
  cubic(21.1, 11.4, 21.1, 12.6, 20.2, 13.1),
  line(7, 20.6),
  cubic(5.9, 21.2, 5, 20.7, 5, 19.5),
  close(),
]);
