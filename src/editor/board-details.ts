import {
  profilePath,
  publicTag,
  submissionLimits,
} from "../board/community.ts";
import { layoutDetailText } from "../board/detail-text.ts";
import type { Rect } from "../core/geometry.ts";
import type { Scene } from "../scene.ts";
import { themeColor } from "../theme.ts";
import { clipUiLayers, type UiLayer } from "../ui.ts";
import { ACCORDION_CONTENT_RADIUS } from "../ui/accordion-layout.ts";
import { createButton, measureButton, renderButton } from "../ui/button.ts";
import { fieldFitsClip } from "../ui/numeric-field-layout.ts";
import { createTextField } from "../ui/text-field.ts";
import { inspectorLabelStyle } from "../ui/typography.ts";
import type { layoutPropertiesPanel } from "./properties-layout.ts";
import type { EditorActions } from "./view.ts";

type Details = ReturnType<typeof layoutPropertiesPanel>["details"];
const labels = {
  title: "Title",
  description: "Description",
  tags: "Tags",
};
const statusText = {
  pending: "In review",
  published: "Published",
  rejected: "Declined",
};
const zero = { x: 0, y: 0, width: 0, height: 0 };

/** Board-only controls in the canvas inspector, below its background paint. */
export function createBoardDetails(
  parent: HTMLElement,
  actions: NonNullable<EditorActions["boardDetails"]>,
  reveal: (row: Rect) => void,
  wheel: (event: WheelEvent) => void,
  signal: AbortSignal,
) {
  const group = document.createElement("div");
  parent.append(group);
  const title = createTextField(group, {
    id: "editor-board-title",
    label: labels.title,
    maxLength: submissionLimits.title,
    onCommit: (value) =>
      actions.change("title", value.replace(/\p{Cc}/gu, "").trim()),
  });
  const description = document.createElement("textarea");
  description.id = "editor-board-description";
  description.className = "gpu-text-field";
  description.setAttribute("aria-label", labels.description);
  description.maxLength = submissionLimits.description;
  description.style.font = inspectorLabelStyle.font;
  description.style.lineHeight = inspectorLabelStyle.lineHeight + "px";
  const tag = createButton(actions.publicTag.open);
  const creator = createButton(() => {
    if (actions.creator) location.assign(profilePath(actions.creator));
  });
  creator.element.id = "editor-board-creator";
  creator.element.setAttribute("role", "link");
  tag.element.id = "editor-board-public";
  tag.element.setAttribute("aria-haspopup", "dialog");
  group.append(description, creator.element, tag.element);
  let chip = zero;
  let status = "";
  let bounds: Details;
  let clip = zero;
  let value = "";
  let editing = false;
  let disabled = false;

  description.onfocus = () => {
    editing = true;
  };
  description.onblur = () => {
    if (!editing) return;
    editing = false;
    const next = description.value.replace(/(?!\n)\p{Cc}/gu, "").trim();
    if (next !== value) actions.change("description", next);
    description.value = value;
    description.scrollTop = 0;
  };
  description.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") description.value = value;
    else if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    event.stopPropagation();
    description.blur();
  };
  group.addEventListener(
    "focusin",
    (event) => {
      if (!bounds) return;
      if (event.target === creator.element) return reveal(bounds.creator);
      const name =
        event.target === title.input
          ? "title"
          : event.target === tag.element
            ? "tags"
            : "description";
      reveal(bounds[name].input);
    },
    { signal },
  );
  group.addEventListener(
    "wheel",
    (event) => {
      if (
        event.target === description &&
        editing &&
        (event.deltaY < 0
          ? description.scrollTop > 0
          : description.scrollTop + description.clientHeight <
            description.scrollHeight)
      )
        return;
      wheel(event);
    },
    { signal, passive: false },
  );
  window.addEventListener(
    "pagehide",
    () => {
      if (
        document.activeElement instanceof HTMLElement &&
        group.contains(document.activeElement)
      )
        document.activeElement.blur();
    },
    { signal },
  );

  return {
    update(
      scene: Scene | undefined,
      layout: Details,
      viewport: Rect,
      blocked: boolean,
    ) {
      bounds = layout;
      clip = viewport;
      disabled = blocked;
      group.hidden = !bounds;
      title.update(scene?.title ?? "", bounds?.title.input, clip, disabled);
      const next = scene?.description ?? "";
      if (!bounds || disabled || next !== value) editing = false;
      value = next;
      if (!editing && description.value !== value) description.value = value;
      const box = bounds?.description.input;
      description.disabled = !box || disabled;
      if (box)
        Object.assign(description.style, {
          left: box.x + "px",
          top: box.y + "px",
          width: box.width + "px",
          height: box.height + "px",
          pointerEvents:
            !disabled && fieldFitsClip(box, clip) ? "auto" : "none",
        });
      const row = bounds?.tags.input ?? zero;
      const username = actions.creator?.username ?? "";
      const area = bounds?.creator ?? zero;
      const creatorChip = {
        ...area,
        width: username
          ? Math.min(
              area.width,
              measureButton({ text: username, labelStyle: inspectorLabelStyle })
                .width + 8,
            )
          : 0,
      };
      creator.update({
        label: username,
        bounds: creatorChip,
        labelStyle: inspectorLabelStyle,
        cornerRadius: area.height / 2,
        disabled,
      });
      creator.element.style.pointerEvents =
        !disabled && fieldFitsClip(creatorChip, clip) ? "auto" : "none";
      chip = { ...row, width: Math.min(row.width, 88) };
      const { state } = actions.publicTag;
      status = state ? statusText[state] : "";
      tag.update({
        label: publicTag,
        accessibleLabel: status ? "public tag, " + status : "Add public tag",
        icon:
          state === "pending"
            ? "clock"
            : state === "published"
              ? "check"
              : "plus",
        selected: state === "published",
        iconSize: 15,
        bounds: chip,
        labelStyle: inspectorLabelStyle,
        cornerRadius: chip.height / 2,
        disabled,
      });
      tag.element.style.pointerEvents =
        !disabled && bounds && fieldFitsClip(chip, clip) ? "auto" : "none";
    },
    get layers(): UiLayer[] {
      const current = bounds;
      if (!current) return [];
      const box = current.description.input;
      const text =
        !editing && value
          ? layoutDetailText(
              value,
              inspectorLabelStyle,
              themeColor(disabled ? "text-muted" : "text"),
              box.x + 4,
              box.y + 6,
              Math.max(1, box.width - 8),
            ).labels
          : [];
      return clipUiLayers(
        [
          {
            labels: (Object.keys(labels) as (keyof typeof labels)[])
              .map((name) => {
                const row = current[name].label;
                return {
                  text: labels[name],
                  x: row.x + 4,
                  y: row.y + row.height / 2,
                  font: inspectorLabelStyle.font,
                  color: themeColor("text-muted"),
                };
              })
              .concat(
                status
                  ? [
                      {
                        text: status,
                        x: chip.x + chip.width + 10,
                        y: chip.y + chip.height / 2,
                        font: inspectorLabelStyle.font,
                        color: themeColor("text-muted"),
                      },
                    ]
                  : [],
              ),
            icons: [],
            rectangles: [
              {
                type: "rect",
                id: description.id,
                ...box,
                cornerRadius: ACCORDION_CONTENT_RADIUS,
                fill: { type: "solid", color: themeColor("field-background") },
                shadow: editing ? "focus" : undefined,
              },
            ],
          },
          ...title.layers,
          { rectangles: [], labels: text, icons: [], clip: box },
          ...[creator, tag].map((button) =>
            button.render((props, state) =>
              renderButton(props, state, {
                surface: { ...themeColor("text"), a: 0.09 },
                hover: { ...themeColor("text"), a: 0.16 },
                pressed: themeColor("pressed"),
                accent: themeColor("accent"),
                text: themeColor("text"),
              }),
            ),
          ),
        ],
        clip,
      );
    },
    destroy() {
      title.destroy();
      creator.destroy();
      tag.destroy();
      group.remove();
    },
  };
}
