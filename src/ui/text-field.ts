import type { Rect } from "../core/geometry.ts";
import { themeColor } from "../theme.ts";
import type { UiLayer } from "../ui.ts";
import { renderInputValue, trackInputDraft } from "./input-value.ts";
import { fieldFitsClip } from "./numeric-field-layout.ts";
import { ACCORDION_CONTENT_RADIUS } from "./accordion-layout.ts";
import { inspectorLabelStyle } from "./typography.ts";

type Options = {
  id: string;
  label: string;
  maxLength: number;
  required?: boolean;
  onCommit(value: string): void;
};

/** Native single-line editing with the same draft, selection, and composition paint as numeric fields. */
export function createTextField(parent: HTMLElement, options: Options) {
  const events = new AbortController();
  const { signal } = events;
  const input = document.createElement("input");
  input.type = "text";
  input.id = options.id;
  input.className = "gpu-text-field";
  input.hidden = true;
  input.maxLength = options.maxLength;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("aria-label", options.label);
  if (options.required) input.setAttribute("aria-required", "true");
  parent.append(input);
  const draft = trackInputDraft(input, signal);
  let value = "";
  let identity: string | undefined;
  let bounds: Rect | undefined;
  let editing = false;
  let invalid = false;
  let disabled = false;
  let nativePosition = "";

  function setInvalid(next: boolean) {
    invalid = next;
    input.setAttribute("aria-invalid", String(next));
  }

  function finish(commit: boolean, keepInvalid = false): boolean {
    if (!editing) return true;
    const next = input.value.trim();
    if (commit && options.required && !next && keepInvalid) {
      setInvalid(true);
      return false;
    }
    editing = false;
    setInvalid(false);
    if (commit && next !== value && (!options.required || next))
      options.onCommit(next);
    input.value = value;
    return true;
  }

  input.addEventListener(
    "focus",
    () => {
      editing = !input.disabled;
    },
    { signal },
  );
  input.addEventListener(
    "input",
    () => {
      if (invalid && input.value.trim()) setInvalid(false);
    },
    { signal },
  );
  input.addEventListener("blur", () => finish(true), { signal });
  input.addEventListener(
    "keydown",
    (event) => {
      if (
        event.isComposing ||
        draft.composing ||
        (event.key !== "Enter" && event.key !== "Escape")
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (finish(event.key === "Enter", true)) input.blur();
    },
    { signal },
  );

  return {
    input,
    get editing() {
      return editing;
    },
    update(
      next: string,
      nextBounds: Rect | undefined,
      clip: Rect,
      blocked: boolean,
      key?: string,
    ) {
      if (key !== identity || next !== value || !nextBounds || blocked)
        finish(false);
      identity = key;
      value = next;
      bounds = nextBounds;
      disabled = blocked;
      input.hidden = !bounds;
      input.disabled = !bounds || disabled;
      if (!editing && input.value !== value) input.value = value;
      if (!bounds) return;
      const font = inspectorLabelStyle.font;
      const interactive = !disabled && fieldFitsClip(bounds, clip);
      const position = JSON.stringify([
        bounds.x,
        bounds.y,
        bounds.width,
        bounds.height,
        font,
        interactive,
      ]);
      if (position === nativePosition) return;
      nativePosition = position;
      Object.assign(input.style, {
        left: bounds.x + "px",
        top: bounds.y + "px",
        width: bounds.width + "px",
        height: bounds.height + "px",
        font,
        pointerEvents: interactive ? "auto" : "none",
      });
    },
    finish,
    get layers(): UiLayer[] {
      if (!bounds || bounds.width <= 0 || bounds.height <= 0) return [];
      const id = options.id;
      return [
        {
          rectangles: [
            {
              type: "rect",
              id,
              ...bounds,
              cornerRadius: ACCORDION_CONTENT_RADIUS,
              fill: { type: "solid", color: themeColor("field-background") },
              shadow: invalid ? "invalid" : editing ? "focus" : undefined,
            },
          ],
          icons: [],
          labels: [],
        },
        renderInputValue({
          id,
          bounds,
          text: editing ? input.value : value,
          font: inspectorLabelStyle.font,
          color: themeColor(disabled ? "text-muted" : "text"),
          draft: editing ? draft.read() : undefined,
        }),
      ];
    },
    destroy() {
      events.abort();
      input.remove();
    },
  };
}
