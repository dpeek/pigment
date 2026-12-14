import { line, move, strokeIcon } from "./path-helpers.ts";

export const backGraphic = strokeIcon(
  [move(18, 12), line(6, 12)],
  [move(11, 7), line(6, 12), line(11, 17)],
);
