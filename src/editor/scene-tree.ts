import {
  IDENTITY,
  compose,
  invert,
  transformBounds,
  translation,
} from "../core/geometry.ts";
import type { Affine2D, Rect } from "../core/geometry.ts";
import {
  localizeGeometry,
  type FrameNode,
  type Scene,
  type SceneNode,
} from "../scene.ts";

export type ResolvedNode = {
  node: SceneNode;
  world: SceneNode;
  parentId: string | null;
  parentTransform: Affine2D;
  depth: number;
  /** Enabled ancestor clips in document coordinates, ordered outermost first. */
  clipFrames: readonly FrameNode[];
};

/** Painter preorder, including frames; each resolved transform maps into the document. */
export function resolveScene(scene: Scene): ResolvedNode[] {
  const result: ResolvedNode[] = [];
  function visit(
    nodes: readonly SceneNode[],
    parentId: string | null,
    parentTransform: Affine2D,
    depth: number,
    clipFrames: readonly FrameNode[],
  ): void {
    for (const node of nodes) {
      const transform = compose(parentTransform, node.transform ?? IDENTITY);
      const world = parentId === null ? node : { ...node, transform };
      result.push({
        node,
        world,
        parentId,
        parentTransform,
        depth,
        clipFrames,
      });
      if (world.type === "frame") {
        visit(
          world.children,
          world.id,
          transform,
          depth + 1,
          world.clipContent ? [...clipFrames, world] : clipFrames,
        );
      }
    }
  }
  visit(scene.children, null, IDENTITY, 0, []);
  return result;
}

export function findNode(scene: Scene, id: string): SceneNode | undefined {
  function find(nodes: readonly SceneNode[]): SceneNode | undefined {
    for (const node of nodes) {
      if (node.id === id) return node;
      if (node.type === "frame") {
        const found = find(node.children);
        if (found) return found;
      }
    }
    return undefined;
  }
  return find(scene.children);
}

/** Visit children before parents; untouched branches retain their identities. */
export function mapNodes(
  nodes: SceneNode[],
  fn: (node: SceneNode) => SceneNode,
): SceneNode[] {
  const mapped = nodes.map((node) => {
    if (node.type === "frame") {
      const children = mapNodes(node.children, fn);
      if (children !== node.children) node = { ...node, children };
    }
    return fn(node);
  });
  return mapped.every((node, index) => node === nodes[index]) ? nodes : mapped;
}

/**
 * Apply document-space edits in parent coordinates. A frame edit retains its
 * existing child locals, so moving/rotating it carries the entire subtree.
 */
export function replaceWorldNodes(
  scene: Scene,
  replacements: readonly SceneNode[],
): Scene {
  const byId = new Map(replacements.map((node) => [node.id, node]));
  function visit(
    nodes: SceneNode[],
    parentTransform: Affine2D,
    root = false,
  ): SceneNode[] {
    const inverse = invert(parentTransform);
    if (!inverse) return nodes;
    const mapped = nodes.map((original) => {
      const replacement = byId.get(original.id);
      let node = original;
      if (replacement && replacement.type === original.type) {
        const transform = compose(inverse, replacement.transform ?? IDENTITY);
        if (Object.values(transform).every(Number.isFinite)) {
          const omittedIdentity =
            !replacement.transform &&
            !original.transform &&
            Object.keys(IDENTITY).every(
              (key) =>
                transform[key as keyof Affine2D] ===
                IDENTITY[key as keyof Affine2D],
            );
          node =
            root || omittedIdentity
              ? { ...replacement }
              : { ...replacement, transform };
          if (node.type === "frame" && original.type === "frame")
            node = { ...node, children: original.children };
        }
      }
      if (node.type === "frame") {
        const children = visit(
          node.children,
          compose(parentTransform, node.transform ?? IDENTITY),
        );
        if (children !== node.children) node = { ...node, children };
      }
      return node;
    });
    return mapped.every((node, index) => node === nodes[index])
      ? nodes
      : mapped;
  }
  const children = visit(scene.children, IDENTITY, true);
  return children === scene.children ? scene : { ...scene, children };
}

