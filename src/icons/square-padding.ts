import { line, move, roundedRect, strokeIcon } from "./path-helpers.ts";

/** Lucide square-padding-horizontal and square-padding-vertical (ISC). See LICENSE. */
export const squarePaddingHorizontalGraphic = strokeIcon(
  roundedRect(3, 3, 18, 18, 2),
  [move(17, 16), line(17, 8)],
  [move(7, 16), line(7, 8)],
);

export const squarePaddingVerticalGraphic = strokeIcon(
  roundedRect(3, 3, 18, 18, 2),
  [move(8, 17), line(16, 17)],
  [move(8, 7), line(16, 7)],
);
