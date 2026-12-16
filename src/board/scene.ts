import { IDENTITY, transformPoint } from "../core/geometry.ts";
import {
  localizeGeometry,
  type NodePlacement,
  type Scene,
  type SceneNode,
} from "../scene.ts";

type PositionedLayer<T> = T extends SceneNode
  ? Omit<T, keyof NodePlacement> & NodePlacement
  : never;
type BoardLayer = PositionedLayer<SceneNode>;
export type BoardNode =
  | Exclude<BoardLayer, { type: "frame" }>
  | (Omit<Extract<BoardLayer, { type: "frame" }>, "children"> & {
      children: BoardNode[];
    });
export type BoardScene = Omit<Scene, "children"> & { children: BoardNode[] };

/** A copy gets its own credit. Gallery snapshots carry only the approved details. */
export function artworkOnly({
  title: _title,
  description: _description,
  ...artwork
}: Scene): Scene {
  return artwork;
}

export function boardPosition(node: SceneNode): NodePlacement {
  const transform = node.transform ?? IDENTITY;
  const { a, b, c, d } = transform;
  const position = transformPoint(transform, node);
  return a === 1 && b === 0 && c === 0 && d === 1
    ? position
    : { ...position, transform: { a, b, c, d } };
}

export function boardLayer<T extends SceneNode>(node: T): PositionedLayer<T> {
  const { transform: _transform, ...fields } = node;
  return { ...fields, ...boardPosition(node) } as PositionedLayer<T>;
}

export function encodeBoardScene(scene: Scene): BoardScene {
  function encode(node: SceneNode): BoardNode {
    return node.type === "frame"
      ? { ...boardLayer(node), children: node.children.map(encode) }
      : boardLayer(node);
  }
  return { ...scene, children: scene.children.map(encode) };
}

export function decodeBoardScene(scene: BoardScene): Scene {
  function decode(node: BoardNode): SceneNode {
    return node.type === "frame"
      ? localizeGeometry({ ...node, children: node.children.map(decode) })
      : localizeGeometry(node);
  }
  return { ...scene, children: scene.children.map(decode) };
}
