import { line, move, roundedRect, strokeIcon } from "./path-helpers.ts";

// The layer sits beside an arrow; a boundary line distinguishes the stack ends.
export const bringForwardGraphic = strokeIcon(roundedRect(3, 10, 9, 10, 1), [
  move(18, 19),
  line(18, 5),
  move(14, 9),
  line(18, 5),
  line(22, 9),
]);

export const sendBackwardGraphic = strokeIcon(roundedRect(3, 4, 9, 10, 1), [
  move(18, 5),
  line(18, 19),
  move(14, 15),
  line(18, 19),
  line(22, 15),
]);

export const bringToFrontGraphic = strokeIcon(
  roundedRect(3, 11, 9, 10, 1),
  [move(18, 20), line(18, 8), move(14, 12), line(18, 8), line(22, 12)],
  [move(14, 3), line(22, 3)],
);

export const sendToBackGraphic = strokeIcon(
  roundedRect(3, 3, 9, 10, 1),
  [move(18, 4), line(18, 16), move(14, 12), line(18, 16), line(22, 12)],
  [move(14, 21), line(22, 21)],
);
