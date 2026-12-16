import { circle, line, move, strokeIcon } from "./path-helpers.ts";

export const clockGraphic = strokeIcon(circle(12, 12, 9), [
  move(12, 6.5),
  line(12, 12),
  line(15.5, 14),
]);
