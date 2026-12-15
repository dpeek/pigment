import { fontForRole } from "./typography.ts";
import { createInteractionFills } from "./interaction-fill.ts";
import type { Motion } from "../core/motion.ts";
import { colorToHex, hsvToRgb, rgbToHsv } from "../core/color";
import type { Color, Hsv } from "../core/color";
import type { Affine2D, Point, Rect } from "../core/geometry";
import {
  isGradient,
  GRADIENT_NAMES,
  gradientPosition,
  gradientStops,
  sampledStop,
  GLASS_CONTROLS,
  GLASS_SETTINGS,
  glassSettings,
  glassValue,
  IMAGE_CENTER,
} from "../core/paint";
import type {
  GradientChange,
  GradientInterpolation,
  GradientStop,
  GradientPaint,
  GlassPaintChange,
  GlassSetting,
  ImageFit,
  ImagePaint,
  ImagePosition,
  LiquidGlassPaint,
  Paint,
  RectFill,
} from "../core/paint";
import type { TextLabel, UiIcon, UiOverlay, UiRect } from "../ui";
import { iconCatalog } from "../icons/index.ts";
import type { TooltipTarget } from "./tooltip.ts";
import {
  colorPickerPosition,
  imagePositions,
  layoutColorPicker,
  paintModes,
  pickColorPickerPart,
} from "./color-picker-layout";
import type {
  ColorPickerPart,
  ColorPickerToolbarBounds,
  ImagePlacementPart,
} from "./color-picker-layout";
import { containsFieldPoint } from "./numeric-field-layout";
import { surfaceRect } from "./panel";
import { paintSwatch } from "./paint-swatch";
import { fitLabel, measureText } from "./text";
import { invalidateAppearance } from "../app-invalidation";
import { colorTokenIds, isColorTokenId, themeColor } from "../theme";
import type { ColorTokenId } from "../theme";
import {
  dragAxis,
  drawGradient,
  drawPins,
  gradientHandles,
  nearestPin,
  pickGradient,
  rampPins,
  ringPosition,
  stopSpan,
} from "./gradient-handles.ts";
import type { GradientHandles, GradientHandle } from "./gradient-handles.ts";

import { snapStop } from "./gradient-snapping.ts";

type Slider = "h" | "s" | "v" | "a";
type Press = {
  pointerId: number;
  part: ColorPickerPart;
  drag?: {
    from: Point;
    paint: GradientPaint;
    handle: Exclude<GradientHandle, "ring">;
    handles?: GradientHandles;
    offset: number;
    point?: Point;
    guides: UiRect[];
    snapped?: boolean;
    angle?: number;
  };
};
const MODES = {
  solid: "solid",
  linear: "linear-gradient",
  radial: "radial-gradient",
  angular: "angular-gradient",
  diamond: "diamond-gradient",
  glass: "liquid-glass",
  image: "image",
} as const;
type Mode = (typeof paintModes)[number];
type Choice =
  | GradientInterpolation
  | "add"
  | "remove"
  | Mode
  | "replace"
  | "start"
  | "end"
  | ImagePlacementPart;
const MODE_LABELS: Record<Mode, string> = {
  solid: "Solid",
  linear: GRADIENT_NAMES[MODES.linear] + " gradient",
  radial: GRADIENT_NAMES[MODES.radial] + " gradient",
  angular: GRADIENT_NAMES[MODES.angular] + " gradient",
  diamond: GRADIENT_NAMES[MODES.diamond] + " gradient",
  glass: "Liquid glass",
  image: "Image",
};
export type PaintPickerChange =
  | { kind: "paintMode"; mode: Paint["type"] }
  | GradientChange
  | { kind: "color"; stop: number; color: Color }
  | GlassPaintChange;
export type ImagePlacementChange =
  | { kind: "imageFit"; fit: ImageFit }
  | { kind: "imagePosition"; position: ImagePosition };
const placementChoices = new Map<ImagePlacementPart, ImagePlacementChange>([
  ["cover", { kind: "imageFit", fit: "cover" }],
  ["contain", { kind: "imageFit", fit: "contain" }],
  ...imagePositions.map(
    ({ part, position }) =>
      [part, { kind: "imagePosition", position }] as const,
  ),
]);
function isPlacement(part: Choice): part is ImagePlacementPart {
  return placementChoices.has(part as ImagePlacementPart);
}
function isSelectedPlacement(
  paint: ImagePaint,
  change: ImagePlacementChange,
): boolean {
  if (change.kind === "imageFit") return (paint.fit ?? "cover") === change.fit;
  const position = paint.position ?? IMAGE_CENTER;
  return position.x === change.position.x && position.y === change.position.y;
}

type ShapeBounds = Pick<Rect, "width" | "height"> & { cornerRadius?: number };
function previewBounds(
  area: Rect,
  target?: ShapeBounds,
): Rect & { cornerRadius: number } {
  if (!target) return { ...area, cornerRadius: 4 };
  const scale =
    target.width > 0 && target.height > 0
      ? Math.min(area.width / target.width, area.height / target.height)
      : 0;
  const width = target.width * scale,
    height = target.height * scale;
  return {
    x: area.x + (area.width - width) / 2,
    y: area.y + (area.height - height) / 2,
    width,
    height,
    cornerRadius: (target.cornerRadius ?? 0) * scale,
  };
}
export type PaintPickerOptions = {
  motion?: Motion;
  semanticParent?: HTMLElement;
  change(change: PaintPickerChange): RectFill;
  chooseImage?(): void;
  changeImagePlacement?(change: ImagePlacementChange): RectFill;
  close(commit: boolean): void;
  idPrefix?: string;
  solidOnly?: boolean;
  toolbarBounds?: () => ColorPickerToolbarBounds | undefined;
};
const WHITE: Color = { r: 1, g: 1, b: 1, a: 1 };
const BLACK: Color = { r: 0, g: 0, b: 0, a: 1 };
const SLIDERS: Record<Slider, { label: string; maximum: number }> = {
  h: { label: "Hue", maximum: 360 },
  s: { label: "Saturation", maximum: 100 },
  v: { label: "Brightness", maximum: 100 },
  a: { label: "Color opacity", maximum: 100 },
};

