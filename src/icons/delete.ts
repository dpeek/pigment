import { move, line, cubic, strokeIcon } from './path-helpers.ts';

/** Trash can with separate round strokes and cubic quarter-circle corners. */
export const deleteGraphic = strokeIcon(
  [
    move(10, 11),
    line(10, 17),
  ],
  [
    move(14, 11),
    line(14, 17),
  ],
  [
    move(19, 6),
    line(19, 20),
    cubic(19, 21.104569499662, 18.104569499662, 22, 17, 22),
    line(7, 22),
    cubic(5.895430500338, 22, 5, 21.104569499662, 5, 20),
    line(5, 6),
  ],
  [
    move(3, 6),
    line(21, 6),
  ],
  [
    move(8, 6),
    line(8, 4),
    cubic(8, 2.895430500338, 8.895430500338, 2, 10, 2),
    line(14, 2),
    cubic(15.104569499662, 2, 16, 2.895430500338, 16, 4),
    line(16, 6),
  ],
);
