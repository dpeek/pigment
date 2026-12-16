import type { MergeableStore } from "tinybase/mergeable-store";
import type { Row, Table } from "tinybase/store";
import { fitCheckboxHeight } from "../checkbox-component.ts";
import { reflowScene } from "../frame-layout.ts";
import type { Scene, SceneNode } from "../scene.ts";

export type BoardSnapshot = { revision: number; scene: Scene };
const details = ["title", "description"] as const;

/** Only the Durable Object writes. TinyBase tracks each layer property independently. */
export function writeBoardStore(
  store: MergeableStore,
  scene: Scene,
  revision: number,
): void {
  const layers: Table = Object.create(null);
  function visit(nodes: SceneNode[], parent: string | null) {
    nodes.forEach((node, order) => {
      // Prefix user strings and IDs so TinyBase's reserved string markers and JS object
      // property names round-trip just like any other layer content.
      const row: Row = { parent: parent === null ? null : ":" + parent, order };
      for (const [key, value] of Object.entries(node)) {
        if (key === "children" || key === "id" || value === undefined) continue;
        row[key] = typeof value === "string" ? ":" + value : value;
      }
      layers[":" + node.id] = row;
      if (node.type === "frame") visit(node.children, node.id);
    });
  }
  visit(scene.children, null);
  store.transaction(() => {
    if (scene.children.length) store.setTable("layers", layers);
    else store.delTable("layers");
    store.setValue("background", scene.background);
    if (scene.backgroundAlternate)
      store.setValue("backgroundAlternate", scene.backgroundAlternate);
    else store.delValue("backgroundAlternate");
    for (const key of details) {
      if (scene[key] === undefined) store.delValue(key);
      else store.setValue(key, ":" + scene[key]);
    }
    store.delValue("author"); // Clear the former editable byline on the next commit.
    store.setValue("revision", revision);
  });
}

export function readBoardStore(
  store: MergeableStore,
): BoardSnapshot | undefined {
  const revision = store.getValue("revision");
  const background = store.getValue("background") as
    Scene["background"] | undefined;
  if (typeof revision !== "number" || !background) return;
  const groups = new Map<string | null, { order: number; node: SceneNode }[]>();
  let resizedCheckbox = false;
  for (const [id, { parent, order, ...fields }] of Object.entries(
    store.getTable("layers"),
  )) {
    const properties = Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [
        key,
        typeof value === "string" ? value.slice(1) : value,
      ]),
    );
    const stored = { ...properties, id: id.slice(1) } as SceneNode;
    const node =
      stored.type === "component" && stored.component === "checkbox"
        ? fitCheckboxHeight(stored)
        : stored;
    resizedCheckbox ||= node !== stored;
    const parentId = typeof parent === "string" ? parent.slice(1) : null;
    const siblings = groups.get(parentId) ?? [];
    siblings.push({ order: Number(order), node });
    groups.set(parentId, siblings);
  }
  function children(parent: string | null): SceneNode[] {
    return (groups.get(parent) ?? [])
      .sort((a, b) => a.order - b.order)
      .map(({ node }) =>
        node.type === "frame" ? { ...node, children: children(node.id) } : node,
      );
  }
  const backgroundAlternate = store.getValue(
    "backgroundAlternate",
  ) as Scene["backgroundAlternate"];
  const scene: Scene = {
    background,
    ...(backgroundAlternate && { backgroundAlternate }),
    children: children(null),
  };
  for (const key of details) {
    const value = store.getValue(key);
    if (typeof value === "string") scene[key] = value.slice(1);
  }
  return { revision, scene: resizedCheckbox ? reflowScene(scene) : scene };
}
