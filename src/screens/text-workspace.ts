import type {
  BundledGlyphFaces,
  createBundledGlyphFonts,
} from "../bundled-glyph-fonts";
import {
  panCamera,
  screenToWorld,
  worldToScreen,
  zoomCameraAt,
  type Camera,
} from "../core/camera";
import type { Point, Rect } from "../core/geometry";
import {
  prepareGlyphParagraph,
  type GlyphParagraph,
} from "../core/glyph-paragraph";
import type { Motion } from "../core/motion";
import { TextEditingModel } from "../core/text-editing";
import {
  hitParagraphCaret,
  hitTextUnit,
  paragraphSelectionRects,
  type TextSelection,
} from "../core/text-selection";
import { createZoomMotion, nextZoomLevel } from "../core/zoom-motion";
import { initialSceneCamera } from "../editor/initial-camera";
import { createZoomToolbar } from "../editor/zoom-toolbar";
import { layoutZoomToolbarInBounds } from "../editor/zoom-toolbar-layout";
import {
  DEFAULT_TEXT_FAMILY,
  DEFAULT_TEXT_WEIGHT,
  fontFamilies,
  fontForFamily,
  type KatagamiFamilyId,
} from "../font";
import type { RectNode, Scene, TextNode } from "../scene";
import { getTextLineHeight, styleTextBox } from "../text-layout";
import { themeColor } from "../theme";
import { uiLayers, type UiRect } from "../ui";
import { focusOutline } from "../ui/focus-ring";
import { containsFieldPoint } from "../ui/numeric-field-layout";
import { createPinchZoom } from "../ui/pinch-zoom";
import { layoutLabel, shapeUiLabel } from "../ui/text";
import { fontForRole } from "../ui/typography";
import { positionPreviewElement } from "./preview-selects";
import { bindTextInput } from "../text-input-adapter";
import { createTextWorkspaceControls } from "./text-workspace-controls";
import { layoutTextWorkspace } from "./text-workspace-layout";

const minimumWidth = 1,
  maximumWidth = 2048;
const point = (event: MouseEvent): Point => ({
  x: event.clientX,
  y: event.clientY,
});
const centerOf = ({ x, y, width, height }: Rect): Point => ({
  x: x + width / 2,
  y: y + height / 2,
});
type Gesture = { id: number } & (
  | { kind: "pan"; from: Point; camera: Camera }
  | { kind: "width"; from: number; width: number }
  | {
      kind: "select";
      touch: boolean;
      unit?: "word" | "paragraph";
      initial?: TextSelection;
    }
);

