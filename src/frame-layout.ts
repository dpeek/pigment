import { IDENTITY, transformBounds } from "./core/geometry.ts";
import { fitCheckboxHeight } from "./checkbox-component.ts";
import { box, column, layout, measureLayout, row } from "./core/layout.ts";
import { resizeBoxOrComponent, translateNode } from "./scene-geometry.ts";
import { frameHugDimension, isBoxNode } from "./scene.ts";
import type { FrameLayout, FrameNode, Scene, SceneNode } from "./scene.ts";

type Dimension = "width" | "height";
export type StackChildGeometry = {
  canFill: boolean;
  fillDimension?: Dimension;
  stretchDimension?: Dimension;
};

/** Pick the local dimension with the most influence on the stack's main axis. */
function stackFillDimension(
  child: SceneNode,
  stack: FrameLayout,
): Dimension | undefined {
  if (!isBoxNode(child) || stack.mainSize === "hug") return;
  const { a, b, c, d } = child.transform ?? IDENTITY;
  const width = Math.abs(stack.direction === "row" ? a : b);
  const height = Math.abs(stack.direction === "row" ? c : d);
  if (Math.max(width, height) < 1e-9) return;
  const dimension = width >= height ? "width" : "height";
  if (dimension !== frameHugDimension(child)) return dimension;
}

/** Stretch across the stack without changing the child's local affine transform. */
function stackStretchDimension(
  child: SceneNode,
  stack: FrameLayout,
): Dimension | undefined {
  if (
    stack.align !== "stretch" ||
    (child.type !== "component" && !isBoxNode(child))
  )
    return;
  const { a, b, c, d } = child.transform ?? IDENTITY;
  const horizontal = stack.direction === "row";
  const negligible = (cross: number, main: number) =>
    Math.abs(main) >= 1e-9 && Math.abs(cross) <= 1e-12 * Math.abs(main);
  const axesAligned = negligible(b, a) && negligible(c, d);
  if (child.type === "component")
    return !horizontal && axesAligned ? "width" : undefined;
  if (axesAligned) return horizontal ? "height" : "width";
  if (negligible(a, b) && negligible(d, c))
    return horizontal ? "width" : "height";
}

export function stackChildGeometry(
  child: SceneNode,
  stack: FrameLayout,
): StackChildGeometry {
  const fill = stackFillDimension(child, stack);
  const stretch = stackStretchDimension(child, stack);
  return {
    canFill: fill !== undefined,
    fillDimension: isBoxNode(child) && child.layoutFill ? fill : undefined,
    stretchDimension:
      stretch === frameHugDimension(child) ? undefined : stretch,
  };
}

function stackLayout(frame: FrameNode, stack: FrameLayout) {
  const horizontal = stack.direction === "row";
  const main: Dimension = horizontal ? "width" : "height";
  const cross: Dimension = horizontal ? "height" : "width";
  const padding = {
    left: stack.paddingX,
    right: stack.paddingX,
    top: stack.paddingY,
    bottom: stack.paddingY,
  };
  const alignment = stack.align ?? "start";
  const items = frame.children.map((child) => {
    const transform = child.transform ?? IDENTITY;
    const bounds = transformBounds(transform, child);
    const geometry = stackChildGeometry(child, stack);
    return { child, transform, bounds, ...geometry };
  });
  const container = horizontal ? row : column;
  const stackNode = container(
    items.map(({ child, bounds, fillDimension, stretchDimension }) =>
      box(child.id, {
        [main]: fillDimension ? "fill" : bounds[main],
        [cross]: stretchDimension ? "fill" : bounds[cross],
      }),
    ),
    { padding, align: alignment, gap: stack.gap },
  );
  return { stackNode, items, horizontal, main, cross, alignment };
}

/** Resolve immediate child geometry in the frame's local coordinates. */
function layoutFrameChildren(frame: FrameNode): SceneNode[] {
  if (!frame.layout || !frame.children.length) return frame.children;
  const { stackNode, items, horizontal, main, cross, alignment } = stackLayout(
    frame,
    frame.layout,
  );
  const factor = alignment === "center" ? 0.5 : alignment === "end" ? 1 : 0;
  const result = layout(stackNode, frame);
  let changed = false;
  const children = items.map(
    ({ child, transform, bounds, fillDimension, stretchDimension }, index) => {
      const target = result.children[index].bounds;
      const size = { width: child.width, height: child.height };
      const fit = (axis: Dimension, dimension?: Dimension) => {
        if (!dimension || Math.abs(target[axis] - bounds[axis]) <= 1e-9) return;
        const projection =
          axis === "width"
            ? dimension === "width"
              ? transform.a
              : transform.c
            : dimension === "width"
              ? transform.b
              : transform.d;
        size[dimension] = Math.max(
          0.01,
          child[dimension] +
            (target[axis] - bounds[axis]) / Math.abs(projection),
        );
      };
      fit(main, fillDimension);
      fit(cross, stretchDimension);
      let positioned =
        isBoxNode(child) || child.type === "component"
          ? resizeBoxOrComponent(child, size.width, size.height)
          : child;
      const placed =
        positioned === child ? bounds : transformBounds(transform, positioned);
      const crossShift = (target[cross] - placed[cross]) * factor;
      const x = target.x - placed.x + (horizontal ? 0 : crossShift);
      const y = target.y - placed.y + (horizontal ? crossShift : 0);
      if (Math.abs(x) > 1e-9 || Math.abs(y) > 1e-9)
        positioned = translateNode(positioned, { x, y });
      changed ||= positioned !== child;
      return positioned;
    },
  );
  return changed ? children : frame.children;
}

/** Store the arranged geometry so editor operations and snapshots use canvas positions. */
export function reflowScene(scene: Scene): Scene {
  function mapLayers(
    nodes: SceneNode[],
    visit: (node: SceneNode) => SceneNode,
  ): SceneNode[] {
    const next = nodes.map(visit);
    return next.every((node, index) => node === nodes[index]) ? nodes : next;
  }
  function measure(node: SceneNode): SceneNode {
    if (node.type !== "frame") {
      return node.type === "component" && node.component === "checkbox"
        ? fitCheckboxHeight(node)
        : node;
    }
    const children = mapLayers(node.children, measure);
    const frame = children === node.children ? node : { ...node, children };
    const dimension = frameHugDimension(frame);
    if (!dimension || !frame.layout) return frame;
    const size = Math.max(
      0.01,
      measureLayout(stackLayout(frame, frame.layout).stackNode)[dimension],
    );
    if (frame[dimension] === size) return frame;
    if (!frame.width || !frame.height) return { ...frame, [dimension]: size };
    const width = dimension === "width" ? size : frame.width;
    const height = dimension === "height" ? size : frame.height;
    return resizeBoxOrComponent(frame, width, height);
  }
  function arrange(frame: SceneNode): SceneNode {
    if (frame.type !== "frame") return frame;
    const children = mapLayers(layoutFrameChildren(frame), arrange);
    return children === frame.children ? frame : { ...frame, children };
  }
  // Measure inside out, then distribute the space of fixed stacks from their roots.
  const children = mapLayers(mapLayers(scene.children, measure), arrange);
  return children === scene.children ? scene : { ...scene, children };
}
