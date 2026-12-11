import { line, move, roundedRect, strokeIcon } from './path-helpers.ts';

/** Lucide bot (ISC): https://lucide.dev/icons/bot. See LICENSE. */
export const botGraphic = strokeIcon(
  [move(12, 8), line(12, 4), line(8, 4)],
  roundedRect(4, 8, 16, 12, 2),
  [move(2, 14), line(4, 14)],
  [move(20, 14), line(22, 14)],
  [move(15, 13), line(15, 15)],
  [move(9, 13), line(9, 15)],
);
