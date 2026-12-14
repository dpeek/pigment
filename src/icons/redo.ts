import { move, line, cubic, strokeIcon } from "./path-helpers.ts";

/** Redo arrow; circular arcs use cubic spans of at most 90°. */
export const redoGraphic = strokeIcon(
  [move(21, 7), line(21, 13), line(15, 13)],
  [
    move(3, 17),
    cubic(3, 12.029437251523, 7.029437251523, 8, 12, 8),
    cubic(
      14.214877740044,
      8.002255454949,
      16.351146864778,
      8.82115861943,
      18,
      10.3,
    ),
    line(21, 13),
  ],
);
