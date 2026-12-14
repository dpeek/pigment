import { circle, cubic, line, move, strokeIcon } from "./path-helpers.ts";

/** Lucide case-sensitive (ISC): https://lucide.dev/icons/case-sensitive. See LICENSE.
 * SVG arcs use endpoint-to-center conversion and cubic spans of at most 90 degrees.
 */
export const caseSensitiveGraphic = strokeIcon(
  [
    move(2, 16),
    line(6.039, 6.31),
    cubic(
      6.116658034,
      6.123725636,
      6.298685955,
      6.002399974,
      6.5005,
      6.002399974,
    ),
    cubic(6.702314045, 6.002399974, 6.884341966, 6.123725636, 6.962, 6.31),
    line(11, 16),
  ],
  [move(22, 9), line(22, 16)],
  [move(3.304, 13), line(9.696, 13)],
  circle(18.5, 12.5, 3.5),
);
