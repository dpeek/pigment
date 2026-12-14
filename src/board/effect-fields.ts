import { Effect, Exit, Schema, Scope } from "effect";
import { Renderer, UiSchema } from "effect/ui";
import { BrowserHost, Html } from "effect/ui/html";
import { Checkbox, Input } from "effect/ui/kit";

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
  props: Schema.Struct({ disabled: Schema.Boolean }),
  model: Schema.Struct({ value: Schema.String }),
  message: TextInputMessage,
}).make({
  init: () => ({ value: "" }),
  update: { Edited: ($, { value }) => $.evolve({ value }) },
  view: (h, model) =>
    Input(h, {
      props: { value: model.value, disabled: h.props.disabled },
      onUpdate: ({ value }) => TextInputMessage.Edited({ value }),
    }),
});

type NativeField = HTMLButtonElement | HTMLInputElement;

/** Each kit field renders one accessible control. Pigment owns its placement and draws its appearance. */
function mountField<Root>(
  field: NativeField,
  tag: "button" | "input",
  invalidate: () => void,
  mount: (
    container: object,
  ) => Effect.Effect<Root, never, Renderer.Renderer | Scope.Scope | Html.Host>,
) {
  const container = {};
  const scope = Scope.makeUnsafe();
  const listeners = new AbortController();
  let parent: object | undefined;
  let events: Pick<Renderer.Events, "handlers" | "dispatch"> | undefined;

  const host: Renderer.Host<object> = {
    elements: [Html.name],
    controlled: new Set(["value"]),
    runsMounts: false,
    createElement(name) {
      if (name !== tag)
        throw new Error(
          `Expected a single ${tag} for the board field, got ${name}`,
        );
      return field;
    },
    createText() {
      throw new Error("Board fields have no native text children");
    },
    setText() {},
    setAttr(_, name, value) {
      if (value === undefined) field.removeAttribute(name);
      else field.setAttribute(name, value);
    },
    setProp(_, name, value) {
      if (name === "disabled") field.disabled = value === true;
      // Writing a value the browser already has would interfere with its selection and IME.
      if (
        name === "value" &&
        typeof value === "string" &&
        field.value !== value
      )
        field.value = value;
    },
    insertBefore(nextParent) {
      parent = nextParent;
    },
    remove() {
      parent = undefined;
    },
    parentOf: (node) => (node === field ? parent : undefined),
    nextOf: () => undefined,
    setEvents(_, handlers, dispatch) {
      events = { handlers, dispatch };
    },
    commit: invalidate,
  };

  for (const type of tag === "input" ? ["input"] : ["click", "keydown"]) {
    field.addEventListener(
      type,
      (event) => {
        if (!events || field.hidden || field.disabled) return;
        const handler = events.handlers[type];
        if (!handler) return;
        events.dispatch(
          type,
          handler,
          { value: field.value, key: (event as KeyboardEvent).key },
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

export function mountBoardTextInput(
  field: HTMLInputElement,
  disabled: boolean,
  invalidate: () => void,
) {
  return mountField(field, "input", invalidate, (container) =>
    Renderer.mount(TextInputOwner, { disabled }, container, { head: false }),
  );
}
