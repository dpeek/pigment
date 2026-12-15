import { cameraTransform, screenToWorld, type Camera } from "../core/camera.ts";
import {
  compose,
  IDENTITY,
  intersectRects,
  scaling,
  transformBounds,
  translation,
  type Point,
} from "../core/geometry.ts";
import { hitTestNode } from "../editor/geometry.ts";
import { resolveScene, type ResolvedNode } from "../editor/scene-tree.ts";
import { reflowScene } from "../frame-layout.ts";
import type { ComponentPlayback, ComponentPlaybackState } from "../renderer.ts";
import type { Scene, SelectComponentNode } from "../scene.ts";
import { isBoxNode } from "../scene.ts";
import type { UiOverlay } from "../ui.ts";
import { createEffectSelect } from "../ui/effect-select.ts";
import { drawGlyphLabels } from "../ui/glyph-labels.ts";
import { createSelect } from "../ui/select.ts";
import { shapeUiLabel } from "../ui/text.ts";
import { layoutBoardField } from "../ui/board-field.ts";
import { createCheckboxPlayback } from "./checkbox-playback.ts";
import { createTextInputPlayback } from "./text-input-playback.ts";
import { createButtonPlayback } from "./button-playback.ts";

type Instance =
  | ReturnType<typeof createSelectPlayback>
  | ReturnType<typeof createCheckboxPlayback>
  | ReturnType<typeof createTextInputPlayback>
  | ReturnType<typeof createButtonPlayback>;

function createSelectPlayback(
  canvas: HTMLCanvasElement,
  node: SelectComponentNode,
  invalidate: () => void,
  surfaceScale: () => number,
  open: () => void,
) {
  const { props } = node;
  const runtime = createEffectSelect(
    {
      value: props.initialValue ?? "",
      showIcons: props.showIcons ?? true,
      disabled: props.disabled ?? false,
    },
    invalidate,
  );
  const select = createSelect(
    canvas,
    {
      id: "board-preview-" + crypto.randomUUID(),
      label: props.label,
      options: props.options,
      placeholder: props.placeholder,
      showIcons: () => runtime.model.showIcons,
      surfaceScale,
      onOpen: open,
    },
    runtime.interaction,
  );
  select.trigger.dataset.componentId = node.id;
  return {
    component: "select" as const,
    select,
    configuration: JSON.stringify(props),
    get value() {
      return runtime.model.value || undefined;
    },
    get pointerId() {
      return select.pointerId;
    },
    clearHover: select.clearHover,
    destroy() {
      select.destroy();
      runtime.destroy();
    },
  };
}

