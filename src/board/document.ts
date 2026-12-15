import {
  frameHugDimension,
  localizeGeometry,
  type LinearTransform,
  type RectNode,
  type Scene,
  type SceneNode,
} from "../scene.ts";
import { validateSelectComponentProps } from "../select-component.ts";
import {
  CHECKBOX_HEIGHT,
  fitCheckboxHeight,
  validateCheckboxComponentProps,
} from "../checkbox-component.ts";
import { validateTextInputComponentProps } from "../text-input-component.ts";
import { validateButtonComponentProps } from "../button-component.ts";
import { fieldHeight } from "../field-component.ts";
import { reflowScene } from "../frame-layout.ts";
import { validateOperation, validatePatch } from "./operation-schema.ts";
import { boardLayer, boardPosition, type BoardNode } from "./scene.ts";
export {
  BOARD_SCHEMA_VERSION,
  boardOperationSchema,
} from "./operation-schema.ts";

type BoardRect = Extract<BoardNode, { type: "rect" }>;
type NewRect = Pick<BoardRect, "id" | "type"> &
  Partial<Omit<BoardRect, "fill">> & { fill?: BoardRect["fill"] | null };
type Placement = { parentId: string | null; beforeId?: string | null };
export type BoardOperation =
  | ({ op: "create"; node: BoardNode | NewRect } & Placement)
  | ({ op: "move"; id: string } & Placement)
  | { op: "set"; id: string | null; values: Record<string, unknown> }
  | { op: "delete"; id: string };

export function emptyBoardScene(): Scene {
  return {
    background: { type: "solid", color: { r: 0.08, g: 0.09, b: 0.11, a: 1 } },
    children: [],
  };
}

type Layer = { node: SceneNode; parentId: string | null; position: number };
function indexScene(scene: Scene): Map<string, Layer> {
  const byId = new Map<string, Layer>();
  function visit(
    children: SceneNode[],
    parentId: string | null,
    depth: number,
  ): void {
    if (depth > 64) throw new Error("Frame nesting exceeds 64 levels");
    children.forEach((node, position) => {
      if (byId.has(node.id)) throw new Error("Duplicate layer ID: " + node.id);
      byId.set(node.id, { node, parentId, position });
      if (node.type === "frame") visit(node.children, node.id, depth + 1);
    });
  }
  visit(scene.children, null, 0);
  return byId;
}

function validateComponent(
  node: Extract<BoardNode | SceneNode, { type: "component" }>,
): void {
  if (node.component === "select") validateSelectComponentProps(node.props);
  else if (node.component === "checkbox")
    validateCheckboxComponentProps(node.props);
  else if (node.component === "text-input")
    validateTextInputComponentProps(node.props);
  else if (node.component === "field") {
    validateTextInputComponentProps(node.props.control.props);
    if (node.height !== fieldHeight(node.props))
      throw new Error("Field height is determined by its label visibility");
  } else validateButtonComponentProps(node.props);
}

function materialize(source: BoardNode | NewRect): SceneNode {
  if (source.type === "component") {
    validateComponent(source);
    return localizeGeometry(
      source.component === "checkbox" ? fitCheckboxHeight(source) : source,
    );
  }
  if (source.type === "frame")
    return localizeGeometry({ ...source, children: [] });
  if (source.type !== "rect") return localizeGeometry(source);
  const { fill, ...props } = source;
  const rect: RectNode = localizeGeometry({
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    ...props,
  });
  if (fill !== null)
    rect.fill = fill ?? {
      type: "solid",
      color: { r: 0.4, g: 0.75, b: 1, a: 1 },
    };
  return rect;
}

function forgetSubtree(node: SceneNode, byId: Map<string, Layer>): void {
  byId.delete(node.id);
  if (node.type === "frame") {
    for (const child of node.children) forgetSubtree(child, byId);
  }
}

