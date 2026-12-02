# Drawing and paths

## 1. Make paths a scene primitive

Let a component or editor layer draw the same lines, cubic curves, and closed contours that the icon editor can edit today. Give each shape its own fill and stroke paint so a chart can draw a gradient area and a crisp trend line from one curve.

## 2. Give controls a common outline

Add ellipses, arcs, and rectangles with independent corner radii and continuous curvature. Derive the fill, border, child clip, and focus ring from the same outline so they follow the edge of a capsule or a sheet as it resizes.

## 3. Keep curves sharp through a zoom

Tessellate curved segments to a screen-space error tolerance and cache the result across transforms that stay within that tolerance. Check the GPU output against the existing Canvas2D path renderer using tight turns, holes, and intersecting contours.

## 4. Measure and reveal part of a path

Build an arc-length index over the editable segments and use it to find a point and tangent at any distance. A progress ring can reveal the first quarter of its stroke, and a marker can follow the same path at constant speed.

## 5. Combine shapes while keeping them editable

Represent union, intersection, and subtraction as operations over source contours. Let a designer cut a notch from a tab and move the cutout later, with the rendered edge and the pointer hit region both derived from the result.
