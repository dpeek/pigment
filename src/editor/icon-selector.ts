import type { Motion } from "../core/motion.ts";
import { iconIds } from "../icons/index.ts";
import type { IconId } from "../icons/index.ts";
import { createSelect } from "../ui/select.ts";
import { ACCORDION_CONTENT_RADIUS } from "../ui/accordion-layout.ts";
import { inspectorLabelStyle } from "../ui/typography.ts";

export const iconOptions = [...iconIds]
  .sort()
  .map((value) => ({ value, label: value, icon: value }));

/** Catalogue data for the shared select control. */
export function createIconSelector(
  surface: HTMLElement,
  onChange: (id: IconId) => void,
  onOpen?: () => void,
  semanticParent?: HTMLElement,
  motion?: Motion,
) {
  return createSelect(surface, {
    id: "editor-icon-source",
    label: "Catalogue icon",
    labelStyle: inspectorLabelStyle,
    semanticParent,
    motion,
    onChange,
    onOpen,
    cornerRadius: ACCORDION_CONTENT_RADIUS,
    options: iconOptions,
  });
}
