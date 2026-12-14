import { roundedRect, strokeIcon } from "./path-helpers.ts";

/** Four building blocks, stored in the same editable path format as the catalog. */
export const componentsGraphic = strokeIcon(
  roundedRect(3, 3, 7, 7, 1.5),
  roundedRect(14, 3, 7, 7, 1.5),
  roundedRect(3, 14, 7, 7, 1.5),
  roundedRect(14, 14, 7, 7, 1.5),
);
