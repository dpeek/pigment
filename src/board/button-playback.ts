import type { ButtonComponentNode } from "../scene.ts";
import { mountBoardButton } from "./effect-fields.ts";
import { createBoardPressTarget } from "./press-target.ts";

export function createButtonPlayback(
  canvas: HTMLCanvasElement,
  node: ButtonComponentNode,
  invalidate: () => void,
) {
  const { props } = node;
  const target = createBoardPressTarget(
    canvas,
    node.id,
    props.label,
    invalidate,
  );
  let feedback: ReturnType<typeof setTimeout> | undefined;
  const runtime = mountBoardButton(
    target.button,
    !!props.disabled,
    invalidate,
    () => {
      clearTimeout(feedback);
      // Keep a short press visible even when Enter or a quick tap activates within one frame.
      feedback = setTimeout(() => {
        feedback = undefined;
        invalidate();
      }, 120);
      invalidate();
    },
  );

  return {
    component: "button" as const,
    configuration: JSON.stringify(props),
    get pointerId() {
      return target.pointerId;
    },
    get appearance() {
      const appearance = target.appearance;
      return {
        ...appearance,
        pressed: appearance.pressed || feedback !== undefined,
      };
    },
    clearHover: target.clearHover,
    setVisible: target.setVisible,
    handlePointer: target.handlePointer,
    destroy() {
      clearTimeout(feedback);
      runtime.destroy();
      target.destroy();
    },
  };
}
