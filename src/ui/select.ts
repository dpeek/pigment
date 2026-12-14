import { intersectRects, type Point, type Rect } from "../core/geometry.ts";
import type { Motion } from "../core/motion.ts";
import { iconCatalog } from "../icons/index.ts";
import type { IconId } from "../icons/index.ts";
import { fontMetricsRevision } from "../text-metrics.ts";
import { themeColor } from "../theme.ts";
import type { UiLayer } from "../ui.ts";
import {
  createInteractionFills,
  type InteractionFills,
} from "./interaction-fill.ts";
import { renderListRow } from "./list-row.ts";
import { metricsRevision, uiMetrics } from "./metrics.ts";
import { containsFieldPoint } from "./numeric-field-layout.ts";
import { surfaceRect } from "./panel.ts";
import {
  clampScrollOffset,
  scrollbarGrab,
  scrollOffsetFromThumb,
  scrollToReveal,
} from "./scroll-container.ts";
import { renderScrollbar } from "./scroll-view.ts";
import {
  initialSelectInteraction,
  SELECT_TYPEAHEAD_TIMEOUT,
  updateSelectInteraction,
  type SelectInteraction,
  type SelectInteractionState,
} from "./select-interaction.ts";
import {
  layoutSelectContent,
  layoutSelectPopup,
  resolveSelectSize,
  selectFieldWidth,
  selectOptionAt,
} from "./select-layout.ts";
import {
  layoutLabel,
  measureText,
  uiLabelMetricsRevision,
  type ShapeLabel,
} from "./text.ts";
import type { ControlLabelStyle } from "./typography.ts";

export type SelectOption<Value extends string = string> = {
  value: Value;
  label: string;
  icon?: IconId;
};
type SelectContent = Pick<SelectOption, "label" | "icon">;
/** Omit width to fit the current value or placeholder, measured from the left edge. */
export type SelectBounds = Omit<Rect, "width"> & { width?: number };

export function measureSelectWidth(
  option: SelectContent,
  style = resolveSelectSize(),
  shapeLabel?: ShapeLabel,
): number {
  const advance =
    shapeLabel?.(option.label, style.font)?.advance ??
    measureText(option.label, style.font);
  return selectFieldWidth(advance, !!option.icon, style);
}

export type SelectOptions<Value extends string> = {
  id: string;
  label: string;
  options: readonly SelectOption<Value>[];
  placeholder?: string;
  labelForUnlistedValue?(value: Value): string;
  /** A fixed label style for chrome with its own type hierarchy. */
  labelStyle?: ControlLabelStyle;
  labelShaper?: () => ShapeLabel | undefined;
  /** Override the theme radius when the field nests inside a rounded panel. */
  cornerRadius?: number;
  showIcons?(): boolean;
  /** Draw a square icon trigger and use this icon when the selected option has none. */
  iconOnlyFallback?: IconId;
  semanticParent?: HTMLElement;
  motion?: Motion;
  /** Surface pixels per layout unit for selectors drawn inside a zoomable document. */
  surfaceScale?(): number;
  /** Restrict the popup to a pane in layout units. */
  popupViewport?: () => Rect;
  onChange?(value: Value): void;
  onOpen?(): void;
};
export type SelectFieldState = { hovered?: boolean; focused?: boolean };
type Press = {
  pointerId: number;
  part: "field" | "option" | "scroll";
  index?: number;
  grab?: number;
};

export type SelectFieldAppearance = SelectFieldState & {
  disabled?: boolean;
  opened?: boolean;
  pressed?: boolean;
};

