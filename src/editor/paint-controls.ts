import { fontForRole } from "../ui/typography.ts";
import { createInteractionFills } from "../ui/interaction-fill.ts";
import type { Motion } from "../core/motion.ts";
import { colorToHex } from "../core/color";
import type { Point, Rect } from "../core/geometry";
import {
  isGradient,
  GRADIENT_NAMES,
  type Paint,
  type RectFill,
} from "../core/paint";
import type { IconId } from "../icons/index.ts";
import type { Scene, SceneNode } from "../scene";
import { DEFAULT_DROP_SHADOW, isBoxNode } from "../scene";
import { uiLayers } from "../ui";
import type { TextLabel, UiIcon, UiOverlay, UiRect } from "../ui";
import { createCheckboxInput, renderCheckbox } from "../ui/checkbox.ts";
import { createNumericField } from "../ui/numeric-field";
import { ACCORDION_CONTENT_RADIUS } from "../ui/accordion-layout";
import { containsFieldPoint, fieldFitsClip } from "../ui/numeric-field-layout";
import type { NumericFieldLayout } from "../ui/numeric-field-layout";
import { createPaintPicker } from "../ui/color-picker";
import type { ColorPickerToolbarBounds } from "../ui/color-picker-layout";
import { paintSwatch } from "../ui/paint-swatch";
import {
  APPEARANCE_TARGETS,
  getPaint,
  getPaintColor,
  getPaintOpacity,
  isPaintEnabled,
} from "./appearance";
import type { AppearanceChange, AppearanceTarget } from "./appearance";
import type { PaintControlsLayout } from "./properties-layout";
import { MAX_PROPERTY_VALUE, parseNumericValue } from "./properties";
import type { EditorActions } from "./view";
import { themeColor } from "../theme.ts";
import { BoardImageImportError } from "../board/image-assets.ts";

type Actions = Pick<
  EditorActions,
  | "beginAppearanceEdit"
  | "previewAppearanceEdit"
  | "importFillImage"
  | "imageFileTypes"
  | "beginBackgroundEdit"
  | "previewBackgroundEdit"
  | "endPropertyEdit"
>;
const PAINT_TARGETS = [...APPEARANCE_TARGETS, "background"] as const;
type PaintTarget = (typeof PAINT_TARGETS)[number];
type Button = {
  id: string;
  bounds: Rect;
  visible: boolean;
  disabled: boolean;
} & (
  | { kind: "toggle"; target: AppearanceTarget; enabled: boolean }
  | {
      kind: "paint";
      target: PaintTarget;
      paint: RectFill;
      enabled: boolean;
      label: string;
    }
);
type Popup = {
  target: PaintTarget;
  nodeId?: string;
  sessionId: number;
  buttonId: string;
};
const WHITE = themeColor("text");
const BLUE = themeColor("accent");
const FIELD = themeColor("field-background");
const EMPTY: Rect = { x: 0, y: 0, width: 0, height: 0 };
const TITLES: Record<PaintTarget, string> = {
  fill: "Fill",
  stroke: "Stroke",
  shadow: "Drop shadow",
  background: "Fill",
};

type NumericSpec = {
  id: string;
  target: AppearanceTarget;
  label: string;
  icon?: IconId;
  accessible: string;
  minimum: number;
  maximum: number;
  layout: (layout: PaintControlsLayout) => NumericFieldLayout | undefined;
  read: (node: SceneNode) => number;
  change: (value: number) => AppearanceChange;
};
const opacityField = (target: AppearanceTarget): NumericSpec => ({
  id: `${target}-opacity`,
  target,
  label: "%",
  accessible: `${TITLES[target]} opacity`,
  minimum: 0,
  maximum: 100,
  layout: (layout) => layout.sections[target]?.opacity,
  read: (node) => getPaintOpacity(node, target),
  change: (opacity) => ({ kind: "opacity", target, opacity }),
});
const numericSpecs: NumericSpec[] = [
  opacityField("fill"),
  opacityField("stroke"),
  {
    id: "stroke-width",
    target: "stroke",
    label: "",
    icon: "stroke-width",
    accessible: "Stroke width",
    minimum: 0,
    maximum: MAX_PROPERTY_VALUE,
    layout: (layout) => layout.sections.stroke?.strokeWidth,
    read: (node) => (isBoxNode(node) ? (node.stroke?.width ?? 2) : 0),
    change: (width) => ({ kind: "strokeWidth", width }),
  },
  opacityField("shadow"),
  ...(
    [
      ["offsetX", "offset-x", "X", "X offset"],
      ["offsetY", "offset-y", "Y", "Y offset"],
      ["blur", "blur", "", "blur"],
    ] as const
  ).map(([property, id, label, name]): NumericSpec => ({
    id: `shadow-${id}`,
    target: "shadow",
    label,
    icon: property === "blur" ? "blur" : undefined,
    accessible: `Drop shadow ${name}`,
    minimum: property === "blur" ? 0 : -MAX_PROPERTY_VALUE,
    maximum: MAX_PROPERTY_VALUE,
    layout: (layout) => layout.sections.shadow?.[property],
    read: (node) =>
      isBoxNode(node) ? (node.dropShadow ?? DEFAULT_DROP_SHADOW)[property] : 0,
    change: (value) => ({ kind: "shadowDimension", property, value }),
  })),
];

