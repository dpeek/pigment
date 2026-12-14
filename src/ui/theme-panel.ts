import { intersectRects, type Point, type Rect } from "../core/geometry.ts";
import { colorToHex } from "../core/color.ts";
import type { Motion } from "../core/motion.ts";
import type { Paint } from "../core/paint.ts";
import type { UiOverlay, UiLayer, UiRect, TextLabel } from "../ui.ts";
import { clipUiLayers, uiLayers } from "../ui.ts";
import {
  colorTokenIds,
  defaultThemeColor,
  resetTheme,
  restoreTheme,
  snapshotTheme,
  themeColor,
  updateThemeColor,
} from "../theme.ts";
import type { ColorTokenId, ThemeSnapshot } from "../theme.ts";
import {
  defaultMetric,
  metricDefinitions,
  metricIds,
  resetMetrics,
  restoreMetrics,
  snapshotMetrics,
  uiMetrics,
  updateMetric,
} from "./metrics.ts";
import type { MetricId, MetricsSnapshot } from "./metrics.ts";
import {
  defaultTypographySettings,
  fontForRole,
  inspectorLabelStyle,
  resetTypography,
  restoreTypography,
  snapshotTypography,
  typographyBaseRange,
  typographySettings,
  updateTypography,
} from "./typography.ts";
import type { TypographySettings } from "./typography.ts";
import { createPaintPicker } from "./color-picker.ts";
import { layoutComponentWorkspace } from "../app-layout.ts";
import { createNumericField } from "./numeric-field.ts";
import { containsFieldPoint } from "./numeric-field-layout.ts";
import { createSelect } from "./select.ts";
import { scrollToReveal } from "./scroll-container.ts";
import { createScrollView } from "./scroll-view.ts";
import { resolveSelectSize } from "./select-layout.ts";
import { createInteractionFills } from "./interaction-fill.ts";
import { focusRing } from "./focus-ring.ts";
import { createAccordion } from "./accordion.ts";
import {
  ACCORDION_CONTENT_RADIUS,
  isCompactAccordionViewport,
} from "./accordion-layout.ts";
import {
  layoutTypographySelect,
  layoutThemePanel,
  themeSections,
} from "./theme-panel-layout.ts";
import {
  layoutThemeToolbar,
  type ThemeAction,
} from "./theme-toolbar-layout.ts";
import type { ThemeSection } from "./theme-panel-layout.ts";
import { saveThemeOverrides } from "./theme-overrides.ts";
import { fitLabel } from "./text.ts";

type Snapshot = {
  colors: ThemeSnapshot;
  metrics: MetricsSnapshot;
  typography: TypographySettings;
};
type FieldId = MetricId | "baseSize";
const sectionIds = Object.keys(themeSections) as ThemeSection[];
const sectionIcons = {
  colors: "colors",
  spacing: "distribute-x",
  typography: "case-sensitive",
} as const;
const colorHeights = colorTokenIds.map(() => 36);
const spacingHeights = metricDefinitions.map(() => 32);
const snapshot = (): Snapshot => ({
  colors: snapshotTheme(),
  metrics: snapshotMetrics(),
  typography: snapshotTypography(),
});
const restore = (value: Snapshot) => {
  restoreTheme(value.colors);
  restoreMetrics(value.metrics);
  restoreTypography(value.typography);
};
const equal = (a: Snapshot, b: Snapshot) =>
  JSON.stringify(a) === JSON.stringify(b);
const EMPTY: UiOverlay = { rectangles: [], labels: [], icons: [] };

