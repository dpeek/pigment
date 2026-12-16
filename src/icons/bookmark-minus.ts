import { close, cubic, line, move, strokeIcon } from "./path-helpers.ts";

/** Remove the local bookmark without deleting the underlying artboard. */
export const bookmarkMinusGraphic = strokeIcon(
  [
    move(5, 5),
    cubic(5, 3.895, 5.895, 3, 7, 3),
    line(17, 3),
    cubic(18.105, 3, 19, 3.895, 19, 5),
    line(19, 21),
    line(12, 17),
    line(5, 21),
    close(),
  ],
  [move(9, 10), line(15, 10)],
);