export function createTextWorkspace(
  surface: HTMLElement,
  fonts: ReturnType<typeof createBundledGlyphFonts>,
  invalidate: () => void,
  signal: AbortSignal,
  motion?: Motion,
) {
  const input = surface.querySelector<HTMLTextAreaElement>("#specimen-input")!;
  const handle = surface.querySelector<HTMLButtonElement>("#specimen-handle")!;
  const status = surface.querySelector<HTMLOutputElement>("#specimen-status")!;
  const model = new TextEditingModel(
    "AV office · Pigment\n\nThe café on the corner has a hand-painted sign.",
  );
  const node: TextNode = {
    type: "text",
    id: "specimen",
    x: 0,
    y: 0,
    text: "",
    fontFamily: DEFAULT_TEXT_FAMILY,
    fontSize: 32,
    fontWeight: DEFAULT_TEXT_WEIGHT,
    sizing: "auto-height",
    width: 360,
    height: 1,
    fill: { type: "solid", color: themeColor("text") },
  };
  const scene: Scene = {
    background: { type: "solid", color: themeColor("canvas-background") },
    children: [],
  };
  const glyphRuns = new Map<string, GlyphParagraph>();
  let preparedFace: BundledGlyphFaces[KatagamiFamilyId];
  let prepared: ReturnType<typeof prepareGlyphParagraph> | undefined;
  let paragraph: GlyphParagraph | undefined;
  let dirty = true,
    reveal = false,
    active = false,
    cameraReady = false,
    spaceHeld = false;
  let camera: Camera = { x: 0, y: 0, zoom: 1 };
  let canvasCenter: Point | undefined;
  let gesture: Gesture | undefined;
  let hover: Point | undefined;
  const zoomMotion = createZoomMotion(motion);
  const viewport = () =>
    layoutTextWorkspace(surface.clientWidth, surface.clientHeight);
  const controls = createTextWorkspaceControls(
    surface,
    {
      invalidate,
      motion,
      labelShaper: () => shapeUiLabel,
      reflow() {
        void fonts.load(controls.family);
        reflow();
      },
    },
    signal,
  );
  const zoomToolbar = createZoomToolbar(
    surface,
    {
      zoomIn: () =>
        zoomTo(nextZoomLevel(zoomMotion.targetZoom(camera.zoom), 1)),
      zoomOut: () =>
        zoomTo(nextZoomLevel(zoomMotion.targetZoom(camera.zoom), -1)),
      resetZoom: () => zoomTo(1),
    },
    motion,
    {
      semanticPrefix: "specimen",
      id: "specimen-zoom-toolbar",
      parent: surface,
      layout: (zoom) => layoutZoomToolbarInBounds(viewport().zoomBounds, zoom),
    },
  );
  signal.addEventListener(
    "abort",
    () => {
      zoomToolbar.destroy();
      zoomMotion.destroy();
    },
    { once: true },
  );

  function reflow() {
    dirty = true;
    invalidate();
  }

  function measure() {
    const { family, size, weight, lineHeight } = controls;
    const face = fonts.faces[family];
    if (!dirty && face === preparedFace) return;
    const text = previewInput.composition?.text ?? model.text;
    if (
      node.text !== text ||
      node.fontFamily !== family ||
      node.fontSize !== size ||
      node.fontWeight !== weight ||
      face !== preparedFace
    ) {
      prepared =
        face && prepareGlyphParagraph(face.atWeight(weight), text, size);
      preparedFace = face;
      node.text = text;
      node.fontFamily = family;
      node.fontSize = size;
      node.fontWeight = weight;
    }
    node.lineHeight = lineHeight;
    paragraph = prepared?.layout(node.width, getTextLineHeight(node));
    glyphRuns.clear();
    if (paragraph) {
      node.height = paragraph.height;
      glyphRuns.set(node.id, paragraph);
    }
    dirty = false;
  }

  function select(next: TextSelection) {
    if (model.setSelection(next)) {
      previewInput.sync();
      invalidate();
    }
  }

  const previewInput = bindTextInput(
    input,
    model,
    {
      mac: /Mac|iPhone|iPad|iPod/.test(navigator.platform),
      isFocused: () => document.activeElement === input,
      onChange() {
        reveal = true;
        if (node.text !== (previewInput.composing ? input.value : model.text))
          reflow();
        else invalidate();
      },
      paragraph: () => {
        measure();
        return paragraph;
      },
      pageLines: (layout) =>
        Math.min(
          layout.lines.length,
          Math.max(
            1,
            Math.floor(
              viewport().canvas.height /
                (Math.max(layout.lineHeight, 1) * camera.zoom),
            ),
          ),
        ),
    },
    signal,
  );
  input.addEventListener(
    "focus",
    () => {
      reveal = true;
      invalidate();
    },
    { signal },
  );
  input.addEventListener("blur", invalidate, { signal });

  function focusInput() {
    input.focus({ preventScroll: true });
  }

  function zoomTo(zoom: number) {
    camera = zoomMotion.to(camera, centerOf(viewport().canvas), zoom);
    invalidate();
  }

  function setWidth(value: number) {
    const next = Math.min(
      maximumWidth,
      Math.max(minimumWidth, Math.round(value)),
    );
    if (!Number.isFinite(next) || node.width === next) return;
    node.width = next;
    handle.setAttribute("aria-valuenow", String(next));
    reflow();
  }

  handle.addEventListener(
    "keydown",
    (event) => {
      const step = event.shiftKey ? 10 : 1;
      switch (event.key) {
        case "ArrowRight":
        case "ArrowUp":
          setWidth(node.width + step);
          break;
        case "ArrowLeft":
        case "ArrowDown":
          setWidth(node.width - step);
          break;
        case "Home":
          setWidth(minimumWidth);
          break;
        case "End":
          setWidth(maximumWidth);
          break;
        default:
          return;
      }
      event.preventDefault();
    },
    { signal },
  );

  function overChrome(at: Point) {
    return controls.hit(at, viewport()) || zoomToolbar.hit(at);
  }

  function overText(at: Point) {
    if (!paragraph) return false;
    const { x, y } = screenToWorld(camera, at);
    const inset = paragraph.lineHeight / 2;
    return (
      x >= -inset &&
      x <= Math.max(node.width, paragraph.maxAdvance) + inset &&
      y >= -inset &&
      y <= node.height + inset
    );
  }

  function updateCursor(at = hover) {
    if (gesture?.kind === "pan" || pinch.active)
      surface.style.cursor = "grabbing";
    else if (gesture?.kind === "width") surface.style.cursor = "ew-resize";
    else if (spaceHeld) surface.style.cursor = "grab";
    else if (!at || !overChrome(at))
      surface.style.cursor =
        gesture?.kind === "select" || (at && overText(at)) ? "text" : "";
  }

  function finishGesture(event?: PointerEvent) {
    const previous = gesture;
    gesture = undefined;
    if (previous && surface.hasPointerCapture(previous.id))
      surface.releasePointerCapture(previous.id);
    if (
      event?.type === "pointerup" &&
      previous?.kind === "select" &&
      previous.touch
    )
      focusInput();
    updateCursor();
    invalidate();
  }

  const pinch = createPinchZoom(
    surface,
    {
      pointFromEvent: point,
      canStart(event, at) {
        return (
          active &&
          !previewInput.composing &&
          zoomToolbar.pointerId === undefined &&
          !overChrome(at) &&
          event.target !== handle &&
          gesture?.kind !== "width"
        );
      },
      begin() {
        zoomMotion.stop();
        finishGesture();
        return camera;
      },
      update(next) {
        camera = next;
        reveal = false;
        updateCursor();
        invalidate();
      },
      end() {
        updateCursor();
        invalidate();
      },
    },
    signal,
  );

  surface.addEventListener(
    "pointerdown",
    (event) => {
      if (!active || !event.isPrimary || gesture || pinch.active) return;
      hover = point(event);
      if (zoomToolbar.pointerId !== undefined || overChrome(hover)) return;
      if (previewInput.composing || (event.button !== 0 && event.button !== 1))
        return;
      zoomMotion.stop();
      const id = event.pointerId;
      const touch = event.pointerType === "touch";
      if (
        event.button === 1 ||
        spaceHeld ||
        (touch && !overText(hover) && event.target !== handle)
      ) {
        event.preventDefault();
        reveal = false;
        gesture = { id, kind: "pan", from: hover, camera };
      } else if (event.target === handle) {
        gesture = {
          id,
          kind: "width",
          from: screenToWorld(camera, hover).x,
          width: node.width,
        };
      } else if (paragraph && overText(hover)) {
        const { x, y } = screenToWorld(camera, hover);
        const caret = hitParagraphCaret(paragraph, x, y);
        if (!touch) focusInput();
        select({
          anchor: event.shiftKey ? model.selection.anchor : caret,
          focus: caret,
        });
        gesture = { id, kind: "select", touch };
      } else {
        event.preventDefault();
        surface.focus({ preventScroll: true });
        return;
      }
      surface.setPointerCapture(id);
      updateCursor();
    },
    { signal },
  );

  surface.addEventListener(
    "mousedown",
    (event) => {
      if (gesture?.kind !== "select" || !paragraph || event.button !== 0)
        return;
      event.preventDefault();
      if (event.detail < 2 || event.shiftKey) return;
      const { x, y } = screenToWorld(camera, point(event));
      const unit = event.detail === 2 ? "word" : "paragraph";
      const initial = hitTextUnit(paragraph, model.text, x, y, unit);
      gesture.unit = unit;
      gesture.initial = initial;
      select(initial);
    },
    { signal },
  );

  function moveGesture(event: PointerEvent) {
    if (!gesture || gesture.id !== event.pointerId) return;
    const at = point(event);
    hover = at;
    if (gesture.kind === "pan") {
      camera = panCamera(gesture.camera, {
        x: at.x - gesture.from.x,
        y: at.y - gesture.from.y,
      });
    } else if (gesture.kind === "width") {
      setWidth(gesture.width + screenToWorld(camera, at).x - gesture.from);
    } else if (paragraph) {
      const { x, y } = screenToWorld(camera, at);
      const { unit, initial } = gesture;
      if (unit && initial) {
        const next = hitTextUnit(paragraph, model.text, x, y, unit);
        select(
          next.anchor.offset < initial.anchor.offset
            ? { anchor: initial.focus, focus: next.anchor }
            : { anchor: initial.anchor, focus: next.focus },
        );
      } else
        select({
          anchor: model.selection.anchor,
          focus: hitParagraphCaret(paragraph, x, y),
        });
    }
    invalidate();
  }

  surface.addEventListener(
    "pointermove",
    (event) => {
      if (!active || gesture || pinch.active) return;
      hover = point(event);
      updateCursor();
      invalidate();
    },
    { signal },
  );
  window.addEventListener(
    "pointermove",
    (event) => {
      if (gesture?.id !== event.pointerId) return;
      if (event.pointerType === "mouse" && event.buttons === 0) finishGesture();
      else moveGesture(event);
    },
    { capture: true, signal },
  );
  window.addEventListener(
    "pointerup",
    (event) => {
      if (gesture?.id !== event.pointerId) return;
      moveGesture(event);
      finishGesture(event);
    },
    { capture: true, signal },
  );
  window.addEventListener(
    "pointercancel",
    (event) => {
      if (gesture?.id === event.pointerId) finishGesture();
    },
    { capture: true, signal },
  );
  surface.addEventListener(
    "pointerleave",
    () => {
      if (gesture) return;
      hover = undefined;
      updateCursor();
      invalidate();
    },
    { signal },
  );

  surface.addEventListener(
    "wheel",
    (event) => {
      if (!active) return;
      event.preventDefault();
      const at = point(event);
      if (
        gesture ||
        pinch.active ||
        previewInput.composing ||
        zoomToolbar.pointerId !== undefined ||
        overChrome(at)
      )
        return;
      zoomMotion.stop();
      reveal = false;
      const dx =
        event.deltaX *
        (event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? surface.clientWidth
            : 1);
      const dy =
        event.deltaY *
        (event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? surface.clientHeight
            : 1);
      camera =
        event.ctrlKey || event.metaKey
          ? zoomCameraAt(
              camera,
              at,
              camera.zoom *
                Math.exp(-Math.max(-1000, Math.min(1000, dy)) * 0.002),
            )
          : panCamera(
              camera,
              event.shiftKey && dx === 0
                ? { x: -dy, y: 0 }
                : { x: -dx, y: -dy },
            );
      invalidate();
    },
    { signal, passive: false },
  );

  window.addEventListener(
    "keydown",
    (event) => {
      if (
        !active ||
        event.defaultPrevented ||
        event.isComposing ||
        previewInput.composing ||
        pinch.active
      )
        return;
      if (
        event.key === "Escape" &&
        (document.activeElement === input || gesture)
      ) {
        finishGesture();
        surface.focus({ preventScroll: true });
        event.preventDefault();
      } else if (
        event.code === "Space" &&
        document.activeElement === surface &&
        !event.altKey &&
        !event.metaKey &&
        !event.ctrlKey
      ) {
        spaceHeld = true;
        updateCursor();
        event.preventDefault();
      } else if (
        event.key === "Enter" &&
        event.target === surface &&
        paragraph
      ) {
        focusInput();
        event.preventDefault();
      }
    },
    { signal },
  );
  window.addEventListener(
    "keyup",
    (event) => {
      if (active && event.code === "Space") {
        spaceHeld = false;
        updateCursor();
      }
    },
    { signal },
  );
  window.addEventListener(
    "blur",
    () => {
      if (!active) return;
      spaceHeld = false;
      finishGesture();
      zoomMotion.stop();
    },
    { signal },
  );

  function revealCaret(caret: Rect, area: Rect) {
    if (area.width <= 0 || area.height <= 0) return;
    const screen = worldToScreen(camera, caret);
    const pad = 8;
    const dx =
      Math.max(0, area.x + pad - screen.x) +
      Math.min(0, area.x + area.width - pad - screen.x);
    const dy =
      Math.max(0, area.y + pad - screen.y) +
      Math.min(
        0,
        area.y + area.height - pad - screen.y - caret.height * camera.zoom,
      );
    if (dx || dy) {
      zoomMotion.stop();
      camera = panCamera(camera, { x: dx, y: dy });
    }
  }

  function hoverGlyph(layout: GlyphParagraph) {
    if (!hover || overChrome(hover)) return "";
    const at = screenToWorld(camera, hover);
    const glyph = layout.glyphs.find(
      ({ ink }) => ink && containsFieldPoint(ink, at),
    );
    if (!glyph) return "";
    const name = glyph.missing
      ? `Missing glyph ${Array.from(
          glyph.missing,
          (char) =>
            `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`,
        ).join(" ")}`
      : `Glyph ${glyph.glyphId}`;
    return `${name} · source offset ${glyph.cluster}`;
  }

  function drawSpecimen(
    layout: GlyphParagraph,
    area: Rect,
    resizeRects: UiRect[],
  ) {
    const { zoom } = camera;
    const composition = previewInput.composition;
    const selection = composition?.selection ?? model.selection;
    const { focus } = selection;
    const [caret] = paragraphSelectionRects(layout, { anchor: focus, focus });
    const editing = document.activeElement === input;
    if (reveal && editing) revealCaret(caret, area);
    reveal = false;
    const origin = worldToScreen(camera, { x: 0, y: 0 });
    styleTextBox(
      input,
      fontForFamily(controls.family, node.fontSize, node.fontWeight),
      layout.lineHeight,
      true,
    );
    positionPreviewElement(input, {
      x: origin.x,
      y: origin.y + ((layout.capHeight - layout.lineHeight) * zoom) / 2,
      width: node.width,
      height: node.height + layout.lineHeight,
    });
    input.style.transform = `scale(${zoom})`;
    handle.hidden = false;
    const grip = worldToScreen(camera, { x: node.width, y: 0 });
    const gripHeight = Math.max(30, node.height * zoom);
    positionPreviewElement(handle, {
      x: grip.x - 9,
      y: grip.y,
      width: 18,
      height: gripHeight,
    });

    const accent = themeColor("accent");
    resizeRects.push(
      {
        type: "rect",
        id: "specimen-width-guide",
        x: grip.x - 0.5,
        y: grip.y,
        width: 1,
        height: gripHeight,
        fill: { type: "solid", color: { ...accent, a: accent.a * 0.65 } },
      },
      {
        type: "rect",
        id: "specimen-width-grip",
        x: grip.x - 3,
        y: grip.y + 8,
        width: 6,
        height: 16,
        cornerRadius: 3,
        fill: { type: "solid", color: accent },
      },
    );
    if (handle.matches(":focus-visible"))
      resizeRects.push(
        focusOutline(
          "specimen-width-focus",
          {
            x: grip.x - 3,
            y: grip.y + 8,
            width: 6,
            height: 16,
          },
          3,
        ),
      );

    const children: (RectNode | TextNode)[] = [];
    function rect(id: string, bounds: Rect, color: typeof accent) {
      children.push({
        type: "rect",
        id,
        ...bounds,
        fill: { type: "solid", color },
      });
    }
    if (controls.guides) {
      const ink = themeColor("border");
      const top = screenToWorld(camera, { x: 0, y: 0 }).y;
      const bottom = screenToWorld(camera, { x: 0, y: surface.clientHeight }).y;
      for (const [index, line] of layout.lines.entries()) {
        const y = line.baseline - layout.capHeight;
        if (line.baseline < top || y > bottom) continue;
        rect(
          `cap-${index}`,
          { x: 0, y, width: node.width, height: 1 / zoom },
          ink,
        );
        rect(
          `baseline-${index}`,
          { x: 0, y: line.baseline, width: node.width, height: 1 / zoom },
          ink,
        );
        rect(
          `advance-${index}`,
          {
            x: line.advance,
            y: line.baseline - 4 / zoom,
            width: 1 / zoom,
            height: 9 / zoom,
          },
          accent,
        );
      }
    }
    const collapsed = selection.anchor.offset === focus.offset;
    if (editing && !collapsed)
      for (const [i, area] of paragraphSelectionRects(
        layout,
        selection,
      ).entries()) {
        rect(`selection-${i}`, area, { ...accent, a: accent.a * 0.36 });
      }
    children.push(node);
    if (composition?.range)
      for (const [i, area] of paragraphSelectionRects(
        layout,
        composition.range,
      ).entries()) {
        rect(
          `preedit-${i}`,
          { ...area, y: area.y + area.height - 2 / zoom, height: 1 / zoom },
          accent,
        );
      }
    if (editing && collapsed)
      rect("specimen-caret", { ...caret, width: 1.5 / zoom }, accent);
    scene.children = children;
  }

  return {
    activate() {
      active = true;
      void fonts.load(controls.family);
      reflow();
    },
    deactivate() {
      if (!active) return;
      active = false;
      input.blur();
      spaceHeld = false;
      hover = undefined;
      pinch.reset();
      finishGesture();
      zoomMotion.stop();
      controls.close();
    },
    get camera() {
      return camera;
    },
    glyphRuns,
    scene,
    get overlay() {
      camera = zoomMotion.sample() ?? camera;
      measure();
      const layout = viewport();
      if (layout.canvas.width > 0 && layout.canvas.height > 0) {
        const { x, y, width, height } = layout.canvas;
        const center = centerOf(layout.canvas);
        if (
          cameraReady &&
          canvasCenter &&
          (canvasCenter.x !== center.x || canvasCenter.y !== center.y)
        ) {
          zoomMotion.stop();
          camera = panCamera(camera, {
            x: center.x - canvasCenter.x,
            y: center.y - canvasCenter.y,
          });
        } else if (!cameraReady && paragraph) {
          const fit = initialSceneCamera(
            {
              x: 0,
              y: 0,
              width: Math.max(node.width, paragraph.maxAdvance),
              height: node.height,
            },
            width,
            height,
          );
          camera = panCamera(
            zoomCameraAt(
              fit,
              { x: width / 2, y: height / 2 },
              Math.min(fit.zoom, 1),
            ),
            { x, y },
          );
          cameraReady = true;
        }
        canvasCenter = center;
      }
      zoomToolbar.update(
        camera.zoom,
        !!gesture || pinch.active || previewInput.composing,
      );
      const resizeRects: UiRect[] = [];
      if (paragraph) drawSpecimen(paragraph, layout.canvas, resizeRects);
      else {
        scene.children = [];
        handle.hidden = true;
      }
      const message = paragraph
        ? [
            `${node.width} px`,
            `${paragraph.lines.length} ${paragraph.lines.length === 1 ? "line" : "lines"}`,
            paragraph.missingCount
              ? `${paragraph.missingCount} missing ${paragraph.missingCount === 1 ? "glyph" : "glyphs"}`
              : "",
          ]
            .filter(Boolean)
            .join(" · ")
        : fonts.failed.has(controls.family)
          ? `Could not load ${fontFamilies[controls.family].label}`
          : `Loading ${fontFamilies[controls.family].label}…`;
      if (status.value !== message) status.value = message;
      const detail = paragraph ? hoverGlyph(paragraph) : "";
      const font = fontForRole("label", 12);
      const labels = [
        layoutLabel(
          {
            text: message,
            font,
            x: layout.status.x,
            y: layout.status.y + (detail ? 9 : layout.status.height / 2),
            color: themeColor("text-muted"),
          },
          shapeUiLabel,
          layout.status.width,
        ),
      ];
      if (detail)
        labels.push(
          layoutLabel(
            {
              text: detail,
              font,
              x: layout.status.x,
              y: layout.status.y + 25,
              color: themeColor("text-muted"),
            },
            shapeUiLabel,
            layout.status.width,
          ),
        );
      return {
        rectangles: [],
        labels: [],
        icons: [],
        layers: [
          { rectangles: resizeRects, labels: [], icons: [] },
          { rectangles: [], icons: [], clip: layout.status, labels },
          ...controls.draw(layout),
          ...uiLayers(zoomToolbar.overlay),
        ],
      };
    },
  };
}
