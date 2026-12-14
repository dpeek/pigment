import { line, move, roundedRect, strokeIcon } from "./path-helpers.ts";

export const flowFreeGraphic = strokeIcon(
  roundedRect(3, 4, 10, 8, 1),
  roundedRect(11, 14, 10, 6, 1),
);
export const flowHorizontalGraphic = strokeIcon(
  roundedRect(3, 6, 7, 12, 1),
  roundedRect(14, 6, 7, 12, 1),
);
export const flowVerticalGraphic = strokeIcon(
  roundedRect(6, 3, 12, 7, 1),
  roundedRect(6, 14, 12, 7, 1),
);

export const stretchHorizontalGraphic = strokeIcon(
  [move(3, 3), line(3, 21)],
  [move(21, 3), line(21, 21)],
  roundedRect(7, 5, 10, 4, 1),
  roundedRect(7, 15, 10, 4, 1),
);
export const stretchVerticalGraphic = strokeIcon(
  [move(3, 3), line(21, 3)],
  [move(3, 21), line(21, 21)],
  roundedRect(5, 7, 4, 10, 1),
  roundedRect(15, 7, 4, 10, 1),
);