export function renderSelectField(
  id: string,
  bounds: Rect,
  content: SelectContent,
  state: SelectFieldAppearance = {},
  style = resolveSelectSize(),
  cornerRadius = uiMetrics.controlRadius,
  shapeLabel?: ShapeLabel,
  motion?: InteractionFills,
  iconOnlyFallback?: IconId,
): UiLayer {
  const { leading, trailing, labelX, labelWidth } = layoutSelectContent(
    bounds,
    !!content.icon,
    style,
  );
  const tone = state.disabled
    ? "disabled"
    : state.pressed
      ? "pressed"
      : state.hovered || state.opened
        ? "hover"
        : "surface";
  const target = themeColor(
    tone === "surface" || tone === "disabled" ? "field-background" : tone,
  );
  const color = themeColor(state.disabled ? "text-muted" : "text");
  const size = Math.max(
    0,
    Math.min(style.iconSize, bounds.width, bounds.height),
  );
  return {
    rectangles: [
      {
        type: "rect",
        id,
        ...bounds,
        cornerRadius: Math.max(
          0,
          Math.min(cornerRadius, bounds.width / 2, bounds.height / 2),
        ),
        fill: {
          type: "solid",
          color: motion?.fill(id, tone, target) ?? target,
        },
        shadow: state.focused && !state.disabled ? "focus" : undefined,
      },
    ],
    icons: iconOnlyFallback
      ? [
          {
            source: iconCatalog[content.icon ?? iconOnlyFallback],
            color,
            width: size,
            height: size,
            x: bounds.x + (bounds.width - size) / 2,
            y: bounds.y + (bounds.height - size) / 2,
          },
        ]
      : [
          ...(content.icon
            ? [{ source: iconCatalog[content.icon], ...leading, color }]
            : []),
          { source: iconCatalog["chevron-down"], ...trailing, color },
        ],
    labels: iconOnlyFallback
      ? []
      : [
          layoutLabel(
            {
              text: content.label,
              font: style.font,
              x: labelX,
              y: bounds.y + bounds.height / 2,
              color,
            },
            shapeLabel,
            labelWidth,
          ),
        ],
  };
}

