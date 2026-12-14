import { cubic, line, move, strokeIcon } from "./path-helpers.ts";

/** Lucide gap-horizontal and gap-vertical (ISC). See LICENSE. */
export const gapHorizontalGraphic = strokeIcon(
  [move(12, 2), line(12, 4)],
  [move(12, 8), line(12, 10)],
  [move(12, 14), line(12, 16)],
  [move(12, 20), line(12, 22)],
  [
    move(21, 3),
    line(18, 3),
    cubic(16.89543, 3, 16, 3.89543, 16, 5),
    line(16, 19),
    cubic(16, 20.10457, 16.89543, 21, 18, 21),
    line(21, 21),
  ],
  [
    move(3, 3),
    line(6, 3),
    cubic(7.10457, 3, 8, 3.89543, 8, 5),
    line(8, 19),
    cubic(8, 20.10457, 7.10457, 21, 6, 21),
    line(3, 21),
  ],
);

export const gapVerticalGraphic = strokeIcon(
  [move(2, 12), line(4, 12)],
  [move(8, 12), line(10, 12)],
  [move(14, 12), line(16, 12)],
  [move(20, 12), line(22, 12)],
  [
    move(3, 21),
    line(3, 18),
    cubic(3, 16.89543, 3.89543, 16, 5, 16),
    line(19, 16),
    cubic(20.10457, 16, 21, 16.89543, 21, 18),
    line(21, 21),
  ],
  [
    move(3, 3),
    line(3, 6),
    cubic(3, 7.10457, 3.89543, 8, 5, 8),
    line(19, 8),
    cubic(20.10457, 8, 21, 7.10457, 21, 6),
    line(21, 3),
  ],
);
