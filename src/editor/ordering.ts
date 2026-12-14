import type { SceneNode } from "../scene.ts";

export const ORDERING_ACTIONS = [
  "bring-forward",
  "send-backward",
  "bring-to-front",
  "send-to-back",
] as const;
export type OrderingAction = (typeof ORDERING_ACTIONS)[number];

export const LAYER_ORDER_ACTIONS: readonly OrderingAction[] = [
  "send-to-back",
  "send-backward",
  "bring-forward",
  "bring-to-front",
];
export const LAYER_ORDER_LABELS: Record<OrderingAction, string> = {
  "send-to-back": "Send to back",
  "send-backward": "Send backward",
  "bring-forward": "Bring forward",
  "bring-to-front": "Bring to front",
};

export function isOrderingAction(action: string): action is OrderingAction {
  return Object.hasOwn(LAYER_ORDER_LABELS, action);
}

export function layerOrderShortcut(
  action: OrderingAction,
  apple: boolean,
): string {
  const bracket =
    action === "send-to-back" || action === "send-backward" ? "[" : "]";
  const extreme = action === "send-to-back" || action === "bring-to-front";
  return apple
    ? `${extreme ? "⇧" : ""}⌘${bracket}`
    : `Ctrl+${extreme ? "Shift+" : ""}${bracket}`;
}

/** Move layers to an original painter-order boundary, before removing the moving layers. */
export function moveNodes(
  nodes: readonly SceneNode[],
  ids: readonly string[],
  insertionIndex: number,
): SceneNode[] {
  if (
    !Number.isInteger(insertionIndex) ||
    insertionIndex < 0 ||
    insertionIndex > nodes.length
  )
    return [...nodes];
  const selected = new Set(ids);
  const moving: SceneNode[] = [];
  const remaining: SceneNode[] = [];
  let target = 0;
  nodes.forEach((node, index) => {
    if (selected.has(node.id)) moving.push(node);
    else {
      remaining.push(node);
      if (index < insertionIndex) target++;
    }
  });
  return [...remaining.slice(0, target), ...moving, ...remaining.slice(target)];
}

/** Reorder back-to-front siblings without changing their geometry or relative selection order. */
export function orderNodes(
  nodes: readonly SceneNode[],
  selectedIds: readonly string[],
  action: OrderingAction,
): SceneNode[] {
  const selected = new Set(selectedIds);
  if (action === "bring-to-front" || action === "send-to-back") {
    const moving = nodes.filter((node) => selected.has(node.id));
    const remaining = nodes.filter((node) => !selected.has(node.id));
    return action === "bring-to-front"
      ? [...remaining, ...moving]
      : [...moving, ...remaining];
  }

  const ordered = [...nodes];
  if (action === "bring-forward") {
    // Work toward the back so each selected run crosses only its next unselected sibling.
    for (let index = ordered.length - 2; index >= 0; index--) {
      if (
        selected.has(ordered[index].id) &&
        !selected.has(ordered[index + 1].id)
      ) {
        [ordered[index], ordered[index + 1]] = [
          ordered[index + 1],
          ordered[index],
        ];
      }
    }
  } else {
    for (let index = 1; index < ordered.length; index++) {
      if (
        selected.has(ordered[index].id) &&
        !selected.has(ordered[index - 1].id)
      ) {
        [ordered[index - 1], ordered[index]] = [
          ordered[index],
          ordered[index - 1],
        ];
      }
    }
  }
  return ordered;
}

/** Any selected/unselected boundary permits movement in its direction, including at an extreme. */
export function getOrderingAvailability(
  nodes: readonly SceneNode[],
  selectedIds: readonly string[],
): Record<OrderingAction, boolean> {
  let forward = false;
  let backward = false;
  if (nodes.length > 1 && selectedIds.length > 0) {
    const selected = new Set(selectedIds);
    let previous = selected.has(nodes[0].id);
    for (let index = 1; index < nodes.length; index++) {
      const current = selected.has(nodes[index].id);
      forward ||= previous && !current;
      backward ||= !previous && current;
      if (forward && backward) break;
      previous = current;
    }
  }
  return {
    "bring-forward": forward,
    "send-backward": backward,
    "bring-to-front": forward,
    "send-to-back": backward,
  };
}

/** One-step and extreme commands share availability because both cross the same sibling boundaries. */
export function canOrderNodes(
  nodes: readonly SceneNode[],
  selectedIds: readonly string[],
  action: OrderingAction,
): boolean {
  return getOrderingAvailability(nodes, selectedIds)[action];
}
