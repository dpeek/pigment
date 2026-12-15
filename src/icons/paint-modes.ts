import {
  circle,
  close,
  cubic,
  fillIcon,
  line,
  move,
  roundedRect,
  strokeIcon,
} from "./path-helpers.ts";

export const solidGraphic = fillIcon(roundedRect(3, 3, 18, 18, 3));

// Adapted from Lucide (ISC and MIT). See LICENSE.
// https://lucide.dev/icons/droplet
export const glassGraphic = strokeIcon(
  [
    move(12, 22),
    cubic(15.866, 22, 19, 18.866, 19, 15),
    cubic(19, 13, 18, 11.1, 16, 9.5),
    cubic(14, 7.9, 12.5, 5.5, 12, 3),
    cubic(11.5, 5.5, 10, 7.9, 8, 9.5),
    cubic(6, 11.1, 5, 13, 5, 15),
    cubic(5, 18.866, 8.134, 22, 12, 22),
    close(),
  ],
  [move(9, 15), cubic(9, 16.657, 10.343, 18, 12, 18)],
);

// https://lucide.dev/icons/image
export const imageGraphic = strokeIcon(
  roundedRect(3, 3, 18, 18, 2),
  circle(9, 9, 2),
  [
    move(21, 15),
    line(17.914, 11.914),
    cubic(17.133, 11.133, 15.867, 11.133, 15.086, 11.914),
    line(6, 21),
  ],
);

// The two handles echo the editable gradient axis.
export const linearGradientGraphic = strokeIcon(
  circle(5, 19, 3),
  [move(7.12, 16.88), line(16.88, 7.12)],
  circle(19, 5, 3),
);

// https://lucide.dev/icons/target
export const radialGradientGraphic = strokeIcon(
  circle(12, 12, 10),
  circle(12, 12, 6),
  circle(12, 12, 2),
);

// https://lucide.dev/icons/chart-pie
export const angularGradientGraphic = strokeIcon(
  [move(13, 2), cubic(17.8, 2, 22, 6.2, 22, 11), line(13, 11), close()],
  [
    move(21, 15),
    cubic(19.7, 19, 16.3, 22, 11.7, 22),
    cubic(6.34, 22, 2, 17.66, 2, 12.3),
    cubic(2, 7.7, 5, 4.3, 9, 3),
  ],
);

// https://lucide.dev/icons/diamond
export const diamondGradientGraphic = strokeIcon(
  [
    move(2.7, 10.3),
    cubic(1.76, 11.24, 1.76, 12.76, 2.7, 13.7),
    line(10.3, 21.3),
    cubic(11.24, 22.24, 12.76, 22.24, 13.7, 21.3),
    line(21.3, 13.7),
    cubic(22.24, 12.76, 22.24, 11.24, 21.3, 10.3),
    line(13.7, 2.7),
    cubic(12.76, 1.76, 11.24, 1.76, 10.3, 2.7),
    close(),
  ],
  [move(12, 7), line(17, 12), line(12, 17), line(7, 12), close()],
);