/** Shared GPU paint editor; the owner stores inactive modes and the edit transaction. */
export function createPaintPicker(
  surface: HTMLElement | SVGSVGElement,
  options: PaintPickerOptions,
) {
  const events = new AbortController();
  const fills = createInteractionFills(options.motion);
  const prefix = options.idPrefix ?? "editor-color-picker";
  const choicePrefix = options.idPrefix ?? "editor-paint-picker";
  const semantic = document.createElement("div");
  semantic.id = prefix;
  semantic.dataset.colorPicker = "true";
  semantic.className = "visually-hidden";
  semantic.setAttribute("role", "dialog");
  semantic.setAttribute("aria-label", "Paint editor");
  semantic.hidden = true;
  (options.semanticParent ?? document.body).append(semantic);
  const sliders = new Map<Slider, HTMLInputElement>();
  const opticalSliders = new Map<GlassSetting, HTMLInputElement>();
  const choices = new Map<Choice, HTMLButtonElement>();
  const swatches = new Map<ColorTokenId, HTMLButtonElement>();
  let alignmentGroup: HTMLDivElement | undefined;
  const doneButton = document.createElement("button");
  doneButton.type = "button";
  doneButton.textContent = "Done";
  doneButton.id = `${prefix}-done`;
  let opened = false;
  let solidOnly = !!options.solidOnly;
  let allowImage = false;
  let allowGlassControls = false;
  let choosingImage = false;
  const imageError = document.createElement("div");
  imageError.id = `${prefix}-image-error`;
  imageError.setAttribute("role", "status");
  let anchor: Rect = { x: 0, y: 0, width: 0, height: 0 };
  let title = "Paint";
  let shapeBounds: ShapeBounds | undefined;
  let paint: RectFill = { type: "solid", color: WHITE };
  let activeStop = 0;
  let snapEnabled = true;
  let gradientTransform: Affine2D | undefined;
  let covered: ((point: Point) => boolean) | undefined;
  let hsv: Hsv = { h: 0, s: 1, v: 1 };
  let alpha = 1;
  let pressed: Press | undefined;
  let hovered: ColorPickerPart | undefined;
  let focused: Slider | ColorPickerPart | undefined;

  function controlFill(part: ColorPickerPart, selected = false): Color {
    const held =
      (hovered === part && pressed?.part === part) ||
      (focused === part && document.activeElement?.matches(":active"));
    const tone = selected
      ? "accent"
      : held
        ? "pressed"
        : hovered === part
          ? "hover"
          : "surface";
    return fills.fill(
      part,
      tone,
      themeColor(tone === "surface" ? "field-background" : tone),
    );
  }

  function layout() {
    return layoutColorPicker(
      surface.clientWidth,
      surface.clientHeight,
      anchor,
      paint.type,
      {
        solidOnly,
        allowImage,
        imagePlacement: !!options.changeImagePlacement,
        glassControls: allowGlassControls,
        imageError: !!imageError.textContent,
        toolbars: options.toolbarBounds?.(),
      },
    );
  }
  function currentColor(): Color {
    return hsvToRgb(hsv, alpha);
  }
  function currentGlassSettings(glass: LiquidGlassPaint) {
    return glassSettings(
      glass,
      shapeBounds ? Math.min(shapeBounds.width, shapeBounds.height) : 0,
    );
  }
  function swatchToken(part: string | undefined): ColorTokenId | undefined {
    const token = part?.startsWith("swatch:") ? part.slice(7) : undefined;
    return token && isColorTokenId(token) ? token : undefined;
  }

  function loadColor(): void {
    if (paint.type === "image") return;
    const color = isGradient(paint)
      ? gradientStops(paint)[activeStop].color
      : paint.color;
    hsv = rgbToHsv(color);
    alpha = color.a;
    updateSliders();
  }

  const positionInput = document.createElement("input");
  positionInput.type = "range";
  positionInput.id = choicePrefix + "-position";
  positionInput.min = "0";
  positionInput.max = "100";
  positionInput.step = "0.1";
  positionInput.setAttribute("aria-label", "Stop position in percent");
  positionInput.addEventListener(
    "input",
    () => moveStop(Number(positionInput.value) / 100),
    { signal: events.signal },
  );
  positionInput.addEventListener(
    "focus",
    () => {
      focused = "position";
    },
    { signal: events.signal },
  );
  positionInput.addEventListener(
    "blur",
    () => {
      if (focused === "position") focused = undefined;
    },
    { signal: events.signal },
  );

  function updateChoices(): void {
    const stops = isGradient(paint) ? gradientStops(paint) : undefined;
    positionInput.hidden = !stops;
    positionInput.disabled = !opened || !stops;
    if (stops) {
      positionInput.value = String(stops[activeStop].offset * 100);
      positionInput.setAttribute(
        "aria-valuetext",
        `Stop ${activeStop + 1} of ${stops.length}, ${Number((stops[activeStop].offset * 100).toFixed(1))} percent`,
      );
    }
    const image = allowImage && paint.type === "image" ? paint : undefined;
    const glass =
      allowGlassControls && paint.type === "liquid-glass" ? paint : undefined;
    const settings = glass && currentGlassSettings(glass);
    if (alignmentGroup) alignmentGroup.hidden = !image;
    const activeAlignment =
      image &&
      imagePositions.find(({ position }) =>
        isSelectedPlacement(image, { kind: "imagePosition", position }),
      )?.part;
    for (const [key, button] of choices) {
      if (key === "srgb" || key === "oklab") {
        button.hidden = solidOnly || !stops;
        button.disabled = !opened || button.hidden;
        button.setAttribute(
          "aria-pressed",
          String(isGradient(paint) && key === (paint.interpolation ?? "srgb")),
        );
        continue;
      }
      if (isPlacement(key)) {
        button.hidden = !image;
        button.disabled = !opened || button.hidden;
        const selected =
          !!image && isSelectedPlacement(image, placementChoices.get(key)!);
        button.setAttribute("aria-pressed", String(selected));
        if (key.startsWith("position-"))
          button.tabIndex =
            key === (activeAlignment ?? "position-center") ? 0 : -1;
        if (button.hidden) fills.clear(key);
        continue;
      }
      const visible =
        !solidOnly &&
        (key === "start" || key === "end" || key === "add" || key === "remove"
          ? !!stops
          : key === "replace"
            ? allowImage && paint.type === "image"
            : key !== "image" || allowImage);
      button.hidden = !visible;
      if (!visible) fills.clear(key);
      button.disabled = !opened || !visible;
      if (key === "remove" && stops && stops.length <= 2)
        button.disabled = true;
      if (
        key === "replace" ||
        key === "add" ||
        key === "remove" ||
        key === "start" ||
        key === "end"
      )
        continue;
      const active = MODES[key] === paint.type;
      button.setAttribute("aria-pressed", String(active));
    }
    for (const element of [...sliders.values(), ...swatches.values()]) {
      element.hidden = paint.type === "image";
      element.disabled = !opened || element.hidden;
    }
    for (const [property, input] of opticalSliders) {
      input.hidden = !glass;
      input.disabled = !opened || !glass;
      if (!glass) continue;
      const { unit = "" } = GLASS_CONTROLS[property];
      const value = glassValue(settings, property);
      input.value = String(value);
      input.setAttribute("aria-valuetext", `${value}${unit}`);
    }
  }

  function updateSliders(): void {
    for (const [key, input] of sliders) {
      const value =
        key === "a" ? alpha * 100 : key === "h" ? hsv.h : hsv[key] * 100;
      input.value = String(value);
      input.setAttribute(
        "aria-valuetext",
        `${Math.round(value)}${key === "h" ? " degrees" : " percent"}`,
      );
    }
  }

  function preview(): void {
    updateSliders();
    const next = options.change({
      kind: "color",
      stop: !isGradient(paint) ? 0 : activeStop,
      color: currentColor(),
    });
    if (!opened) return;
    // Keep the HSV draft while dragging, including hue at zero saturation/brightness.
    paint = next;
    updateChoices();
  }

  function previewGlass(change: GlassPaintChange): void {
    if (!opened || !allowGlassControls || paint.type !== "liquid-glass") return;
    const next = options.change(change);
    if (!opened) return;
    paint = next;
    updateChoices();
  }

  function activateChoice(choice: Choice): void {
    if (!opened || solidOnly) return;
    imageError.textContent = "";
    if (choice === "srgb" || choice === "oklab") {
      if (!isGradient(paint) || (paint.interpolation ?? "srgb") === choice)
        return;
      const next = options.change({
        kind: "gradientInterpolation",
        interpolation: choice,
      });
      if (opened) {
        paint = next;
        updateChoices();
      }
      return;
    }
    if (isPlacement(choice)) {
      if (paint.type !== "image" || !options.changeImagePlacement) return;
      const change = placementChoices.get(choice)!;
      if (isSelectedPlacement(paint, change)) return;
      const next = options.changeImagePlacement(change);
      if (opened) {
        paint = next;
        updateChoices();
      }
      return;
    }
    if (choice === "image" || choice === "replace") {
      const available =
        choice === "replace" ? paint.type === "image" : paint.type !== "image";
      if (!allowImage || !options.chooseImage || !available) return;
      choosingImage = true;
      options.chooseImage();
      return;
    }
    if (
      choice === "add" ||
      choice === "remove" ||
      choice === "start" ||
      choice === "end"
    ) {
      if (!isGradient(paint)) return;
      const stops = gradientStops(paint);
      if (choice === "add") {
        const offsets = [0, ...stops.map((s) => s.offset), 1];
        let gap = 0,
          offset = 0;
        for (let i = 1; i < offsets.length; i++) {
          const width = offsets[i] - offsets[i - 1];
          if (width > gap) {
            gap = width;
            offset = offsets[i - 1] + width / 2;
          }
        }
        insertStop(offset);
        return;
      }
      if (choice === "remove") {
        if (stops.length > 2)
          changeStops(
            stops.filter((_, i) => i !== activeStop),
            Math.max(0, activeStop - 1),
          );
        return;
      }
      activeStop =
        (activeStop + stops.length + (choice === "start" ? -1 : 1)) %
        stops.length;
    } else {
      const mode = MODES[choice];
      if (paint.type === mode) return;
      const next = options.change({ kind: "paintMode", mode });
      if (!opened) return;
      activeStop =
        isGradient(paint) && isGradient(next)
          ? Math.min(activeStop, gradientStops(next).length - 1)
          : 0;
      paint = next;
    }
    loadColor();
    updateChoices();
  }

  function activateSwatch(token: ColorTokenId): void {
    if (!opened || paint.type === "image") return;
    const next = options.change({
      kind: "color",
      stop: !isGradient(paint) ? 0 : activeStop,
      color: { ...themeColor(token) },
    });
    if (!opened) return;
    paint = next;
    loadColor();
    updateChoices();
  }

  function release(): Press | undefined {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId))
      surface.releasePointerCapture(previous.pointerId);
    return previous;
  }

  function close(): void {
    opened = false;
    choosingImage = false;
    imageError.textContent = "";
    fills.clear();
    hovered = focused = undefined;
    release();
    if (semantic.contains(document.activeElement))
      (document.activeElement as HTMLElement).blur();
    semantic.hidden = true;
    for (const input of sliders.values()) input.disabled = true;
    for (const input of opticalSliders.values()) input.disabled = true;
    for (const button of choices.values()) button.disabled = true;
    for (const button of swatches.values()) button.disabled = true;
    doneButton.disabled = true;
    positionInput.disabled = true;
  }

  function requestClose(commit: boolean): void {
    if (!opened) return;
    close();
    // The owner restores focus to the invoking swatch after committing/cancelling.
    options.close(commit);
  }

  function addChoice(key: Choice, label: string, parent = semantic) {
    const button = document.createElement("button");
    button.type = "button";
    button.id = `${choicePrefix}-${key}`;
    button.dataset.paintChoice = "true";
    button.textContent = label;
    button.disabled = true;
    button.addEventListener("click", () => activateChoice(key), {
      signal: events.signal,
    });
    button.addEventListener(
      "focus",
      () => {
        focused = key;
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "blur",
      () => {
        if (focused === key) focused = undefined;
      },
      { signal: events.signal },
    );
    choices.set(key, button);
    parent.append(button);
    return button;
  }
  if (!options.solidOnly) {
    for (const key of paintModes) {
      if (key !== "image" || options.chooseImage)
        addChoice(key, MODE_LABELS[key] + " paint");
    }
    for (const [key, label] of [
      ["srgb", "sRGB interpolation"],
      ["oklab", "Perceptual interpolation (OKLab)"],
      ["start", "Previous gradient stop"],
      ["end", "Next gradient stop"],
      ["remove", "Remove stop"],
      ["add", "Add stop"],
    ] as const) {
      addChoice(key, label);
    }
    semantic.append(positionInput);
    for (const property of GLASS_SETTINGS) {
      const input = document.createElement("input");
      input.type = "range";
      const { label, min, max, step } = GLASS_CONTROLS[property];
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.id = `${prefix}-${property}`;
      input.setAttribute("aria-label", label);
      input.disabled = true;
      input.addEventListener(
        "input",
        () => {
          previewGlass({
            kind: "glassSetting",
            property,
            value: Number(input.value),
          });
        },
        { signal: events.signal },
      );
      input.addEventListener(
        "focus",
        () => {
          focused = property;
        },
        { signal: events.signal },
      );
      input.addEventListener(
        "blur",
        () => {
          if (focused === property) focused = undefined;
        },
        { signal: events.signal },
      );
      opticalSliders.set(property, input);
      semantic.append(input);
    }
    if (options.changeImagePlacement) {
      addChoice("cover", "Fill shape");
      addChoice("contain", "Fit image");
    }
    if (options.chooseImage) addChoice("replace", "Replace image…");
    if (options.changeImagePlacement) {
      alignmentGroup = document.createElement("div");
      alignmentGroup.setAttribute("role", "group");
      alignmentGroup.setAttribute("aria-label", "Image alignment");
      semantic.append(alignmentGroup);
      imagePositions.forEach(({ part, label }, i) => {
        const button = addChoice(part, `Align image ${label}`, alignmentGroup);
        button.addEventListener(
          "keydown",
          (event) => {
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            const x = i % 3,
              y = Math.floor(i / 3);
            const directions: Record<string, number> = {
              ArrowLeft: i - Math.min(x, 1),
              ArrowRight: i + Math.min(2 - x, 1),
              ArrowUp: i - 3 * Math.min(y, 1),
              ArrowDown: i + 3 * Math.min(2 - y, 1),
              Home: 0,
              End: 8,
            };
            const index = directions[event.key];
            if (index === undefined) return;
            event.preventDefault();
            event.stopPropagation();
            const next = imagePositions[index].part;
            choices.get(next)!.focus({ preventScroll: true });
            activateChoice(next);
          },
          { signal: events.signal },
        );
      });
    }
  }

  for (const [key, config] of Object.entries(SLIDERS) as [
    Slider,
    (typeof SLIDERS)[Slider],
  ][]) {
    const input = document.createElement("input");
    input.type = "range";
    input.min = "0";
    input.max = String(config.maximum);
    input.step = "1";
    input.id = `${prefix}-${key}`;
    input.setAttribute("aria-label", config.label);
    input.disabled = true;
    input.addEventListener(
      "input",
      () => {
        if (!opened || paint.type === "image") return;
        if (key === "a") alpha = Number(input.value) / 100;
        else if (key === "h") hsv = { ...hsv, h: Number(input.value) };
        else hsv = { ...hsv, [key]: Number(input.value) / 100 };
        preview();
      },
      { signal: events.signal },
    );
    input.addEventListener(
      "focus",
      () => {
        focused = key;
      },
      { signal: events.signal },
    );
    input.addEventListener(
      "blur",
      () => {
        if (focused === key) focused = undefined;
      },
      { signal: events.signal },
    );
    semantic.append(input);
    sliders.set(key, input);
  }
  for (const token of colorTokenIds) {
    const button = document.createElement("button");
    const part = `swatch:${token}` as const;
    button.type = "button";
    button.id = `${prefix}-swatch-${token}`;
    button.dataset.paintChoice = "true";
    button.setAttribute("aria-label", `Use ${token} color`);
    button.textContent = token;
    button.disabled = true;
    button.addEventListener("click", () => activateSwatch(token), {
      signal: events.signal,
    });
    button.addEventListener(
      "focus",
      () => {
        focused = part;
      },
      { signal: events.signal },
    );
    button.addEventListener(
      "blur",
      () => {
        if (focused === part) focused = undefined;
      },
      { signal: events.signal },
    );
    semantic.append(button);
    swatches.set(token, button);
  }
  semantic.append(imageError);
  semantic.append(doneButton);
  doneButton.disabled = true;
  doneButton.addEventListener("click", () => requestClose(true), {
    signal: events.signal,
  });
  doneButton.addEventListener(
    "focus",
    () => {
      focused = "done";
    },
    { signal: events.signal },
  );
  doneButton.addEventListener(
    "blur",
    () => {
      if (focused === "done") focused = undefined;
    },
    { signal: events.signal },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (!opened || event.isComposing) return;
      if (
        isGradient(paint) &&
        (event.key === "Delete" || event.key === "Backspace")
      ) {
        event.preventDefault();
        event.stopPropagation();
        activateChoice("remove");
        return;
      }
      const undo =
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "z";
      const choiceEnter =
        event.key === "Enter" &&
        event.target instanceof Element &&
        event.target.closest("[data-paint-choice]");
      if (
        event.key === "Escape" ||
        undo ||
        (event.key === "Enter" && !choiceEnter)
      ) {
        event.preventDefault();
        event.stopPropagation();
        requestClose(event.key === "Enter");
      }
    },
    { signal: events.signal, capture: true },
  );
  window.addEventListener(
    "blur",
    () => {
      if (!choosingImage) requestClose(true);
    },
    { signal: events.signal },
  );

  function pointFromEvent(event: PointerEvent): Point {
    const bounds = surface.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) * surface.clientWidth) / bounds.width,
      y: ((event.clientY - bounds.top) * surface.clientHeight) / bounds.height,
    };
  }

  function canvasHandles() {
    if (opened && isGradient(paint) && gradientTransform)
      return gradientHandles(paint, gradientTransform);
  }

  function canvasHit(point: Point) {
    const handles = canvasHandles();
    if (!handles) return;
    const handle = pickGradient(handles, point, activeStop);
    if (handle !== undefined && !covered?.(point)) return { handle, handles };
  }

  function changeStops(stops: readonly GradientStop[], index: number) {
    const next = options.change({ kind: "gradientStops", stops });
    if (!opened || !isGradient(next)) return;
    paint = next;
    activeStop = Math.min(index, gradientStops(next).length - 1);
    loadColor();
    updateChoices();
  }

  function insertStop(offset: number) {
    if (!isGradient(paint)) return;
    const stops = gradientStops(paint);
    const stop = sampledStop(stops, offset, paint.interpolation);
    const next = [...stops, stop].sort((a, b) => a.offset - b.offset);
    changeStops(next, next.indexOf(stop));
  }

  function moveStop(
    offset: number,
    original?: readonly GradientStop[],
    index = activeStop,
  ) {
    if (!opened || !isGradient(paint)) return;
    const stops = gradientStops(paint);
    const clamped = Math.max(0, Math.min(1, offset));
    if (stops[activeStop].offset === clamped) return;
    // Stable ties must follow the order at pointerdown, even if Alt took
    // the moving pin past its neighbor before it snapped back.
    const next = [...(original ?? stops)];
    const moved = { ...next[index], offset: clamped };
    next[index] = moved;
    next.sort((a, b) => a.offset - b.offset);
    changeStops(next, next.indexOf(moved));
  }

  function beginGradient(
    press: Press,
    point: Point,
    hit: ReturnType<typeof canvasHit>,
  ) {
    if (!isGradient(paint)) return;
    const bounds = layout().gradient!;
    if (!hit && press.part === "gradient") {
      const index = nearestPin(
        rampPins(bounds, gradientStops(paint)),
        point,
        activeStop,
      );
      if (index === undefined) insertStop(colorPickerPosition(bounds, point).x);
      else activeStop = index;
    }
    if (hit?.handle === "ring") insertStop(ringPosition(hit.handles, point));
    const handle = hit && hit.handle !== "ring" ? hit.handle : activeStop;
    if (typeof handle === "number") {
      activeStop = handle;
      loadColor();
      updateChoices();
    }
    press.drag = {
      from: point,
      handle,
      handles: hit?.handles,
      paint,
      offset: gradientStops(paint)[activeStop].offset,
      guides: [],
      angle: hit?.handles.ringInverse
        ? ringPosition(hit.handles, point)
        : undefined,
    };
  }

  function apply(
    part: ColorPickerPart,
    point: Point,
    event: Pick<MouseEvent, "altKey" | "shiftKey">,
  ): void {
    const drag = pressed?.drag;
    if (drag) {
      const { from, handle, handles, offset } = drag;
      const dx = point.x - from.x,
        dy = point.y - from.y;
      if (!drag.point && Math.hypot(dx, dy) < 2) return;
      drag.point = point;
      drag.guides = [];
      const enabled = snapEnabled && !event.altKey;
      if (typeof handle !== "number") {
        if (!handles) return;
        const change = dragAxis(drag.paint, handles, handle, from, point, {
          enabled,
          shift: event.shiftKey,
          guides: drag.guides,
          bounds: shapeBounds ?? {
            width: surface.clientWidth,
            height: surface.clientHeight,
          },
        });
        const next = options.change(change);
        if (opened) paint = next;
        return;
      }
      let raw: number, span: number;
      if (handles && drag.angle !== undefined) {
        // Keep the unwrapped angle independent of the displayed snap position.
        const angle = ringPosition(handles, point);
        const delta = angle - drag.angle;
        drag.offset = Math.max(
          0,
          Math.min(1, drag.offset + delta - Math.round(delta)),
        );
        drag.angle = angle;
        raw = drag.offset;
        span = stopSpan(handles, raw);
      } else if (handles) {
        const x = handles.end.x - handles.start.x,
          y = handles.end.y - handles.start.y;
        if (!x && !y) return;
        raw = offset + (dx * x + dy * y) / (x * x + y * y);
        span = Math.hypot(x, y);
      } else {
        span = Math.max(1, layout().gradient!.width);
        raw = offset + dx / span;
      }
      const original = gradientStops(drag.paint);
      const target =
        enabled && part !== "position"
          ? snapStop(raw, span, original, handle)
          : undefined;
      drag.snapped = target !== undefined;
      moveStop(target ?? raw, original, handle);
      return;
    }
    if (paint.type === "liquid-glass") {
      const slider = layout().glassControls?.find(
        (slider) => slider.part === part,
      );
      if (slider) {
        const { min, max, step } = GLASS_CONTROLS[slider.part];
        const amount = colorPickerPosition(slider.bounds, point).x;
        const value = Number(
          (min + Math.round((amount * (max - min)) / step) * step).toFixed(3),
        );
        if (value !== glassValue(currentGlassSettings(paint), slider.part))
          previewGlass({ kind: "glassSetting", property: slider.part, value });
        return;
      }
    }
    if (part !== "sv" && part !== "hue" && part !== "alpha") return;
    const bounds = layout()[part];
    if (!bounds) return;
    const position = colorPickerPosition(bounds, point);
    if (part === "sv") hsv = { ...hsv, s: position.x, v: 1 - position.y };
    else if (part === "hue") hsv = { ...hsv, h: position.x * 360 };
    else alpha = position.x;
    preview();
  }

  // Re-evaluate from the original press even when the pointer stays still.
  function updateModifiers(event: KeyboardEvent) {
    if (!pressed?.drag?.point || (event.key !== "Shift" && event.key !== "Alt"))
      return;
    apply(pressed.part, pressed.drag.point, event);
    invalidateAppearance();
  }
  window.addEventListener("keydown", updateModifiers, {
    signal: events.signal,
  });
  window.addEventListener("keyup", updateModifiers, { signal: events.signal });

  return {
    setGradientTransform(
      transform: Affine2D,
      occluded: (point: Point) => boolean,
      snapping: boolean,
    ) {
      gradientTransform = transform;
      snapEnabled = snapping;
      covered = occluded;
    },
    get gradientOverlay(): UiRect[] {
      const handles = canvasHandles();
      return handles && isGradient(paint)
        ? drawGradient(
            handles,
            gradientStops(paint),
            activeStop,
            pressed?.drag?.guides,
            pressed?.drag?.snapped,
          )
        : [];
    },
    hitGradient: (point: Point) => !!canvasHit(point),
    get isOpen() {
      return opened;
    },
    get popupBounds() {
      return opened ? layout().panel : undefined;
    },
    get pointerId() {
      return pressed?.pointerId;
    },
    open(
      nextPaint: RectFill,
      nextAnchor: Rect,
      nextTitle: string,
      mode: "paint" | "color" | "rect-fill" | "rect-stroke" = "paint",
      targetBounds?: ShapeBounds,
    ): void {
      close();
      anchor = nextAnchor;
      title = nextTitle;
      shapeBounds = targetBounds;
      solidOnly = !!options.solidOnly || mode === "color";
      allowImage = !solidOnly && mode === "rect-fill" && !!options.chooseImage;
      allowGlassControls =
        !solidOnly && (mode === "rect-fill" || mode === "rect-stroke");
      if (nextPaint.type === "image" && !allowImage)
        throw new Error(
          "Image paint requires a rectangle or frame fill picker.",
        );
      paint =
        solidOnly && nextPaint.type !== "image"
          ? {
              type: "solid",
              color: {
                ...(isGradient(nextPaint)
                  ? gradientStops(nextPaint)[0].color
                  : nextPaint.color),
              },
            }
          : nextPaint;
      activeStop = 0;
      opened = true;
      semantic.hidden = false;
      semantic.setAttribute(
        "aria-label",
        `${title} ${solidOnly ? "color" : "paint"} editor`,
      );
      doneButton.disabled = false;
      loadColor();
      updateChoices();
      const modeChoice = paintModes.find((key) => MODES[key] === paint.type)!;
      (solidOnly ? sliders.get("h") : choices.get(modeChoice))!.focus({
        preventScroll: true,
      });
    },
    finishImageChoice(): void {
      choosingImage = false;
    },
    showImageStatus(message: string): void {
      if (!opened || !allowImage) return;
      imageError.textContent = message;
      invalidateAppearance();
    },
    reposition(nextAnchor: Rect): void {
      anchor = nextAnchor;
    },
    close,
    hit(point: Point): boolean {
      return opened && containsFieldPoint(layout().panel, point);
    },
    clearHover(): void {
      hovered = undefined;
    },
    handlePointer(event: PointerEvent): boolean {
      if (!opened) return false;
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
      hovered = pickColorPickerPart(layout(), point);
      const hit =
        hovered === undefined && !pressed ? canvasHit(point) : undefined;
      if (hit) hovered = "gradient";
      const inside = hovered !== undefined;
      const part = pressed?.part ?? hovered;
      const opticalSlider = opticalSliders.get(part as GlassSetting);
      if (inside || pressed)
        surface.style.cursor =
          part === "gradient"
            ? pressed
              ? "grabbing"
              : hit
                ? "grab"
                : "crosshair"
            : part === "position"
              ? "ew-resize"
              : part === "sv"
                ? "crosshair"
                : part === "hue" || part === "alpha" || opticalSlider
                  ? "ew-resize"
                  : swatchToken(hovered) ||
                      choices.has(hovered as Choice) ||
                      hovered === "done"
                    ? "pointer"
                    : "default";
      if (event.type === "pointerdown") {
        if (!inside) return false;
        if (event.isPrimary && event.button === 0) {
          event.preventDefault();
          (part === "position"
            ? positionInput
            : (opticalSlider ?? surface)
          ).focus({ preventScroll: true });
          pressed = { pointerId: event.pointerId, part: hovered! };
          surface.setPointerCapture(event.pointerId);
          if (part === "gradient" || part === "position")
            beginGradient(pressed, point, hit);
          else apply(pressed.part, point, event);
        }
        return true;
      }
      if (pressed && event.type === "pointermove") {
        if ((event.buttons & 1) === 0) release();
        else apply(pressed.part, point, event);
        return true;
      }
      if (pressed && event.type === "pointerup") {
        const part = pressed.part;
        // Releasing capture can synchronously deliver lostpointercapture with other coordinates.
        const shouldActivate = part === hovered;
        const drag = pressed.drag;
        apply(part, point, event);
        if (
          drag?.handle === "axis" &&
          drag.handles &&
          drag.paint.type !== "angular-gradient" &&
          !drag.point
        )
          insertStop(
            gradientPosition(drag.from, drag.handles.start, drag.handles.end),
          );
        release();
        if (shouldActivate && part === "done") requestClose(true);
        else if (shouldActivate && choices.has(part as Choice))
          activateChoice(part as Choice);
        else if (shouldActivate && swatchToken(part))
          activateSwatch(swatchToken(part)!);
        return true;
      }
      return inside || pressed !== undefined;
    },
    get overlay(): UiOverlay {
      if (!opened) return { rectangles: [], labels: [], icons: [] };
      const current = layout();
      const panel = surfaceRect("ui-color-picker", current.panel, 10, "panel");
      const fontSize = Math.max(10, 12 * current.scale);
      const font = fontForRole("body", fontSize);
      const labels: TextLabel[] = [
        {
          text: fitLabel(
            title,
            (current.srgb?.x ?? current.header.x + current.header.width) -
              current.header.x -
              4,
            fontForRole("title", fontSize, 500),
          ),
          font: fontForRole("title", fontSize, 500),
          x: current.header.x,
          y: current.header.y + current.header.height / 2,
          color: themeColor("text-muted"),
        },
      ];
      const rectangles: UiRect[] = [];
      const pureHue = hsvToRgb({ h: hsv.h, s: 1, v: 1 });
      const color = currentColor();

      const icons: UiIcon[] = [];
      const tooltipTargets: TooltipTarget[] = [];
      for (const part of paintModes) {
        const bounds = current[part];
        if (!bounds) continue;
        const selected = paint.type === MODES[part];
        rectangles.push({
          type: "rect",
          id: `ui-paint-picker-${part}`,
          ...bounds,
          cornerRadius: 4,
          fill: { type: "solid", color: controlFill(part, selected) },
        });
        const size = Math.min(16, bounds.width * 0.8, bounds.height * 0.8);
        if (size <= 0) continue;
        icons.push({
          source: iconCatalog[MODES[part]],
          x: bounds.x + (bounds.width - size) / 2,
          y: bounds.y + (bounds.height - size) / 2,
          width: size,
          height: size,
          color: themeColor("text"),
        });
        tooltipTargets.push({
          id: choices.get(part)!.id,
          label: MODE_LABELS[part],
          anchor: bounds,
          hovered: hovered === part,
          focused: focused === part,
        });
      }
      if (paint.type === "liquid-glass" && current.glassControls) {
        const settings = currentGlassSettings(paint);
        for (const { part, bounds } of current.glassControls) {
          const { label, min, max, unit = "" } = GLASS_CONTROLS[part];
          const value = glassValue(settings, part);
          const valueLabel = fitLabel(
            `${value}${unit}`,
            bounds.width * 0.4,
            font,
          );
          const labelY = bounds.y + bounds.height * 0.28;
          const showValue = bounds.width >= 65;
          labels.push({
            text: fitLabel(label, bounds.width * (showValue ? 0.6 : 1), font),
            font,
            x: bounds.x,
            y: labelY,
            color: themeColor("text"),
          });
          if (showValue)
            labels.push({
              text: valueLabel,
              font,
              x: bounds.x + bounds.width - measureText(valueLabel, font),
              y: labelY,
              color: themeColor("text-muted"),
            });
          const trackHeight = Math.min(4, bounds.height * 0.17);
          const trackY = bounds.y + bounds.height * 0.75;
          const thumb = Math.min(10, bounds.height * 0.36, bounds.width);
          const amount = Math.min(1, (value - min) / (max - min));
          const travel = (bounds.width - thumb) * amount;
          const track = {
            x: bounds.x,
            y: trackY - trackHeight / 2,
            width: bounds.width,
            height: trackHeight,
          };
          rectangles.push(
            {
              type: "rect",
              id: `ui-glass-${part}-track`,
              ...track,
              cornerRadius: trackHeight / 2,
              fill: { type: "solid", color: themeColor("border") },
            },
            {
              type: "rect",
              id: `ui-glass-${part}-progress`,
              ...track,
              width: travel + thumb / 2,
              cornerRadius: trackHeight / 2,
              fill: { type: "solid", color: themeColor("accent") },
            },
            {
              type: "rect",
              id: `ui-glass-${part}-thumb`,
              x: bounds.x + travel,
              y: trackY - thumb / 2,
              width: thumb,
              height: thumb,
              cornerRadius: thumb / 2,
              fill: {
                type: "solid",
                color: themeColor(
                  hovered === part || focused === part ? "text" : "accent",
                ),
              },
            },
          );
        }
      }
      if (
        isGradient(paint) &&
        current.gradient &&
        current.start &&
        current.end
      ) {
        for (const part of ["srgb", "oklab"] as const) {
          const bounds = current[part]!;
          const selected = part === (paint.interpolation ?? "srgb");
          rectangles.push({
            type: "rect",
            id: "ui-paint-picker-" + part,
            ...bounds,
            cornerRadius: 4,
            fill: { type: "solid", color: controlFill(part, selected) },
          });
          const labelFont = fontForRole("body", Math.min(fontSize, 11));
          labels.push({
            text: fitLabel(
              part === "srgb" ? "sRGB" : "OKLab",
              bounds.width,
              labelFont,
            ),
            font: labelFont,
            align: "center",
            x: bounds.x + bounds.width / 2,
            y: bounds.y + bounds.height / 2,
            color: themeColor("text"),
          });
        }
        const stops = gradientStops(paint);
        rectangles.push(
          paintSwatch(
            "ui-paint-picker-gradient",
            current.gradient,
            {
              type: "linear-gradient",
              start: { x: 0, y: 0 },
              end: { x: current.gradient.width, y: 0 },
              interpolation: paint.interpolation,
              stops,
            },
            3,
          ),
        );
        rectangles.push(
          ...drawPins(
            "picker-stop",
            rampPins(current.gradient, stops),
            stops,
            activeStop,
            pressed?.drag?.snapped,
          ),
        );
        for (const part of [
          "start",
          "position",
          "end",
          "remove",
          "add",
        ] as const) {
          const bounds = current[part]!;
          rectangles.push({
            type: "rect",
            id: "ui-paint-picker-" + part,
            ...bounds,
            cornerRadius: 4,
            fill: { type: "solid", color: controlFill(part) },
          });
          const text = {
            start: "‹",
            position: Number((stops[activeStop].offset * 100).toFixed(1)) + "%",
            end: "›",
            remove: "–",
            add: "+",
          }[part];
          labels.push({
            text: fitLabel(text, bounds.width, font),
            font:
              part === "position"
                ? font
                : fontForRole("body", Math.min(18, bounds.height)),
            align: "center",
            x: bounds.x + bounds.width / 2,
            y: bounds.y + bounds.height / 2,
            color: themeColor(
              part === "remove" && stops.length === 2 ? "text-muted" : "text",
            ),
          });
        }
      }
      if (current.preview && paint.type === "image") {
        const preview = previewBounds(current.preview, shapeBounds);
        rectangles.push({
          type: "rect",
          id: "ui-paint-picker-preview-surface",
          ...current.preview,
          cornerRadius: 4,
          fill: { type: "solid", color: themeColor("field-background") },
        });
        rectangles.push(
          paintSwatch(
            "ui-paint-picker-image-preview",
            preview,
            paint,
            preview.cornerRadius,
          ),
        );
        rectangles.push({
          type: "rect",
          id: "ui-paint-picker-replace",
          ...current.replace,
          cornerRadius: 4,
          fill: { type: "solid", color: controlFill("replace") },
        });
        labels.push({
          text: fitLabel("Replace image…", current.replace.width, font),
          font,
          x: current.replace.x + current.replace.width / 2,
          y: current.replace.y + current.replace.height / 2,
          align: "center",
          color: themeColor("text"),
        });
        if (current.placement) {
          const { grid, sizingLabel, alignmentLabel, controls } =
            current.placement;
          for (const [label, bounds] of [
            ["Sizing", sizingLabel],
            ["Alignment", alignmentLabel],
          ] as const) {
            labels.push({
              text: fitLabel(label, bounds.width, font),
              font,
              x: bounds.x,
              y: bounds.y + bounds.height / 2,
              color: themeColor("text-muted"),
            });
          }
          rectangles.push({
            type: "rect",
            id: "ui-paint-picker-alignment-grid",
            ...grid,
            cornerRadius: 4,
            fill: { type: "solid", color: themeColor("field-background") },
          });
          for (const { part, bounds } of controls) {
            const change = placementChoices.get(part)!;
            const selected = isSelectedPlacement(paint, change);
            const inset =
              change.kind === "imagePosition"
                ? Math.min(2, bounds.width / 8, bounds.height / 8)
                : 0;
            rectangles.push({
              type: "rect",
              id: `ui-paint-picker-${part}`,
              x: bounds.x + inset,
              y: bounds.y + inset,
              width: bounds.width - 2 * inset,
              height: bounds.height - 2 * inset,
              cornerRadius: 4,
              fill: { type: "solid", color: controlFill(part, selected) },
            });
            const x = bounds.x + bounds.width / 2,
              y = bounds.y + bounds.height / 2;
            if (change.kind === "imageFit") {
              labels.push({
                text: fitLabel(
                  part === "cover" ? "Fill" : "Fit",
                  bounds.width,
                  font,
                ),
                font,
                x,
                y,
                align: "center",
                color: themeColor("text"),
              });
            } else {
              const radius = Math.min(
                selected ? 3 : 2,
                bounds.width / 4,
                bounds.height / 4,
              );
              rectangles.push({
                type: "rect",
                id: `ui-paint-picker-${part}-dot`,
                x: x - radius,
                y: y - radius,
                width: 2 * radius,
                height: 2 * radius,
                cornerRadius: radius,
                fill: {
                  type: "solid",
                  color: themeColor(selected ? "text" : "text-muted"),
                },
              });
            }
          }
        }
      } else if (!current.preview) {
        rectangles.push(
          {
            type: "rect",
            id: "ui-color-picker-sv",
            ...current.sv,
            cornerRadius: 4,
            fill: {
              type: "linear-gradient",
              start: { x: 0, y: 0 },
              end: { x: current.sv.width, y: 0 },
              colors: [WHITE, pureHue],
            },
          },
          {
            type: "rect",
            id: "ui-color-picker-value",
            ...current.sv,
            cornerRadius: 4,
            fill: {
              type: "linear-gradient",
              start: { x: 0, y: 0 },
              end: { x: 0, y: current.sv.height },
              colors: [{ ...BLACK, a: 0 }, BLACK],
            },
          },
        );
        for (let segment = 0; segment < 6; segment++) {
          const left = (current.hue.width * segment) / 6;
          const right = (current.hue.width * (segment + 1)) / 6;
          rectangles.push({
            type: "rect",
            id: `ui-color-picker-hue-${segment}`,
            x: current.hue.x + left,
            y: current.hue.y,
            width: right - left,
            height: current.hue.height,
            fill: {
              type: "linear-gradient",
              start: { x: 0, y: 0 },
              end: { x: right - left, y: 0 },
              colors: [
                hsvToRgb({ h: segment * 60, s: 1, v: 1 }),
                hsvToRgb({ h: (segment + 1) * 60, s: 1, v: 1 }),
              ],
            },
          });
        }
        rectangles.push({
          type: "rect",
          id: "ui-color-picker-alpha",
          ...current.alpha,
          checkerboard: {
            cellSize: current.alpha.height / 2,
            light: 0.7,
            dark: 0.45,
          },
          fill: {
            type: "linear-gradient",
            start: { x: 0, y: 0 },
            end: { x: current.alpha.width, y: 0 },
            colors: [
              { ...color, a: 0 },
              { ...color, a: 1 },
            ],
          },
        });
        const marker = {
          x: current.sv.x + hsv.s * current.sv.width,
          y: current.sv.y + (1 - hsv.v) * current.sv.height,
        };
        rectangles.push(
          {
            type: "rect",
            id: "ui-color-picker-marker-outer",
            x: marker.x - 6,
            y: marker.y - 6,
            width: 12,
            height: 12,
            cornerRadius: 6,
            fill: { type: "solid", color: BLACK },
          },
          {
            type: "rect",
            id: "ui-color-picker-marker-inner",
            x: marker.x - 4.5,
            y: marker.y - 4.5,
            width: 9,
            height: 9,
            cornerRadius: 4.5,
            fill: { type: "solid", color: { ...color, a: 1 } },
            stroke: { width: 1.5, paint: { type: "solid", color: WHITE } },
          },
        );
        for (const [part, amount] of [
          ["hue", hsv.h / 360],
          ["alpha", alpha],
        ] as const) {
          const bounds = current[part];
          rectangles.push({
            type: "rect",
            id: `ui-color-picker-${part}-marker`,
            x: bounds.x + amount * bounds.width - 2,
            y: bounds.y - 3,
            width: 4,
            height: bounds.height + 6,
            cornerRadius: 2,
            fill: { type: "solid", color: WHITE },
            stroke: { width: 1, paint: { type: "solid", color: BLACK } },
          });
        }
        const activeSwatch = swatchToken(hovered) ?? swatchToken(focused);
        if (current.swatchLabel.width >= 100)
          labels.push({
            text: activeSwatch ?? "Theme colors",
            font,
            x: current.swatchLabel.x,
            y: current.swatchLabel.y + current.swatchLabel.height / 2,
            color: themeColor("text-muted"),
          });
        for (const { token, bounds } of current.swatches) {
          const part = `swatch:${token}` as const;
          if (bounds.width <= 0 || bounds.height <= 0) {
            fills.clear(part);
            continue;
          }
          const inset = Math.min(2, bounds.width / 4, bounds.height / 4);
          const swatch = {
            x: bounds.x + inset,
            y: bounds.y + inset,
            width: bounds.width - inset * 2,
            height: bounds.height - inset * 2,
          };
          rectangles.push({
            type: "rect",
            id: `ui-color-picker-swatch-${token}-background`,
            ...bounds,
            cornerRadius: 4,
            fill: { type: "solid", color: controlFill(part) },
            stroke: {
              width: 1,
              paint: {
                type: "solid",
                color: themeColor(focused === part ? "accent" : "border"),
              },
            },
          });
          rectangles.push(
            paintSwatch(`ui-color-picker-swatch-${token}`, swatch, {
              type: "solid",
              color: themeColor(token),
            }),
          );
        }
        labels.push({
          text:
            current.footer.width >= 180
              ? `${colorToHex(color)} · ${Math.round(alpha * 100)}%`
              : colorToHex(color),
          font: fontForRole("code", fontSize),
          x: current.footer.x,
          y: current.footer.y + current.footer.height / 2,
          color: themeColor("text"),
        });
      }
      const focusBounds =
        focused === "h"
          ? current.hue
          : focused === "a"
            ? current.alpha
            : focused === "s" || focused === "v"
              ? current.sv
              : focused === "solid" ||
                  focused === "linear" ||
                  focused === "angular" ||
                  focused === "radial" ||
                  focused === "diamond" ||
                  focused === "glass" ||
                  focused === "image" ||
                  focused === "replace" ||
                  focused === "srgb" ||
                  focused === "oklab" ||
                  focused === "position" ||
                  focused === "remove" ||
                  focused === "add" ||
                  focused === "start" ||
                  focused === "end"
                ? current[focused]
                : (current.glassControls?.find(({ part }) => part === focused)
                    ?.bounds ??
                  current.placement?.controls.find(
                    ({ part }) => part === focused,
                  )?.bounds ??
                  current.swatches.find(
                    ({ token }) => token === swatchToken(focused),
                  )?.bounds);
      if (focusBounds)
        rectangles.push({
          type: "rect",
          id: "ui-color-picker-focus",
          x: focusBounds.x - 2,
          y: focusBounds.y - 2,
          width: focusBounds.width + 4,
          height: focusBounds.height + 4,
          cornerRadius: 4,
          stroke: {
            width: 1,
            paint: { type: "solid", color: themeColor("accent") },
          },
        });
      rectangles.push({
        type: "rect",
        id: "ui-color-picker-done",
        ...current.done,
        cornerRadius: 4,
        fill: { type: "solid", color: controlFill("done") },
        stroke:
          focused === "done"
            ? {
                width: 1,
                paint: { type: "solid", color: themeColor("accent") },
              }
            : undefined,
      });
      if (current.error && imageError.textContent)
        labels.push({
          text: fitLabel(imageError.textContent, current.error.width, font),
          font,
          x: current.error.x,
          y: current.error.y + current.error.height / 2,
          color: themeColor("text"),
        });
      labels.push({
        text: "Done",
        font,
        x: current.done.x + current.done.width / 2,
        y: current.done.y + current.done.height / 2,
        align: "center",
        color: themeColor("text"),
      });
      return {
        rectangles: [panel],
        labels: [],
        icons: [],
        layers: [
          { rectangles, icons, clip: current.panel, labels, tooltipTargets },
        ],
      };
    },
    destroy(): void {
      events.abort();
      close();
      semantic.remove();
    },
  };
}
