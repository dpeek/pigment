import { cubic, line, move, strokeIcon } from "./path-helpers.ts";

const dot = (x: number, y: number) => [move(x, y), line(x + 0.01, y)];

/** Lucide opacity (ISC): https://lucide.dev/icons/opacity. See LICENSE. */
export const blurGraphic = strokeIcon(
  dot(12, 3),
  dot(12, 9),
  dot(15, 6),
  dot(18, 3),
  [
    move(21, 6),
    line(21, 19),
    cubic(21, 20.1045695, 20.1045695, 21, 19, 21),
    line(6, 21),
  ],
  dot(3, 12),
  dot(3, 18),
  dot(3, 6),
  dot(6, 15),
  dot(6, 3),
  dot(6, 9),
  dot(9, 12),
  dot(9, 6),
);
