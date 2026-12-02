# Editor

## 1. Frames and nested selection

Turn the flat Layers list into a tree of frames, groups and their contents. Let authors drill into a group, select its parent, and drag layers between frames while preserving their position on the canvas in one undo step.

## 2. Direct manipulation of layout rules

Draw handles for padding, gaps and alignment on the selected frame. Dragging a gap between two buttons should update their stack’s spacing rule, so a third button added later inherits the same spacing.

## 3. Live previews across environments

Show the same design at several widths, text scales and writing directions side by side. Render each preview through Pigment’s runtime and let authors resize it continuously to find the exact width where a toolbar stops fitting.

## 4. Reusable component authoring

Let authors turn a selection into a component, name its content slots, and place instances on the canvas. Show which properties an instance overrides and provide a way to reset one override or apply it to the definition.

## 5. Inspect a running interface

Add a pick tool that freezes a preview and traces a painted item back to its component and layer. Show the constraints it received, its measured size, its final bounds and the clip that hid any overflow.

## 6. Motion editing in context

Add a scrubber to the preview for recording poses and editing transition timing. Let authors grab a moving element halfway through a transition to feel how it responds to interruption and release.
