import { cubic, line, move, strokeIcon } from './path-helpers.ts';

/** Rounded axis corner and an independent quarter-circle arc. */
export const rotationGraphic = strokeIcon(
  [
    move(3, 3), line(3, 19),
    cubic(3, 20.104569499661587, 3.895430500338413, 21, 5, 21),
    line(21, 21),
  ],
  [
    move(3, 11),
    cubic(8.522847498307932, 11, 13, 15.477152501692068, 13, 21),
  ],
);
