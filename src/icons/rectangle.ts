import { roundedRect, strokeIcon } from './path-helpers.ts';

/** Rounded square with cubic quarter-circle corners. */
export const rectangleGraphic = strokeIcon(
  roundedRect(3, 3, 18, 18, 2),
);
