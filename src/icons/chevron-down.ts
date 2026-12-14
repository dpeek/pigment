import { line, move, strokeIcon } from "./path-helpers.ts";

export const chevronDownGraphic = strokeIcon([
  move(6, 9),
  line(12, 15),
  line(18, 9),
]);
