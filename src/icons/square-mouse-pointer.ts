import { close, cubic, line, move, strokeIcon } from './path-helpers.ts';

/** Lucide square-mouse-pointer (ISC): https://lucide.dev/icons/square-mouse-pointer. See LICENSE.
 * SVG arcs use endpoint-to-center conversion and cubic spans of at most 90 degrees.
 */
export const squareMousePointerGraphic = strokeIcon(
  [
    move(12.034, 12.681),
    cubic(11.960316696, 12.496147668, 12.003752415, 12.285175989, 12.144464202, 12.144464202),
    cubic(12.285175989, 12.003752415, 12.496147668, 11.960316696, 12.681, 12.034),
    line(21.681, 15.534),
    cubic(21.878754923, 15.611272347, 22.006144533, 15.805009922, 21.998719149, 16.017195898),
    cubic(21.991293765, 16.229381875, 21.850672792, 16.4137405, 21.648, 16.477),
    line(18.204, 17.545),
    cubic(17.888524311, 17.642537298, 17.641537298, 17.889524311, 17.544, 18.205),
    line(16.477, 21.648),
    cubic(16.4137405, 21.850672792, 16.229381875, 21.991293765, 16.017195898, 21.998719149),
    cubic(15.805009922, 22.006144533, 15.611272347, 21.878754923, 15.534, 21.681),
    close(),
  ],
  [
    move(21, 11), line(21, 5),
    cubic(21, 3.8954305, 20.1045695, 3, 19, 3),
    line(5, 3),
    cubic(3.8954305, 3, 3, 3.8954305, 3, 5),
    line(3, 19),
    cubic(3, 20.1045695, 3.8954305, 21, 5, 21),
    line(11, 21),
  ],
);
