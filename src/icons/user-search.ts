import { circle, cubic, line, move, strokeIcon } from "./path-helpers.ts";

/** Lucide user-search (ISC): https://lucide.dev/icons/user-search. See LICENSE. */
export const userSearchGraphic = strokeIcon(
  circle(10, 7, 4),
  [
    move(10.3, 15),
    line(7, 15),
    cubic(4.790861, 15, 3, 16.790861, 3, 19),
    line(3, 21),
  ],
  circle(17, 17, 3),
  [move(21, 21), line(19.1, 19.1)],
);
