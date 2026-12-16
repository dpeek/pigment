import { invalidateAppearance } from "../app-invalidation.ts";
import { undoGraphic } from "./undo";
import { selectGraphic } from "./select";
import { frameGraphic, unframeGraphic } from "./frame";
import { rectangleGraphic } from "./rectangle";
import { textGraphic } from "./text";
import { lineHeightGraphic } from "./line-height";
import { arrowsFromAxisVerticalGraphic } from "./arrows-from-axis-vertical";
import {
  squarePaddingHorizontalGraphic,
  squarePaddingVerticalGraphic,
} from "./square-padding";
import { gapHorizontalGraphic, gapVerticalGraphic } from "./gap";
import {
  flowFreeGraphic,
  flowHorizontalGraphic,
  flowVerticalGraphic,
  stretchHorizontalGraphic,
  stretchVerticalGraphic,
} from "./stack-layout";
import { duplicateGraphic } from "./duplicate";
import { deleteGraphic } from "./delete";
import { redoGraphic } from "./redo";
import { resetGraphic } from "./reset";
import { rotationGraphic } from "./angle";
import { cornerRadiusGraphic } from "./radius";
import { strokeWidthGraphic } from "./stroke-width";
import {
  solidGraphic,
  glassGraphic,
  imageGraphic,
  linearGradientGraphic,
  radialGradientGraphic,
  angularGradientGraphic,
  diamondGradientGraphic,
} from "./paint-modes";
import { blurGraphic } from "./blur";
import { checkGraphic } from "./check";
import { clockGraphic } from "./clock";
import { squareCheckGraphic } from "./square-check";
import { squareLetterIGraphic } from "./square-letter-i";
import { chevronDownGraphic } from "./chevron-down";
import { minusGraphic } from "./minus";
import { plusGraphic } from "./plus";
import { backGraphic } from "./back";
import { alignLeftGraphic } from "./arrange-align-left";
import { alignCenterXGraphic } from "./arrange-align-center-x";
import { alignRightGraphic } from "./arrange-align-right";
import { alignTopGraphic } from "./arrange-align-top";
import { alignCenterYGraphic } from "./arrange-align-center-y";
import { alignBottomGraphic } from "./arrange-align-bottom";
import { distributeXGraphic } from "./arrange-distribute-x";
import { distributeYGraphic } from "./arrange-distribute-y";
import {
  bringForwardGraphic,
  sendBackwardGraphic,
  bringToFrontGraphic,
  sendToBackGraphic,
} from "./layer-ordering";
import { editorGraphic } from "./editor";
import { iconsGraphic } from "./icons";
import { snapGraphic } from "./snap";
import {
  handlesFreeGraphic,
  handlesAlignedGraphic,
  handlesMirroredGraphic,
} from "./handle-modes";
import { penGraphic } from "./pen";
import { colorsGraphic } from "./colors";
import { componentsGraphic } from "./components";
import { caseSensitiveGraphic } from "./case-sensitive";
import { squareMousePointerGraphic } from "./square-mouse-pointer";
import { chevronsUpDownGraphic } from "./chevrons-up-down";
import { listCollapseGraphic } from "./list-collapse";
import { hashGraphic } from "./hash";
import { playGraphic } from "./play";
import { pauseGraphic } from "./pause";
import { shareGraphic } from "./share";
import { moreGraphic } from "./more";
import { homeGraphic } from "./home";
import { searchGraphic } from "./search";
import { skipBackGraphic } from "./skip-back";
import { skipForwardGraphic } from "./skip-forward";
import { volume2Graphic } from "./volume-2";
import { gripVerticalGraphic } from "./grip-vertical";
import { layersGraphic } from "./layers";
import { slidersHorizontalGraphic } from "./sliders-horizontal";
import { eyeGraphic } from "./eye";
import { botGraphic } from "./bot";
import { userRoundPenGraphic } from "./user-round-pen";
import { userSearchGraphic } from "./user-search";
import { bookmarkMinusGraphic } from "./bookmark-minus";
import { shuffleGraphic } from "./shuffle";
import { isValidVectorGraphic } from "../core/path";
import type { VectorGraphic } from "../core/path";
import type { IconSource } from "./types";
export type { IconSource } from "./types";

const path = (graphic: VectorGraphic): IconSource => ({
  kind: "path",
  graphic,
});

