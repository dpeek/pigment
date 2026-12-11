import type { CheckboxComponentNode } from '../scene.ts';
import { createCheckboxInput, type CheckboxState } from '../ui/checkbox.ts';

/** The authored default seeds a checkbox each time a viewer opens. */
export function createCheckboxPlayback(canvas: HTMLCanvasElement, node: CheckboxComponentNode, invalidate: () => void) {
  const { props } = node;
  const events = new AbortController();
  let checked = props.initialChecked ?? false;
  let hovered = false;
  let pointerId: number | undefined;
  const input = createCheckboxInput('board-checkbox-' + crypto.randomUUID(), props.label, setChecked, events.signal);
  input.dataset.componentId = node.id;
  input.checked = checked;
  input.hidden = input.disabled = true;
  document.body.append(input);

  function setChecked(next: boolean): void {
    checked = input.checked = next;
    invalidate();
  }
  function release(): void {
    const previous = pointerId;
    pointerId = undefined;
    if (previous !== undefined && canvas.hasPointerCapture(previous)) canvas.releasePointerCapture(previous);
  }
  window.addEventListener('blur', () => { release(); hovered = false; invalidate(); }, { signal: events.signal });

  return {
    component: 'checkbox' as const,
    configuration: JSON.stringify(props),
    get pointerId() { return pointerId; },
    get appearance(): CheckboxState {
      return { checked, hovered, pressed: hovered && pointerId !== undefined, disabled: input.disabled,
        focused: input.matches(':focus-visible') };
    },
    clearHover() { hovered = false; },
    setVisible(visible: boolean) {
      input.hidden = !visible;
      input.disabled = !visible || !!props.disabled;
      if (!visible) { release(); hovered = false; }
    },
    handlePointer(event: PointerEvent, over: boolean): boolean {
      if (pointerId !== undefined && event.pointerId !== pointerId) return true;
      hovered = over;
      if (over || pointerId !== undefined) canvas.style.cursor = over && !input.disabled ? 'pointer' : 'default';
      if (event.type === 'pointerdown' && over && event.isPrimary && event.button === 0) {
        event.preventDefault();
        if (!input.disabled) {
          pointerId = event.pointerId;
          canvas.setPointerCapture(pointerId);
        }
        return true;
      }
      if (pointerId === undefined) return over && event.type === 'pointermove';
      if (event.type === 'pointercancel' || event.type === 'lostpointercapture' || event.type === 'pointermove' && !event.buttons) {
        release();
      } else if (event.type === 'pointerup') {
        release();
        if (over && !input.disabled) {
          input.focus({ preventScroll: true });
          setChecked(!checked);
        }
      }
      return true;
    },
    destroy() { events.abort(); release(); input.remove(); },
  };
}
