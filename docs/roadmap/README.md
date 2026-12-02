# Pigment UI roadmap

Pigment already draws editor controls, text, and editable icons with WebGPU. The next step is to let someone build a whole interface in Pigment’s own vocabulary. A component should describe its content, layout, drawing, and actions once. The browser can then connect that description to keyboards, input methods, and assistive technology.

## Where to start

**Build one button all the way through.** Use the same icon-and-label button in the Components explorer and the editor toolbar. Widen its label, increase the text size, and activate it by touch, keyboard, and screen reader. The label should supply the accessible name, and the focus ring and touch target should follow the button as it grows. This exercises the first priorities in layout, rendering, input, and accessibility together.

**Build an adaptive inspector next.** Show the editor’s Properties panel beside a wide canvas and as a draggable sheet on a narrow one. Editing a text layer in the sheet should keep the caret visible when the keyboard opens. Grabbing the sheet during its closing animation should put it back under the user’s finger.

## Topic roadmaps

Each page ranks features in rough implementation order. The first entries establish capabilities that the later ones use.

| Area | Roadmaps |
| --- | --- |
| How a view reaches the screen | [Layout](layout.md) · [Rendering and compositing](rendering.md) · [Animation and motion](animation.md) |
| How people use it | [Input and gestures](input.md) · [Accessibility](accessibility.md) |
| How authors build it | [Components](components.md) · [Editor](editor.md) |
| Type and language | [Text layout and editing](text.md) · [Fonts and typography](fonts.md) |
| Artwork and media | [Colors and paint](colors.md) · [Icons](icons.md) · [Drawing and paths](drawing.md) · [Images and video](media.md) |
