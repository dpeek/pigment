import { line, move, roundedRect, strokeIcon } from "./path-helpers.ts";

/** Lucide square-check (ISC): https://lucide.dev/icons/square-check. See LICENSE. */
export const squareCheckGraphic = strokeIcon(roundedRect(3, 3, 18, 18, 2), [
  move(16, 9),
  line(10.5, 14.5),
  line(8, 12),
]);
