import { line, move, strokeIcon } from './path-helpers.ts';

/** Lucide chevrons-up-down (ISC): https://lucide.dev/icons/chevrons-up-down. See LICENSE. */
export const chevronsUpDownGraphic = strokeIcon(
  [move(7, 15), line(12, 20), line(17, 15)],
  [move(7, 9), line(12, 4), line(17, 9)],
);
