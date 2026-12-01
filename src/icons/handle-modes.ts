import { circle, line, move, roundedRect, strokeIcon } from './path-helpers.ts';

// Original handle diagrams: square anchors, circular controls, and separate
// tethers that stop at their outlines so the centers remain legible at 20px.
export const handlesFreeGraphic = strokeIcon(
  [move(5.5, 6.5), line(10, 12)],
  [move(14, 13), line(18.5, 10.5)],
  roundedRect(10, 12, 4, 4, 0),
  circle(4.5, 5.5, 1.5),
  circle(20, 9.5, 1.5),
);

export const handlesAlignedGraphic = strokeIcon(
  [move(5.5, 12), line(7, 12)],
  [move(11, 12), line(18.5, 12)],
  roundedRect(7, 10, 4, 4, 0),
  circle(4, 12, 1.5),
  circle(20, 12, 1.5),
);

export const handlesMirroredGraphic = strokeIcon(
  [move(5.5, 12), line(10, 12)],
  [move(14, 12), line(18.5, 12)],
  roundedRect(10, 10, 4, 4, 0),
  circle(4, 12, 1.5),
  circle(20, 12, 1.5),
);