/** Lower-kebab-case semantic IDs are shared by the catalog, components, and layouts. */
const sources = {
  select: path(selectGraphic),
  rectangle: path(rectangleGraphic),
  frame: path(frameGraphic),
  unframe: path(unframeGraphic),
  text: path(textGraphic),
  duplicate: path(duplicateGraphic),
  delete: path(deleteGraphic),
  undo: path(undoGraphic),
  redo: path(redoGraphic),
  reset: path(resetGraphic),
  rotation: path(rotationGraphic),
  "corner-radius": path(cornerRadiusGraphic),
  "stroke-width": path(strokeWidthGraphic),
  blur: path(blurGraphic),
  solid: path(solidGraphic),
  "liquid-glass": path(glassGraphic),
  image: path(imageGraphic),
  "linear-gradient": path(linearGradientGraphic),
  "radial-gradient": path(radialGradientGraphic),
  "angular-gradient": path(angularGradientGraphic),
  "diamond-gradient": path(diamondGradientGraphic),
  "line-height": path(lineHeightGraphic),
  "arrows-from-axis-vertical": path(arrowsFromAxisVerticalGraphic),
  "square-padding-horizontal": path(squarePaddingHorizontalGraphic),
  "square-padding-vertical": path(squarePaddingVerticalGraphic),
  "gap-horizontal": path(gapHorizontalGraphic),
  "gap-vertical": path(gapVerticalGraphic),
  "flow-free": path(flowFreeGraphic),
  "flow-horizontal": path(flowHorizontalGraphic),
  "flow-vertical": path(flowVerticalGraphic),
  "stretch-horizontal": path(stretchHorizontalGraphic),
  "stretch-vertical": path(stretchVerticalGraphic),
  check: path(checkGraphic),
  clock: path(clockGraphic),
  minus: path(minusGraphic),
  plus: path(plusGraphic),
  back: path(backGraphic),
  "chevron-down": path(chevronDownGraphic),
  "square-check": path(squareCheckGraphic),
  "square-letter-i": path(squareLetterIGraphic),
  "align-left": path(alignLeftGraphic),
  "align-center-x": path(alignCenterXGraphic),
  "align-right": path(alignRightGraphic),
  "align-top": path(alignTopGraphic),
  "align-center-y": path(alignCenterYGraphic),
  "align-bottom": path(alignBottomGraphic),
  "distribute-x": path(distributeXGraphic),
  "distribute-y": path(distributeYGraphic),
  "bring-forward": path(bringForwardGraphic),
  "send-backward": path(sendBackwardGraphic),
  "bring-to-front": path(bringToFrontGraphic),
  "send-to-back": path(sendToBackGraphic),
  editor: path(editorGraphic),
  icons: path(iconsGraphic),
  snap: path(snapGraphic),
  "handles-free": path(handlesFreeGraphic),
  "handles-aligned": path(handlesAlignedGraphic),
  "handles-mirrored": path(handlesMirroredGraphic),
  pen: path(penGraphic),
  colors: path(colorsGraphic),
  components: path(componentsGraphic),
  "case-sensitive": path(caseSensitiveGraphic),
  "square-mouse-pointer": path(squareMousePointerGraphic),
  "chevrons-up-down": path(chevronsUpDownGraphic),
  "list-collapse": path(listCollapseGraphic),
  hash: path(hashGraphic),
  play: path(playGraphic),
  pause: path(pauseGraphic),
  "skip-back": path(skipBackGraphic),
  "skip-forward": path(skipForwardGraphic),
  share: path(shareGraphic),
  more: path(moreGraphic),
  home: path(homeGraphic),
  search: path(searchGraphic),
  "volume-2": path(volume2Graphic),
  "grip-vertical": path(gripVerticalGraphic),
  layers: path(layersGraphic),
  "sliders-horizontal": path(slidersHorizontalGraphic),
  eye: path(eyeGraphic),
  bot: path(botGraphic),
  "user-round-pen": path(userRoundPenGraphic),
  "user-search": path(userSearchGraphic),
  shuffle: path(shuffleGraphic),
  "bookmark-minus": path(bookmarkMinusGraphic),
};

export const iconCatalog: Readonly<typeof sources> = sources;
export type IconId = keyof typeof sources;
export const iconIds = Object.keys(iconCatalog) as readonly IconId[];
const originals = Object.fromEntries(
  iconIds.map((id) => [id, sources[id].graphic]),
) as Record<IconId, VectorGraphic>;

export function isIconId(value: string): value is IconId {
  return Object.hasOwn(sources, value);
}

/** Replace shared geometry; every component resolves the latest source by semantic ID. */
export function updateIconGraphic(id: IconId, graphic: VectorGraphic): void {
  if (!isIconId(id) || !isValidVectorGraphic(graphic))
    throw new RangeError("Invalid icon geometry.");
  sources[id] = path(graphic);
  invalidateAppearance();
}

/** Built-in geometry remains available for an undoable reset of session edits. */
export function originalIconGraphic(id: IconId): VectorGraphic {
  return originals[id];
}