/** Removing a frame removes its subtree in the same operation. */
export function removeNodes(scene: Scene, ids: readonly string[]): Scene {
  const removed = new Set(ids);
  function visit(nodes: SceneNode[]): SceneNode[] {
    const retained = nodes
      .filter((node) => !removed.has(node.id))
      .map((node) => {
        if (node.type !== "frame") return node;
        const children = visit(node.children);
        return children === node.children ? node : { ...node, children };
      });
    return retained.length === nodes.length &&
      retained.every((node, index) => node === nodes[index])
      ? nodes
      : retained;
  }
  const children = visit(scene.children);
  return children === scene.children ? scene : { ...scene, children };
}

/** Selected descendants are acted on through their selected ancestor only once. */
export function selectionRoots(
  scene: Scene,
  ids: readonly string[],
): ResolvedNode[] {
  const selected = new Set(ids);
  const descendants = new Set<string>();
  return resolveScene(scene).filter((entry) => {
    if (entry.parentId !== null && descendants.has(entry.parentId)) {
      descendants.add(entry.node.id);
      return false;
    }
    if (!selected.has(entry.node.id)) return false;
    descendants.add(entry.node.id);
    return true;
  });
}

export type SiblingSelection = {
  parentId: string | null;
  nodes: SceneNode[];
  selected: ResolvedNode[];
};

/** Structural operations in this slice act on one sibling list at a time. */
export function siblingSelection(
  scene: Scene,
  ids: readonly string[],
): SiblingSelection | undefined {
  const selected = selectionRoots(scene, ids);
  if (!selected.length) return undefined;
  const parentId = selected[0].parentId;
  if (selected.some((entry) => entry.parentId !== parentId)) return undefined;
  const parent = parentId === null ? undefined : findNode(scene, parentId);
  const nodes = parent?.type === "frame" ? parent.children : scene.children;
  return { parentId, nodes, selected };
}

export function setChildren(
  scene: Scene,
  parentId: string | null,
  children: SceneNode[],
): Scene {
  if (parentId === null)
    return children === scene.children ? scene : { ...scene, children };
  const roots = mapNodes(scene.children, (node) =>
    node.id === parentId && node.type === "frame" && node.children !== children
      ? { ...node, children }
      : node,
  );
  return roots === scene.children ? scene : { ...scene, children: roots };
}

type SceneMove = {
  ids: Set<string>;
  moving: SceneNode[];
  insertionIndex: number;
};

function planSceneMove(
  scene: Scene,
  ids: readonly string[],
  parentId: string | null,
  insertionIndex: number,
): SceneMove | undefined {
  const resolved = resolveScene(scene);
  const byId = new Map(resolved.map((entry) => [entry.node.id, entry]));
  if (!ids.length || ids.some((id) => !byId.has(id))) return undefined;
  const parent = parentId === null ? undefined : byId.get(parentId);
  if (parentId !== null && parent?.node.type !== "frame") return undefined;
  const siblings =
    parent?.node.type === "frame" ? parent.node.children : scene.children;
  if (
    !Number.isInteger(insertionIndex) ||
    insertionIndex < 0 ||
    insertionIndex > siblings.length
  )
    return undefined;
  const selected = selectionRoots(scene, ids);
  const movingIds = new Set(selected.map((entry) => entry.node.id));
  // A destination inside any moving subtree would create a cycle.
  for (
    let ancestor = parentId;
    ancestor !== null;
    ancestor = byId.get(ancestor)?.parentId ?? null
  ) {
    if (movingIds.has(ancestor)) return undefined;
  }
  const descendants = new Set(movingIds);
  for (const entry of resolved) {
    if (entry.parentId !== null && descendants.has(entry.parentId))
      descendants.add(entry.node.id);
    if (
      descendants.has(entry.node.id) &&
      !Object.values(entry.world.transform ?? IDENTITY).every(Number.isFinite)
    )
      return undefined;
  }
  const reparenting = selected.some((entry) => entry.parentId !== parentId);
  const inverse = reparenting
    ? invert(parent?.world.transform ?? IDENTITY)
    : IDENTITY;
  if (!inverse) return undefined;
  const moving: SceneNode[] = [];
  for (const entry of selected) {
    if (entry.parentId === parentId) {
      moving.push(entry.node);
      continue;
    }
    const transform = compose(inverse, entry.world.transform ?? IDENTITY);
    if (!Object.values(transform).every(Number.isFinite)) return undefined;
    const original = entry.node.transform ?? IDENTITY;
    const unchanged = (Object.keys(IDENTITY) as (keyof Affine2D)[]).every(
      (key) => transform[key] === original[key],
    );
    moving.push(unchanged ? entry.node : { ...entry.node, transform });
  }
  // Destination boundaries address the original array, before removing sources.
  const target = siblings
    .slice(0, insertionIndex)
    .filter((node) => !movingIds.has(node.id)).length;
  return { ids: movingIds, moving, insertionIndex: target };
}

