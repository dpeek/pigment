import { close, cubic, line, move, strokeIcon } from "./path-helpers.ts";

export const homeGraphic = strokeIcon([
  move(4, 10.5),
  line(12, 3.5),
  line(20, 10.5),
  line(20, 19),
  cubic(20, 20.1, 19.1, 21, 18, 21),
  line(14.5, 21),
  line(14.5, 14.5),
  line(9.5, 14.5),
  line(9.5, 21),
  line(6, 21),
  cubic(4.9, 21, 4, 20.1, 4, 19),
  close(),
]);
