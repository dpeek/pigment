import { Effect, Exit, Schema, Scope } from "effect";
import { Renderer, UiSchema } from "effect/ui";
import { BrowserHost, Html } from "effect/ui/html";
import { Button, Checkbox, Field, Input } from "effect/ui/kit";

const ButtonMessage = UiSchema.TaggedEnum({ Pressed: {} });
const ButtonOwner = Html.component({
  name: "BoardButton",
  props: Schema.Struct({ disabled: Schema.Boolean }),
  model: Schema.Struct({}),
  message: ButtonMessage,
  events: ButtonMessage,
}).make({
  init: () => ({}),
  update: { Pressed: ($, event) => $.emit(event) },
  view: (h) =>
    Button(h, {
      props: { disabled: h.props.disabled },
      onPress: ButtonMessage.Pressed(),
    }),
});

const CheckboxMessage = UiSchema.TaggedEnum({
  Toggled: { checked: Schema.Boolean },
});
const CheckboxOwner = Html.component({
  name: "BoardCheckbox",
  props: Schema.Struct({
    initialChecked: Schema.Boolean,
    disabled: Schema.Boolean,
  }),
  model: Schema.Struct({ checked: Schema.Boolean }),
  message: CheckboxMessage,
}).make({
  init: ($) => ({ checked: $.props.initialChecked }),
  update: { Toggled: ($, { checked }) => $.evolve({ checked }) },
  view: (h, model) =>
    Checkbox(h, {
      props: { checked: model.checked, disabled: h.props.disabled },
      onEmit: {
        Toggled: ({ checked }) => CheckboxMessage.Toggled({ checked }),
      },
      view: (checkbox) => checkbox.root(h.button),
    }),
});

const TextInputMessage = UiSchema.TaggedEnum({
  Edited: { value: Schema.String },
});
const TextInputOwner = Html.component({
  name: "BoardTextInput",
  props: Schema.Struct({
    disabled: Schema.Boolean,
    field: Schema.optional(
      Schema.Struct({ id: Schema.String, showLabel: Schema.Boolean }),
    ),
  }),
  model: Schema.Struct({ value: Schema.String }),
  message: TextInputMessage,
}).make({
  init: () => ({ value: "" }),
  update: { Edited: ($, { value }) => $.evolve({ value }) },
  view: (h, model) => {
    const props = { value: model.value, disabled: h.props.disabled };
    const onUpdate = ({ value }: { value: string }) =>
      TextInputMessage.Edited({ value });
    const field = h.props.field;
    if (!field) return Input(h, { props, onUpdate });
    return Field(h, {
      props: { id: field.id, filled: model.value !== "" },
      view: (parts) =>
        parts
          .root(h.div)
          .children(
            field.showLabel && parts.label(h.label),
            Input(h, { element: parts.control(h.input), props, onUpdate }),
          ),
    });
  },
});

type NativeField = HTMLButtonElement | HTMLInputElement;
type NativeFieldParts = { div: HTMLDivElement; label?: HTMLLabelElement };
type HostNode = {
  element?: HTMLElement;
  parent?: HostNode;
  children: HostNode[];
};

/** Apply kit markup and handlers to the native elements placed by Pigment. */
function mountField<Root>(
  field: NativeField,
  tag: "button" | "input",
  invalidate: () => void,
  mount: (
    container: object,
  ) => Effect.Effect<Root, never, Renderer.Renderer | Scope.Scope | Html.Host>,
  parts?: NativeFieldParts,
) {
  const container: HostNode = { children: [] };
  const scope = Scope.makeUnsafe();
  const listeners = new AbortController();
  let events: Pick<Renderer.Events, "handlers" | "dispatch"> | undefined;
  const elements: Record<string, HTMLElement | undefined> = {
    [tag]: field,
    ...parts,
  };

  function remove(node: HostNode): void {
    if (!node.parent) return;
    node.parent.children.splice(node.parent.children.indexOf(node), 1);
    node.parent = undefined;
  }
  const host: Renderer.Host<HostNode> = {
    elements: [Html.name],
    controlled: new Set(["value"]),
    runsMounts: false,
    createElement(name) {
      const element = elements[name];
      if (!element) throw new Error(`Unexpected board field element: ${name}`);
      return { element, children: [] };
    },
    createText() {
      return { children: [] };
    },
    setText() {},
    setAttr({ element }, name, value) {
      if (value === undefined) element?.removeAttribute(name);
      else element?.setAttribute(name, value);
    },
    setProp({ element }, name, value) {
      if (element !== field) return;
      if (name === "disabled") field.disabled = value === true;
      // Writing a value the browser already has would interfere with its selection and IME.
      if (
        name === "value" &&
        typeof value === "string" &&
        field.value !== value
      )
        field.value = value;
    },
    insertBefore(parent, node, before) {
      if (node === before) return;
      remove(node);
      parent.children.splice(
        before ? parent.children.indexOf(before) : parent.children.length,
        0,
        node,
      );
      node.parent = parent;
    },
    remove,
    parentOf: (node) => node.parent,
    nextOf: (node) =>
      node.parent?.children[node.parent.children.indexOf(node) + 1],
    setEvents({ element }, handlers, dispatch) {
      if (element === field) events = { handlers, dispatch };
    },
    commit: invalidate,
  };

  for (const type of tag === "input"
    ? ["input", "focus", "blur"]
    : ["click", "keydown"]) {
    field.addEventListener(
      type,
      (event) => {
        if (!events || (type !== "blur" && (field.hidden || field.disabled)))
          return;
        const handler = events.handlers[type];
        if (!handler) return;
        events.dispatch(
          type,
          handler,
          {
            value: field.value,
            disabled: field.disabled,
            key: (event as KeyboardEvent).key,
          },
          (options) => {
            if (options.preventDefault) event.preventDefault();
          },
        );
      },
      { signal: listeners.signal },
    );
  }

  const root = Effect.runSync(
    mount(container).pipe(
      Effect.provide(Renderer.layer(host)),
      Effect.provideService(Html.Host, BrowserHost.htmlHost),
      Effect.provideService(Scope.Scope, scope),
    ),
  );
  return {
    root,
    destroy() {
      listeners.abort();
      Effect.runSync(Scope.close(scope, Exit.void));
    },
  };
}

export function mountBoardCheckbox(
  field: HTMLButtonElement,
  initialChecked: boolean,
  disabled: boolean,
  invalidate: () => void,
) {
  return mountField(field, "button", invalidate, (container) =>
    Renderer.mount(CheckboxOwner, { initialChecked, disabled }, container, {
      head: false,
    }),
  );
}

export function mountBoardButton(
  field: HTMLButtonElement,
  disabled: boolean,
  invalidate: () => void,
  onPress: () => void,
) {
  return mountField(field, "button", invalidate, (container) =>
    Renderer.mount(ButtonOwner, { disabled }, container, {
      head: false,
      onEmit: onPress,
    }),
  );
}

export function mountBoardTextInput(
  input: HTMLInputElement,
  disabled: boolean,
  invalidate: () => void,
  parts?: NativeFieldParts,
) {
  const field = parts && {
    id: `board-field-${crypto.randomUUID()}`,
    showLabel: !!parts.label,
  };
  return mountField(
    input,
    "input",
    invalidate,
    (container) =>
      Renderer.mount(TextInputOwner, { disabled, field }, container, {
        head: false,
      }),
    parts,
  );
}
