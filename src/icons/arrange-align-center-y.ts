import { line, move, roundedRect, strokeIcon } from "./path-helpers.ts";

export const alignCenterYGraphic = strokeIcon(
  [
    move(2, 12),
    line(5, 12),
    move(9, 12),
    line(15, 12),
    move(19, 12),
    line(22, 12),
  ],
  roundedRect(5, 4, 4, 16, 1),
  roundedRect(15, 7, 4, 10, 1),
);
