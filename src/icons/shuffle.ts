import { cubic, line, move, strokeIcon } from "./path-helpers.ts";

/** Lucide shuffle: https://lucide.dev/icons/shuffle. See LICENSE. */
export const shuffleGraphic = strokeIcon(
  [move(18, 14), line(22, 18), line(18, 22)],
  [move(18, 2), line(22, 6), line(18, 10)],
  [
    move(2, 18),
    line(3.973, 18),
    cubic(5.285265244, 18.008963241, 6.518460494, 17.373680839, 7.273, 16.3),
    line(12.727, 7.7),
    cubic(13.481539506, 6.626319161, 14.714734756, 5.991036759, 16.027, 6),
    line(22, 6),
  ],
  [
    move(2, 6),
    line(3.972, 6),
    cubic(5.492627466, 5.989417328, 6.887737894, 6.841984811, 7.572, 8.2),
  ],
  [
    move(22, 18),
    line(15.959, 18),
    cubic(14.62802977, 17.986424857, 13.391002474, 17.311682696, 12.659, 16.2),
    line(12.3, 15.75),
  ],
);