/** Floating theme accordions and their popups intercept only their own surfaces. */
export function createThemePanel(surface: HTMLElement, motion?: Motion) {
  const colorFills = createInteractionFills(motion);
  const events = new AbortController();
  let opened = false;
  let hover: string | undefined;
  let focused: string | undefined;
  let consumeDismissClick = false;
  let editing:
    | { kind: "color"; id: ColorTokenId; before: Snapshot }
    | { kind: "field"; id: FieldId; before: Snapshot }
    | undefined;
  const undo: Snapshot[] = [],
    redo: Snapshot[] = [];
  const nativeButtons = new Map<string, HTMLButtonElement>();
  const fields = new Map<FieldId, ReturnType<typeof createNumericField>>();
  surface.setAttribute("role", "region");
  surface.setAttribute("aria-label", "Theme");
  surface.tabIndex = -1;
  const popupHit = document.createElement("div");
  const rowControls = document.createElement("div");
  const rowContent = document.createElement("div");
  popupHit.style.cssText = "position:absolute;pointer-events:auto;z-index:2";
  const sectionPopupHit = document.createElement("div");
  sectionPopupHit.style.cssText = "position:absolute;pointer-events:auto";
  sectionPopupHit.setAttribute("aria-hidden", "true");
  sectionPopupHit.hidden = true;
  rowControls.style.pointerEvents = "none";
  rowControls.tabIndex = -1;
  rowContent.style.position = "relative";
  rowControls.append(rowContent);
  const rowScroll = createScrollView(
    rowControls,
    rowContent,
    "theme-scrollbar",
    events.signal,
    { onScroll: refresh },
  );
  popupHit.hidden = true;
  surface.append(rowControls, sectionPopupHit, popupHit);
  const panelHits = new Map(
    sectionIds.map((key) => {
      const hit = document.createElement("div");
      hit.style.cssText = "position:absolute;pointer-events:auto";
      hit.setAttribute("aria-hidden", "true");
      rowContent.append(hit);
      return [key, hit] as const;
    }),
  );

  function owned(target: EventTarget | null): boolean {
    return (
      target instanceof Element &&
      !!target.closest("#theme-panel,[data-theme-panel]")
    );
  }
  function setBounds(element: HTMLElement, bounds: Rect): void {
    element.style.left = `${bounds.x}px`;
    element.style.top = `${bounds.y}px`;
    element.style.width = `${bounds.width}px`;
    element.style.height = `${bounds.height}px`;
  }
  const section = (key: ThemeSection) =>
    createAccordion(rowContent, {
      id: `theme-${key}`,
      label: themeSections[key],
      icon: sectionIcons[key],
      labelStyle: inspectorLabelStyle,
      initiallyExpanded: true,
      motion,
      shadow: "panel",
      viewportWidth: () => surface.clientWidth,
      ownsPopoverEvent(event): boolean {
        const nested = picker.isOpen || scale.isOpen;
        return event.type === "keydown"
          ? nested || editing?.kind === "field"
          : nested &&
              (event.target === popupHit ||
                (event.target instanceof Element &&
                  !!event.target.closest("#theme-color-picker")));
      },
      onChange() {
        finishEditing();
        refresh();
      },
    });
  const sections = {
    colors: section("colors"),
    spacing: section("spacing"),
    typography: section("typography"),
  };
  let compactContent = false;
  const sectionScrolls = new Map(
    sectionIds.map((key) => {
      const content = sections[key].content;
      content.style.pointerEvents = "none";
      const extent = document.createElement("div");
      content.append(extent);
      return [
        key,
        createScrollView(
          content,
          extent,
          `theme-${key}-scrollbar`,
          events.signal,
          { onScroll: refresh },
        ),
      ] as const;
    }),
  );

  function currentLayout() {
    const expansion = {
      colors: sections.colors.expansion,
      spacing: sections.spacing.expansion,
      typography: sections.typography.expansion,
    };
    const selectHeight = resolveSelectSize(inspectorLabelStyle).height;
    return layoutThemePanel(
      surface.clientWidth,
      surface.clientHeight,
      {
        colors:
          sections.colors.expanded || expansion.colors > 0 ? colorHeights : [],
        spacing:
          sections.spacing.expanded || expansion.spacing > 0
            ? spacingHeights
            : [],
        typography:
          sections.typography.expanded || expansion.typography > 0
            ? [32, selectHeight]
            : [],
      },
      rowScroll.offset,
      expansion,
      {
        colors: sectionScrolls.get("colors")!.offset,
        spacing: sectionScrolls.get("spacing")!.offset,
        typography: sectionScrolls.get("typography")!.offset,
      },
    );
  }
  function canPerform(action: ThemeAction): boolean {
    if (!opened) return false;
    if (action === "undo") return undo.length > 0;
    if (action === "redo") return redo.length > 0;
    return (
      colorTokenIds.some(
        (id) =>
          JSON.stringify(themeColor(id)) !==
          JSON.stringify(defaultThemeColor(id)),
      ) ||
      metricIds.some((id) => uiMetrics[id] !== defaultMetric(id)) ||
      (
        Object.keys(defaultTypographySettings) as (keyof TypographySettings)[]
      ).some((id) => typographySettings[id] !== defaultTypographySettings[id])
    );
  }
  function record(before: Snapshot): void {
    if (equal(before, snapshot())) return;
    undo.push(before);
    redo.length = 0;
    saveThemeOverrides();
  }
  function finishColor(commit: boolean, focus = false): void {
    if (editing?.kind !== "color") return;
    const previous = editing;
    editing = undefined;
    picker.close();
    if (commit) record(previous.before);
    else restore(previous.before);
    refresh();
    if (focus && opened)
      nativeButtons.get(`color-${previous.id}`)?.focus({ preventScroll: true });
  }
  const picker = createPaintPicker(surface, {
    idPrefix: "theme-color-picker",
    solidOnly: true,
    motion,
    toolbarBounds() {
      const { clientWidth: width, clientHeight: height } = surface;
      if (isCompactAccordionViewport(width))
        return {
          top: layoutComponentWorkspace(width, height).navigationViewport.y,
          bottomPanels: [layoutThemeToolbar(width, height).panel],
        };
    },
    change(change): Paint {
      if (editing?.kind === "color" && change.kind === "color")
        updateThemeColor(editing.id, { ...change.color });
      return {
        type: "solid",
        color: {
          ...themeColor(editing?.kind === "color" ? editing.id : "surface"),
        },
      };
    },
    close: (commit) => finishColor(commit, true),
  });
  document.getElementById("theme-color-picker")!.dataset.themePanel = "true";

  function finishEditing(): void {
    scale.close();
    finishColor(true);
    for (const field of fields.values()) field.finish(true);
  }
  function perform(action: ThemeAction): void {
    if (!opened) return;
    finishEditing();
    if (action === "reset") {
      const before = snapshot();
      resetTheme();
      resetMetrics();
      resetTypography();
      record(before);
    } else {
      const source = action === "undo" ? undo : redo;
      const destination = action === "undo" ? redo : undo;
      const value = source.pop();
      if (value) {
        destination.push(snapshot());
        restore(value);
        saveThemeOverrides();
      }
    }
    refresh();
  }
  function setActive(next: boolean): void {
    if (!next) {
      finishEditing();
      hover = focused = undefined;
    }
    opened = next;
    surface.hidden = !next;
    surface.inert = !next;
    refresh();
  }
  function openColor(id: ColorTokenId): void {
    if (!opened || !sections.colors.expanded) return;
    finishEditing();
    editing = { kind: "color", id, before: snapshot() };
    const bounds =
      currentLayout().sections.colors.rows[colorTokenIds.indexOf(id)].bounds;
    picker.open({ type: "solid", color: { ...themeColor(id) } }, bounds, id);
    refresh();
  }
  function button(
    id: string,
    label: string,
    action: () => void,
    parent: HTMLElement,
  ): HTMLButtonElement {
    const result = document.createElement("button");
    result.id = `theme-${id}`;
    result.type = "button";
    result.setAttribute("aria-label", label);
    result.style.cssText =
      "position:absolute;border:0;padding:0;margin:0;background:transparent;color:transparent;outline:none;pointer-events:auto;cursor:pointer";
    const text = document.createElement("span");
    text.className = "visually-hidden";
    text.textContent = label;
    result.append(text);
    parent.append(result);
    nativeButtons.set(id, result);
    result.addEventListener("click", action, { signal: events.signal });
    result.addEventListener(
      "pointerenter",
      () => {
        hover = id;
      },
      { signal: events.signal },
    );
    result.addEventListener(
      "pointerleave",
      () => {
        if (hover === id) hover = undefined;
      },
      { signal: events.signal },
    );
    result.addEventListener(
      "focus",
      () => {
        focused = id;
      },
      { signal: events.signal },
    );
    result.addEventListener(
      "blur",
      () => {
        if (focused === id) focused = undefined;
      },
      { signal: events.signal },
    );
    return result;
  }
  function revealRow(section: ThemeSection, index: number): void {
    const current = currentLayout();
    const { rows, bodyScroll } = current.sections[section];
    const row = rows[index]?.bounds;
    if (!row) return;
    if (bodyScroll) {
      const { offset, viewport } = bodyScroll;
      sectionScrolls
        .get(section)!
        .scrollTo(
          scrollToReveal(
            offset,
            row.y - viewport.y + offset,
            row.height,
            viewport.height,
          ),
        );
      refresh();
      return;
    }
    // A spacing draft can grow the accordion headers above its own row.
    const { scroll } = current;
    setBounds(rowControls, scroll.viewport);
    rowScroll.update(scroll, opened ? "scroll" : "hidden");
    rowScroll.scrollTo(
      scrollToReveal(
        scroll.offset,
        row.y - scroll.viewport.y + scroll.offset,
        row.height,
        scroll.viewport.height,
      ),
    );
    refresh();
  }
  for (const id of colorTokenIds) {
    const element = button(
      `color-${id}`,
      `Edit ${id}`,
      () => openColor(id),
      sections.colors.content,
    );
    element.setAttribute("aria-haspopup", "dialog");
    element.addEventListener(
      "focus",
      () => revealRow("colors", colorTokenIds.indexOf(id)),
      { signal: events.signal },
    );
  }
  const fieldDefinitions = [
    ...metricDefinitions,
    {
      id: "baseSize",
      label: "Base font size",
      unit: "px",
      ...typographyBaseRange,
    } as const,
  ];
  for (const { id, label, minimum, maximum, unit } of fieldDefinitions) {
    const elementId =
      id === "baseSize" ? "theme-base-size" : `theme-metric-${id}`;
    const section = id === "baseSize" ? "typography" : "spacing";
    const index = id === "baseSize" ? 0 : metricIds.indexOf(id);
    const field = createNumericField(surface, {
      semanticParent: sections[section].content,
      revealOnFocus: () => revealRow(section, index),
      id: elementId,
      motion,
      label: unit,
      accessibleLabel: label,
      minimum,
      maximum,
      cornerRadius: ACCORDION_CONTENT_RADIUS,
      scrubStep: unit === "em" ? 0.01 : 1,
      format: String,
      hint:
        unit === "em"
          ? "One em equals the font size of the control."
          : id === "baseSize"
            ? `Choose a size from ${minimum} to ${maximum} pixels.`
            : undefined,
      parse: (text) => {
        if (!text.trim()) return null;
        const value = Number(text);
        return Number.isFinite(value) && value >= minimum && value <= maximum
          ? value
          : null;
      },
      begin() {
        if (!opened || !sections[section].expanded) return false;
        finishColor(true);
        editing = { kind: "field", id, before: snapshot() };
        return true;
      },
      preview(value) {
        if (id === "baseSize")
          updateTypography({ baseSize: Math.round(value) });
        else updateMetric(id, value);
        revealRow(section, index);
      },
      end(commit) {
        if (editing?.kind !== "field" || editing.id !== id) return;
        const previous = editing;
        editing = undefined;
        if (commit) record(previous.before);
        else restore(previous.before);
        refresh();
      },
    });
    fields.set(id, field);
    const input = document.getElementById(elementId) as HTMLInputElement;
    input.dataset.themePanel = "true";
  }

  const scale = createSelect<TypographySettings["interval"]>(surface, {
    id: "theme-scale",
    label: "Scale",
    motion,
    labelStyle: inspectorLabelStyle,
    semanticParent: sections.typography.content,
    cornerRadius: ACCORDION_CONTENT_RADIUS,
    options: [
      { value: "standard", label: "Standard" },
      { value: "subtle", label: "Subtle" },
    ],
    onOpen: finishEditing,
    onChange(interval) {
      const before = snapshot();
      updateTypography({ interval });
      record(before);
      refresh();
    },
  });
  scale.trigger.addEventListener("focus", () => revealRow("typography", 1), {
    signal: events.signal,
  });
  function refresh() {
    const current = currentLayout();
    const { colors, spacing, typography } = current.sections;
    const viewport = current.scroll.viewport;
    if (!opened || !sections.colors.expanded) colorFills.clear();
    // The browser scrolls hit areas; GPU rows use the same scrollTop in currentLayout.
    const headerBounds = (row: Rect) => ({
      ...row,
      x: row.x - viewport.x,
      y: row.y - viewport.y + current.scroll.offset,
    });
    const contentBounds = (row: Rect, section: typeof colors) => ({
      ...row,
      x: row.x - section.body.x,
      y: row.y - section.body.y + (section.bodyScroll?.offset ?? 0),
    });
    setBounds(rowControls, viewport);
    rowScroll.update(current.scroll, opened ? "scroll" : "hidden");
    surface.dataset.scrollOffset = String(current.scroll.offset);
    if (compactContent !== current.compact) {
      compactContent = current.compact;
      for (const key of sectionIds) {
        const content = sections[key].content;
        (compactContent ? surface : rowContent).append(content);
        content.style.pointerEvents = compactContent ? "auto" : "none";
        sectionScrolls.get(key)!.scrollTo(0);
      }
    }
    sectionPopupHit.hidden = true;
    for (const key of sectionIds) {
      const { header, body, panel, popover, bodyScroll } =
        current.sections[key];
      setBounds(panelHits.get(key)!, headerBounds(panel));
      sections[key].update(
        opened ? header : undefined,
        headerBounds(header),
        viewport,
        panel,
        popover,
      );
      const content = sections[key].content;
      setBounds(content, current.compact ? body : headerBounds(body));
      if (popover && opened) {
        sectionPopupHit.hidden = false;
        setBounds(sectionPopupHit, popover);
      }
      sectionScrolls
        .get(key)!
        .update(bodyScroll, opened && current.compact ? "scroll" : "clip");
    }
    const scaleRow = typography.rows[1];
    const scaleBounds =
      opened && scaleRow ? layoutTypographySelect(scaleRow.bounds) : undefined;
    scale.update(typographySettings.interval, scaleBounds);
    if (
      scaleBounds &&
      scale.isOpen &&
      !intersectRects(scaleBounds, typography.clip)
    )
      scale.close();
    if (sections.colors.expanded)
      for (let index = 0; index < colorTokenIds.length; index++) {
        const id = colorTokenIds[index],
          color = themeColor(id),
          row = colors.rows[index].bounds;
        const element = nativeButtons.get(`color-${id}`)!;
        setBounds(element, contentBounds(row, colors));
        element.setAttribute(
          "aria-label",
          `Edit ${id}, ${colorToHex(color)}, ${Math.round(color.a * 100)} percent opacity`,
        );
        element.setAttribute(
          "aria-expanded",
          String(editing?.kind === "color" && editing.id === id),
        );
      }
    for (let index = 0; index < metricDefinitions.length; index++) {
      const id = metricDefinitions[index].id;
      fields
        .get(id)!
        .update(
          uiMetrics[id],
          spacing.rows[index]?.field,
          current.compact ? spacing.clip : viewport,
          !opened || !spacing.rows[index],
          opened && spacing.rows[index] ? id : undefined,
        );
    }
    fields
      .get("baseSize")!
      .update(
        typographySettings.baseSize,
        typography.rows[0]?.field,
        current.compact ? typography.clip : viewport,
        !opened || !typography.rows[0],
        opened && typography.rows[0] ? "baseSize" : undefined,
      );
    const selectPopup = scale.popupBounds;
    popupHit.hidden = !picker.isOpen && !selectPopup;
    if (selectPopup) setBounds(popupHit, selectPopup);
    if (editing?.kind === "color") {
      const anchor = colors.rows[colorTokenIds.indexOf(editing.id)]?.bounds;
      if (anchor) {
        picker.reposition(anchor);
        setBounds(popupHit, picker.popupBounds!);
      } else finishColor(true);
    }
    return current;
  }
  function point(event: PointerEvent): Point {
    const rect = surface.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) * surface.clientWidth) / rect.width,
      y: ((event.clientY - rect.top) * surface.clientHeight) / rect.height,
    };
  }
  function clearFieldHover(
    except?: ReturnType<typeof createNumericField>,
  ): void {
    for (const field of fields.values())
      if (field !== except) field.clearHover();
  }
  function pointer(event: PointerEvent): void {
    if (!opened) return;
    event.stopPropagation();
    if (event.target instanceof Element && event.target.closest("input"))
      return;
    if (picker.handlePointer(event)) {
      clearFieldHover();
      scale.clearHover();
      // Touch can hit-test its click after Done removes the popup on pointerup.
      if (
        event.type === "pointerup" &&
        event.pointerType === "touch" &&
        !picker.isOpen
      )
        consumeDismissClick = true;
      refresh();
      return;
    }
    for (const field of fields.values())
      if (field.pointerId !== undefined) {
        field.handlePointer(event);
        refresh();
        return;
      }
    const at = point(event);
    const layout = currentLayout();
    if (sections.typography.expanded) {
      const hit =
        scale.pointerId !== undefined ||
        scale.hitPopup(at) ||
        (containsFieldPoint(layout.sections.typography.clip, at) &&
          scale.hit(at));
      if (hit && scale.handlePointer(event)) {
        clearFieldHover();
        if (event.type === "pointerup" && event.pointerType === "touch")
          consumeDismissClick = true;
        refresh();
        return;
      }
      if (!hit) scale.clearHover();
    }
    for (const [id, field] of fields) {
      const section = id === "baseSize" ? "typography" : "spacing";
      if (
        !sections[section].expanded ||
        !containsFieldPoint(layout.sections[section].clip, at)
      ) {
        if (event.type !== "lostpointercapture") field.clearHover();
        continue;
      }
      if (!field.handlePointer(event)) continue;
      clearFieldHover(field);
      refresh();
      return;
    }
    surface.style.cursor = "default";
    if (event.type === "pointerdown" && event.isPrimary && event.button === 0) {
      if (!(event.target instanceof Element && event.target.closest("button")))
        surface.focus({ preventScroll: true });
    }
  }
  for (const type of [
    "pointerdown",
    "pointermove",
    "pointerup",
    "pointercancel",
    "lostpointercapture",
  ] as const)
    surface.addEventListener(type, pointer, { signal: events.signal });
  surface.addEventListener(
    "pointerleave",
    () => {
      hover = undefined;
      picker.clearHover();
      scale.clearHover();
      clearFieldHover();
    },
    { signal: events.signal },
  );
  window.addEventListener(
    "pointerdown",
    (event) => {
      consumeDismissClick = false;
      if (!opened || !picker.isOpen) return;
      const at = point(event);
      if (
        !picker.hit(at) &&
        !(
          event.target instanceof Element &&
          event.target.closest("#theme-color-picker")
        )
      )
        finishColor(true);
    },
    { signal: events.signal, capture: true },
  );
  window.addEventListener(
    "click",
    (event) => {
      if (!consumeDismissClick || event.detail === 0) return;
      consumeDismissClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    { signal: events.signal, capture: true },
  );
  surface.addEventListener(
    "wheel",
    (event) => {
      if (!opened) return;
      event.preventDefault();
      event.stopPropagation();
      if (scale.handleWheel(event)) return;
      if (picker.isOpen || editing || event.ctrlKey || event.metaKey) return;
      const current = currentLayout();
      const key = sectionIds.find(
        (key) =>
          current.sections[key].popover &&
          event.target instanceof Element &&
          (sections[key].content.contains(event.target) ||
            event.target === sectionPopupHit),
      );
      const scroller = key ? sectionScrolls.get(key)! : rowScroll;
      const viewport = key
        ? current.sections[key].body
        : current.scroll.viewport;
      scroller.scrollTo(
        scroller.offset +
          event.deltaY *
            (event.deltaMode === 1
              ? 16
              : event.deltaMode === 2
                ? viewport.height
                : 1),
      );
      refresh();
    },
    { signal: events.signal, passive: false },
  );
  function keydown(event: KeyboardEvent): void {
    if (!opened || !owned(event.target)) return;
    if (event.key === "Escape" && compactContent && !editing && !scale.isOpen)
      return;
    event.stopPropagation();
    if (event.defaultPrevented || event.isComposing || picker.isOpen) return;
    if (
      event.target instanceof Element &&
      event.target.closest("input,textarea")
    )
      return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (editing?.kind === "field") fields.get(editing.id)!.finish(false);
    } else if (
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      ["z", "y"].includes(event.key.toLowerCase())
    ) {
      event.preventDefault();
      perform(
        event.key.toLowerCase() === "y" || event.shiftKey ? "redo" : "undo",
      );
    } else if (["PageDown", "PageUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const current = currentLayout();
      const key = sectionIds.find((key) => current.sections[key].popover);
      const scroll = key ? current.sections[key].bodyScroll! : current.scroll;
      const scroller = key ? sectionScrolls.get(key)! : rowScroll;
      if (event.key === "Home") scroller.scrollTo(0);
      else if (event.key === "End") scroller.scrollTo(scroll.maximum);
      else
        scroller.scrollTo(
          scroller.offset +
            (event.key === "PageUp" ? -1 : 1) * scroll.viewport.height,
        );
      refresh();
    }
  }
  surface.addEventListener("keydown", keydown, { signal: events.signal });
  // Appended semantic controls still belong to this inspector, not the scene.
  document
    .getElementById("theme-color-picker")!
    .addEventListener("keydown", keydown, { signal: events.signal });
  window.addEventListener(
    "blur",
    () => {
      finishEditing();
      hover = undefined;
    },
    { signal: events.signal },
  );

  setActive(false);
  return {
    setActive,
    finishEditing,
    perform,
    canPerform,
    get occluders(): readonly Rect[] {
      if (!opened) return [];
      const current = currentLayout();
      const popup = picker.popupBounds ?? scale.popupBounds;
      const panels = sectionIds.flatMap((key) => {
        const visible = intersectRects(
          current.sections[key].panel,
          current.scroll.viewport,
        );
        const popover = current.sections[key].popover;
        return [...(visible ? [visible] : []), ...(popover ? [popover] : [])];
      });
      return popup ? [...panels, popup] : panels;
    },
    get overlay(): UiOverlay {
      if (!opened) return EMPTY;
      const current = refresh();
      const { colors, spacing, typography } = current.sections;
      const state = (id: string) => ({
        hovered: hover === id,
        focused:
          focused === id && nativeButtons.get(id)?.matches(":focus-visible"),
      });
      const bodyLayer = (clip: Rect) => ({
        rectangles: [] as UiRect[],
        labels: [] as TextLabel[],
        icons: [],
        clip,
      });
      const colorRows = bodyLayer(colors.clip),
        spacingRows = bodyLayer(spacing.clip),
        typeRows = bodyLayer(typography.clip);
      const layers: UiLayer[] = [];
      function drawField(id: FieldId, section: ThemeSection) {
        const field = uiLayers(fields.get(id)!.overlay);
        const { clip } = current.sections[section];
        const expanded = sections[section].expanded;
        layers.push(
          ...(expanded && clip === current.scroll.viewport
            ? field
            : clipUiLayers(field, clip, expanded)),
        );
      }
      for (const key of sectionIds) {
        if (current.sections[key].popover) {
          layers.push(sections[key].layer);
          continue;
        }
        const clip = intersectRects(
          current.sections[key].panel,
          current.scroll.viewport,
        );
        if (clip) {
          const { rectangles, ...content } = sections[key].layer;
          layers.push(
            {
              rectangles: rectangles.slice(0, 1),
              labels: [],
              icons: [],
              clip: current.surfaceClip,
            },
            { ...content, rectangles: rectangles.slice(1), clip },
          );
        }
      }
      layers.push(colorRows, spacingRows, typeRows);
      if (colors.body.height > 0)
        for (let index = 0; index < colorTokenIds.length; index++) {
          const id = colorTokenIds[index],
            row = colors.rows[index],
            color = themeColor(id);
          const visible =
            sections.colors.expanded &&
            !!intersectRects(row.bounds, colors.clip);
          if (!visible) colorFills.clear(id);
          const control = `color-${id}`;
          const tone = nativeButtons.get(control)!.matches(":active")
            ? "pressed"
            : hover === control
              ? "hover"
              : "surface";
          const target = themeColor(tone);
          colorRows.rectangles.push({
            type: "rect",
            id: `theme-color-row-${id}`,
            ...row.bounds,
            cornerRadius: ACCORDION_CONTENT_RADIUS,
            fill: {
              type: "solid",
              color: visible ? colorFills.fill(id, tone, target) : target,
            },
            stroke: state(control).focused ? focusRing() : undefined,
          });
          colorRows.rectangles.push({
            type: "rect",
            id: `theme-color-swatch-${id}`,
            ...row.swatch,
            cornerRadius: ACCORDION_CONTENT_RADIUS - 4,
            fill: { type: "solid", color },
            stroke: {
              width: 1,
              paint: { type: "solid", color: themeColor("border") },
            },
          });
          const nameFont = fontForRole("body", 12),
            valueFont = fontForRole("code", 10);
          const value = `${colorToHex(color)}${color.a < 1 ? ` · ${Math.round(color.a * 100)}%` : ""}`;
          colorRows.labels.push(
            {
              text: fitLabel(id, row.label.width, nameFont),
              font: nameFont,
              x: row.label.x,
              y: row.label.y + row.label.height / 4,
              color: themeColor("text"),
            },
            {
              text: fitLabel(value, row.label.width, valueFont),
              font: valueFont,
              x: row.label.x,
              y: row.label.y + (row.label.height * 3) / 4,
              color: themeColor("text-muted"),
            },
          );
        }
      if (spacing.body.height > 0)
        for (let index = 0; index < metricDefinitions.length; index++) {
          const definition = metricDefinitions[index],
            row = spacing.rows[index];
          const font = fontForRole("body", 12);
          spacingRows.labels.push({
            text: fitLabel(
              definition.label,
              row.field.row.x - row.label.x - 4,
              font,
            ),
            font,
            x: row.label.x,
            y: row.label.y + row.label.height / 2,
            color: themeColor("text"),
          });
          drawField(definition.id, "spacing");
        }
      if (typography.body.height > 0) {
        const base = typography.rows[0];
        const font = fontForRole("body", 12);
        typeRows.labels.push({
          text: fitLabel(
            "Base font size",
            base.field.row.x - base.label.x - 4,
            font,
          ),
          font,
          x: base.label.x,
          y: base.label.y + base.label.height / 2,
          color: themeColor("text"),
        });
        drawField("baseSize", "typography");
        const { bounds, label } = typography.rows[1],
          field = layoutTypographySelect(bounds);
        typeRows.labels.push({
          text: fitLabel("Scale", field.x - label.x - 4, font),
          font,
          x: label.x,
          y: label.y + label.height / 2,
          color: themeColor("text"),
        });
        layers.push(...scale.fieldLayers({}, typography.clip));
      }
      for (const scrollView of [rowScroll, ...sectionScrolls.values()]) {
        const scrollbar = scrollView.layer();
        if (scrollbar) layers.push(scrollbar);
      }
      return {
        rectangles: [],
        labels: [],
        icons: [],
        layers: [...layers, ...scale.popupLayers, ...uiLayers(picker.overlay)],
      };
    },
    destroy(): void {
      setActive(false);
      events.abort();
      picker.destroy();
      scale.destroy();
      for (const field of fields.values()) field.destroy();
      for (const key of sectionIds) sections[key].destroy();
      surface.replaceChildren();
    },
  };
}
