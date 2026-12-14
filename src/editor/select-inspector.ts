import type { Point, Rect } from "../core/geometry.ts";
import type { Motion } from "../core/motion.ts";
import type { IconId } from "../icons/index.ts";
import type { SelectComponentNode } from "../scene.ts";
import {
  SELECT_LABEL_LIMIT,
  SELECT_OPTION_LIMIT,
  type SelectComponentProps,
} from "../select-component.ts";
import { themeColor } from "../theme.ts";
import { clipUiLayers, type UiLayer, type UiOverlay } from "../ui.ts";
import { createAccordion } from "../ui/accordion.ts";
import { ACCORDION_CONTENT_RADIUS } from "../ui/accordion-layout.ts";
import { createButton } from "../ui/button.ts";
import { createCheckboxInput, renderCheckbox } from "../ui/checkbox.ts";
import { createInteractionFills } from "../ui/interaction-fill.ts";
import {
  containsFieldPoint,
  fieldFitsClip,
} from "../ui/numeric-field-layout.ts";
import {
  clampScrollOffset,
  scrollbarGrab,
  scrollOffsetFromThumb,
  scrollToReveal,
} from "../ui/scroll-container.ts";
import { renderScrollbar } from "../ui/scroll-view.ts";
import { createSelect, type SelectOption } from "../ui/select.ts";
import { createTextField } from "../ui/text-field.ts";
import { layoutLabel } from "../ui/text.ts";
import { inspectorLabelStyle } from "../ui/typography.ts";
import { editorPanelHit, EDITOR_PANEL_GAP } from "./panel-layout.ts";
import { layoutSelectInspector } from "./select-inspector-layout.ts";
import { iconOptions } from "./icon-selector.ts";
import type { EditorSidebarBounds } from "./toolbar-layout.ts";

type Item = SelectComponentProps["options"][number];
const icons: readonly SelectOption<IconId | "">[] = [
  { value: "", label: "No icon" },
  ...iconOptions,
];
const none = { value: "", label: "None" };
const blank: Rect = { x: 0, y: 0, width: 0, height: 0 };
const empty: UiOverlay = { rectangles: [], labels: [], icons: [] };