/** Apply an ordered batch atomically. Layers and anchors use stable IDs; coordinates are parent-local. */
export function applyBoardOperations(
  scene: Scene,
  ops: readonly unknown[],
): Scene {
  if (!Array.isArray(ops))
    throw new Error("Expected an array of board operations");
  if (ops.length === 0) return scene;
  const draft = structuredClone(scene);
  const byId = indexScene(draft);
  function getLayer(id: string): Layer {
    const entry = byId.get(id);
    if (!entry) throw new Error("Unknown layer ID: " + id);
    return entry;
  }
  function siblings(parentId: string | null): SceneNode[] {
    if (parentId === null) return draft.children;
    const parent = getLayer(parentId).node;
    if (parent.type !== "frame")
      throw new Error("Parent is not a frame: " + parentId);
    return parent.children;
  }

  for (const input of ops) {
    validateOperation(input);
    const op = structuredClone(input) as BoardOperation;
    if (op.op === "set") {
      const target = op.id === null ? draft : getLayer(op.id).node;
      validatePatch(target, op.values);
      if (
        "type" in target &&
        target.type === "component" &&
        target.component === "checkbox" &&
        typeof op.values.height === "number"
      ) {
        op.values.height = Math.min(op.values.height, CHECKBOX_HEIGHT);
      }
      if (
        "type" in target &&
        target.type === "component" &&
        target.component !== "field" &&
        op.values.height !== undefined &&
        op.values.height !== target.height
      ) {
        throw new Error("Component height is fixed after creation");
      }
      const { x, y, transform, ...values } = op.values;
      if (
        "type" in target &&
        (x !== undefined || y !== undefined || transform !== undefined)
      ) {
        const position = boardPosition(target);
        const placement = localizeGeometry({
          x: typeof x === "number" ? x : position.x,
          y: typeof y === "number" ? y : position.y,
          transform:
            transform === undefined
              ? position.transform
              : ((transform as LinearTransform | null) ?? undefined),
        });
        delete target.transform;
        Object.assign(target, placement);
      }
      const props = target as Record<string, unknown>;
      for (const [key, value] of Object.entries(values)) {
        if (value === null) delete props[key];
        else props[key] = value;
      }
      if ("type" in target && target.type === "component") {
        if (target.component === "field" && op.values.height === undefined)
          target.height = fieldHeight(target.props);
        validateComponent(target);
      }
      continue;
    }
    if (op.op === "delete") {
      const { node, parentId } = getLayer(op.id);
      const children = siblings(parentId);
      children.splice(children.indexOf(node), 1);
      forgetSubtree(node, byId);
      continue;
    }
    const destination = siblings(op.parentId);
    const anchor = op.beforeId == null ? undefined : getLayer(op.beforeId);
    if (anchor && anchor.parentId !== op.parentId)
      throw new Error("Insertion anchor must be a destination sibling");
    let node: SceneNode;
    if (op.op === "move") {
      const source = getLayer(op.id);
      for (
        let ancestor = op.parentId;
        ancestor !== null;
        ancestor = getLayer(ancestor).parentId
      ) {
        if (ancestor === op.id)
          throw new Error("Cannot move a layer into its own subtree");
      }
      if (anchor === source) continue;
      node = source.node;
      const previous = siblings(source.parentId);
      previous.splice(previous.indexOf(node), 1);
      source.parentId = op.parentId;
    } else {
      if (byId.has(op.node.id))
        throw new Error("Duplicate layer ID: " + op.node.id);
      node = materialize(op.node);
      byId.set(node.id, { node, parentId: op.parentId, position: -1 });
    }
    destination.splice(
      anchor ? destination.indexOf(anchor.node) : destination.length,
      0,
      node,
    );
  }
  // Cap structural depth before any nested document reaches the renderer.
  const layers = indexScene(draft);
  // Older fixed-only boards keep their authored geometry. Publish the derived
  // bounds of Hug stacks so clients and agents can read their allocated size.
  for (const { node } of layers.values()) {
    if (node.type === "frame" && node.layout?.mainSize === "hug")
      return reflowScene(draft);
  }
  return draft;
}