/** The board stays authored data. Each playback session owns its control instances and popup layers. */
export function createBoardComponentPlayback(
  canvas: HTMLCanvasElement,
  invalidate: () => void,
  signal: AbortSignal,
) {
  const instances = new Map<string, Instance>();
  let source: Scene | undefined;
  let entries: ResolvedNode[] = [];
  let camera: Camera | undefined;
  const surfaceScale = () => camera?.zoom ?? 1;

  function hits(entry: ResolvedNode, point: Point): boolean {
    return (
      hitTestNode(entry.world, point) &&
      entry.clipFrames.every((clip) => hitTestNode(clip, point))
    );
  }

  function pointFromEvent(event: MouseEvent): Point {
    const bounds = canvas.getBoundingClientRect();
    return {
      x:
        ((event.clientX - bounds.left) * canvas.clientWidth) /
        (bounds.width || 1),
      y:
        ((event.clientY - bounds.top) * canvas.clientHeight) /
        (bounds.height || 1),
    };
  }

  function at(point: Point): Instance | undefined {
    if (!camera) return;
    const world = screenToWorld(camera, point);
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index];
      const node = entry.node;
      const painted =
        !isBoxNode(node) ||
        (node.fillEnabled !== false && !!node.fill) ||
        (node.strokeEnabled !== false && !!node.stroke?.width);
      if (painted && hits(entry, world))
        return node.type === "component" ? instances.get(node.id) : undefined;
    }
  }

  function openInstance() {
    for (const instance of instances.values()) {
      if (instance.component === "select" && instance.select.isOpen)
        return instance;
    }
  }

  function pointer(event: PointerEvent) {
    const point = pointFromEvent(event);
    const captured = [...instances.values()].find(
      ({ pointerId }) => pointerId !== undefined,
    );
    const popup = openInstance();
    const hit = at(point);
    const scale = surfaceScale();
    const popupPoint = { x: point.x / scale, y: point.y / scale };
    const popupHit = popup?.select.hitPopup(popupPoint);
    const instance = captured ?? (popupHit ? popup : hit);
    for (const other of instances.values())
      if (other !== instance && "clearHover" in other) other.clearHover();
    if (!instance) {
      if (event.type === "pointermove" && !event.buttons)
        canvas.style.cursor = "";
      return;
    }
    if ("update" in instance) {
      if (instance.handlePointer(event, point, hit === instance))
        event.stopImmediatePropagation();
      return;
    }
    if (instance.component === "checkbox" || instance.component === "button") {
      if (instance.handlePointer(event, hit === instance))
        event.stopImmediatePropagation();
      return;
    }
    const { select } = instance;
    if (
      captured &&
      event.type === "pointerup" &&
      event.pointerId === select.pointerId &&
      hit !== instance &&
      !(popupHit && popup === instance)
    ) {
      select.close();
      event.stopImmediatePropagation();
    } else if (select.handlePointer(event)) {
      event.stopImmediatePropagation();
    }
  }

  for (const type of [
    "pointerdown",
    "pointermove",
    "pointerup",
    "pointercancel",
    "lostpointercapture",
  ] as const) {
    canvas.addEventListener(type, pointer, { capture: true, signal });
  }
  canvas.addEventListener(
    "pointerleave",
    () => {
      for (const instance of instances.values())
        if ("clearHover" in instance) instance.clearHover();
    },
    { signal },
  );
  canvas.addEventListener(
    "wheel",
    (event) => {
      const open = openInstance();
      if (open?.select.handleWheel(event)) event.stopImmediatePropagation();
      else open?.select.close();
    },
    { capture: true, passive: false, signal },
  );
  signal.addEventListener(
    "abort",
    () => {
      for (const instance of instances.values()) instance.destroy();
      instances.clear();
      canvas.style.cursor = "";
    },
    { once: true },
  );

  return {
    render(
      scene: Scene,
      nextCamera: Camera,
    ): { overlay: UiOverlay; playback: ComponentPlayback } {
      if (scene !== source) {
        source = scene;
        entries = resolveScene(reflowScene(scene));
        const seen = new Set<string>();
        for (const { node } of entries) {
          if (node.type !== "component") continue;
          seen.add(node.id);
          const previous = instances.get(node.id);
          if (
            previous?.component === node.component &&
            previous.configuration === JSON.stringify(node.props)
          )
            continue;
          previous?.destroy();
          let instance: Instance;
          if (node.component === "text-input" || node.component === "field")
            instance = createTextInputPlayback(canvas, node, invalidate);
          else if (node.component === "checkbox")
            instance = createCheckboxPlayback(canvas, node, invalidate);
          else if (node.component === "button")
            instance = createButtonPlayback(canvas, node, invalidate);
          else
            instance = createSelectPlayback(
              canvas,
              node,
              invalidate,
              surfaceScale,
              () => {
                for (const [id, other] of instances)
                  if (id !== node.id && other.component === "select")
                    other.select.close();
              },
            );
          instances.set(node.id, instance);
        }
        for (const [id, instance] of instances) {
          if (seen.has(id)) continue;
          instance.destroy();
          instances.delete(id);
        }
      }
      const cameraMoved =
        camera &&
        (camera.x !== nextCamera.x ||
          camera.y !== nextCamera.y ||
          camera.zoom !== nextCamera.zoom);
      if (cameraMoved) openInstance()?.select.close();
      camera = nextCamera;
      const screen = cameraTransform(camera);
      const zoom = camera.zoom;
      const toSelectSpace = scaling(1 / zoom);
      const viewport = {
        x: 0,
        y: 0,
        width: canvas.clientWidth,
        height: canvas.clientHeight,
      };
      const playback = new Map<string, ComponentPlaybackState>();
      for (const entry of entries) {
        const instance = instances.get(entry.node.id);
        if (!instance || entry.world.type !== "component") continue;
        const { world } = entry;
        const transform = compose(screen, world.transform ?? IDENTITY);
        const control =
          world.component === "field"
            ? layoutBoardField(world, world.props).control
            : world;
        const bounds = transformBounds(transform, control);
        let visible = intersectRects(bounds, viewport);
        for (const frame of entry.clipFrames) {
          if (visible)
            visible = intersectRects(
              visible,
              transformBounds(
                compose(screen, frame.transform ?? IDENTITY),
                frame,
              ),
            );
        }
        if ("update" in instance) {
          const origin = compose(transform, translation(control.x, control.y));
          instance.update(control.width, control.height, origin, !!visible);
          if (visible)
            playback.set(world.id, {
              component: "text-input",
              appearance: instance.appearance,
            });
        } else if (instance.component === "checkbox") {
          instance.setVisible(!!visible);
          if (visible)
            playback.set(world.id, {
              component: "checkbox",
              appearance: instance.appearance,
            });
        } else if (instance.component === "button") {
          instance.setVisible(!!visible);
          if (visible)
            playback.set(world.id, {
              component: "button",
              appearance: instance.appearance,
            });
        } else if (world.component === "select") {
          instance.select.update(
            instance.value,
            visible ? transformBounds(toSelectSpace, bounds) : undefined,
            world.props.disabled,
          );
          if (visible)
            playback.set(world.id, {
              component: "select",
              value: instance.value,
              appearance: instance.select.appearance,
            });
        }
      }
      let layers = drawGlyphLabels(
        openInstance()?.select.popupLayers ?? [],
        shapeUiLabel,
      );
      if (zoom !== 1 && layers.length) {
        const transform = scaling(zoom);
        layers = layers.map((layer) => ({
          ...layer,
          clip: layer.clip && transformBounds(transform, layer.clip),
          rectangles: layer.rectangles.map((rect) => ({
            ...rect,
            ...transformBounds(transform, rect),
            cornerRadius:
              rect.cornerRadius === undefined
                ? undefined
                : rect.cornerRadius * zoom,
          })),
          icons: layer.icons.map((icon) => ({ ...icon, transform })),
          labels: layer.labels.map((label) => ({ ...label, transform })),
        }));
      }
      return {
        playback,
        overlay: { rectangles: [], labels: [], icons: [], layers },
      };
    },
  };
}
