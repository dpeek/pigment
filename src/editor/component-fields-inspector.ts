import {
  CHECKBOX_LABEL_LIMIT,
  type CheckboxComponentProps,
} from "../checkbox-component.ts";
import {
  TEXT_INPUT_LABEL_LIMIT,
  TEXT_INPUT_MODES,
  type TextInputComponentProps,
  type TextInputMode,
} from "../text-input-component.ts";
import {
  BUTTON_LABEL_LIMIT,
  BUTTON_STYLES,
  type ButtonComponentProps,
  type ButtonStyle,
} from "../button-component.ts";
import {
  fieldShowsLabel,
  type FieldComponentProps,
} from "../field-component.ts";
import type { Point, Rect } from "../core/geometry.ts";
import { box, column, row } from "../core/layout.ts";
import type { Motion } from "../core/motion.ts";
import type { IconId } from "../icons/index.ts";
import { themeColor } from "../theme.ts";
import { clipUiLayers, type UiOverlay } from "../ui.ts";
import { createAccordion } from "../ui/accordion.ts";
import { ACCORDION_CONTENT_RADIUS } from "../ui/accordion-layout.ts";
import { createButton } from "../ui/button.ts";
import { createCheckboxInput, renderCheckbox } from "../ui/checkbox.ts";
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
import { resolveSelectSize } from "../ui/select-layout.ts";
import { layoutLabel } from "../ui/text.ts";
import { createTextField } from "../ui/text-field.ts";
import { inspectorLabelStyle } from "../ui/typography.ts";
import {
  editorPanelHit,
  EDITOR_PANEL_GAP,
  layoutComponentInspector,
} from "./panel-layout.ts";
import type { EditorSidebarBounds } from "./toolbar-layout.ts";

const empty: UiOverlay = { rectangles: [], labels: [], icons: [] };
const zero: Rect = { x: 0, y: 0, width: 0, height: 0 };
const modeLabels: Record<TextInputMode, string> = {
  text: "Text",
  email: "Email",
  password: "Password",
};
const styleLabels: Record<ButtonStyle, string> = {
  primary: "Primary",
  secondary: "Secondary",
};

type LabelledControl = { label: string; disabled?: boolean };
type FieldBinding<Props, Value> = {
  read(props: Props): Value;
  write(props: Props, value: Value): Props;
};

function controlFields<Props, Control extends LabelledControl>(
  read: (props: Props) => Control,
  write: (props: Props, change: Partial<LabelledControl>) => Props,
) {
  return {
    label: {
      read: (props: Props) => read(props).label,
      write: (props: Props, label: string) => write(props, { label }),
    },
    disabled: {
      read: (props: Props) => !!read(props).disabled,
      write: (props: Props, disabled: boolean) => write(props, { disabled }),
    },
  };
}

function ownControlFields<Props extends LabelledControl>() {
  return controlFields(
    (props: Props) => props,
    (props, change) => ({ ...props, ...change }),
  );
}

function textInputFields<Props>(
  read: (props: Props) => TextInputComponentProps,
  write: (props: Props, change: Partial<TextInputComponentProps>) => Props,
) {
  return {
    ...controlFields(read, write),
    placeholder: {
      read: (props: Props) => read(props).placeholder ?? "",
      write: (props: Props, placeholder: string) =>
        write(props, { placeholder }),
    },
    choice: {
      id: "mode",
      label: "Input type",
      values: TEXT_INPUT_MODES,
      labels: modeLabels,
      read: (props: Props) => read(props).mode ?? "text",
      write: (props: Props, mode: TextInputMode) => write(props, { mode }),
    },
  };
}

export function createCheckboxInspector(
  surface: HTMLElement,
  parent: HTMLElement,
  save: (id: string, props: CheckboxComponentProps) => void,
  sidebar: () => EditorSidebarBounds,
  motion?: Motion,
) {
  return createComponentFieldsInspector(surface, parent, sidebar, motion, {
    id: "checkbox",
    title: "Checkbox",
    icon: "check",
    labelLimit: CHECKBOX_LABEL_LIMIT,
    save,
    ...ownControlFields<CheckboxComponentProps>(),
    checks: [
      {
        id: "initial-checked",
        label: "Initially checked",
        read: (props) => !!props.initialChecked,
        write: (props, checked) => ({ ...props, initialChecked: checked }),
      },
    ],
  });
}

