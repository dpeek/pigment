import type { Rect } from "./geometry.ts";

export type LayoutSize = number | "content" | "fill";
export type LayoutPadding = Partial<
  Readonly<{ top: number; right: number; bottom: number; left: number }>
>;
export type LayoutOptions = {
  id?: string;
  width?: LayoutSize;
  height?: LayoutSize;
  padding?: number | LayoutPadding;
  gap?: number;
  align?: "start" | "center" | "end" | "stretch";
  justify?: "start" | "center" | "end";
  /** Natural content size supplied by the caller, for example a measured text run. */
  intrinsic?: Readonly<{ width: number; height: number }>;
};
export type LayoutNode = Readonly<LayoutOptions> & {
  readonly kind: "box" | "row" | "column";
  readonly children: readonly LayoutNode[];
};
export type LayoutResult = {
  readonly node: LayoutNode;
  readonly bounds: Rect;
  readonly children: readonly LayoutResult[];
  /** Union of child allocations and descendant overflow; a leaf uses its bounds. */
  readonly contentBounds: Rect;
};
type Size = { width: number; height: number };

export function box(id: string, options: LayoutOptions = {}): LayoutNode {
  return { ...options, id, kind: "box", children: [] };
}

export function row(
  children: readonly LayoutNode[],
  options: LayoutOptions = {},
): LayoutNode {
  return { ...options, kind: "row", children: [...children] };
}

export function column(
  children: readonly LayoutNode[],
  options: LayoutOptions = {},
): LayoutNode {
  return { ...options, kind: "column", children: [...children] };
}

const MAX = Number.MAX_VALUE;
function length(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(0, value) : 0;
}
function coordinate(value: number): number {
  return Number.isFinite(value) ? value : 0;
}
// Saturate arithmetic as well as sanitizing inputs, so even enormous finite sizes stay finite.
function add(a: number, b: number): number {
  return Math.max(-MAX, Math.min(MAX, a + b));
}
function padding(node: LayoutNode): Required<LayoutPadding> {
  const value = node.padding;
  if (typeof value === "number") {
    const size = length(value);
    return { top: size, right: size, bottom: size, left: size };
  }
  return {
    top: length(value?.top),
    right: length(value?.right),
    bottom: length(value?.bottom),
    left: length(value?.left),
  };
}
function gaps(node: LayoutNode): number {
  return Math.min(
    MAX,
    length(node.gap) * Math.max(0, node.children.length - 1),
  );
}

function measure(node: LayoutNode, sizes: Map<LayoutNode, Size>): Size {
  const previous = sizes.get(node);
  if (previous) return previous;
  let width = 0;
  let height = 0;
  for (const child of node.children) {
    const size = measure(child, sizes);
    width =
      node.kind === "row"
        ? add(width, size.width)
        : Math.max(width, size.width);
    height =
      node.kind === "column"
        ? add(height, size.height)
        : Math.max(height, size.height);
  }
  if (node.kind === "row") width = add(width, gaps(node));
  if (node.kind === "column") height = add(height, gaps(node));
  const inset = padding(node);
  const size = {
    width:
      typeof node.width === "number"
        ? length(node.width)
        : add(
            add(Math.max(width, length(node.intrinsic?.width)), inset.left),
            inset.right,
          ),
    height:
      typeof node.height === "number"
        ? length(node.height)
        : add(
            add(Math.max(height, length(node.intrinsic?.height)), inset.top),
            inset.bottom,
          ),
  };
  sizes.set(node, size);
  return size;
}

/** Natural border-box size. Content and fill both measure their children/intrinsic size. */
export function measureLayout(node: LayoutNode): Size {
  return measure(node, new Map());
}

function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: add(Math.max(add(a.x, a.width), add(b.x, b.width)), -x),
    height: add(Math.max(add(a.y, a.height), add(b.y, b.height)), -y),
  };
}

/**
 * Allocate an exact root rectangle, then arrange its children. Main-axis fill children
 * share remaining space equally; fixed/content children never shrink or wrap.
 * Cross-axis fill or stretch uses available space, but explicit numeric sizes stay fixed.
 * Content defaults to start alignment. Justification uses only positive free space.
 * Layout computes bounds only; clipping, scrolling and interaction remain with callers.
 */
export function layout(node: LayoutNode, bounds: Rect): LayoutResult {
  const sizes = new Map<LayoutNode, Size>();
  measure(node, sizes);
  function arrange(current: LayoutNode, allocation: Rect): LayoutResult {
    if (current.kind === "box")
      return {
        node: current,
        bounds: allocation,
        children: [],
        contentBounds: { ...allocation },
      };
    const inset = padding(current);
    const inner = {
      x: add(allocation.x, inset.left),
      y: add(allocation.y, inset.top),
      width: Math.max(0, allocation.width - inset.left - inset.right),
      height: Math.max(0, allocation.height - inset.top - inset.bottom),
    };
    const horizontal = current.kind === "row";
    const main = horizontal ? "width" : "height";
    const cross = horizontal ? "height" : "width";
    let occupied = gaps(current);
    let fills = 0;
    for (const child of current.children) {
      if (child[main] === "fill") fills++;
      else occupied = add(occupied, sizes.get(child)![main]);
    }
    const remaining = Math.max(0, inner[main] - occupied);
    const fillSize = fills ? remaining / fills : 0;
    const free = fills ? 0 : remaining;
    let cursor =
      current.justify === "end"
        ? free
        : current.justify === "center"
          ? free / 2
          : 0;
    let contentBounds: Rect | undefined;
    const children = current.children.map((child) => {
      const natural = sizes.get(child)!;
      const mainSize = child[main] === "fill" ? fillSize : natural[main];
      const crossSize =
        child[cross] === "fill" ||
        (current.align === "stretch" && typeof child[cross] !== "number")
          ? inner[cross]
          : natural[cross];
      const crossFree = inner[cross] - crossSize;
      const crossOffset =
        current.align === "end"
          ? crossFree
          : current.align === "center"
            ? crossFree / 2
            : 0;
      const result = arrange(child, {
        x: add(inner.x, horizontal ? cursor : crossOffset),
        y: add(inner.y, horizontal ? crossOffset : cursor),
        width: horizontal ? mainSize : crossSize,
        height: horizontal ? crossSize : mainSize,
      });
      const extent = union(result.bounds, result.contentBounds);
      contentBounds = contentBounds ? union(contentBounds, extent) : extent;
      cursor = add(add(cursor, mainSize), length(current.gap));
      return result;
    });
    return {
      node: current,
      bounds: allocation,
      children,
      contentBounds: contentBounds ?? {
        x: inner.x,
        y: inner.y,
        width: 0,
        height: 0,
      },
    };
  }
  return arrange(node, {
    x: coordinate(bounds.x),
    y: coordinate(bounds.y),
    width: length(bounds.width),
    height: length(bounds.height),
  });
}

/** Find the first depth-first match. Callers should give addressable boxes unique IDs. */
export function findLayout(result: LayoutResult, id: string): LayoutResult {
  function find(candidate: LayoutResult): LayoutResult | undefined {
    if (candidate.node.id === id) return candidate;
    for (const child of candidate.children) {
      const found = find(child);
      if (found) return found;
    }
    return undefined;
  }
  const found = find(result);
  if (!found) throw new Error(`Layout node not found: ${id}`);
  return found;
}
