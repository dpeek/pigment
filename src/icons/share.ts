import { cubic, line, move, strokeIcon } from "./path-helpers.ts";

export const shareGraphic = strokeIcon(
  [move(12, 14), line(12, 3)],
  [move(7.5, 7.5), line(12, 3), line(16.5, 7.5)],
  [
    move(5, 12),
    line(5, 18.5),
    cubic(5, 20, 6, 21, 7.5, 21),
    line(16.5, 21),
    cubic(18, 21, 19, 20, 19, 18.5),
    line(19, 12),
  ],
);
