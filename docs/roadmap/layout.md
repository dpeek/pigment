# Layout

## 1. Measure content under constraints

Extend the row and column measurement pass so a leaf receives its available width and returns its size and baselines. Let a wrapping properties label report its new height before arranging the next row, and reuse that measurement when the same constraints recur.

## 2. Make room for long labels and different reading directions

Give children minimum and maximum sizes, explicit growth and shrink priorities, and baseline alignment. Resolve leading and trailing edges against reading direction so a toolbar can reserve space for its actions while a translated title wraps.

## 3. Adapt a layout to its container

Generalize the icon catalog’s column calculation into a grid with minimum track widths, gaps, and spans. Let a component choose a compact arrangement using its allocated space so the same inspector works in a phone sheet and a resizable desktop pane.

## 4. Anchor overlays across coordinate spaces

Generalize tooltip placement into anchor constraints for menus, popovers, and floating inspectors. Transform the anchor into overlay coordinates, choose the first placement that fits the usable viewport, and update it as an ancestor scrolls or the on-screen keyboard opens.

## 5. Lay out long collections on demand

Extend the layers panel’s visible-row calculation to grids and variable-height lists, measuring the visible range plus a small margin. Retain the first visible item and its offset as measurements arrive so expanding an earlier row keeps the reader’s place.

## 6. Give custom layouts the same measurement contract

Let an author supply a layout policy that measures children and returns their placements and content bounds. Use a radial tool palette as the first example, feeding its resolved geometry to drawing, focus navigation, and picking.
