import type { Point, Rect } from "../core/geometry";
import type { Motion } from "../core/motion";
import { fontFamilies, resolveFontFamily, type FontFamilyId } from "../font";
import {
  FRAME_LAYOUT_MODES,
  STACK_ALIGNMENTS,
  STACK_MAIN_SIZES,
  TEXT_SIZING_MODES,
  isBoxNode,
} from "../scene";
import type {
  FrameLayout,
  FrameLayoutMode,
  Scene,
  SceneNode,
  StackMainSize,
  TextSizing,
} from "../scene";
import type { StackChildGeometry } from "../frame-layout";
import type { IconId } from "../icons";
import { clipUiLayers, uiLayers } from "../ui";
import type { UiLayer, UiOverlay } from "../ui";
import { createNumericField } from "../ui/numeric-field";
import { createSelect } from "../ui/select";
import { containsFieldPoint, fieldFitsClip } from "../ui/numeric-field-layout";
import { renderButton } from "../ui/button";
import { createIconToggleGroup } from "../ui/icon-toggle-group.ts";
import { createCheckboxInput, renderCheckbox } from "../ui/checkbox.ts";
import { createInteractionFills } from "../ui/interaction-fill.ts";
import { createAccordion } from "../ui/accordion";
import { ACCORDION_CONTENT_RADIUS } from "../ui/accordion-layout";
import { fontForRole, inspectorLabelStyle } from "../ui/typography";
import { themeColor } from "../theme";
import {
  clampScrollOffset,
  scrollbarGrab,
  scrollOffsetFromThumb,
  scrollToReveal,
} from "../ui/scroll-container";
import { renderScrollbar } from "../ui/scroll-view";
import { createBoardDetails } from "./board-details.ts";
import { createPaintControls } from "./paint-controls";
import { createIconSelector } from "./icon-selector";
import {
  FRAME_LAYOUT_PROPERTIES,
  getNodeProperty,
  isFrameLayoutProperty,
  isNodePropertyLocked,
  parsePropertyValue,
  propertyMaximum,
  propertyMinimum,
  RECT_PROPERTIES,
} from "./properties";
import type {
  NodeProperty,
  PropertyValue,
  TextStyleProperty,
} from "./properties";
import { layoutPropertiesPanel } from "./properties-layout";
import { editorPanelHit, layoutEditorPanelBody } from "./panel-layout";
import {
  createTextPropertyFields,
  fontFamilyField,
} from "./text-property-fields";
import type { EditorActions } from "./view";
import type { ToolbarLayout } from "./toolbar-layout";

type GeometryProperty = Exclude<NodeProperty, TextStyleProperty>;
const LABELS: Record<GeometryProperty, string> = {
  x: "X position",
  y: "Y position",
  width: "Width",
  height: "Height",
  rotation: "Rotation in degrees",
  cornerRadius: "Corner radius",
  gap: "Gap",
  paddingX: "Horizontal padding",
  paddingY: "Vertical padding",
};
const FIELD_LABELS: Record<GeometryProperty, string> = {
  x: "X",
  y: "Y",
  width: "W",
  height: "H",
  rotation: "",
  cornerRadius: "",
  gap: "",
  paddingX: "",
  paddingY: "",
};
const FIELD_ICONS: Partial<Record<GeometryProperty, IconId>> = {
  rotation: "rotation",
  cornerRadius: "corner-radius",
  paddingX: "square-padding-horizontal",
  paddingY: "square-padding-vertical",
};
const CLIP_CONTENT_LABEL = "Clip content";
type StackAlignment = NonNullable<FrameLayout["align"]>;
type StackSizeChoice = `stack-${StackMainSize}`;
type FieldChoice = TextSizing | StackSizeChoice | "clipContent" | "fillStack";
type InspectorChoice = FieldChoice | FrameLayoutMode | StackAlignment;
const SIZING_LABELS: Record<TextSizing, string> = {
  "auto-width": "Auto width",
  "auto-height": "Auto height",
  fixed: "Fixed size",
};
const FILL_STACK_LABEL = "Fill remaining space";
const CHOICE_LABELS: Record<FieldChoice, string> = {
  ...SIZING_LABELS,
  "stack-fixed": "Fixed",
  "stack-hug": "Hug contents",
  clipContent: CLIP_CONTENT_LABEL,
  fillStack: FILL_STACK_LABEL,
};
const FLOW_OPTIONS: Record<FrameLayoutMode, { label: string; icon: IconId }> = {
  free: { label: "Free layout", icon: "flow-free" },
  row: { label: "Horizontal flow", icon: "flow-horizontal" },
  column: { label: "Vertical flow", icon: "flow-vertical" },
};
const ALIGN_OPTIONS: Record<
  StackAlignment,
  { label: string; column: IconId; row: IconId }
