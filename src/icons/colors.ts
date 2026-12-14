import { circle, close, cubic, move, strokeIcon } from "./path-helpers.ts";

/** A small original palette outline for the theme catalog. */
export const colorsGraphic = strokeIcon(
  [
    move(12, 3),
    cubic(6.5, 3, 2, 7, 2, 12),
    cubic(2, 17.5, 6.5, 21, 12, 21),
    cubic(14.5, 21, 15, 19, 13.5, 17.5),
    cubic(12, 16, 13, 14, 15, 14),
    cubic(19, 14, 22, 14, 22, 11),
    cubic(22, 6.5, 17, 3, 12, 3),
    close(),
  ],
  circle(7, 10, 1),
  circle(11, 7, 1),
  circle(16, 8, 1),
);
