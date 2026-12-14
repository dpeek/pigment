import { move, line, cubic, strokeIcon } from "./path-helpers.ts";

/** Reset arrow; circular arcs use cubic spans of at most 90°. */
export const resetGraphic = strokeIcon(
  [
    move(3, 12),
    cubic(3, 16.970562748477, 7.029437251523, 21, 12, 21),
    cubic(16.970562748477, 21, 21, 16.970562748477, 21, 12),
    cubic(21, 7.029437251523, 16.970562748477, 3, 12, 3),
    cubic(
      9.483951926346,
      3.009465100561,
      7.068969047726,
      3.991223718872,
      5.26,
      5.74,
    ),
    line(3, 8),
  ],
  [move(3, 3), line(3, 8), line(8, 8)],
);
