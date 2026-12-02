# Icons

## 1. Align symbols with type

Add a baseline, optical bounds, and side bearings to each catalog symbol. Have buttons and text runs use those metrics so a circular badge and a narrow chevron can sit beside the same label without per-button offsets.

## 2. Draw for the size on screen

Let a semantic icon ID resolve to drawings tuned for small controls and large displays, with a default drawing between authored sizes. Show actual-size previews in the path editor so designers can see whether a counter closes or a thin stroke disappears.

## 3. Resolve meaning and direction together

Group outline, filled, and selected drawings into a symbol family. Record which symbols mirror in right-to-left layouts so a Back arrow follows reading direction while a playback triangle keeps its direction.

## 4. Add color to individual layers

Give groups of paths named paint slots such as foreground, accent, and badge. Cache coverage separately for each layer and tint them in painter’s order so the same symbol can adapt to a warning palette or a pressed button.

## 5. Exchange editable vector artwork

Import SVG paths, basic shapes, transforms, and fill rules into Pigment’s existing vector commands, and flag artwork the importer cannot represent. Export the edited contours and check the round trip with a symbol that has both an open stroke and a cutout.

## 6. Animate a symbol changing meaning

Let an author pair contours and anchors between related variants, such as a play button becoming a pause button. Interpolate matched geometry and fade unmatched layers, with a reduced-motion transition available for the same pair.