export function createTextInputInspector(
  surface: HTMLElement,
  parent: HTMLElement,
  save: (id: string, props: TextInputComponentProps) => void,
  sidebar: () => EditorSidebarBounds,
  motion?: Motion,
) {
  return createComponentFieldsInspector(surface, parent, sidebar, motion, {
    id: "text-input",
    title: "Text Input",
    icon: "case-sensitive",
    labelLimit: TEXT_INPUT_LABEL_LIMIT,
    save,
    ...textInputFields(
      (props: TextInputComponentProps) => props,
      (props, change) => ({ ...props, ...change }),
    ),
  });
}

export function createFieldInspector(
  surface: HTMLElement,
  parent: HTMLElement,
  save: (id: string, props: FieldComponentProps) => void,
  sidebar: () => EditorSidebarBounds,
  motion?: Motion,
) {
  return createComponentFieldsInspector(surface, parent, sidebar, motion, {
    id: "field",
    title: "Field",
    icon: "case-sensitive",
    labelLimit: TEXT_INPUT_LABEL_LIMIT,
    save,
    ...textInputFields(
      (props: FieldComponentProps) => props.control.props,
      (props, change) => ({
        ...props,
        control: {
          ...props.control,
          props: { ...props.control.props, ...change },
        },
      }),
    ),
    checks: [
      {
        id: "show-label",
        label: "Show label",
        read: fieldShowsLabel,
        write: (props, showLabel) => ({ ...props, showLabel }),
      },
    ],
  });
}

export function createButtonInspector(
  surface: HTMLElement,
  parent: HTMLElement,
  save: (id: string, props: ButtonComponentProps) => void,
  sidebar: () => EditorSidebarBounds,
  motion?: Motion,
) {
  return createComponentFieldsInspector(surface, parent, sidebar, motion, {
    id: "button",
    title: "Button",
    icon: "square-mouse-pointer",
    labelLimit: BUTTON_LABEL_LIMIT,
    save,
    ...ownControlFields<ButtonComponentProps>(),
    choice: {
      id: "style",
      label: "Style",
      values: BUTTON_STYLES,
      labels: styleLabels,
      read: (props) => props.style ?? "primary",
      write: (props, style) => ({ ...props, style }),
    },
  });
}

type Options<Props, Choice extends string> = {
  id: string;
  title: string;
  icon: IconId;
  labelLimit: number;
  label: FieldBinding<Props, string>;
  disabled: FieldBinding<Props, boolean>;
  save(id: string, props: Props): void;
  checks?: {
    id: string;
    label: string;
    read(props: Props): boolean;
    write(props: Props, value: boolean): Props;
  }[];
  placeholder?: {
    read(props: Props): string;
    write(props: Props, value: string): Props;
  };
  choice?: {
    id: string;
    label: string;
    values: readonly Choice[];
    labels: Record<Choice, string>;
    read(props: Props): Choice;
    write(props: Props, value: Choice): Props;
  };
};