// Keep the longest sequence of existing siblings whose relative order already matches.
// A single layer dragged past a hundred siblings then generates one move.
function retainedSiblings(
  children: SceneNode[],
  parentId: string | null,
  before: Map<string, Layer>,
): Set<string> {
  const ordered: { id: string; index: number; previous: number }[] = [];
  const tails: number[] = [];
  for (const node of children) {
    const old = before.get(node.id);
    if (!old || old.parentId !== parentId) continue;
    let lo = 0,
      hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (ordered[tails[mid]].index < old.position) lo = mid + 1;
      else hi = mid;
    }
    ordered.push({
      id: node.id,
      index: old.position,
      previous: lo === 0 ? -1 : tails[lo - 1],
    });
    tails[lo] = ordered.length - 1;
  }
  const retained = new Set<string>();
  for (let i = tails.at(-1) ?? -1; i >= 0; i = ordered[i].previous)
    retained.add(ordered[i].id);
  return retained;
}

/** Creation sends one layer at a time. Its descendants have their own identities and positions. */
function newLayer(node: SceneNode): BoardNode | NewRect {
  const layer = boardLayer(node);
  const value = layer.type === "frame" ? { ...layer, children: [] } : layer;
  if (value.type === "rect" && value.fill === undefined)
    return { ...value, fill: null };
  return value;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => sameValue(left[key], right[key]));
}

function addPatch(
  ops: BoardOperation[],
  id: string | null,
  from: SceneNode | Scene,
  to: SceneNode | Scene,
): void {
  const left = ("type" in from ? boardLayer(from) : from) as Record<
    string,
    unknown
  >;
  const right = ("type" in to ? boardLayer(to) : to) as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    if (key === "children" || key === "type" || key === "id") continue;
    if (!sameValue(left[key], right[key])) patch[key] = right[key] ?? null;
  }
  if ("type" in from && "type" in to && to.type === "frame") {
    const axis = frameHugDimension(from);
    // Once the dimension becomes explicit, send the size measured by the editor.
    // The worker may still have different authored text bounds.
    if (axis && axis !== frameHugDimension(to)) patch[axis] = to[axis];
  }
  if (Object.keys(patch).length) ops.push({ op: "set", id, values: patch });
}

/** Capture an editor transaction (or its inverse) without touching other layer fields. */
export function diffBoardScenes(before: Scene, after: Scene): BoardOperation[] {
  const original = indexScene(before),
    desired = indexScene(after);
  const ops: BoardOperation[] = [];
  addPatch(ops, null, before, after);
  function placeChildren(children: SceneNode[], parentId: string | null): void {
    const retained = retainedSiblings(children, parentId, original);
    let beforeId: string | null = null;
    for (let i = children.length - 1; i >= 0; i--) {
      const node = children[i],
        old = original.get(node.id);
      if (!old)
        ops.push({ op: "create", parentId, beforeId, node: newLayer(node) });
      else {
        if (old.node.type !== node.type)
          throw new Error("Layer types cannot change under an existing ID");
        if (!retained.has(node.id))
          ops.push({ op: "move", id: node.id, parentId, beforeId });
        addPatch(ops, node.id, old.node, node);
      }
      beforeId = node.id;
    }
    // Parents enter the destination tree before moving any surviving children into them.
    for (const node of children)
      if (node.type === "frame") placeChildren(node.children, node.id);
  }
  placeChildren(after.children, null);
  for (const [id, layer] of original) {
    if (
      !desired.has(id) &&
      (layer.parentId === null || desired.has(layer.parentId))
    )
      ops.push({ op: "delete", id });
  }
  // Scene code permits optional properties with value undefined. Strip them on the wire.
  return JSON.parse(JSON.stringify(ops)) as BoardOperation[];
}
