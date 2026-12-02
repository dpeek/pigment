import { iconIds } from '../icons/index.ts';
import type { IconId } from '../icons/index.ts';
import { createSelect } from '../ui/select.ts';

/** Catalogue data for the shared select control. */
export function createIconSelector(surface: SVGSVGElement, onChange: (id: IconId) => void, onOpen?: () => void) {
  return createSelect(surface, {
    id: 'editor-icon-source', label: 'Catalogue icon', onChange, onOpen,
    options: [...iconIds].sort().map((value) => ({ value, label: value, icon: value })),
  });
}