function createComponentFieldsInspector<Props, Choice extends string>(
  surface: HTMLElement,
  parent: HTMLElement,
  sidebar: () => EditorSidebarBounds,
  motion: Motion | undefined,
  options: Options<Props, Choice>,
) {
  const events = new AbortController();
  const { signal } = events;
  const prefix = `editor-${options.id}`;
  let node: { id: string; props: Props } | undefined;
  let disabled = true;
  let offset = 0;
  let current: ReturnType<typeof layoutComponentInspector> | undefined;
  let drag: { id: number; grab: number } | undefined;
  const accordion = createAccordion(parent, {
    id: `${prefix}-panel-trigger`,
    label: options.title,
    icon: options.icon,
    labelStyle: inspectorLabelStyle,
    initiallyExpanded: true,
    viewportWidth: () => surface.clientWidth,
    surfaceId: `ui-${options.id}-inspector`,
    shadow: "panel",
    motion,
    ownsPopoverEvent: (event) =>
      event.type === "keydown" && textFields.some(({ field }) => field.editing),
    onChange(expanded) {
      if (!expanded) {
        for (const { field } of textFields) field.finish(true);
        release();
      }
      refresh();
    },
  });
  const { content, trigger } = accordion;
  content.classList.add("component-inspector-content");
  const error = document.createElement("output");
  error.className = "visually-hidden";
  error.setAttribute("aria-live", "polite");
  content.append(error);
  const textFields = [
    { id: "label", label: "Label", required: true, ...options.label },
    ...(options.placeholder
      ? [
          {
            id: "placeholder",
            label: "Placeholder",
            required: false,
            ...options.placeholder,
          },
        ]
      : []),
  ].map(({ id, label, required, read, write }) => ({
    id,
    label,
    read,
    field: createTextField(content, {
      id: `${prefix}-${id}`,
      label,
      maxLength: options.labelLimit,
      required,
      onCommit: (value) => apply((props) => write(props, value)),
    }),
  }));
  const choice = options.choice;
  const choices = choice
    ? choice.values.map((value) => {
        const button = createButton(() =>
          apply((props) => choice.write(props, value)),
        );
        button.element.id = `${prefix}-${choice.id}-${value}`;
        content.append(button.element);
        return {
          value,
          button,
          label: choice.labels[value],
          accessibleLabel: `${choice.label} ${choice.labels[value]}`,
        };
      })
    : [];
  const checks = [
    ...(options.checks ?? []),
    { id: "disabled", label: "Disabled", ...options.disabled },
  ].map(({ id, label, read, write }) => {
    const hit = document.createElement("label");
    hit.className = "component-inspector-check";
    const input = createCheckboxInput(
      `${prefix}-${id}`,
      hit,
      (checked) => apply((props) => write(props, checked)),
      signal,
    );
    input.setAttribute("aria-label", label);
    content.append(hit);
    return { id, label, read, hit, input };
  });

  function apply(change: (props: Props) => Props): void {
    if (!node || disabled) return;
    try {
      options.save(node.id, change(node.props));
      error.value = "";
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause);
      refresh();
    }
  }
  function release(): void {
    const previous = drag;
    drag = undefined;
    if (previous && surface.hasPointerCapture(previous.id))
      surface.releasePointerCapture(previous.id);
  }
  function at(event: MouseEvent): Point {
    const bounds = surface.getBoundingClientRect();
    return {
      x:
        ((event.clientX - bounds.left) * surface.clientWidth) /
        (bounds.width || 1),
      y:
        ((event.clientY - bounds.top) * surface.clientHeight) /
        (bounds.height || 1),
    };
  }
  function refresh(): void {
    if (!node) {
      current = undefined;
      accordion.update(undefined);
      for (const { field } of textFields)
        field.update("", undefined, zero, true);
      for (const { button, label, accessibleLabel } of choices)
        button.update({ bounds: zero, label, accessibleLabel });
      for (const { hit, input } of checks) {
        hit.hidden = true;
        input.disabled = true;
      }
      return;
    }
    const height = resolveSelectSize(inspectorLabelStyle).height;
    const tree = column(
      [
        ...textFields.map(({ id }) =>
          row(
            [
              box(`${id}-caption`, { width: 100, height }),
              box(id, { width: "fill", height }),
            ],
            { width: "fill", gap: 6 },
          ),
        ),
        ...(choices.length
          ? [
              row(
                choices.map(({ value }) =>
                  box(value, { width: "fill", height }),
                ),
                { width: "fill", gap: 4 },
              ),
            ]
          : []),
        ...checks.map(({ id }) => box(id, { width: "fill", height })),
      ],
      { width: "fill", gap: 6, padding: { left: 4, right: 4, bottom: 4 } },
    );
    const layout = (current = layoutComponentInspector(
      sidebar(),
      offset,
      accordion.expansion,
      tree,
      height,
    ));
    offset = layout.scroll.offset;
    accordion.update(
      layout.header,
      layout.header,
      undefined,
      layout.panel,
      layout.popover,
    );
    const clip = layout.clip ?? layout.body;
    const show = !!layout.clip && accordion.expanded;
    for (const { id, field, read } of textFields)
      field.update(
        read(node.props),
        show ? layout.bounds(id) : undefined,
        clip,
        disabled,
        node.id,
      );
    for (const { value, button, label, accessibleLabel } of choices) {
      const bounds = show ? layout.bounds(value) : zero;
      button.update({
        bounds,
        label,
        accessibleLabel,
        labelStyle: inspectorLabelStyle,
        cornerRadius: ACCORDION_CONTENT_RADIUS,
        selected: choice?.read(node.props) === value,
        disabled,
      });
      button.element.style.pointerEvents =
        !button.element.disabled && fieldFitsClip(bounds, clip)
          ? "auto"
          : "none";
    }
    for (const { id, hit, input, read } of checks) {
      const area = layout.bounds(id);
      hit.hidden = !show;
      input.disabled = !show || disabled;
      input.checked = read(node.props);
      Object.assign(hit.style, {
        left: area.x + "px",
        top: area.y + "px",
        width: area.width + "px",
        height: area.height + "px",
        pointerEvents:
          !input.disabled && fieldFitsClip(area, clip) ? "auto" : "none",
      });
    }
  }
  for (const { input, id } of [
    ...textFields.map(({ id, field }) => ({ id, input: field.input })),
    ...choices.map(({ value, button }) => ({
      id: value,
      input: button.element,
    })),
    ...checks,
  ]) {
    input.addEventListener(
      "focus",
      () => {
        if (!current) return;
        const { scroll } = current;
        const bounds = current.bounds(id);
        offset = scrollToReveal(
          scroll.offset,
          offset + bounds.y - scroll.viewport.y,
          bounds.height,
          scroll.viewport.height,
        );
        refresh();
      },
      { signal },
    );
  }
  function handleWheel(event: WheelEvent): boolean {
    if (!current || !editorPanelHit(current, at(event))) return false;
    event.preventDefault();
    if (!disabled && accordion.expanded && !event.ctrlKey && !event.metaKey) {
      const { scroll } = current;
      offset = clampScrollOffset(
        offset +
          event.deltaY *
            (event.deltaMode === 1
              ? 36
              : event.deltaMode === 2
                ? scroll.viewport.height
                : 1),
        scroll.contentHeight,
        scroll.viewport.height,
      );
      refresh();
    }
    return true;
  }
  trigger.addEventListener("wheel", handleWheel, { signal, passive: false });
  content.addEventListener("wheel", handleWheel, { signal, passive: false });
  window.addEventListener("blur", release, { signal });
  return {
    trigger,
    content,
    get bottom() {
      return (
        current && current.panel.y + current.panel.height + EDITOR_PANEL_GAP
      );
    },
    update(next: { id: string; props: Props } | undefined, blocked: boolean) {
      if (!node && !next) return;
      if (node?.id !== next?.id) {
        offset = 0;
        error.value = "";
        release();
      }
      node = next;
      disabled = blocked;
      refresh();
    },
    hit(point: Point) {
      return !!current && editorPanelHit(current, point);
    },
    handleWheel,
    clearHover() {},
    handlePointer(event: PointerEvent): boolean {
      if (!current) return false;
      const point = at(event);
      if (drag) {
        if (drag.id !== event.pointerId) return true;
        if (event.type === "pointermove" || event.type === "pointerup") {
          offset = scrollOffsetFromThumb(current.scroll, point.y - drag.grab);
          refresh();
        }
        if (event.type !== "pointermove" || !event.buttons) release();
        return true;
      }
      if (!editorPanelHit(current, point)) return false;
      surface.style.cursor = "default";
      if (
        event.type === "pointerdown" &&
        event.isPrimary &&
        event.button === 0
      ) {
        event.preventDefault();
        surface.focus({ preventScroll: true });
        const grab = scrollbarGrab(current.scroll, point);
        if (
          !disabled &&
          accordion.expanded &&
          grab !== undefined &&
          containsFieldPoint(current.body, point)
        ) {
          drag = { id: event.pointerId, grab };
          surface.setPointerCapture(event.pointerId);
          offset = scrollOffsetFromThumb(current.scroll, point.y - grab);
          refresh();
        }
      }
      return true;
    },
    get overlay(): UiOverlay {
      if (!current) return empty;
      const panel = accordion.layer;
      const { bounds, clip, scroll, body } = current;
      if (!clip || !accordion.expanded) return panel;
      const layers = clipUiLayers(
        [
          ...textFields.flatMap(({ id, label, field }) => {
            const caption = bounds(`${id}-caption`);
            const text = layoutLabel(
              {
                text: label,
                font: inspectorLabelStyle.font,
                color: themeColor("text-muted"),
                x: caption.x + 3,
                y: caption.y + caption.height / 2,
              },
              undefined,
              caption.width - 6,
            );
            return [
              { rectangles: [], icons: [], labels: [text] },
              ...field.layers,
            ];
          }),
          ...choices.map(({ button }) => button.render()),
          ...checks.map(({ id, label, hit, input }) =>
            renderCheckbox(
              { id: input.id, bounds: bounds(id), label },
              {
                checked: input.checked,
                disabled,
                focused: input.matches(":focus-visible"),
                hovered: hit.matches(":hover"),
                pressed: hit.matches(":active"),
              },
            ),
          ),
        ],
        clip,
      );
      return {
        ...panel,
        layers: [
          ...layers,
          {
            rectangles: renderScrollbar(
              `ui-${options.id}-inspector-scrollbar`,
              scroll,
            ),
            icons: [],
            labels: [],
            clip: body,
          },
        ],
      };
    },
    destroy() {
      events.abort();
      release();
      for (const { field } of textFields) field.destroy();
      for (const { button } of choices) button.destroy();
      accordion.destroy();
    },
  };
}
