export const initialSelectInteraction = {
  opened: false,
  active: -1,
  pointerHighlight: false,
  search: "",
  searchTime: 0,
  matched: false,
};

export type SelectInteractionState = Readonly<typeof initialSelectInteraction>;
export type SelectInteractionMessage =
  | { readonly _tag: "Open"; readonly index: number }
  | { readonly _tag: "Close" }
  | {
      readonly _tag: "Highlight";
      readonly index: number;
      readonly pointer: boolean;
    }
  | { readonly _tag: "ClearSearch" }
  | {
      readonly _tag: "Typeahead";
      readonly key: string;
      readonly time: number;
      readonly labels: readonly string[];
    };

export type SelectInteraction<Value extends string> = {
  readonly state: SelectInteractionState;
  send(message: SelectInteractionMessage): void;
  pick(value: Value): void;
};

export const SELECT_TYPEAHEAD_TIMEOUT = 700;

export function updateSelectInteraction(
  state: SelectInteractionState,
  message: SelectInteractionMessage,
): SelectInteractionState {
  if (message._tag === "Open")
    return state.opened
      ? state
      : { ...initialSelectInteraction, opened: true, active: message.index };
  if (message._tag === "Close") return initialSelectInteraction;
  if (!state.opened) return state;

  switch (message._tag) {
    case "Highlight":
      return state.active === message.index &&
        state.pointerHighlight === message.pointer
        ? state
        : {
            ...state,
            active: message.index,
            pointerHighlight: message.pointer,
          };
    case "ClearSearch":
      return state.search ? { ...state, search: "", matched: false } : state;
    case "Typeahead": {
      const { labels, time, key } = message;
      const search =
        (time - state.searchTime > SELECT_TYPEAHEAD_TIMEOUT
          ? ""
          : state.search) + key.toLocaleLowerCase();
      const repeated = [...search].every(
        (character) => character === search[0],
      );
      const prefix = repeated ? search[0] : search;
      const start = repeated ? state.active + 1 : state.active;
      for (let step = 0; step < labels.length; step++) {
        const active = (start + step) % labels.length;
        if (labels[active].toLocaleLowerCase().startsWith(prefix)) {
          return {
            ...state,
            search,
            searchTime: time,
            active,
            pointerHighlight: false,
            matched: true,
          };
        }
      }
      return { ...state, search, searchTime: time, matched: false };
    }
  }
}
