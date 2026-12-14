import { componentPreviewContent } from "../app-layout.ts";
import type { Rect } from "../core/geometry.ts";
import type { Motion } from "../core/motion.ts";
import { createCheckboxInput, renderCheckbox } from "../ui/checkbox.ts";
import {
  layoutScrollContainer,
  scrollToReveal,
} from "../ui/scroll-container.ts";
import { measureSelectWidth } from "../ui/select.ts";
import { resolveSelectSize } from "../ui/select-layout.ts";
import { createPreviewScroller } from "./preview-scroller.ts";
import {
  createPreviewSelects,
  positionPreviewElement,
} from "./preview-selects.ts";
import { createEffectSelect } from "../ui/effect-select.ts";

const options = {
  rectangle: { value: "rectangle", label: "Rectangle", icon: "rectangle" },
  frame: { value: "frame", label: "Frame", icon: "frame" },
  text: { value: "text", label: "Text", icon: "text" },
} as const;

type SelectPreviewShape = keyof typeof options;

export function createSelectPreview(
  surface: HTMLElement,
  viewportBounds: () => Rect,
  motion?: Motion,
) {
  const events = new AbortController();
  const scroller = createPreviewScroller(
    "select-preview-scroll",
    "Select preview",
  );
  const { element } = scroller;
  const popupSurface = document.createElement("div");
  popupSurface.style.cssText =
    "position:absolute;overflow:clip;pointer-events:none;z-index:1";
  popupSurface.hidden = true;
  surface.append(element, popupSurface);

  let active = false;
  const runtime = createEffectSelect<SelectPreviewShape>(
    { value: "rectangle", showIcons: true, disabled: false },
    () => {
      if (active) currentLayout();
    },
  );
  const controls = [
    {
      key: "showIcons",
      id: "select-preview-icons",
      text: "Show icons",
      change: runtime.setIcons,
    },
    {
      key: "disabled",
      id: "select-preview-disabled",
      text: "Disabled",
      change: runtime.setDisabled,
    },
  ].map(({ key, id, text, change }) => {
    const label = document.createElement("label");
    label.style.cssText = "position:absolute;cursor:pointer";
    const input = createCheckboxInput(
      id,
      text,
      (checked) => {
        change(checked);
        currentLayout();
      },
      events.signal,
    );
    label.append(input);
    element.append(label);
    return { key, id, text, label, input };
  });

  const fields = createPreviewSelects<SelectPreviewShape>(
    surface,
    popupSurface,
    [
      {
        id: "select-sample",
        label: "Shape",
        options: Object.values(options),
        semanticParent: element,
        showIcons: () => runtime.model.showIcons,
        interaction: runtime.interaction,
      },
    ],
    (field, clip) => {
      const offset = element.scrollTop;
      element.scrollTop = scrollToReveal(
        offset,
        offset + field.y - clip.y,
        field.height,
        clip.height,
      );
      currentLayout();
    },
    motion,
  );

  function currentLayout() {
    const pane = scroller.viewport(viewportBounds());
    const page = componentPreviewContent(pane);
    const style = resolveSelectSize();
    const fieldTop = page.margin + controls.length * style.height + 16;
    const scroll = layoutScrollContainer(
      pane,
      fieldTop + style.height + page.margin,
      element.scrollTop,
    );
    const y = pane.y - scroll.offset;
    const model = runtime.model;
    const option = options[model.value];
    const width = measureSelectWidth(
      model.showIcons ? option : { label: option.label },
      style,
    );
    const bounds = {
      x: page.left,
      y: y + fieldTop,
      width: Math.min(width, page.width),
      height: style.height,
    };

    scroller.update(scroll);
    if (active) {
      positionPreviewElement(popupSurface, pane);
      surface.dataset.scrollOffset = String(scroll.offset);
    }
    fields.update(
      pane,
      pane,
      [{ bounds, value: model.value, disabled: model.disabled }],
      active,
    );

    const settings = controls.map((control, index) => {
      const { key, label, input } = control;
      const top = page.margin + index * style.height;
      const width = Math.min(page.width, 136);
      positionPreviewElement(label, {
        x: page.left - pane.x,
        y: top,
        width,
        height: style.height,
      });
      const checked = key === "showIcons" ? model.showIcons : model.disabled;
      if (input.checked !== checked) input.checked = checked;
      return {
        ...control,
        checked,
        bounds: { x: page.left, y: y + top, width, height: style.height },
      };
    });
    return { scroll, settings };
  }

  return {
    get scroll() {
      return currentLayout().scroll;
    },
    scrollTo(offset: number) {
      element.scrollTop = offset;
      currentLayout();
    },
    get hasFocus() {
      return element.contains(document.activeElement);
    },
    setActive(value: boolean) {
      active = value;
      element.hidden = popupSurface.hidden = !value;
      if (!value) scroller.cancelDrag();
      currentLayout();
    },
    get overlay() {
      const { scroll, settings } = currentLayout();
      const clip = scroll.viewport;
      const scrollbar = scroller.layer();
      const layers = settings.map(
        ({ id, text, label, input, checked, bounds }) => ({
          ...renderCheckbox(
            { id, bounds, label: text },
            {
              checked,
              hovered: label.matches(":hover"),
              pressed: label.matches(":active"),
              focused: input.matches(":focus-visible"),
            },
          ),
          clip,
        }),
      );
      return {
        rectangles: [],
        labels: [],
        icons: [],
        clip,
        layers: [
          ...layers,
          ...(scrollbar ? [scrollbar] : []),
          ...fields.layers,
        ],
      };
    },
    destroy() {
      events.abort();
      fields.destroy();
      runtime.destroy();
      popupSurface.remove();
      scroller.destroy();
    },
  };
}
