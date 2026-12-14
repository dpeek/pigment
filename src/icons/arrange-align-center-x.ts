import { line, move, roundedRect, strokeIcon } from "./path-helpers.ts";

export const alignCenterXGraphic = strokeIcon(
  [
    move(12, 2),
    line(12, 5),
    move(12, 9),
    line(12, 15),
    move(12, 19),
    line(12, 22),
  ],
  roundedRect(4, 5, 16, 4, 1),
  roundedRect(7, 15, 10, 4, 1),
);