/** Validate a structural drop; a valid unchanged position is still an allowed drop. */
export function canMoveSceneNodes(
  scene: Scene,
  ids: readonly string[],
  parentId: string | null,
  insertionIndex: number,
): boolean {
  return planSceneMove(scene, ids, parentId, insertionIndex) !== undefined;
}

/**
 * Move selected subtrees to an original destination sibling boundary. Reparented
 * roots keep their complete document-space affine transform; their child locals
 * and appearance stay untouched. Invalid and unchanged drops retain scene identity.
 */
export function moveSceneNodes(
  scene: Scene,
  ids: readonly string[],
  parentId: string | null,
  insertionIndex: number,
): Scene {
  const move = planSceneMove(scene, ids, parentId, insertionIndex);
  if (!move) return scene;
  const { ids: movingIds, moving, insertionIndex: target } = move;
  function visit(nodes: SceneNode[], ownerId: string | null): SceneNode[] {
    const retained: SceneNode[] = [];
    for (const original of nodes) {
      if (movingIds.has(original.id)) continue;
      let node = original;
      if (node.type === "frame") {
        const children = visit(node.children, node.id);
        if (children !== node.children) node = { ...node, children };
      }
      retained.push(node);
    }
    if (ownerId === parentId) retained.splice(target, 0, ...moving);
    return retained.length === nodes.length &&
      retained.every((node, index) => node === nodes[index])
      ? nodes
      : retained;
  }
  const children = visit(scene.children, null);
  return children === scene.children ? scene : { ...scene, children };
}

type UnframePlan = {
  childrenByFrame: Map<string, SceneNode[]>;
  selectedIds: string[];
};

function planUnframeSelection(
  scene: Scene,
  ids: readonly string[],
): UnframePlan | undefined {
  const selected = selectionRoots(scene, ids);
  const childrenByFrame = new Map<string, SceneNode[]>();
  const selectedIds: string[] = [];
  const finite = (transform: Affine2D) =>
    Object.values(transform).every(Number.isFinite);
  function finiteSubtree(node: SceneNode, parentTransform: Affine2D): boolean {
    const world = compose(parentTransform, node.transform ?? IDENTITY);
    return (
      finite(world) &&
      (node.type !== "frame" ||
        node.children.every((child) => finiteSubtree(child, world)))
    );
  }
  for (const { node, parentTransform } of selected) {
    if (node.type !== "frame") {
      selectedIds.push(node.id);
      continue;
    }
    const children: SceneNode[] = [];
    for (const child of node.children) {
      // Both transforms are local to adjacent spaces, so promotion needs no
      // inverse and also preserves content under finite singular transforms.
      const transform = compose(
        node.transform ?? IDENTITY,
        child.transform ?? IDENTITY,
      );
      if (!finite(transform)) return undefined;
      const original = child.transform ?? IDENTITY;
      const unchanged = (Object.keys(IDENTITY) as (keyof Affine2D)[]).every(
        (key) => transform[key] === original[key],
      );
      const promoted = unchanged ? child : { ...child, transform };
      if (!finiteSubtree(promoted, parentTransform)) return undefined;
      children.push(promoted);
      selectedIds.push(child.id);
    }
    childrenByFrame.set(node.id, children);
  }
  return childrenByFrame.size ? { childrenByFrame, selectedIds } : undefined;
}