> = {
  start: { label: "Align start", column: "align-left", row: "align-top" },
  center: {
    label: "Align center",
    column: "align-center-x",
    row: "align-center-y",
  },
  end: { label: "Align end", column: "align-right", row: "align-bottom" },
  stretch: {
    label: "Stretch",
    column: "stretch-horizontal",
    row: "stretch-vertical",
  },
};

export function createPropertiesInspector(
  surface: HTMLElement,
  actions: Pick<
    EditorActions,
    | "boardDetails"
    | "beginPropertyEdit"
    | "previewPropertyEdit"
    | "endPropertyEdit"
    | "beginAppearanceEdit"
    | "previewAppearanceEdit"
    | "importFillImage"
    | "imageFileTypes"
    | "beginBackgroundEdit"
    | "previewBackgroundEdit"
    | "setTextSizing"
    | "setFrameClipContent"
    | "setIcon"
    | "setFontFamily"
    | "setFrameLayoutMode"
    | "setFrameLayoutAlignment"
    | "setStackMainSize"
    | "setStackFill"
  >,
  motion?: Motion,
  toolbarLayout?: () => ToolbarLayout,
) {
  let target: Scene | SceneNode | undefined;
  let node: SceneNode | undefined;
  let parentStack: StackChildGeometry | undefined;
  let disabled = true;
  let editId: number | undefined;
  let offset = 0;
  let panelPress:
    { pointerId: number; grab?: number; choice?: InspectorChoice } | undefined;
  let fieldChoices: { choice: FieldChoice; bounds: Rect }[] = [];
  let selectorVisible = false;
  let hoveredChoice: InspectorChoice | undefined;
  const fills = createInteractionFills(motion);
  const events = new AbortController();
  const semanticPanel =
    document.querySelector<HTMLElement>("#editor-properties")!;
  const accordion = createAccordion(semanticPanel, {
    id: "editor-properties-trigger",
    label: "Properties",
    icon: "sliders-horizontal",
    labelStyle: inspectorLabelStyle,
    initiallyExpanded: true,
    motion,
    viewportWidth: () => surface.clientWidth,
    surfaceId: "ui-properties-panel",
    shadow: "panel",
    ownsPopoverEvent(event) {
      if (event.type === "keydown")
        return paints.popupOpen || selector.isOpen || editId !== undefined;
      if (!("clientX" in event)) return false;
      const point = pointFromEvent(event as MouseEvent);
      return paints.hitPopup(point) || selector.hitPopup(point);
    },
    onChange(expanded) {
      if (!expanded) {
        hoveredChoice = undefined;
        releasePress();
        for (const field of fields.values()) field.finish(true);
        paints.finish();
        selector.close();
      }
      refresh();
    },
  });
  const iconSelector = createIconSelector(
    surface,
    actions.setIcon,
    () => paints.closePicker(true),
    accordion.content,
    motion,
  );
  const fontGroup = document.createElement("div");
  const fontSelector = createSelect<FontFamilyId>(surface, {
    ...fontFamilyField,
    id: "editor-property-fontFamily",
    semanticParent: fontGroup,
    motion,
    onChange: actions.setFontFamily,
    labelForUnlistedValue: (family) => fontFamilies[family].label,
    onOpen: () => paints.closePicker(true),
  });
  let selector: typeof iconSelector | typeof fontSelector = iconSelector;
  for (const control of [iconSelector, fontSelector])
    control.trigger.addEventListener(
      "focus",
      () => {
        const row = control.fieldBounds;
        if (row) reveal(row);
      },
      { signal: events.signal },
    );
  const sizingGroup = document.createElement("div");
  sizingGroup.className = "visually-hidden";
  sizingGroup.setAttribute("role", "radiogroup");
  sizingGroup.setAttribute("aria-label", "Text box sizing");
  const sizingInputs = new Map(
    TEXT_SIZING_MODES.map((mode) => {
      const input = document.createElement("input");
      input.id = `editor-text-sizing-${mode}`;
      input.type = "radio";
      input.name = "editor-text-sizing";
      input.setAttribute("aria-label", SIZING_LABELS[mode]);
      input.addEventListener(
        "focus",
        () => {
          const row = getLayout().sizing.find((region) => region.mode === mode);
          if (row) reveal(row.bounds);
        },
        { signal: events.signal },
      );
      input.addEventListener(
        "change",
        () => {
          if (input.checked && !input.disabled) actions.setTextSizing(mode);
        },
        { signal: events.signal },
      );
      sizingGroup.append(input);
      return [mode, input] as const;
    }),
  );
  const selectedFamily = () =>
    resolveFontFamily(node?.type === "text" ? node.fontFamily : undefined);
  const stackNumbers = document.createElement("div");
  function geometryField(property: GeometryProperty) {
    // Keep keyboard traversal in the same order as the geometry rows.
    if (property === "rotation") accordion.content.append(sizingGroup);
    return [
      property,
      createNumericField<PropertyValue>(surface, {
        id: `editor-property-${property}`,
        motion,
        cornerRadius: ACCORDION_CONTENT_RADIUS,
        semanticParent: isFrameLayoutProperty(property)
          ? stackNumbers
          : accordion.content,
        revealOnFocus: reveal,
        label: FIELD_LABELS[property],
        get icon() {
          if (property !== "gap") return FIELD_ICONS[property];
          return node?.type === "frame" && node.layout?.direction === "column"
            ? "gap-vertical"
            : "gap-horizontal";
        },
        accessibleLabel: LABELS[property],
        suffix: property === "rotation" ? "°" : undefined,
        minimum: propertyMinimum(property),
        maximum: propertyMaximum(property),
        parse: (text) => parsePropertyValue(text, property),
        begin: () => actions.beginPropertyEdit(property),
        preview: actions.previewPropertyEdit,
        end: actions.endPropertyEdit,
      }),
    ] as const;
  }
  const geometryFields = RECT_PROPERTIES.map(geometryField);
  accordion.content.append(fontGroup);
  const textFields = createTextPropertyFields(surface, {
    idPrefix: "editor-property",
    parent: accordion.content,
    motion,
    revealOnFocus: reveal,
    family: selectedFamily,
    begin: actions.beginPropertyEdit,
    preview: actions.previewPropertyEdit,
    end: actions.endPropertyEdit,
  });
  const fields = new Map<NodeProperty, ReturnType<typeof createNumericField>>([
    ...geometryFields,
    ...textFields,
    ...FRAME_LAYOUT_PROPERTIES.map(geometryField),
  ]);
  const clipLabel = document.createElement("label");
  clipLabel.className = "visually-hidden";
  clipLabel.textContent = CLIP_CONTENT_LABEL;
  const clipInput = createCheckboxInput(
    "editor-frame-clip-content",
    clipLabel,
    actions.setFrameClipContent,
    events.signal,
  );
  clipInput.addEventListener(
    "focus",
    () => {
      const row = getLayout().clipContent;
      if (row) reveal(row);
    },
    { signal: events.signal },
  );
  accordion.content.append(clipLabel);
  const flow = createIconToggleGroup(accordion.content, {
    id: "editor-layout-flow",
    label: "Flow",
    cornerRadius: ACCORDION_CONTENT_RADIUS,
    motion,
    onFocus: reveal,
    onChange: actions.setFrameLayoutMode,
    options: FRAME_LAYOUT_MODES.map((value) => ({
      value,
      id: `editor-layout-${value}`,
      ...FLOW_OPTIONS[value],
    })),
  });
  const align = createIconToggleGroup(accordion.content, {
    id: "editor-layout-align",
    label: "Align",
    cornerRadius: ACCORDION_CONTENT_RADIUS,
    motion,
    onFocus: reveal,
    onChange: actions.setFrameLayoutAlignment,
    options: STACK_ALIGNMENTS.map((value) => {
      const option = ALIGN_OPTIONS[value];
      return {
        value,
        id: `editor-layout-${value}`,
        label: option.label,
        icon: () =>
          node?.type === "frame" && node.layout?.direction === "column"
            ? option.column
            : option.row,
      };
    }),
  });
  const stackSizeGroup = document.createElement("div");
  stackSizeGroup.className = "visually-hidden";
  stackSizeGroup.setAttribute("role", "radiogroup");
  const stackSizeInputs = new Map(
    STACK_MAIN_SIZES.map((mode) => {
      const input = document.createElement("input");
      input.type = "radio";
      input.id = `editor-layout-size-${mode}`;
      input.name = "editor-layout-size";
      input.setAttribute("aria-label", CHOICE_LABELS[`stack-${mode}`]);
      input.addEventListener(
        "focus",
        () => {
          const option = getLayout().stackSizing.find(
            (region) => region.mode === mode,
          );
          if (option) reveal(option.bounds);
        },
        { signal: events.signal },
      );
      input.addEventListener(
        "change",
        () => {
          if (input.checked && !input.disabled) actions.setStackMainSize(mode);
        },
        { signal: events.signal },
      );
      stackSizeGroup.append(input);
      return [mode, input] as const;
    }),
  );
  accordion.content.append(stackSizeGroup);
  accordion.content.append(stackNumbers);
  const fillLabel = document.createElement("label");
  fillLabel.className = "visually-hidden";
  fillLabel.textContent = FILL_STACK_LABEL;
  const fillInput = createCheckboxInput(
    "editor-layout-fill",
    fillLabel,
    actions.setStackFill,
    events.signal,
  );
  fillInput.addEventListener(
    "focus",
    () => {
      const row = getLayout().stackFill;
      if (row) reveal(row);
    },
    { signal: events.signal },
  );
  accordion.content.append(fillLabel);
  const choiceInputs = new Map<InspectorChoice, HTMLInputElement>([
    ...sizingInputs,
    ...flow.inputs,
    ...align.inputs,
    ["clipContent", clipInput],
    ["fillStack", fillInput],
    ...Array.from(
      stackSizeInputs,
      ([mode, input]) => [`stack-${mode}` as const, input] as const,
    ),
  ]);

  function activateChoice(choice: InspectorChoice): void {
    switch (choice) {
      case "clipContent":
        actions.setFrameClipContent(!clipInput.checked);
        break;
      case "fillStack":
        actions.setStackFill(!fillInput.checked);
        break;
      case "stack-fixed":
        actions.setStackMainSize("fixed");
        break;
      case "stack-hug":
        actions.setStackMainSize("hug");
        break;
      case "free":
      case "row":
      case "column":
        actions.setFrameLayoutMode(choice);
        break;
      case "start":
      case "center":
      case "end":
      case "stretch":
        actions.setFrameLayoutAlignment(choice);
        break;
      default:
        actions.setTextSizing(choice);
    }
  }

  const paints = createPaintControls(
    surface,
    actions,
    accordion.content,
    motion,
    reveal,
    () => {
      const toolbar = toolbarLayout?.();
      return toolbar?.panelOrientations?.[1] === "vertical"
        ? { top: toolbar.panelViewport.y, bottomPanels: toolbar.panels }
        : undefined;
    },
  );

  const details =
    actions.boardDetails &&
    createBoardDetails(
      accordion.content,
      actions.boardDetails,
      reveal,
      handleWheel,
      events.signal,
    );

  let currentLayout: ReturnType<typeof layoutPropertiesPanel>;
  function getLayout() {
    return layoutPropertiesPanel(
      surface.clientWidth,
      surface.clientHeight,
      offset,
      node?.type ?? "canvas",
      !!target && accordion.expanded,
      target ? accordion.expansion : 0,
      toolbarLayout?.(),
      {
        enabled: node?.type === "frame" && !!node.layout,
        childFill: isBoxNode(node) && !!parentStack,
        boardDetails: !!details,
      },
    );
  }

  function reveal(row: Rect): void {
    const { scroll } = getLayout();
    const { viewport } = scroll;
    const top = row.y - viewport.y + scroll.offset;
    const margin = Math.max(0, Math.min(4, (viewport.height - row.height) / 2));
    const next = clampScrollOffset(
      scrollToReveal(
        scroll.offset,
        top - margin,
        row.height + 2 * margin,
        viewport.height,
      ),
      scroll.contentHeight,
      viewport.height,
    );
    if (next !== scroll.offset) {
      offset = next;
      refresh();
    }
  }

  function refresh() {
    const current = (currentLayout = getLayout());
    const fieldClip = { ...current.clip, width: current.scroll.viewport.width };
    accordion.update(
      target ? current.header : undefined,
      undefined,
      undefined,
      current.panel,
      current.popover,
    );
    const showContent =
      !!target && (accordion.expanded || accordion.expansion > 0);
    const displayedNode = showContent ? node : undefined;
    if (showContent) offset = current.scroll.offset;
    const icon =
      displayedNode?.type === "icon" ? displayedNode.iconId : undefined;
    const family =
      displayedNode?.type === "text" ? selectedFamily() : undefined;
    selector = family ? fontSelector : iconSelector;
    const row = family ? current.fontSelector : current.iconSelector;
    const selectorBounds =
      row && row.width > 0 && row.height <= current.clip.height
        ? row
        : undefined;
    selectorVisible =
      !!selectorBounds && fieldFitsClip(selectorBounds, current.clip);
    if (!selectorVisible && selector.isOpen) selector.close();
    iconSelector.update(
      icon,
      icon ? selectorBounds : undefined,
      disabled,
      displayedNode?.id,
    );
    fontSelector.update(
      family,
      family ? selectorBounds : undefined,
      disabled,
      displayedNode?.id,
    );
    fieldChoices = current.sizing.map(({ mode, bounds }) => ({
      choice: mode,
      bounds,
    }));
    for (const { mode, bounds } of current.stackSizing)
      fieldChoices.push({ choice: `stack-${mode}`, bounds });
    if (current.stackFill)
      fieldChoices.push({ choice: "fillStack", bounds: current.stackFill });
    if (current.clipContent)
      fieldChoices.push({ choice: "clipContent", bounds: current.clipContent });
    fieldChoices = fieldChoices.filter(({ bounds }) =>
      fieldFitsClip(bounds, current.clip),
    );
    clipLabel.hidden = clipInput.hidden =
      !current.clipContent ||
      current.clipContent.width <= 0 ||
      current.clipContent.height > current.clip.height;
    clipInput.disabled = clipInput.hidden || disabled;
    clipInput.checked =
      displayedNode?.type === "frame" && !!displayedNode.clipContent;
    if (clipInput.hidden) fills.clear("ui-frame-clip-content");
    sizingGroup.hidden = displayedNode?.type !== "text";
    for (const [mode, input] of sizingInputs) {
      input.hidden = !current.sizing.some(
        (region) =>
          region.mode === mode &&
          region.bounds.width > 0 &&
          region.bounds.height <= current.clip.height,
      );
      if (input.hidden) fills.clear(`ui-text-sizing-${mode}`);
      input.disabled = input.hidden || disabled;
      input.checked =
        displayedNode?.type === "text" &&
        (displayedNode.sizing ?? "auto-width") === mode;
    }
    const frame = displayedNode?.type === "frame" ? displayedNode : undefined;
    flow.update(
      current.flow,
      current.clip,
      frame && (frame.layout?.direction ?? "free"),
      disabled,
    );
    align.update(
      current.align,
      current.clip,
      frame?.layout && (frame.layout.align ?? "start"),
      disabled,
    );
    stackSizeGroup.hidden = !frame?.layout;
    stackSizeGroup.setAttribute(
      "aria-label",
      frame?.layout?.direction === "row"
        ? "Stack width sizing"
        : "Stack height sizing",
    );
    for (const [mode, input] of stackSizeInputs) {
      input.hidden = !current.stackSizing.some(
        (region) =>
          region.mode === mode &&
          region.bounds.width > 0 &&
          region.bounds.height <= current.clip.height,
      );
      input.disabled = input.hidden || disabled || stackSizeGroup.hidden;
      input.checked =
        !stackSizeGroup.hidden && (frame?.layout?.mainSize ?? "fixed") === mode;
      if (input.hidden) fills.clear(`ui-stack-${mode}`);
    }
    const fillRow = current.stackFill;
    fillLabel.hidden = fillInput.hidden =
      !fillRow || fillRow.width <= 0 || fillRow.height > current.clip.height;
    fillInput.disabled = fillInput.hidden || disabled || !parentStack?.canFill;
    fillInput.checked = isBoxNode(displayedNode) && !!displayedNode.layoutFill;
    if (fillInput.hidden) fills.clear("ui-stack-fillStack");
    for (const [property, field] of fields) {
      const layout = current.fields.find(
        (candidate) => candidate.property === property,
      );
      const automatic =
        property === "lineHeight" &&
        displayedNode?.type === "text" &&
        displayedNode.lineHeight === undefined;
      field.update(
        displayedNode && layout ? getNodeProperty(displayedNode, property) : 0,
        layout,
        fieldClip,
        disabled ||
          !displayedNode ||
          isNodePropertyLocked(displayedNode, property, parentStack),
        displayedNode?.id,
        automatic ? "Auto" : undefined,
      );
    }
    paints.update(
      showContent ? target : undefined,
      current.appearance,
      current.clip,
      current.popover ?? current.panel,
      disabled,
      editId,
    );
    details?.update(
      target && !("type" in target) ? target : undefined,
      showContent ? current.details : undefined,
      current.clip,
      disabled || paints.popupOpen || !accordion.expanded,
    );
    return current;
  }

  function clearFieldHover(
    except?: ReturnType<typeof createNumericField>,
  ): void {
    for (const field of fields.values())
      if (field !== except) field.clearHover();
  }
  function pointFromEvent(event: MouseEvent): Point {
    const rect = surface.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) * surface.clientWidth) / rect.width,
      y: ((event.clientY - rect.top) * surface.clientHeight) / rect.height,
    };
  }

  function releasePress(): void {
    const previous = panelPress;
    panelPress = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId))
      surface.releasePointerCapture(previous.pointerId);
  }
  window.addEventListener("blur", releasePress, { signal: events.signal });
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && panelPress) {
        event.preventDefault();
        releasePress();
      }
    },
    { signal: events.signal },
  );

  function handleWheel(event: WheelEvent): boolean {
    if (selector.handleWheel(event)) return true;
    const point = pointFromEvent(event);
    if (
      !target ||
      (!editorPanelHit(currentLayout, point) && !paints.hitPopup(point))
    )
      return false;
    event.preventDefault();
    if (
      !accordion.expanded ||
      paints.hitPopup(point) ||
      disabled ||
      event.ctrlKey ||
      event.metaKey
    )
      return true;
    paints.closePicker(true);
    selector.close();
    const { scroll } = getLayout();
    const delta =
      event.deltaY *
      (event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 40
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? scroll.viewport.height
          : 1);
    const nextOffset = clampScrollOffset(
      offset + delta,
      scroll.contentHeight,
      scroll.viewport.height,
    );
    if (nextOffset !== offset) {
      // Finish the native draft before clipping can hide its field. Blur commits
      // valid text and restores invalid text through the existing input logic.
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active.matches(".gpu-number-input, .gpu-text-field")
      )
        active.blur();
    }
    offset = nextOffset;
    refresh();
    return true;
  }

  return {
    setGradientTransform: paints.setGradientTransform,
    get gradientOverlay() {
      return paints.gradientOverlay;
    },
    trigger: accordion.trigger,
    get popupBounds() {
      return selector.popupBounds ?? paints.popupBounds;
    },
    update(
      nextTarget: Scene | SceneNode | undefined,
      nextDisabled: boolean,
      nextEditId?: number,
      nextParentStack?: StackChildGeometry,
    ): void {
      const nextNode =
        nextTarget && "type" in nextTarget ? nextTarget : undefined;
      if (node?.id !== nextNode?.id) {
        offset = 0;
        hoveredChoice = undefined;
        releasePress();
      }
      if (!nextTarget || nextDisabled) releasePress();
      target = nextTarget;
      node = nextNode;
      parentStack = nextParentStack;
      disabled = nextDisabled;
      editId = nextEditId;
      semanticPanel.hidden = !target;
      refresh();
    },
    hit(point: Point): boolean {
      return (
        !!target &&
        (editorPanelHit(currentLayout, point) ||
          paints.hitPopup(point) ||
          selector.hitPopup(point))
      );
    },
    hitPopup: (point: Point) =>
      selector.hitPopup(point) || paints.hitPopup(point),
    get popupLayers(): readonly UiLayer[] {
      return selector.isOpen ? selector.popupLayers : paints.popupLayers;
    },
    clearHover(): void {
      hoveredChoice = undefined;
      clearFieldHover();
      paints.clearHover();
      selector.clearHover();
    },
    handlePointer(event: PointerEvent): boolean {
      const point = pointFromEvent(event);
      if (!target) return false;
      if (!accordion.expanded) return editorPanelHit(currentLayout, point);
      if (selector.pointerId !== undefined || selector.hitPopup(point)) {
        hoveredChoice = undefined;
        clearFieldHover();
        paints.clearHover();
        return selector.handlePointer(event);
      }
      hoveredChoice = [...fieldChoices, ...flow.regions, ...align.regions].find(
        ({ choice, bounds }) =>
          !choiceInputs.get(choice)?.disabled &&
          containsFieldPoint(bounds, point),
      )?.choice;
      if (panelPress) {
        if (event.pointerId !== panelPress.pointerId) return true;
        const activate =
          event.type === "pointerup" &&
          !disabled &&
          panelPress.choice === hoveredChoice
            ? hoveredChoice
            : undefined;
        if (
          panelPress.grab !== undefined &&
          ((event.type === "pointermove" && event.buttons & 1) ||
            event.type === "pointerup")
        ) {
          const current = getLayout();
          offset = scrollOffsetFromThumb(
            current.scroll,
            point.y - panelPress.grab,
          );
          refresh();
        }
        if (
          ["pointerup", "pointercancel", "lostpointercapture"].includes(
            event.type,
          ) ||
          (event.type === "pointermove" && !(event.buttons & 1))
        )
          releasePress();
        if (activate) activateChoice(activate);
        return true;
      }
      if (paints.pointerId !== undefined || paints.hitPopup(point)) {
        hoveredChoice = undefined;
        clearFieldHover();
        selector.clearHover();
        return paints.handlePointer(event);
      }
      const owner = [...fields.values()].find(
        (field) => field.pointerId !== undefined,
      );
      if (owner) return owner.handlePointer(event);
      if (
        accordion.expansion < 1 &&
        !containsFieldPoint(
          layoutEditorPanelBody(currentLayout.popover ?? currentLayout.panel),
          point,
        )
      ) {
        hoveredChoice = undefined;
        clearFieldHover();
        paints.clearHover();
        selector.clearHover();
        return editorPanelHit(currentLayout, point);
      }
      if (selectorVisible && selector.handlePointer(event)) {
        clearFieldHover();
        paints.clearHover();
        return true;
      }
      for (const field of fields.values()) {
        if (!field.handlePointer(event)) continue;
        clearFieldHover(field);
        paints.clearHover();
        return true;
      }
      if (paints.handlePointer(event)) {
        if (paints.popupOpen) selector.close();
        return true;
      }
      const inside = editorPanelHit(currentLayout, point);
      if (inside) {
        surface.style.cursor =
          hoveredChoice && !disabled ? "pointer" : "default";
        if (
          event.type === "pointerdown" &&
          event.isPrimary &&
          event.button === 0
        ) {
          event.preventDefault();
          const focusTarget =
            hoveredChoice && !disabled
              ? choiceInputs.get(hoveredChoice)!
              : surface;
          focusTarget.focus({ preventScroll: true });
          const { scroll } = getLayout();
          panelPress = {
            pointerId: event.pointerId,
            choice: disabled ? undefined : hoveredChoice,
          };
          const grab = scrollbarGrab(scroll, point);
          if (grab !== undefined) {
            panelPress.grab = grab;
            offset = scrollOffsetFromThumb(scroll, point.y - grab);
            refresh();
          }
          surface.setPointerCapture(event.pointerId);
        }
      }
      return inside;
    },
    handleWheel,
    get overlay(): UiOverlay {
      if (!target) return { rectangles: [], labels: [], icons: [] };
      const current = currentLayout;
      const panel = accordion.layer;
      if (accordion.expansion === 0) return panel;
      const scrollbar: UiLayer = {
        rectangles: renderScrollbar("ui-properties-scrollbar", current.scroll, {
          r: 1,
          g: 1,
          b: 1,
          a: panelPress?.grab !== undefined ? 0.65 : 0.3,
        }),
        labels: [],
        icons: [],
      };
      const choices: UiLayer[] = fieldChoices.map(({ choice, bounds }) => {
        const input = choiceInputs.get(choice)!;
        const id =
          choice === "clipContent"
            ? "ui-frame-clip-content"
            : choice === "fillStack"
              ? "ui-stack-fillStack"
              : choice.startsWith("stack-")
                ? `ui-${choice}`
                : `ui-text-sizing-${choice}`;
        const label = CHOICE_LABELS[choice];
        const state = {
          hovered: hoveredChoice === choice,
          pressed:
            (panelPress?.choice === choice && hoveredChoice === choice) ||
            input.matches(":active"),
          focused: input.matches(":focus-visible"),
          disabled: input.disabled,
        };
        const control =
          input.type === "checkbox"
            ? renderCheckbox(
                { id, bounds, label, motion: fills },
                { ...state, checked: input.checked },
              )
            : renderButton(
                {
                  id,
                  text: label,
                  labelStyle: inspectorLabelStyle,
                  bounds,
                  cornerRadius: ACCORDION_CONTENT_RADIUS,
                  motion: fills,
                },
                { ...state, selected: input.checked },
              );
        return { ...control, clip: current.clip };
      });
      const flowLayer = flow.layer(hoveredChoice, panelPress?.choice);
      const alignLayer = align.layer(hoveredChoice, panelPress?.choice);
      if (flowLayer) choices.push(flowLayer);
      if (alignLayer) choices.push(alignLayer);
      if (
        current.layoutTitle &&
        fieldFitsClip(current.layoutTitle, current.clip)
      ) {
        const bounds = current.layoutTitle;
        choices.push({
          rectangles: [],
          icons: [],
          clip: current.clip,
          labels: [
            {
              text: "Layout",
              font: fontForRole("title", 12),
              x: bounds.x + 4,
              y: bounds.y + bounds.height / 2,
              color: themeColor("text-muted"),
            },
          ],
        });
      }
      const selectorLayers = selectorVisible
        ? selector.fieldLayers({}, current.clip)
        : [];
      const body = [
        ...selectorLayers,
        ...[...fields.values()].flatMap((field) => uiLayers(field.overlay)),
        ...choices,
        scrollbar,
        ...uiLayers(paints.overlay),
        ...(details?.layers ?? []),
      ];
      if (accordion.expanded && accordion.expansion === 1)
        return { ...panel, layers: body };
      const reveal = layoutEditorPanelBody(
        currentLayout.popover ?? currentLayout.panel,
      );
      return {
        ...panel,
        layers: clipUiLayers(body, reveal, accordion.expanded),
      };
    },
    destroy(): void {
      fills.clear();
      events.abort();
      releasePress();
      iconSelector.destroy();
      fontSelector.destroy();
      details?.destroy();
      paints.destroy();
      flow.destroy();
      align.destroy();
      for (const field of fields.values()) field.destroy();
      accordion.destroy();
    },
  };
}
