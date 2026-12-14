import {
  close,
  cubic,
  fillIcon,
  line,
  move,
  roundedRect,
} from "./path-helpers.ts";

/** Lucide skip-back (ISC): https://lucide.dev/icons/skip-back. See LICENSE.
 * SVG arcs are converted to cubic spans of at most 90 degrees.
 */
export const skipBackGraphic = fillIcon(
  [
    move(17.971, 4.285),
    cubic(
      18.588864053,
      3.914277409,
      19.35838063,
      3.904568018,
      19.985401695,
      4.259583246,
    ),
    cubic(20.612422759, 4.614598474, 21.000006932, 5.279450746, 21, 6),
    line(21, 18),
    cubic(
      21.000006932,
      18.720549254,
      20.612422759,
      19.385401526,
      19.985401695,
      19.740416754,
    ),
    cubic(
      19.35838063,
      20.095431982,
      18.588864053,
      20.085722591,
      17.971,
      19.715,
    ),
    line(7.974, 13.717),
    cubic(
      7.370313399,
      13.356314366,
      7.000413359,
      12.70507943,
      6.999798649,
      12.001850263,
    ),
    cubic(6.999183938, 11.298621097, 7.36794489, 10.646740478, 7.971, 10.285),
    close(),
  ],
  roundedRect(1.5, 3, 3, 18, 1.5),
);