/** Unframing applies once to each selected root frame, retaining other selected layers. */
export function canUnframeSelection(
  scene: Scene,
  ids: readonly string[],
): boolean {
  return planUnframeSelection(scene, ids) !== undefined;
}

/** Replace frame wrappers in-place with their children, preserving canvas transforms. */
export function unframeSelection(
  scene: Scene,
  ids: readonly string[],
): { scene: Scene; selectedIds: string[] } | undefined {
  const plan = planUnframeSelection(scene, ids);
  if (!plan) return undefined;
  const { childrenByFrame, selectedIds } = plan;
  function visit(nodes: SceneNode[]): SceneNode[] {
    const result = nodes.flatMap((node) => {
      const promoted = childrenByFrame.get(node.id);
      if (promoted) return promoted;
      if (node.type !== "frame") return [node];
      const children = visit(node.children);
      return [children === node.children ? node : { ...node, children }];
    });
    return result.length === nodes.length &&
      result.every((node, index) => node === nodes[index])
      ? nodes
      : result;
  }
  return { scene: { ...scene, children: visit(scene.children) }, selectedIds };
}

function frameBounds(selection: SiblingSelection): Rect | undefined {
  if (!invert(selection.selected[0].parentTransform)) return undefined;
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const { node } of selection.selected) {
    if (
      !(node.width > 0 && node.height > 0) ||
      !invert(node.transform ?? IDENTITY)
    )
      return undefined;
    const bounds = transformBounds(node.transform ?? IDENTITY, node);
    if (
      ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)
    )
      return undefined;
    left = Math.min(left, bounds.x);
    top = Math.min(top, bounds.y);
    right = Math.max(right, bounds.x + bounds.width);
    bottom = Math.max(bottom, bounds.y + bounds.height);
  }
  if (
    !(right > left && bottom > top) ||
    ![left, top, right, bottom, right - left, bottom - top].every(
      Number.isFinite,
    )
  )
    return undefined;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function canFrameSelection(
  scene: Scene,
  ids: readonly string[],
): boolean {
  const selection = siblingSelection(scene, ids);
  return !!selection && !!frameBounds(selection);
}

/** Wrap siblings without changing their canvas geometry or relative painter order. */
export function frameSelection(
  scene: Scene,
  ids: readonly string[],
  frameId: string,
): { scene: Scene; frame: FrameNode } | undefined {
  if (!frameId || findNode(scene, frameId)) return undefined;
  const selection = siblingSelection(scene, ids);
  if (!selection) return undefined;
  const bounds = frameBounds(selection);
  if (!bounds) return undefined;
  const { x: left, y: top, width, height } = bounds;
  const frame: FrameNode = localizeGeometry({
    type: "frame" as const,
    id: frameId,
    x: left,
    y: top,
    width,
    height,
    children: selection.selected.map(({ node }) => ({
      ...node,
      transform: compose(translation(-left, -top), node.transform ?? IDENTITY),
    })),
  });
  const selectedIds = new Set(frame.children.map((node) => node.id));
  const lastId = frame.children[frame.children.length - 1].id;
  const children = selection.nodes.flatMap((node) =>
    node.id === lastId ? [frame] : selectedIds.has(node.id) ? [] : [node],
  );
  return { scene: setChildren(scene, selection.parentId, children), frame };
}
