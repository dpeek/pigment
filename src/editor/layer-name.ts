import type { SceneNode } from "../scene.ts";

/** Empty names restore the generated label; stored names always occupy one line. */
export function normalizeLayerName(name: string): string | undefined {
  return name.replace(/[\r\n\u2028\u2029]+/g, " ").trim() || undefined;
}

/** Display names are independent of IDs and retain the existing generated defaults. */
export function layerName(node: SceneNode): string {
  const custom =
    node.name === undefined ? undefined : normalizeLayerName(node.name);
  if (custom !== undefined) return custom;
  if (node.type === "component")
    return node.component === "field"
      ? node.props.control.props.label
      : node.props.label;
  if (node.type === "icon") return node.iconId;
  if (node.type === "text") {
    const firstLine = node.text.slice(0, 80).trim().split(/\r?\n/, 1)[0];
    if (firstLine) return firstLine;
  }
  const labelId = node.id.replace(
    /^((?:rectangle|text|icon|frame)-\d+)-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i,
    "$1",
  );
  return labelId
    .replaceAll("-", " ")
    .replace(/^./, (letter) => letter.toUpperCase());
}
