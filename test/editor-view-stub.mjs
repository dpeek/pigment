// The controller tests replace only the visual boundary, not document/camera logic.
let view;

export function useEditorView(next) {
  view = next;
}

export function createEditorView(actions) {
  if (!view) throw new Error("A controller test must install its view first.");
  view.actions = actions;
  return view;
}