export function createSelectInspector(
  surface: HTMLElement,
  parent: HTMLElement,
  save: (id: string, props: SelectComponentProps) => void,
  sidebar: () => EditorSidebarBounds,
  motion?: Motion,
) {
  const events = new AbortController();
  const fills = createInteractionFills(motion);
  let node: SelectComponentNode | undefined;
  let disabled = true;
  let items: readonly Item[] = [];
  let offset = 0;
  let current: ReturnType<typeof layoutSelectInspector> | undefined;
  let drag: { id: number; grab: number } | undefined;
  const rows = new Map<string, ReturnType<typeof createItemRow>>();
  let nextRow = 1;

  const accordion = createAccordion(parent, {
    id: "editor-select-panel-trigger",
    label: "Select",
    icon: "chevrons-up-down",
    labelStyle: inspectorLabelStyle,
    initiallyExpanded: true,
    viewportWidth: () => surface.clientWidth,
    surfaceId: "ui-select-inspector",
    shadow: "panel",
    motion,
    ownsPopoverEvent(event) {
      if (event.type === "keydown")
        return (
          !!openSelect() ||
          name.editing ||
          placeholder.editing ||
          [...rows.values()].some(({ label }) => label.editing)
        );
      return (
        "clientX" in event &&
        !!openSelect()?.hitPopup(at(event as PointerEvent))
      );
    },
    onChange(expanded) {
      if (!expanded) {
        name.finish(true);
        placeholder.finish(true);
        for (const { label } of rows.values()) label.finish(true);
        closeMenus();
        release();
      }
      refresh();
    },
  });
  const content = accordion.content;
  content.classList.add("component-inspector-content");
  const error = document.createElement("output");
  error.className = "visually-hidden";
  error.setAttribute("aria-live", "polite");
  content.append(error);

  function apply(props: SelectComponentProps) {
    if (!node || disabled) return false;
    try {
      save(node.id, props);
      error.value = "";
      return true;
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause);
      return false;
    }
  }

  const textField = (
    id: string,
    label: string,
    onCommit: (value: string) => void,
    required = false,
  ) => {
    const field = createTextField(content, {
      id: "editor-select-" + id,
      label,
      maxLength: SELECT_LABEL_LIMIT,
      onCommit,
      required,
    });
    field.input.addEventListener(
      "focus",
      () => reveal((layout) => layout.bounds(id)),
      { signal: events.signal },
    );
    return field;
  };
  const name = textField(
    "name",
    "Label",
    (label) => {
      if (node) apply({ ...node.props, label });
    },
    true,
  );
  const placeholder = textField("placeholder", "Placeholder", (value) => {
    if (!node) return;
    const props = { ...node.props };
    if (value) props.placeholder = value;
    else delete props.placeholder;
    apply(props);
  });

  const initial = createSelect<string>(surface, {
    id: "editor-select-initial",
    label: "Selection",
    options: [none],
    semanticParent: content,
    labelStyle: inspectorLabelStyle,
    cornerRadius: ACCORDION_CONTENT_RADIUS,
    motion,
    onOpen: () => closeMenus(initial),
    onChange(value) {
      if (!node) return;
      const props = { ...node.props };
      if (value) props.initialValue = value;
      else delete props.initialValue;
      apply(props);
    },
  });
  initial.trigger.addEventListener(
    "focus",
    () => reveal((layout) => layout.bounds("initial")),
    { signal: events.signal },
  );

  function checkbox(id: string, label: string, key: "showIcons" | "disabled") {
    const hit = document.createElement("label");
    hit.className = "component-inspector-check";
    const input = createCheckboxInput(
      "editor-select-" + id,
      label,
      (checked) => {
        if (node) apply({ ...node.props, [key]: checked });
      },
      events.signal,
    );
    input.addEventListener(
      "focus",
      () => reveal((layout) => layout.bounds(id)),
      { signal: events.signal },
    );
    hit.append(input);
    content.append(hit);
    return { id, label, hit, input };
  }
  const checks = [
    checkbox("icons", "Show icons", "showIcons"),
    checkbox("disabled", "Disabled", "disabled"),
  ];

  function makeButton(
    parent: HTMLElement,
    id: string,
    activate: () => void,
    revealRow?: () => void,
  ) {
    const button = createButton(activate);
    const listeners = new AbortController();
    button.element.id = id;
    if (revealRow)
      button.element.addEventListener("focus", revealRow, {
        signal: listeners.signal,
      });
    parent.append(button.element);
    return {
      ...button,
      signal: listeners.signal,
      destroy() {
        listeners.abort();
        button.destroy();
        button.element.remove();
      },
    };
  }
  const add = makeButton(content, "editor-select-add-item", addItem, () =>
    reveal((layout) => layout.bounds("add-item")),
  );
  const list = document.createElement("div");
  list.setAttribute("role", "group");
  list.setAttribute("aria-label", "Select items");
  content.append(list);
  function createItemRow(value: string) {
    const id = "editor-select-item-" + nextRow++;
    const group = document.createElement("div");
    group.setAttribute("role", "group");
    list.append(group);
    const focusEvents = new AbortController();
    const { signal } = focusEvents;
    const revealRow = () =>
      reveal(
        (layout) =>
          layout.items[items.findIndex((item) => item.value === value)]?.label,
      );
    const icon = createSelect<IconId | "">(surface, {
      id: id + "-icon",
      label: "Item icon",
      options: icons,
      semanticParent: group,
      iconOnlyFallback: "icons",
      labelStyle: inspectorLabelStyle,
      cornerRadius: ACCORDION_CONTENT_RADIUS,
      motion,
      onOpen: () => closeMenus(icon),
      onChange(icon) {
        editItem(value, (item) => {
          const next = { ...item };
          if (icon) next.icon = icon;
          else delete next.icon;
          return next;
        });
      },
    });
    icon.trigger.addEventListener("focus", revealRow, { signal });
    const label = createTextField(group, {
      id: id + "-label",
      label: "Item label",
      maxLength: SELECT_LABEL_LIMIT,
      required: true,
      onCommit: (label) => editItem(value, (item) => ({ ...item, label })),
    });
    label.input.addEventListener("focus", revealRow, { signal });
    const remove = makeButton(
      group,
      id + "-remove",
      () => removeItem(value),
      revealRow,
    );
    return {
      group,
      icon,
      label,
      remove,
      destroy() {
        focusEvents.abort();
        icon.destroy();
        label.destroy();
        remove.destroy();
        group.remove();
      },
    };
  }

  function editItem(value: string, change: (item: Item) => Item) {
    if (node)
      apply({
        ...node.props,
        options: items.map((item) =>
          item.value === value ? change(item) : item,
        ),
      });
  }
  function addItem() {
    if (!node || items.length >= SELECT_OPTION_LIMIT) return;
    const item = {
      value: crypto.randomUUID(),
      label: "Item " + (items.length + 1),
    };
    if (apply({ ...node.props, options: [...items, item] })) {
      const input = rows.get(item.value)?.label.input;
      input?.focus({ preventScroll: true });
      input?.select();
    }
  }
  function removeItem(value: string) {
    if (!node) return;
    const index = items.findIndex((option) => option.value === value);
    const remaining = items.filter((option) => option.value !== value);
    const props = { ...node.props, options: remaining };
    if (props.initialValue === value) delete props.initialValue;
    if (apply(props)) {
      const next = remaining[Math.min(index, remaining.length - 1)];
      (next ? rows.get(next.value)?.label.input : add.element)?.focus({
        preventScroll: true,
      });
    }
  }

  function syncItems(next: readonly Item[]) {
    if (
      items === next ||
      (items.length === next.length &&
        items.every(
          (item, index) =>
            item.value === next[index].value &&
            item.label === next[index].label &&
            item.icon === next[index].icon,
        ))
    )
      return;
    items = next;
    initial.setOptions([none, ...items]);
    const keys = new Set(items.map(({ value }) => value));
    for (const [value, row] of rows) {
      if (keys.has(value)) continue;
      row.destroy();
      rows.delete(value);
    }
    const ordered = items.map(({ value }) => {
      let row = rows.get(value);
      if (!row) {
        row = createItemRow(value);
        rows.set(value, row);
      }
      return row.group;
    });
    for (const [index, group] of ordered.entries())
      group.setAttribute("aria-label", "Item " + (index + 1));
    if (ordered.some((element, index) => list.children[index] !== element)) {
      const focused = document.activeElement as HTMLElement | null;
      const restore =
        focused && ordered.some((group) => group.contains(focused));
      list.append(...ordered);
      if (restore) focused.focus({ preventScroll: true });
    }
  }

  function at(event: MouseEvent): Point {
    const rect = surface.getBoundingClientRect();
    return {
      x:
        ((event.clientX - rect.left) * surface.clientWidth) / (rect.width || 1),
      y:
        ((event.clientY - rect.top) * surface.clientHeight) /
        (rect.height || 1),
    };
  }
  const selectors = () => [
    initial,
    ...Array.from(rows.values(), ({ icon }) => icon),
  ];
  function openSelect() {
    return selectors().find((control) => control.isOpen);
  }
  function closeMenus(except?: { close(): void }) {
    for (const control of selectors()) {
      if (
        control !== except &&
        (control.isOpen || control.pointerId !== undefined)
      )
        control.close();
    }
  }
  function release() {
    const previous = drag;
    drag = undefined;
    if (previous && surface.hasPointerCapture(previous.id))
      surface.releasePointerCapture(previous.id);
  }

  function reveal(
    bounds: (
      layout: ReturnType<typeof layoutSelectInspector>,
    ) => Rect | undefined,
  ) {
    if (!node || !accordion.expanded) return;
    const layout = layoutSelectInspector(
      sidebar(),
      offset,
      accordion.expansion,
      items.length,
    );
    const area = bounds(layout);
    if (!area) return;
    const { scroll } = layout;
    const top = area.y - scroll.viewport.y + scroll.offset;
    const next = scrollToReveal(
      scroll.offset,
      top,
      area.height,
      scroll.viewport.height,
    );
    if (next !== offset) {
      offset = next;
      refresh();
    }
  }

  function refresh() {
    const layout = (current = layoutSelectInspector(
      sidebar(),
      offset,
      node ? accordion.expansion : 0,
      items.length,
    ));
    accordion.update(
      node ? layout.header : undefined,
      undefined,
      undefined,
      layout.panel,
      layout.popover,
    );
    offset = layout.scroll.offset;
    const { bounds } = layout;
    const clip = layout.clip ?? blank;
    const visible = !!node && accordion.expanded;
    const visibleBounds = (id: string) => (visible ? bounds(id) : undefined);
    const props = node?.props;
    name.update(
      props?.label ?? "",
      visibleBounds("name"),
      clip,
      disabled,
      node?.id,
    );
    placeholder.update(
      props?.placeholder ?? "",
      visibleBounds("placeholder"),
      clip,
      disabled,
      node?.id,
    );

    const updateSelect = <T extends string>(
      control: ReturnType<typeof createSelect<T>>,
      area: Rect | undefined,
      value: T,
      key?: string,
    ) => {
      if (area && !fieldFitsClip(area, clip) && control.isOpen) control.close();
      control.update(value, area, disabled, key);
    };
    updateSelect(
      initial,
      visibleBounds("initial"),
      props?.initialValue ?? "",
      node?.id,
    );

    const updateButton = (
      button: ReturnType<typeof createButton>,
      options: Parameters<typeof button.update>[0],
    ) => {
      button.update({
        ...options,
        disabled: disabled || options.disabled,
        labelStyle: inspectorLabelStyle,
        cornerRadius: ACCORDION_CONTENT_RADIUS,
      });
      button.element.style.pointerEvents =
        button.element.disabled || !fieldFitsClip(options.bounds, clip)
          ? "none"
          : "auto";
    };
    updateButton(add, {
      bounds: visibleBounds("add-item") ?? blank,
      accessibleLabel: "Add item",
      icon: "plus",
      disabled: items.length >= SELECT_OPTION_LIMIT,
    });
    for (const [index, option] of items.entries()) {
      const { icon, label, remove } = rows.get(option.value)!;
      const area = layout.items[index];
      const key = JSON.stringify([node?.id, option.value]);
      updateSelect(
        icon,
        visible ? area.icon : undefined,
        option.icon ?? "",
        key,
      );
      label.update(
        option.label,
        visible ? area.label : undefined,
        clip,
        disabled,
        key,
      );
      updateButton(remove, {
        bounds: visible ? area.remove : blank,
        accessibleLabel: "Remove item",
        icon: "delete",
      });
    }
    for (const check of checks) {
      const area = bounds(check.id);
      check.hit.hidden = !visible;
      check.input.disabled = disabled;
      check.input.checked =
        check.id === "icons"
          ? (props?.showIcons ?? true)
          : (props?.disabled ?? false);
      Object.assign(check.hit.style, {
        left: area.x + "px",
        top: area.y + "px",
        width: area.width + "px",
        height: area.height + "px",
        pointerEvents: !disabled && fieldFitsClip(area, clip) ? "auto" : "none",
      });
    }
  }

  content.addEventListener("wheel", (event) => handleWheel(event), {
    signal: events.signal,
    passive: false,
  });
  accordion.trigger.addEventListener("wheel", (event) => handleWheel(event), {
    signal: events.signal,
    passive: false,
  });
  window.addEventListener("blur", release, { signal: events.signal });

  function handleWheel(event: WheelEvent): boolean {
    if (openSelect()?.handleWheel(event)) return true;
    if (!node || !current || !editorPanelHit(current, at(event))) return false;
    event.preventDefault();
    if (disabled || !accordion.expanded || event.ctrlKey || event.metaKey)
      return true;
    closeMenus();
    const { scroll } = current;
    const delta =
      event.deltaY *
      (event.deltaMode === 1
        ? 36
        : event.deltaMode === 2
          ? scroll.viewport.height
          : 1);
    offset = clampScrollOffset(
      scroll.offset + delta,
      scroll.contentHeight,
      scroll.viewport.height,
    );
    refresh();
    return true;
  }

  return {
    trigger: accordion.trigger,
    content,
    get bottom() {
      return node && current
        ? current.panel.y + current.panel.height + EDITOR_PANEL_GAP
        : undefined;
    },
    get popupBounds() {
      return openSelect()?.popupBounds;
    },
    get popupLayers() {
      return openSelect()?.popupLayers ?? [];
    },
    update(next: SelectComponentNode | undefined, blocked: boolean) {
      if (!node && !next) return;
      if (node?.id !== next?.id) {
        closeMenus();
        release();
        offset = 0;
      }
      node = next;
      disabled = blocked;
      syncItems(next?.props.options ?? []);
      refresh();
    },
    hit(point: Point) {
      return (
        !!node &&
        !!current &&
        (editorPanelHit(current, point) || !!openSelect()?.hitPopup(point))
      );
    },
    hitPopup(point: Point) {
      return openSelect()?.hitPopup(point) ?? false;
    },
    clearHover() {
      for (const control of selectors()) control.clearHover();
    },
    handleWheel,
    handlePointer(event: PointerEvent): boolean {
      if (!node || !current) return false;
      const point = at(event);
      const captured = selectors().find(
        (control) => control.pointerId !== undefined,
      );
      const popup = openSelect();
      if (captured || popup?.hitPopup(point))
        return (captured ?? popup)!.handlePointer(event);
      if (!accordion.expanded) return editorPanelHit(current, point);
      if (drag) {
        if (event.pointerId !== drag.id) return true;
        if (event.type === "pointermove" || event.type === "pointerup") {
          offset = scrollOffsetFromThumb(current.scroll, point.y - drag.grab);
          refresh();
        }
        if (event.type !== "pointermove" || !(event.buttons & 1)) release();
        return true;
      }
      const controls = selectors();
      const clip = current.clip;
      const field = controls.find((control) => {
        const bounds = control.fieldBounds;
        return (
          bounds &&
          clip &&
          fieldFitsClip(bounds, clip) &&
          containsFieldPoint(bounds, point)
        );
      });
      for (const control of controls)
        if (control !== field) control.clearHover();
      if (field?.handlePointer(event)) return true;
      const inside = editorPanelHit(current, point);
      if (!inside) return false;
      surface.style.cursor = "default";
      if (
        event.type === "pointerdown" &&
        event.isPrimary &&
        event.button === 0
      ) {
        event.preventDefault();
        surface.focus({ preventScroll: true });
        const grab = scrollbarGrab(current.scroll, point);
        if (grab !== undefined && containsFieldPoint(current.body, point)) {
          drag = { id: event.pointerId, grab };
          surface.setPointerCapture(event.pointerId);
          offset = scrollOffsetFromThumb(current.scroll, point.y - grab);
          refresh();
        }
      }
      return true;
    },
    get overlay(): UiOverlay {
      if (!node || !current) return empty;
      const panel = accordion.layer;
      if (!current.clip || accordion.expansion <= 0) return panel;
      const layout = current;
      const { bounds } = layout;
      const clip = current.clip;
      const label = (id: string, text: string): UiLayer => {
        const area = bounds(id);
        return {
          rectangles: [],
          icons: [],
          labels: [
            layoutLabel(
              {
                text,
                font: inspectorLabelStyle.font,
                color: themeColor("text-muted"),
                x: area.x + 3,
                y: area.y + area.height / 2,
              },
              undefined,
              area.width - 6,
            ),
          ],
        };
      };
      const layers: UiLayer[] = [
        label("name-label", "Label"),
        ...name.layers,
        label("placeholder-label", "Placeholder"),
        ...placeholder.layers,
        label("initial-label", "Selection"),
        ...initial.fieldLayers(),
        ...checks.map(({ id, label: text, input, hit }) =>
          renderCheckbox(
            { id: input.id, label: text, bounds: bounds(id), motion: fills },
            {
              checked: input.checked,
              disabled,
              focused: input.matches(":focus-visible"),
              hovered: hit.matches(":hover"),
              pressed: hit.matches(":active"),
            },
          ),
        ),
        label("items-label", "Items"),
        add.render(),
        ...items.flatMap(({ value }, index) => {
          const area = layout.items[index].label;
          if (area.y + area.height <= clip.y || area.y >= clip.y + clip.height)
            return [];
          const { icon, label, remove } = rows.get(value)!;
          return [
            ...icon.fieldLayers({}, clip),
            ...label.layers,
            remove.render(),
          ];
        }),
      ];
      if (error.value) {
        const area = bounds("name-label");
        layers.push({
          rectangles: [],
          icons: [],
          labels: [
            {
              text: error.value,
              font: inspectorLabelStyle.font,
              color: themeColor("text"),
              x: area.x,
              y: area.y + area.height / 2,
            },
          ],
        });
      }
      return {
        ...panel,
        layers: [
          ...clipUiLayers(layers, clip, accordion.expanded),
          {
            rectangles: renderScrollbar(
              "ui-select-inspector-scrollbar",
              layout.scroll,
            ),
            icons: [],
            labels: [],
            clip: layout.body,
          },
        ],
      };
    },
    destroy() {
      release();
      events.abort();
      fills.clear();
      name.destroy();
      placeholder.destroy();
      initial.destroy();
      add.destroy();
      for (const row of rows.values()) row.destroy();
      accordion.destroy();
    },
  };
}
