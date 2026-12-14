import {
  close,
  cubic,
  fillIcon,
  line,
  move,
  roundedRect,
} from "./path-helpers.ts";

/** Lucide skip-forward (ISC): https://lucide.dev/icons/skip-forward. See LICENSE.
 * SVG arcs are converted to cubic spans of at most 90 degrees.
 */
export const skipForwardGraphic = fillIcon(roundedRect(19.5, 3, 3, 18, 1.5), [
  move(6.029, 4.285),
  cubic(
    5.411135947,
    3.914277409,
    4.64161937,
    3.904568018,
    4.014598305,
    4.259583246,
  ),
  cubic(3.387577241, 4.614598474, 2.999993068, 5.279450746, 3, 6),
  line(3, 18),
  cubic(
    2.999993068,
    18.720549254,
    3.387577241,
    19.385401526,
    4.014598305,
    19.740416754,
  ),
  cubic(4.64161937, 20.095431982, 5.411135947, 20.085722591, 6.029, 19.715),
  line(16.026, 13.717),
  cubic(
    16.629686601,
    13.356314366,
    16.999586641,
    12.70507943,
    17.000201351,
    12.001850263,
  ),
  cubic(17.000816062, 11.298621097, 16.63205511, 10.646740478, 16.029, 10.285),
  close(),
]);
