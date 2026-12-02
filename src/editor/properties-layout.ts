import type { Rect } from '../core/geometry.ts';
import { box, column, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import type { LayoutNode, LayoutResult } from '../core/layout.ts';
import { layoutNumericField } from '../ui/numeric-field-layout.ts';
import type { NumericFieldLayout } from '../ui/numeric-field-layout.ts';
import { RECT_PROPERTIES } from './properties.ts';
import type { RectProperty } from './properties.ts';
import type { AppearanceTarget, ShadowDimension } from './appearance.ts';
import { layoutEditorPanels, layoutTopPanelBody, measureTopPanelHeight } from './panel-layout.ts';
import { layoutScrollContainer } from '../ui/scroll-container.ts';

const FIELD_HEIGHT = 32;
const GAP = 8;
const propertyBox = (property: RectProperty) => box(`property-${property}`, { width: 'fill', height: FIELD_HEIGHT });
const geometry = column([
  row([propertyBox('x'), propertyBox('y')], { width: 'fill', gap: GAP }),
  row([propertyBox('width'), propertyBox('height')], { width: 'fill', gap: GAP }),
  propertyBox('rotation'),
  propertyBox('cornerRadius'),
], { id: 'geometry', width: 'fill', gap: GAP, padding: { bottom: GAP } });

export type PropertyFieldLayout = NumericFieldLayout & { property: RectProperty };
export type PaintSectionLayout = {
  bounds: Rect;
  title: Rect;
  toggle: Rect;
  input: Rect;
  opacity: NumericFieldLayout;
};
export type PaintControlsLayout = {
  bounds: Rect;
  sections: {
    fill: PaintSectionLayout;
    stroke: PaintSectionLayout & { strokeWidth: NumericFieldLayout };
    shadow: PaintSectionLayout & Record<ShadowDimension, NumericFieldLayout>;
  };
};

const fieldBox = (id: string) => box(id, { width: 'fill', height: FIELD_HEIGHT });

function paintSection(target: AppearanceTarget, extraRows: LayoutNode[] = []): LayoutNode {
  return column([
    row([
      box(`${target}-title`, { width: 'fill', height: 20 }),
      box(`${target}-toggle`, { width: 20, height: 20 }),
    ], { width: 'fill', padding: 4 }),
    column([
      row([
        fieldBox(`${target}-paint`), fieldBox(`${target}-opacity`),
      ], { width: 'fill', gap: GAP }),
      ...extraRows,
    ], { width: 'fill', gap: GAP }),
  ], { id: target, width: 'fill', padding: { bottom: GAP } });
}

function propertiesContent(): LayoutNode {
  return column([
    geometry,
    column([
      paintSection('fill'),
      paintSection('stroke', [fieldBox('stroke-width')]),
      paintSection('shadow', [
        row([fieldBox('shadow-offset-x'), fieldBox('shadow-offset-y')], { width: 'fill', gap: GAP }),
        fieldBox('shadow-blur'),
      ]),
    ], { id: 'appearance', width: 'fill' }),
  ], { width: 'fill' });
}

function propertyFields(result: LayoutResult): PropertyFieldLayout[] {
  return RECT_PROPERTIES.map((property) => ({
    property, ...layoutNumericField(findLayout(result, `property-${property}`).bounds),
  }));
}

function paintBounds(result: LayoutResult, target: AppearanceTarget): PaintSectionLayout {
  const bounds = (id: string) => findLayout(result, id).bounds;
  return {
    bounds: bounds(target), title: bounds(`${target}-title`), toggle: bounds(`${target}-toggle`),
    input: bounds(`${target}-paint`),
    opacity: layoutNumericField(bounds(`${target}-opacity`), 'end'),
  };
}

/** Panel anchoring and scrolling wrap the pure content layout. */
export function layoutPropertiesPanel(
  viewportWidth: number, viewportHeight: number, offset = 0, layerCount = 3,
) {
  const tree = propertiesContent();
  const contentHeight = measureLayout(tree).height;
  const panel = layoutEditorPanels(viewportWidth, viewportHeight, layerCount, measureTopPanelHeight(contentHeight)).detail;
  const viewport = layoutTopPanelBody(panel);
  const scroll = layoutScrollContainer(viewport, contentHeight, offset);
  const width = Math.max(0, viewport.width - (scroll.track ? 12 : 0));
  const clip = { ...viewport, width };
  const content = layout(tree, { x: viewport.x, y: viewport.y - scroll.offset, width, height: contentHeight });
  const field = (id: string) => layoutNumericField(findLayout(content, id).bounds);
  const appearance: PaintControlsLayout = {
    bounds: findLayout(content, 'appearance').bounds,
    sections: {
      fill: paintBounds(content, 'fill'),
      stroke: { ...paintBounds(content, 'stroke'), strokeWidth: field('stroke-width') },
      shadow: { ...paintBounds(content, 'shadow'), offsetX: field('shadow-offset-x'), offsetY: field('shadow-offset-y'), blur: field('shadow-blur') },
    },
  };
  return { panel, fields: propertyFields(content), appearance, clip, scroll };
}

/** The same geometry layout can be placed independently of its containing panel. */
export function layoutProperties(bounds: Rect): PropertyFieldLayout[] {
  return propertyFields(layout(geometry, bounds));
}
