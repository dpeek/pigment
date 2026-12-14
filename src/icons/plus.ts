import { line, move, strokeIcon } from "./path-helpers.ts";

export const plusGraphic = strokeIcon(
  [move(7, 12), line(17, 12)],
  [move(12, 7), line(12, 17)],
);
