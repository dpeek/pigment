# Rendering and compositing

## 1. Retain an ordered display list

Compile scene nodes and UI overlays into one ordered stream of draw commands with nested transforms and clips. Give each subtree a stable identity so the renderer can reuse an unchanged toolbar and still interleave its labels, icons, and backgrounds in painter’s order.

## 2. Redraw the regions that changed

Track the previous and current painted bounds of each changed command, including its shadow. Keep a backing surface, replay draws that intersect the damaged area in order, and measure how much work a blinking caret triggers over a dense canvas.

## 3. Batch text and icon coverage

Pack small coverage masks into shared texture pages and draw adjacent quads from the same page in one instanced call. Extend the raster cache’s byte budget to those pages and pin the pages used by the current frame so a busy icon grid can scroll without repeatedly uploading its visible controls.

## 4. Composite groups and materials

Render a group into a tightly bounded intermediate surface before applying opacity, a path mask, or a blend mode to the group as a whole. A frosted panel can then sample and blur the backdrop beneath its clipped outline while leaving the text above it crisp.

## 5. Recover from GPU loss

Keep resource descriptions and source artwork available after upload so a replacement device can rebuild pipelines, buffers, and visible textures. Exercise recovery mid-gesture and redraw the same scene at the current camera position.

## 6. Replay and profile a frame

Capture a display list, its referenced assets, and its viewport for deterministic replay. Extend the existing GPU checks with scenes for clipping and group blending, and expose draw counts, uploaded bytes, and available GPU timings alongside each capture.
