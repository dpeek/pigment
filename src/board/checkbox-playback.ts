import type { CheckboxComponentNode } from "../scene.ts";
import type { CheckboxState } from "../ui/checkbox.ts";
import { mountBoardCheckbox } from "./effect-fields.ts";
import { createBoardPressTarget } from "./press-target.ts";

/** The authored default seeds a checkbox each time a viewer opens. */
export function createCheckboxPlayback(
  canvas: HTMLCanvasElement,
  node: CheckboxComponentNode,
  invalidate: () => void,
) {
  const { props } = node;
  const target = createBoardPressTarget(
    canvas,
    node.id,
    props.label,
    invalidate,
  );
  const runtime = mountBoardCheckbox(
    target.button,
    props.initialChecked ?? false,
    !!props.disabled,
    invalidate,
  );

  return {
    component: "checkbox" as const,
    configuration: JSON.stringify(props),
    get pointerId() {
      return target.pointerId;
    },
    get appearance(): CheckboxState {
      return { ...target.appearance, checked: runtime.root.model()!.checked };
    },
    clearHover: target.clearHover,
    setVisible: target.setVisible,
    handlePointer: target.handlePointer,
    destroy() {
      runtime.destroy();
      target.destroy();
    },
  };
}
