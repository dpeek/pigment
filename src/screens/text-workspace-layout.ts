import { box, column, findLayout, layout } from "../core/layout.ts";
import { TEXT_STYLE_PROPERTIES } from "../editor/properties.ts";
import {
  layoutPropertyField,
  PROPERTY_FIELD_GAP,
  PROPERTY_FIELD_HEIGHT,
  textPropertyRows,
} from "../editor/properties-layout.ts";
import { layoutEditorTopChrome } from "../editor/top-chrome-layout.ts";
import { inspectorLabelStyle } from "../ui/typography.ts";
import { resolveSelectSize } from "../ui/select-layout.ts";

const gap = 8;
const statusHeight = 36;

export function layoutTextWorkspace(width: number, height: number) {
  const { toolbarFrame, zoomBounds, navigation } = layoutEditorTopChrome(
    width,
    height,
  );
  const { x, y, width: frameWidth, height: frameHeight } = toolbarFrame;
  const right = x + frameWidth,
    bottom = y + frameHeight;
  const top =
    Math.max(
      navigation.y + navigation.height,
      zoomBounds.y + zoomBounds.height,
    ) + gap;
  const naturalFamilyHeight = resolveSelectSize(inspectorLabelStyle).height;
  const titleHeight = 30,
    rows = 4;
  const fixedHeight = titleHeight + (rows - 1) * PROPERTY_FIELD_GAP + 12;
  const naturalHeight =
    fixedHeight + naturalFamilyHeight + PROPERTY_FIELD_HEIGHT * (rows - 1);
  const panelHeight = Math.min(naturalHeight, Math.max(0, bottom - top));
  const panelWidth = Math.min(238, frameWidth);
  const compact = frameWidth - panelWidth < 400;
  const panel = {
    x: right - panelWidth,
    y: compact ? bottom - panelHeight : top,
    width: panelWidth,
    height: panelHeight,
  };
  const inset = Math.min(12, panelWidth / 2);
  const shrink = (naturalHeight - panelHeight) / rows;
  const rowHeight = Math.max(0, PROPERTY_FIELD_HEIGHT - shrink);
  const content = layout(
    column(
      [
        ...textPropertyRows(
          rowHeight,
          Math.max(0, naturalFamilyHeight - shrink),
        ),
        box("guides", { width: "fill", height: rowHeight }),
      ],
      { gap: PROPERTY_FIELD_GAP },
    ),
    {
      x: panel.x + inset,
      y: panel.y + titleHeight,
      width: panelWidth - 2 * inset,
      height: Math.max(0, panelHeight - titleHeight - 12),
    },
  );
  const family = findLayout(content, "font-selector").bounds;
  const fields = TEXT_STYLE_PROPERTIES.map((property) =>
    layoutPropertyField(content, property),
  );
  const guides = findLayout(content, "guides").bounds;
  const canvasRight = compact ? right : panel.x - gap;
  const canvasBottom = compact ? panel.y - gap : bottom;
  const status = {
    x,
    y: Math.max(top, canvasBottom - statusHeight),
    width: Math.max(0, canvasRight - x),
    height: Math.max(0, Math.min(statusHeight, canvasBottom - top)),
  };
  const canvas = {
    x,
    y: top,
    width: status.width,
    height: Math.max(0, status.y - top),
  };
  const viewport = { x: 0, y: 0, width, height };
  const menuViewport = {
    ...viewport,
    y: top,
    height: Math.max(0, height - top),
  };
  return {
    viewport,
    canvas,
    status,
    panel,
    family,
    fields,
    guides,
    zoomBounds,
    menuViewport,
  };
}
