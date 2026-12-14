import { Effect, Exit, Schema, Scope } from "effect";
import { Component, Renderer, UiSchema, type View } from "effect/ui";
import { invalidateAppearance } from "../app-invalidation.ts";
import {
  initialSelectInteraction,
  updateSelectInteraction,
  type SelectInteraction,
  type SelectInteractionState,
} from "./select-interaction.ts";

const Interaction = Schema.Struct({
  opened: Schema.Boolean,
  active: Schema.Number,
  pointerHighlight: Schema.Boolean,
  search: Schema.String,
  searchTime: Schema.Number,
  matched: Schema.Boolean,
});
const SelectMessage = UiSchema.TaggedEnum({
  Open: { index: Schema.Number },
  Close: {},
  Highlight: { index: Schema.Number, pointer: Schema.Boolean },
  ClearSearch: {},
  Typeahead: {
    key: Schema.String,
    time: Schema.Number,
    labels: Schema.Array(Schema.String),
  },
  Pick: { value: Schema.String },
});
const SelectEvents = {
  InteractionChanged: { state: Interaction },
  Picked: { value: Schema.String },
};
const SelectEvent = UiSchema.TaggedEnum(SelectEvents);
const OwnerMessage = UiSchema.TaggedEnum({
  ...SelectEvents,
  SetIcons: { showIcons: Schema.Boolean },
  SetDisabled: { disabled: Schema.Boolean },
});
const OwnerModel = Schema.Struct({
  value: Schema.String,
  showIcons: Schema.Boolean,
  disabled: Schema.Boolean,
});

const vocabulary: View.Vocabulary<{
  Host: Renderer.Renderer;
  Msg: unknown;
  Tags: {};
}> = {
  name: "pigment-select",
  tags: {},
};

const Select = Component.define({
  name: "Select",
  elements: vocabulary,
  props: Schema.Struct({ value: Schema.String, disabled: Schema.Boolean }),
  model: Interaction,
  message: SelectMessage,
  events: SelectEvent,
}).make({
  init: () => initialSelectInteraction,
  update: ($, message) => {
    if (message._tag === "Pick") {
      return $.props.disabled || message.value === $.props.value
        ? $.model
        : $.emit(SelectEvent.Picked({ value: message.value }));
    }
    const state = updateSelectInteraction($.model, message);
    return state === $.model
      ? state
      : $.set(state).emit(SelectEvent.InteractionChanged({ state }));
  },
  view: (h) =>
    h
      .el("select")
      .on("interaction", (message) => message as typeof SelectMessage.Type),
});

const SelectOwner = Component.define({
  name: "SelectOwner",
  props: OwnerModel,
  elements: vocabulary,
  model: OwnerModel,
  message: OwnerMessage,
  events: SelectEvent,
  children: ($) => ({
    select: Component.child(Select, {
      props: { value: $.model.value, disabled: $.model.disabled },
      onEmit: (event) => event,
    }),
  }),
}).make({
  init: ($) => $.props,
  update: {
    InteractionChanged: ($, event) => $.emit(event),
    Picked: ($, event) => $.evolve({ value: event.value }).emit(event),
    SetIcons: ($, { showIcons }) => $.evolve({ showIcons }),
    SetDisabled: ($, { disabled }) => $.evolve({ disabled }),
  },
  view: (h) => h.children.select(),
});

type Node = {
  children: Node[];
  parent?: Node;
  send?: (message: typeof SelectMessage.Type) => void;
};

/** Routes input to the mounted Select and wakes Pigment's frame clock when Effect commits. */
export function createEffectSelect<Value extends string>(
  initial: { value: Value; showIcons: boolean; disabled: boolean },
  onPick: (value: Value) => void,
) {
  const makeNode = (): Node => ({ children: [] });
  const container = makeNode();
  const scope = Scope.makeUnsafe();
  let control: Node | undefined;
  let interactionState: SelectInteractionState = initialSelectInteraction;

  function remove(node: Node) {
    if (!node.parent) return;
    node.parent.children.splice(node.parent.children.indexOf(node), 1);
    node.parent = undefined;
  }

  const host: Renderer.Host<Node> = {
    elements: [vocabulary.name],
    controlled: new Set(),
    runsMounts: false,
    createElement(tag) {
      const node = makeNode();
      if (tag === "select") control = node;
      return node;
    },
    createText: makeNode,
    setText() {},
    setAttr() {},
    setProp() {},
    insertBefore(parent, node, ref) {
      if (node === ref) return;
      remove(node);
      parent.children.splice(
        ref ? parent.children.indexOf(ref) : parent.children.length,
        0,
        node,
      );
      node.parent = parent;
    },
    remove,
    parentOf: (node) => node.parent,
    nextOf: (node) =>
      node.parent?.children[node.parent.children.indexOf(node) + 1],
    setEvents(node, handlers, dispatch) {
      const handler = handlers.interaction;
      node.send =
        handler === undefined
          ? undefined
          : (message) => {
              dispatch("interaction", handler, message);
            };
    },
    commit: invalidateAppearance,
  };

  const root = Effect.runSync(
    Renderer.mount(SelectOwner, initial, container, {
      head: false,
      onEmit(event) {
        // Native focus and capture can dispatch again before the renderer flushes.
        // Publish each child transition synchronously for those handlers and the painter.
        if (event._tag === "InteractionChanged") interactionState = event.state;
        else onPick(event.value as Value);
      },
    }).pipe(
      Effect.provide(Renderer.layer(host)),
      Effect.provideService(Scope.Scope, scope),
    ),
  );

  if (!control) {
    Effect.runSync(Scope.close(scope, Exit.void));
    throw new Error("Select did not mount");
  }
  const node = control;
  const interaction: SelectInteraction<Value> = {
    get state() {
      return interactionState;
    },
    send(message) {
      node.send?.(message);
    },
    pick(value) {
      node.send?.(SelectMessage.Pick({ value }));
    },
  };
  return {
    get model() {
      return root.model()! as {
        readonly value: Value;
        readonly showIcons: boolean;
        readonly disabled: boolean;
      };
    },
    interaction,
    setIcons(showIcons: boolean) {
      root.send(OwnerMessage.SetIcons({ showIcons }));
    },
    setDisabled(disabled: boolean) {
      root.send(OwnerMessage.SetDisabled({ disabled }));
    },
    destroy() {
      Effect.runSync(Scope.close(scope, Exit.void));
    },
  };
}
