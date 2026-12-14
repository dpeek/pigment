import { line, move, strokeIcon } from "./path-helpers.ts";

export const lineHeightGraphic = strokeIcon(
  [move(6, 4), line(6, 20)],
  [move(3, 7), line(6, 4), line(9, 7)],
  [move(3, 17), line(6, 20), line(9, 17)],
  [
    move(13, 4),
    line(21, 4),
    move(13, 12),
    line(19, 12),
    move(13, 20),
    line(21, 20),
  ],
);