/** GPU select with a single semantic focus target; highlighted choices commit explicitly. */
export function createSelect<Value extends string>(
  surface: HTMLElement | SVGSVGElement,
  config: SelectOptions<Value>,
  modeledInteraction?: SelectInteraction<Value>,
) {
  let localState: SelectInteractionState = initialSelectInteraction;
  const interaction: SelectInteraction<Value> = modeledInteraction ?? {
    get state() {
      return localState;
    },
    send(message) {
      localState = updateSelectInteraction(localState, message);
    },
    pick(value) {
      config.onChange?.(value);
    },
  };
  let options = config.options;
  let labels = options.map(({ label }) => label);
  const iconOnly = config.iconOnlyFallback !== undefined;
  const surfaceScale = config.surfaceScale ?? (() => 1);
  const showIcons = () => config.showIcons?.() ?? true;
  const content = (option: SelectContent) =>
    showIcons() ? option : { label: option.label };
  const events = new AbortController();
  const fieldFills = createInteractionFills(config.motion);
  const optionFills = createInteractionFills(config.motion);
  const semantic = document.createElement("div");
  semantic.className = "visually-hidden";
  const trigger = document.createElement("button");
  trigger.id = config.id;
  trigger.type = "button";
  trigger.setAttribute("role", "combobox");
  trigger.setAttribute("aria-label", config.label);
  trigger.setAttribute("aria-haspopup", "listbox");
  const listbox = document.createElement("div");
  listbox.id = `${config.id}-listbox`;
  listbox.setAttribute("role", "listbox");
  listbox.setAttribute("aria-label", config.label);
  trigger.setAttribute("aria-controls", listbox.id);
  let optionEvents = new AbortController();
  function buildOptions() {
    return options.map((option, index) => {
      const element = document.createElement("div");
      element.id = `${config.id}-option-${index}`;
      element.setAttribute("role", "option");
      element.textContent = option.label;
      element.addEventListener("click", () => commit(index), {
        signal: optionEvents.signal,
      });
      return element;
    });
  }
  // Item editors share a catalogue. Only the active picker needs its listbox nodes.
  let optionElements = iconOnly ? [] : buildOptions();
  listbox.append(...optionElements);
  function replaceOptionElements(show: boolean): void {
    optionEvents.abort();
    optionEvents = new AbortController();
    optionElements = show ? buildOptions() : [];
    listbox.replaceChildren(...optionElements);
  }
  semantic.append(trigger, listbox);
  (config.semanticParent ?? document.body).append(semantic);
  let value: Value | undefined;
  let placement: SelectBounds | undefined;
  const placeholder = { label: config.placeholder ?? "Select…" };
  let displayed: SelectContent = placeholder;
  let contextKey: unknown;
  let disabled = true;
  let focusOnTap = false;
  let hovered = false;
  let hoveredOption: number | undefined;
  let offset = 0;
  let pressed: Press | undefined;

  let measuredOptions = "",
    optionWidth = 0;
  let measuredShaper: ShapeLabel | undefined;
  function fieldBounds(
    style?: ReturnType<typeof resolveSelectSize>,
  ): Rect | undefined {
    if (!placement) return undefined;
    return {
      ...placement,
      width:
        placement.width ??
        (iconOnly
          ? placement.height
          : measureSelectWidth(
              content(displayed),
              style ?? resolveSelectSize(config.labelStyle),
              config.labelShaper?.(),
            )),
    };
  }
  function layout(style = resolveSelectSize(config.labelStyle)) {
    const key = `${style.font},${fontMetricsRevision},${uiLabelMetricsRevision},${metricsRevision()},${showIcons()}`;
    const shapeLabel = config.labelShaper?.();
    if (measuredOptions !== key || measuredShaper !== shapeLabel) {
      optionWidth = 0;
      for (const option of options) {
        optionWidth = Math.max(
          optionWidth,
          measureSelectWidth(content(option), style, shapeLabel),
        );
      }
      measuredOptions = key;
      measuredShaper = shapeLabel;
    }
    const scale = surfaceScale();
    const viewport = config.popupViewport?.() ?? {
      x: 0,
      y: 0,
      width: surface.clientWidth / scale,
      height: surface.clientHeight / scale,
    };
    return layoutSelectPopup(
      fieldBounds(style)!,
      viewport,
      options.length,
      offset,
      style.height,
      optionWidth,
    );
  }
  function sync(): void {
    semantic.hidden = !placement;
    trigger.hidden = !placement;
    trigger.disabled = disabled || !placement || !options.length;
    trigger.value = value ?? "";
    const option = options.find((option) => option.value === value);
    displayed =
      option ??
      (value !== undefined && config.labelForUnlistedValue
        ? { label: config.labelForUnlistedValue(value) }
        : placeholder);
    trigger.textContent = displayed.label;
    trigger.setAttribute("aria-expanded", String(interaction.state.opened));
    listbox.hidden = !interaction.state.opened;
    if (!interaction.state.opened)
      trigger.removeAttribute("aria-activedescendant");
    optionElements.forEach((element, index) =>
      element.setAttribute(
        "aria-selected",
        String(options[index].value === value),
      ),
    );
  }
  function release(): Press | undefined {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId))
      surface.releasePointerCapture(previous.pointerId);
    return previous;
  }
  function focusTrigger(): void {
    trigger.focus({ preventScroll: true });
  }
  function close(focus = false): void {
    focusOnTap = false;
    if (interaction.state.opened) interaction.send({ _tag: "Close" });
    hoveredOption = undefined;
    optionFills.clear();
    release();
    sync();
    if (iconOnly && optionElements.length) replaceOptionElements(false);
    if (focus && !trigger.disabled) focusTrigger();
  }
  function syncHighlight(reveal: boolean): void {
    const { active } = interaction.state;
    if (reveal) {
      // Keyboard navigation paints the active descendant in the same frame.
      optionFills.clear();
      const { scroll, rowHeight } = layout();
      offset = clampScrollOffset(
        scrollToReveal(
          scroll.offset,
          active * rowHeight,
          rowHeight,
          scroll.viewport.height,
        ),
        scroll.contentHeight,
        scroll.viewport.height,
      );
    }
    trigger.setAttribute("aria-activedescendant", optionElements[active].id);
  }
  function highlight(index: number, reveal = true): void {
    const next = Math.max(0, Math.min(options.length - 1, index));
    const previous = interaction.state;
    interaction.send({ _tag: "Highlight", index: next, pointer: !reveal });
    if (reveal || previous !== interaction.state) syncHighlight(reveal);
  }
  function open(pointerType?: string): void {
    if (trigger.disabled || interaction.state.opened) return;
    const owner = contextKey;
    config.onOpen?.();
    if (trigger.disabled || owner !== contextKey) return;
    const index = Math.max(
      0,
      options.findIndex((option) => option.value === value),
    );
    if (iconOnly) replaceOptionElements(true);
    interaction.send({ _tag: "Open", index });
    if (!pointerType) fieldFills.clear();
    offset = 0;
    syncHighlight(true);
    sync();
    // A tap gives the surface focus after pointerup. Wait for its click before transferring focus.
    focusOnTap = pointerType === "touch" && document.activeElement !== trigger;
    if (!focusOnTap) focusTrigger();
  }
  function commit(index: number): void {
    const option = options[index];
    if (!interaction.state.opened || trigger.disabled || !option) return;
    const changed = option.value !== value;
    value = option.value;
    close(true);
    if (changed) interaction.pick(option.value);
  }
  function pointFromEvent(event: MouseEvent): Point {
    const rect = surface.getBoundingClientRect();
    const scale = surfaceScale();
    return {
      x:
        ((event.clientX - rect.left) * surface.clientWidth) /
        (rect.width * scale),
      y:
        ((event.clientY - rect.top) * surface.clientHeight) /
        (rect.height * scale),
    };
  }
  function hitPopup(point: Point): boolean {
    return (
      interaction.state.opened && containsFieldPoint(layout().panel, point)
    );
  }
  function hit(point: Point): boolean {
    const bounds = fieldBounds();
    return !!bounds && (containsFieldPoint(bounds, point) || hitPopup(point));
  }

  trigger.addEventListener(
    "click",
    () => {
      if (interaction.state.opened) close();
      else open();
    },
    { signal: events.signal },
  );
  trigger.addEventListener("blur", () => close(), { signal: events.signal });
  window.addEventListener("blur", () => close(), { signal: events.signal });
  window.addEventListener(
    "click",
    () => {
      if (focusOnTap) {
        focusOnTap = false;
        focusTrigger();
      }
    },
    { capture: true, signal: events.signal },
  );
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (
        interaction.state.opened &&
        !semantic.contains(event.target as Node) &&
        !hit(pointFromEvent(event))
      )
        close();
    },
    { signal: events.signal, capture: true },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        trigger.disabled ||
        document.activeElement !== trigger ||
        event.isComposing ||
        event.defaultPrevented
      )
        return;
      if (event.key === "Tab") {
        close();
        return;
      }
      if (event.ctrlKey || event.metaKey) {
        close();
        return;
      }
      if (event.altKey && event.key !== "ArrowDown" && event.key !== "ArrowUp")
        return;
      const { search, searchTime } = interaction.state;
      const navigation = [
        "ArrowDown",
        "ArrowUp",
        "Home",
        "End",
        "PageDown",
        "PageUp",
      ];
      if (event.key === "Escape") {
        if (!interaction.state.opened) return;
        close();
      } else if (
        event.key === "Enter" ||
        (event.key === " " &&
          (!search || Date.now() - searchTime > SELECT_TYPEAHEAD_TIMEOUT))
      ) {
        if (interaction.state.opened) commit(interaction.state.active);
        else open();
      } else if (navigation.includes(event.key)) {
        const wasOpen = interaction.state.opened;
        open();
        if (!interaction.state.opened) return;
        interaction.send({ _tag: "ClearSearch" });
        if (event.altKey && event.key === "ArrowUp")
          commit(interaction.state.active);
        else if (event.key === "Home") highlight(0);
        else if (event.key === "End") highlight(options.length - 1);
        else if (wasOpen)
          highlight(
            interaction.state.active +
              (event.key === "ArrowDown"
                ? 1
                : event.key === "ArrowUp"
                  ? -1
                  : event.key === "PageDown"
                    ? 8
                    : -8),
          );
      } else if (event.key.length === 1 && !event.altKey) {
        open();
        if (!interaction.state.opened) return;
        interaction.send({
          _tag: "Typeahead",
          key: event.key,
          time: Date.now(),
          labels,
        });
        if (interaction.state.matched) syncHighlight(true);
      } else return;
      event.preventDefault();
      event.stopPropagation();
    },
    { signal: events.signal, capture: true },
  );
  sync();

  /** A catalog specimen can pin a visual state while the live control retains its real focus and selection. */
  function fieldLayers(
    state: SelectFieldState = {},
    viewport?: Rect,
  ): UiLayer[] {
    const style = resolveSelectSize(config.labelStyle);
    const bounds = fieldBounds(style);
    if (!bounds) return [];
    const clip = viewport ? intersectRects(bounds, viewport) : bounds;
    if (!clip) {
      fieldFills.clear();
      return [];
    }
    const focused =
      !trigger.disabled && (state.focused || trigger.matches(":focus-visible"));
    const layer = renderSelectField(
      config.id,
      bounds,
      content(displayed),
      {
        disabled: trigger.disabled,
        focused,
        hovered: state.hovered || hovered,
        opened: interaction.state.opened,
        pressed: !state.hovered && hovered && pressed?.part === "field",
      },
      style,
      config.cornerRadius,
      config.labelShaper?.(),
      state.hovered ? undefined : fieldFills,
      config.iconOnlyFallback,
    );
    // Keep text and icons inside the field while allowing its halo to reach the surrounding viewport.
    return focused
      ? [
          {
            rectangles: layer.rectangles,
            icons: [],
            labels: [],
            clip: viewport,
          },
          { ...layer, rectangles: [], clip },
        ]
      : [{ ...layer, clip }];
  }

  return {
    trigger,
    get fieldBounds() {
      return fieldBounds();
    },
    get isOpen() {
      return interaction.state.opened;
    },
    get appearance(): SelectFieldAppearance {
      return {
        disabled: trigger.disabled,
        opened: interaction.state.opened,
        hovered,
        pressed: hovered && pressed?.part === "field",
        focused: trigger.matches(":focus-visible"),
      };
    },
    get popupBounds() {
      return interaction.state.opened ? layout().panel : undefined;
    },
    get pointerId() {
      return pressed?.pointerId;
    },
    hit,
    hitPopup,
    close,
    clearHover(): void {
      hovered = false;
      hoveredOption = undefined;
    },
    setOptions(next: readonly SelectOption<Value>[]): void {
      if (options === next) return;
      close();
      options = next;
      labels = next.map(({ label }) => label);
      if (!iconOnly) replaceOptionElements(true);
      measuredOptions = "";
      sync();
    },
    update(
      nextValue: Value | undefined,
      nextBounds: SelectBounds | undefined,
      nextDisabled = false,
      nextContextKey?: unknown,
    ): void {
      // An inspector updates geometry every frame. Moving a field or its menu
      // does not change its accessible name, options, value or focus state.
      if (
        value === nextValue &&
        disabled === nextDisabled &&
        contextKey === nextContextKey &&
        !!placement === !!nextBounds
      ) {
        placement = nextBounds;
        if (interaction.state.opened) offset = layout().scroll.offset;
        return;
      }
      close();
      if (!nextBounds || nextDisabled || contextKey !== nextContextKey) {
        fieldFills.clear();
        hovered = false;
      }
      value = nextValue;
      placement = nextBounds;
      disabled = nextDisabled;
      contextKey = nextContextKey;
      sync();
    },
    handlePointer(event: PointerEvent): boolean {
      if (pressed && event.pointerId !== pressed.pointerId) return true;
      if (event.type === "lostpointercapture" && !pressed) return false;
      const point = pointFromEvent(event);
      const bounds = fieldBounds();
      hovered = !!bounds && containsFieldPoint(bounds, point);
      const insidePopup = hitPopup(point);
      const current = interaction.state.opened ? layout() : undefined;
      const index =
        current && insidePopup ? selectOptionAt(current, point) : undefined;
      hoveredOption = index;
      if (
        pressed &&
        (["pointercancel", "lostpointercapture"].includes(event.type) ||
          (event.type === "pointermove" && !(event.buttons & 1)))
      ) {
        if (event.type !== "pointermove") {
          hovered = false;
          hoveredOption = undefined;
        }
        release();
        return true;
      }
      if (
        pressed?.part === "scroll" &&
        current &&
        (event.type === "pointermove" || event.type === "pointerup")
      ) {
        offset = scrollOffsetFromThumb(current.scroll, point.y - pressed.grab!);
      } else if (index !== undefined && event.type === "pointermove")
        highlight(index, false);
      if (hovered || insidePopup || pressed)
        surface.style.cursor =
          !trigger.disabled && (hovered || index !== undefined)
            ? "pointer"
            : "default";
      if (event.type === "pointerdown" && (hovered || insidePopup)) {
        if (trigger.disabled || !event.isPrimary || event.button !== 0)
          return true;
        // Preserve the trigger's focus during menu selection and scrollbar drags.
        // A new focus goes through the browser's normal pointer action before open() transfers it.
        if (document.activeElement === trigger) event.preventDefault();
        const grab = insidePopup
          ? scrollbarGrab(current?.scroll, point)
          : undefined;
        if (grab !== undefined && current) {
          pressed = { pointerId: event.pointerId, part: "scroll", grab };
          offset = scrollOffsetFromThumb(current.scroll, point.y - grab);
        } else
          pressed = {
            pointerId: event.pointerId,
            part: insidePopup ? "option" : "field",
            index,
          };
        surface.setPointerCapture(event.pointerId);
        return true;
      }
      if (event.type === "pointerup" && pressed) {
        const onField = hovered;
        const previous = release()!;
        if (previous.part === "field" && onField) {
          if (interaction.state.opened) close();
          else open(event.pointerType);
        } else if (
          previous.part === "option" &&
          index !== undefined &&
          index === previous.index
        )
          commit(index);
        return true;
      }
      return hovered || insidePopup || !!pressed;
    },
    handleWheel(event: WheelEvent): boolean {
      if (!hitPopup(pointFromEvent(event))) return false;
      event.preventDefault();
      if (!event.ctrlKey && !event.metaKey) {
        const { scroll, rowHeight } = layout();
        const delta =
          event.deltaY *
          (event.deltaMode === 1
            ? rowHeight
            : event.deltaMode === 2
              ? scroll.viewport.height
              : 1 / surfaceScale());
        offset = clampScrollOffset(
          scroll.offset + delta,
          scroll.contentHeight,
          scroll.viewport.height,
        );
      }
      return true;
    },
    fieldLayers,
    get layers(): UiLayer[] {
      return fieldLayers();
    },
    get popupLayers(): UiLayer[] {
      if (!interaction.state.opened) return [];
      const style = resolveSelectSize(config.labelStyle);
      const current = layout(style);
      const shapeLabel = config.labelShaper?.();
      const visible = new Set<string>();
      const layers: UiLayer[] = [
        {
          rectangles: [
            surfaceRect(`${config.id}-select-popup`, current.panel, 6, "panel"),
          ],
          labels: [],
          icons: [],
        },
      ];
      for (const { index, bounds: row } of current.rows) {
        const option = options[index];
        const selected = option.value === value;
        const id = `${config.id}-row-${index}`;
        visible.add(id);
        layers.push({
          ...renderListRow(
            {
              id,
              bounds: row,
              label: option.label,
              icon: showIcons() ? option.icon : undefined,
              style,
              motion: optionFills,
              shapeLabel,
              trailingIcon: selected ? "check" : undefined,
              reserveTrailingIcon: true,
              trailingIconColor: themeColor("accent"),
            },
            {
              pressed:
                pressed?.part === "option" &&
                pressed.index === index &&
                hoveredOption === index,
              hovered:
                index ===
                (interaction.state.pointerHighlight
                  ? hoveredOption
                  : interaction.state.active),
            },
          ),
          clip: current.scroll.viewport,
        });
      }
      optionFills.retain(visible);
      if (current.scroll.thumb)
        layers.push({
          rectangles: renderScrollbar(
            `${config.id}-scrollbar`,
            current.scroll,
            themeColor("text-muted"),
          ),
          labels: [],
          icons: [],
        });
      return layers;
    },
    destroy(): void {
      events.abort();
      optionEvents.abort();
      release();
      fieldFills.clear();
      optionFills.clear();
      semantic.remove();
    },
  };
}
