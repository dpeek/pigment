import type { Rect } from '../core/geometry.ts';
import { box, column, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import type { LayoutNode, LayoutResult } from '../core/layout.ts';
import { layoutNumericField } from '../ui/numeric-field-layout.ts';
import { layoutAccordionWidth } from '../ui/accordion-layout.ts';
import type { NumericFieldLayout } from '../ui/numeric-field-layout.ts';
import { TEXT_SIZING_MODES } from '../scene.ts';
import type { SceneNode } from '../scene.ts';
import { GEOMETRY_PROPERTIES, RECT_PROPERTIES, TEXT_PROPERTIES } from './properties.ts';
import type { NodeProperty } from './properties.ts';
import type { AppearanceTarget, ShadowDimension } from './appearance.ts';
import { layoutEditorPanelBody, layoutEditorPanelHeader, layoutEditorPanels, measureEditorPanelHeight } from './panel-layout.ts';
import { layoutScrollContainer } from '../ui/scroll-container.ts';
import { resolveSelectSize } from '../ui/select-layout.ts';
import { inspectorLabelStyle } from '../ui/typography.ts';

const FIELD_HEIGHT = 32;
const GAP = 8;
const propertyBox = (property: NodeProperty) => box(`property-${property}`, { width: 'fill', height: FIELD_HEIGHT });
function geometry(type: SceneNode['type']): LayoutNode {
  return column([
    ...(type === 'icon' ? [box('icon-selector', { width: 'fill', height: resolveSelectSize(inspectorLabelStyle).height })] : []),
    row([propertyBox('x'), propertyBox('y')], { width: 'fill', gap: GAP }),
    row([propertyBox('width'), propertyBox('height')], { width: 'fill', gap: GAP }),
    ...(type === 'text' ? [row(TEXT_SIZING_MODES.map((mode) =>
      box(`sizing-${mode}`, { width: 'fill', height: FIELD_HEIGHT })), { width: 'fill', gap: 4 })] : []),
    propertyBox('rotation'),
    ...(type === 'text' ? [
      box('font-selector', { width: 'fill', height: resolveSelectSize(inspectorLabelStyle).height }),
      propertyBox('fontWeight'),
      row([propertyBox('fontSize'), propertyBox('lineHeight')], { width: 'fill', gap: GAP }),
    ] : []),
    ...(type === 'rect' ? [propertyBox('cornerRadius')] : []),
  ], { id: 'geometry', width: 'fill', gap: GAP });
}

export type PropertyFieldLayout = NumericFieldLayout & { property: NodeProperty };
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
    background?: Pick<PaintSectionLayout, 'bounds' | 'title' | 'input'>;
    fill?: PaintSectionLayout;
    stroke?: PaintSectionLayout & { strokeWidth: NumericFieldLayout };
    shadow?: PaintSectionLayout & Record<ShadowDimension, NumericFieldLayout>;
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
  ], { id: target, width: 'fill' });
}

type PropertiesType = SceneNode['type'] | 'canvas';

function propertiesContent(type: PropertiesType): LayoutNode {
  if (type === 'canvas') return column([
    row([box('background-title', { width: 'fill', height: 20 })], { width: 'fill', padding: 4 }),
    fieldBox('background-paint'),
  ], { id: 'appearance', width: 'fill' });
  const sections = type === 'frame' ? [] : [paintSection('fill')];
  if (type === 'rect') sections.push(
    paintSection('stroke', [fieldBox('stroke-width')]),
    paintSection('shadow', [
      row([fieldBox('shadow-offset-x'), fieldBox('shadow-offset-y')], { width: 'fill', gap: GAP }),
      fieldBox('shadow-blur'),
    ]),
  );
  return column([
    geometry(type),
    column(sections, { id: 'appearance', width: 'fill', gap: GAP }),
  ], { width: 'fill', gap: sections.length > 0 ? GAP : 0 });
}

function propertyFields(result: LayoutResult, type: SceneNode['type']): PropertyFieldLayout[] {
  const properties = type === 'rect' ? RECT_PROPERTIES : type === 'text' ? TEXT_PROPERTIES : GEOMETRY_PROPERTIES;
  return properties.map((property) => ({
    property, ...layoutNumericField(findLayout(result, `property-${property}`).bounds, 'start',
      property === 'fontWeight' ? 56 : undefined),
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
  viewportWidth: number, viewportHeight: number, offset = 0, layerCount = 3, type: PropertiesType = 'rect',
  expanded = true, layersExpansion: number | boolean = 1, expansion = Number(expanded),
) {
  const tree = expanded || expansion > 0 ? propertiesContent(type) : undefined;
  const contentHeight = tree ? measureLayout(tree).height : 0;
  const desiredHeight = measureEditorPanelHeight(contentHeight, !!tree);
  const openPanel = layoutEditorPanels(viewportWidth, viewportHeight, layerCount, desiredHeight, layersExpansion).detail;
  const closedHeight = Math.min(openPanel.height, measureEditorPanelHeight(0, false));
  const panel = layoutAccordionWidth({ ...openPanel, height: closedHeight + (openPanel.height - closedHeight) * expansion },
    viewportWidth, expansion, closedHeight);
  const header = layoutEditorPanelHeader(panel);
  // Preserve control widths, scroll position and scrollbar geometry as the body is revealed.
  const viewport = layoutEditorPanelBody(openPanel);
  const scroll = layoutScrollContainer(viewport, contentHeight, offset);
  const width = Math.max(0, viewport.width - (scroll.track ? 12 : 0));
  const clip = { ...viewport, width };
  const appearance: PaintControlsLayout = { bounds: clip, sections: {} };
  if (!tree) return { panel, header, fields: [], sizing: [], iconSelector: undefined, fontSelector: undefined, appearance, clip, scroll };
  const content = layout(tree, { x: viewport.x, y: viewport.y - scroll.offset, width, height: contentHeight });
  const field = (id: string) => layoutNumericField(findLayout(content, id).bounds);
  appearance.bounds = findLayout(content, 'appearance').bounds;
  if (type === 'canvas') {
    appearance.sections.background = {
      bounds: appearance.bounds,
      title: findLayout(content, 'background-title').bounds,
      input: findLayout(content, 'background-paint').bounds,
    };
  } else if (type !== 'frame') appearance.sections.fill = paintBounds(content, 'fill');
  if (type === 'rect') {
    appearance.sections.stroke = { ...paintBounds(content, 'stroke'), strokeWidth: field('stroke-width') };
    appearance.sections.shadow = { ...paintBounds(content, 'shadow'), offsetX: field('shadow-offset-x'), offsetY: field('shadow-offset-y'), blur: field('shadow-blur') };
  }
  const sizing = type === 'text' ? TEXT_SIZING_MODES.map((mode) => ({ mode, bounds: findLayout(content, `sizing-${mode}`).bounds })) : [];
  const iconSelector = type === 'icon' ? findLayout(content, 'icon-selector').bounds : undefined;
  const fontSelector = type === 'text' ? findLayout(content, 'font-selector').bounds : undefined;
  const fields = type === 'canvas' ? [] : propertyFields(content, type);
  return { panel, header, fields, sizing, iconSelector, fontSelector, appearance, clip, scroll };
}

/** The same geometry layout can be placed independently of its containing panel. */
export function layoutProperties(bounds: Rect): PropertyFieldLayout[] {
  return propertyFields(layout(geometry('rect'), bounds), 'rect');
}
