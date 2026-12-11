import { line, move, roundedRect, strokeIcon } from './path-helpers.ts';

/** Lucide square-letter-i (ISC): https://lucide.dev/icons/square-letter-i. See LICENSE. */
export const squareLetterIGraphic = strokeIcon(
  [move(12, 16), line(12, 8)],
  roundedRect(3, 3, 18, 18, 2),
);