/** Paint swatches and numeric fields share one document edit for each interaction. */
export function createPaintControls(
  surface: HTMLElement,
  actions: Actions,
  semanticParent = document.body,
  motion?: Motion,
  reveal?: (row: Rect) => void,
  toolbarBounds?: () => ColorPickerToolbarBounds | undefined,
) {
  const events = new AbortController();
  const fills = createInteractionFills(motion);
  const semantics = document.createElement("div");
  semantics.setAttribute("role", "group");
  semantics.setAttribute("aria-label", "Appearance");
  semanticParent.append(semantics);
  const semanticButtons = new Map<
    string,
    HTMLButtonElement | HTMLInputElement
  >();
  let node: SceneNode | undefined;
  let background: Paint | undefined;
  let bounds = EMPTY;
  let layout: PaintControlsLayout | undefined;
  let clip = EMPTY;
  let panel = EMPTY;
  let disabled = true;
  let buttons: Button[] = [];
  let hovered: string | undefined;
  let focused: string | undefined;
  let pressed: { pointerId: number; id: string } | undefined;
  let popup: Popup | undefined;
  let imageRequest: AbortController | undefined;

  function cancelImageRequest(): void {
    if (!imageRequest) return;
    imageRequest.abort();
    imageRequest = undefined;
    picker.showImageStatus("");
  }

  function chooseImage(): void {
    const owner = popup;
    if (owner?.target !== "fill" || !isBoxNode(node)) return;
    cancelImageRequest();
    const request = new AbortController();
    imageRequest = request;
    const input = document.createElement("input");
    input.type = "file";
    input.id = "editor-fill-image-file";
    input.accept = actions.imageFileTypes?.join(",") ?? "image/*";
    input.hidden = true;
    semantics.append(input);
    request.signal.addEventListener("abort", () => input.remove(), {
      once: true,
    });
    input.addEventListener(
      "cancel",
      () => {
        picker.finishImageChoice();
        cancelImageRequest();
      },
      { signal: request.signal },
    );
    input.addEventListener(
      "change",
      async () => {
        const file = input.files?.[0];
        input.remove();
        picker.finishImageChoice();
        if (file) picker.showImageStatus("Loading image…");
        try {
          if (
            file &&
            (await actions.importFillImage?.(
              file,
              owner.sessionId,
              request.signal,
            )) &&
            node?.id === owner.nodeId &&
            !popup &&
            !events.signal.aborted
          ) {
            semanticButtons.get(owner.buttonId)?.focus({ preventScroll: true });
          }
        } catch (error) {
          if (popup === owner && !request.signal.aborted) {
            const message =
              error instanceof BoardImageImportError
                ? error.message
                : error instanceof RangeError
                  ? "Image exceeds the size limit."
                  : "Couldn’t load this image. Try another file.";
            picker.showImageStatus(message);
          }
        } finally {
          if (imageRequest === request) {
            imageRequest = undefined;
            request.abort();
          }
        }
      },
      { signal: request.signal, once: true },
    );
    // Keep this in the originating click so the browser can open its file chooser.
    try {
      input.click();
    } catch {
      cancelImageRequest();
      picker.finishImageChoice();
      picker.showImageStatus("Couldn’t open the file chooser.");
    }
  }

  function closePicker(commit: boolean, focus = false): void {
    const previous = popup;
    popup = undefined;
    cancelImageRequest();
    picker.close();
    if (!previous) return;
    actions.endPropertyEdit(commit);
    if (focus)
      semanticButtons.get(previous.buttonId)?.focus({ preventScroll: true });
  }

  let pickerPaint: RectFill = { type: "solid", color: { ...BLUE } };
  const picker = createPaintPicker(surface, {
    semanticParent,
    motion,
    toolbarBounds,
    chooseImage: actions.importFillImage ? chooseImage : undefined,
    changeImagePlacement(change) {
      if (
        popup?.target === "fill" &&
        isBoxNode(node) &&
        node.fill?.type === "image"
      ) {
        cancelImageRequest();
        actions.previewAppearanceEdit({ ...change, target: "fill" });
        pickerPaint = node.fill;
      }
      return pickerPaint;
    },
    change(change) {
      cancelImageRequest();
      const target = popup?.target;
      // Publishing an edit synchronously refreshes the paint shown in the inspector.
      if (target === "background") {
        actions.previewBackgroundEdit(change);
        pickerPaint = background ?? pickerPaint;
      } else if (target && node) {
        if (change.kind === "color")
          actions.previewAppearanceEdit({ ...change, target });
        else if (target !== "shadow")
          actions.previewAppearanceEdit({ ...change, target });
        const updated = getPaint(node, target);
        if (updated) pickerPaint = updated;
      }
      return pickerPaint;
    },
    close: (commit) => closePicker(commit, true),
  });

  function edit(change: AppearanceChange): void {
    closePicker(true);
    if (actions.beginAppearanceEdit() === null) return;
    actions.previewAppearanceEdit(change);
    actions.endPropertyEdit(true);
  }

  function pickerAnchor(button: Button): Rect {
    return {
      x: panel.x,
      y: button.bounds.y,
      width: panel.width,
      height: button.bounds.height,
    };
  }

  function addPaintButton(
    target: PaintTarget,
    input: Rect,
    paint: RectFill,
    enabled: boolean,
  ): void {
    const paintName = isGradient(paint)
      ? GRADIENT_NAMES[paint.type].toLowerCase() + " gradient"
      : paint.type === "liquid-glass"
        ? "liquid glass"
        : paint.type;
    buttons.push({
      id: `editor-${target}-paint`,
      target,
      kind: "paint",
      bounds: input,
      paint,
      enabled,
      visible: input.width >= 40 && fieldFitsClip(input, clip),
      disabled: disabled || !enabled,
      label:
        target === "shadow"
          ? "Drop shadow color"
          : `${TITLES[target]} paint, ${paintName}`,
    });
  }

  function activate(button: Button, checked?: boolean): void {
    if (button.disabled || !button.visible) return;
    if (button.kind === "toggle") {
      edit({
        kind: "enabled",
        target: button.target,
        enabled: checked ?? !button.enabled,
      });
      return;
    }
    if (popup?.buttonId === button.id) {
      closePicker(true);
      return;
    }
    closePicker(true);
    const sessionId =
      button.target === "background"
        ? actions.beginBackgroundEdit()
        : actions.beginAppearanceEdit();
    if (sessionId === null) return;
    popup = {
      target: button.target,
      nodeId: node?.id,
      sessionId,
      buttonId: button.id,
    };
    pickerPaint = button.paint;
    const colorOnly =
      button.target === "shadow" ||
      (button.target !== "background" && !isBoxNode(node));
    semanticButtons.get(button.id)?.setAttribute("aria-expanded", "true");
    const rectFill = button.target === "fill" && isBoxNode(node);
    const mode = rectFill
      ? "rect-fill"
      : button.target === "stroke"
        ? "rect-stroke"
        : colorOnly
          ? "color"
          : "paint";
    picker.open(
      pickerPaint,
      pickerAnchor(button),
      TITLES[button.target],
      mode,
      (rectFill || mode === "rect-stroke") && isBoxNode(node)
        ? node
        : undefined,
    );
  }

  const groups = new Map(
    PAINT_TARGETS.map((target) => {
      // Group each section's buttons and fields in visual order for native Tab navigation.
      const group = document.createElement("div");
      semantics.append(group);
      for (const name of target === "background"
        ? ["paint"]
        : ["toggle", "paint"]) {
        const id = `editor-${target}-${name}`;
        function activateById(checked?: boolean): void {
          const button = buttons.find((candidate) => candidate.id === id);
          if (button) activate(button, checked);
        }
        let element: HTMLInputElement | HTMLButtonElement;
        if (name === "toggle") {
          element = createCheckboxInput(
            id,
            TITLES[target],
            activateById,
            events.signal,
          );
        } else {
          element = document.createElement("button");
          element.id = id;
          element.type = "button";
          element.className = "visually-hidden";
          element.addEventListener("click", () => activateById(), {
            signal: events.signal,
          });
        }
        element.addEventListener(
          "focus",
          () => {
            focused = id;
            const button = buttons.find((candidate) => candidate.id === id);
            if (button) reveal?.(button.bounds);
          },
          { signal: events.signal },
        );
        element.addEventListener(
          "blur",
          () => {
            if (focused === id) focused = undefined;
          },
          { signal: events.signal },
        );
        group.append(element);
        semanticButtons.set(id, element);
      }
      return [target, group] as const;
    }),
  );

  const fields = numericSpecs.map((spec) =>
    createNumericField(surface, {
      id: `editor-${spec.id}`,
      label: spec.label,
      icon: spec.icon,
      accessibleLabel: spec.accessible,
      semanticParent: groups.get(spec.target),
      motion,
      cornerRadius: ACCORDION_CONTENT_RADIUS,
      revealOnFocus: reveal,
      minimum: spec.minimum,
      maximum: spec.maximum,
      parse: (text) => parseNumericValue(text, spec.minimum, spec.maximum),
      begin() {
        closePicker(true);
        return actions.beginAppearanceEdit() !== null;
      },
      preview: (value) => actions.previewAppearanceEdit(spec.change(value)),
      end: actions.endPropertyEdit,
    }),
  );

  function pointFromEvent(event: MouseEvent): Point {
    const rect = surface.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) * surface.clientWidth) / rect.width,
      y: ((event.clientY - rect.top) * surface.clientHeight) / rect.height,
    };
  }

  function release(): void {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId))
      surface.releasePointerCapture(previous.pointerId);
  }

  function hitGradient(point: Point) {
    return !containsFieldPoint(panel, point) && picker.hitGradient(point);
  }
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (!popup) return;
      if (
        event.target instanceof Element &&
        event.target.closest("[data-color-picker]")
      )
        return;
      const point = pointFromEvent(event);
      const opener = buttons.find((button) => button.id === popup?.buttonId);
      if (
        !picker.hit(point) &&
        !hitGradient(point) &&
        !(opener && containsFieldPoint(opener.bounds, point))
      )
        closePicker(true);
    },
    { signal: events.signal, capture: true },
  );
  window.addEventListener("blur", release, { signal: events.signal });
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && pressed) {
        event.preventDefault();
        release();
        hovered = undefined;
      }
    },
    { signal: events.signal },
  );

  return {
    get pointerId() {
      return (
        picker.pointerId ??
        pressed?.pointerId ??
        fields.find((field) => field.pointerId !== undefined)?.pointerId
      );
    },
    get popupOpen() {
      return picker.isOpen;
    },
    get popupBounds() {
      return picker.popupBounds;
    },
    get popupLayers() {
      return picker.isOpen ? uiLayers(picker.overlay) : [];
    },
    setGradientTransform: picker.setGradientTransform,
    get gradientOverlay() {
      return picker.gradientOverlay;
    },
    hitPopup: (point: Point) => picker.hit(point) || hitGradient(point),
    closePicker,
    finish(): void {
      release();
      hovered = undefined;
      for (const field of fields) field.finish(true);
      closePicker(true);
    },
    update(
      target: Scene | SceneNode | undefined,
      nextLayout: PaintControlsLayout,
      nextClip: Rect,
      nextPanel: Rect,
      nextDisabled: boolean,
      editId?: number,
    ): void {
      const nextNode = target && "type" in target ? target : undefined;
      if (
        popup &&
        (!target ||
          nextNode?.id !== popup.nodeId ||
          nextDisabled ||
          editId !== popup.sessionId)
      ) {
        popup = undefined;
        cancelImageRequest();
        picker.close();
      }
      if (node?.id !== nextNode?.id || (nextDisabled && !disabled)) {
        fills.clear();
        release();
        hovered = undefined;
      }
      node = nextNode;
      background =
        target && "background" in target ? target.background : undefined;
      layout = nextLayout;
      bounds = layout.bounds;
      clip = nextClip;
      panel = nextPanel;
      disabled = nextDisabled;
      semantics.hidden = !target;
      buttons = [];
      if (background && layout.sections.background)
        addPaintButton(
          "background",
          layout.sections.background.input,
          background,
          true,
        );
      for (const target of APPEARANCE_TARGETS) {
        const section = layout.sections[target];
        if (!node || !section) continue;
        const enabled = isPaintEnabled(node, target);
        const toggleBounds = section.toggle;
        buttons.push({
          id: `editor-${target}-toggle`,
          target,
          kind: "toggle",
          enabled,
          bounds: toggleBounds,
          visible: fieldFitsClip(toggleBounds, clip),
          disabled,
        });
        const paint = getPaint(node, target) ?? {
          type: "solid",
          color: getPaintColor(node, target),
        };
        addPaintButton(target, section.input, paint, enabled);
      }
      for (const [id, element] of semanticButtons) {
        const button = buttons.find((candidate) => candidate.id === id);
        if (!button?.visible) {
          fills.clear(id);
          if (hovered === id) hovered = undefined;
          if (pressed?.id === id) release();
        }
        if (!button) {
          element.hidden = true;
          element.disabled = true;
          continue;
        }
        // Vertical clipping affects pointer hits and painting. A keyboard focus can scroll to this row.
        element.hidden =
          !button.visible &&
          (!reveal ||
            button.bounds.height > clip.height ||
            button.bounds.width > clip.width ||
            button.bounds.width < (button.kind === "paint" ? 40 : 1));
        element.disabled = button.disabled;
        if (button.kind === "toggle") {
          (element as HTMLInputElement).checked = button.enabled;
        } else {
          element.textContent = button.label;
          element.setAttribute("aria-haspopup", "dialog");
          element.setAttribute(
            "aria-expanded",
            String(popup?.buttonId === button.id),
          );
        }
      }
      const fieldClip = { ...clip, x: panel.x, width: panel.width };
      fields.forEach((field, index) => {
        const spec = numericSpecs[index];
        field.update(
          node ? spec.read(node) : 0,
          spec.layout(nextLayout),
          fieldClip,
          disabled || !node || !isPaintEnabled(node, spec.target),
          node?.id,
        );
      });
      if (popup) {
        const opener = buttons.find((button) => button.id === popup?.buttonId);
        if (opener?.visible) picker.reposition(pickerAnchor(opener));
        else closePicker(true);
      }
    },
    hit(point: Point): boolean {
      return (
        picker.hit(point) ||
        (!semantics.hidden &&
          containsFieldPoint(bounds, point) &&
          containsFieldPoint(clip, point))
      );
    },
    clearHover(): void {
      hovered = undefined;
      picker.clearHover();
      fields.forEach((field) => field.clearHover());
    },
    handlePointer(event: PointerEvent): boolean {
      if (picker.pointerId !== undefined) return picker.handlePointer(event);
      const owner = fields.find((field) => field.pointerId !== undefined);
      if (owner) return owner.handlePointer(event);
      if (pressed && event.pointerId !== pressed.pointerId) return true;
      if (
        event.type === "pointercancel" ||
        event.type === "lostpointercapture"
      ) {
        if (!pressed) return false;
        release();
        hovered = undefined;
        return true;
      }
      const point = pointFromEvent(event);
      if (!pressed && (picker.hit(point) || hitGradient(point))) {
        hovered = undefined;
        for (const field of fields) field.clearHover();
        return picker.handlePointer(event);
      }
      picker.clearHover();
      const button = buttons.find(
        (candidate) =>
          candidate.visible && containsFieldPoint(candidate.bounds, point),
      );
      hovered = button?.id;
      if (button || pressed) for (const field of fields) field.clearHover();
      if (button || pressed)
        surface.style.cursor =
          button && !button.disabled ? "pointer" : "default";
      if (event.type === "pointerdown" && button) {
        if (event.isPrimary && event.button === 0 && !button.disabled) {
          event.preventDefault();
          const focusTarget =
            button.kind === "toggle"
              ? semanticButtons.get(button.id)!
              : surface;
          focusTarget.focus({ preventScroll: true });
          pressed = { pointerId: event.pointerId, id: button.id };
          surface.setPointerCapture(event.pointerId);
        }
        return true;
      }
      if (event.type === "pointerup" && pressed) {
        const id = pressed.id;
        release();
        if (button?.id === id) activate(button);
        return true;
      }
      if (pressed && event.type === "pointermove" && !(event.buttons & 1)) {
        release();
        return true;
      }
      if (pressed || button) return true;
      for (const field of fields) {
        if (!field.handlePointer(event)) continue;
        fields.forEach((other) => {
          if (other !== field) other.clearHover();
        });
        return true;
      }
      return false;
    },
    get overlay(): UiOverlay {
      if (semantics.hidden || !layout)
        return { rectangles: [], labels: [], icons: [] };
      const rectangles: UiRect[] = [];
      const labels: TextLabel[] = [];
      const icons: UiIcon[] = [];
      for (const target of PAINT_TARGETS) {
        const section = layout.sections[target];
        if (!section) continue;
        labels.push({
          text: TITLES[target],
          x: section.title.x,
          y: section.title.y + section.title.height / 2,
          font: fontForRole("title", 12, 500),
          color: themeColor("text-muted"),
        });
      }
      for (const button of buttons) {
        if (!button.visible) continue;
        const { x, y, width, height } = button.bounds;
        const held =
          (hovered === button.id && pressed?.id === button.id) ||
          (focused === button.id &&
            semanticButtons.get(button.id)!.matches(":active"));
        if (button.kind === "toggle") {
          const checkbox = renderCheckbox(
            { id: button.id, bounds: button.bounds, motion: fills },
            {
              checked: button.enabled,
              hovered: hovered === button.id,
              pressed: held,
              focused: semanticButtons
                .get(button.id)!
                .matches(":focus-visible"),
              disabled: button.disabled,
            },
          );
          rectangles.push(...checkbox.rectangles);
          icons.push(...checkbox.icons);
          continue;
        }
        const tone = button.disabled
          ? "disabled"
          : held
            ? "pressed"
            : hovered === button.id
              ? "hover"
              : "surface";
        const background =
          tone === "surface" || tone === "disabled" ? FIELD : themeColor(tone);
        const radius = Math.max(
          0,
          Math.min(ACCORDION_CONTENT_RADIUS, width / 2, height / 2),
        );
        rectangles.push({
          type: "rect",
          id: button.id,
          ...button.bounds,
          cornerRadius: radius,
          fill: {
            type: "solid",
            color: fills.fill(button.id, tone, background),
          },
        });
        const showLabel = width >= (button.target === "shadow" ? 96 : 76);
        const box = {
          x: x + (showLabel ? 4 : (width - 24) / 2),
          y: y + 4,
          width: 24,
          height: height - 8,
        };
        const { paint } = button;
        const faded = disabled || !button.enabled;
        const tint = faded ? { ...FIELD, a: FIELD.a * 0.6 } : undefined;
        rectangles.push(
          paintSwatch(
            `${button.id}-color`,
            box,
            paint,
            Math.max(0, radius - 4),
            tint,
          ),
        );
        if (showLabel) {
          const text =
            paint.type === "image"
              ? "Image"
              : isGradient(paint)
                ? GRADIENT_NAMES[paint.type]
                : paint.type === "liquid-glass"
                  ? "Glass"
                  : button.target === "shadow" || button.target === "background"
                    ? colorToHex(paint.color)
                    : "Solid";
          labels.push({
            text,
            x: x + 36,
            y: y + height / 2,
            font: fontForRole("body", 13),
            color: { ...WHITE, a: WHITE.a * (faded ? 0.3 : 1) },
          });
        }
        if (
          (focused === button.id || popup?.buttonId === button.id) &&
          !button.disabled
        )
          rectangles.push({
            type: "rect",
            id: `${button.id}-focus`,
            ...button.bounds,
            cornerRadius: radius,
            stroke: { width: 1, paint: { type: "solid", color: BLUE } },
          });
      }
      return {
        rectangles,
        labels,
        icons,
        clip,
        layers: fields.flatMap((field) => uiLayers(field.overlay)),
      };
    },
    destroy(): void {
      events.abort();
      closePicker(false);
      release();
      fills.clear();
      fields.forEach((field) => field.destroy());
      picker.destroy();
      semantics.remove();
    },
  };
}
