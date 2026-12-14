import type { Rect } from "./core/geometry";
import type { Path, VectorGraphic } from "./core/path";

function browserPath(commands: Path): Path2D {
  const path = new Path2D();
  for (const command of commands) {
    switch (command.type) {
      case "move":
        path.moveTo(command.to.x, command.to.y);
        break;
      case "line":
        path.lineTo(command.to.x, command.to.y);
        break;
      case "cubic":
        path.bezierCurveTo(
          command.control1.x,
          command.control1.y,
          command.control2.x,
          command.control2.y,
          command.to.x,
          command.to.y,
        );
        break;
      case "close":
        path.closePath();
        break;
    }
  }
  return path;
}

/** Browser adapter only: editable geometry produces white coverage for GPU tinting. */
export function paintVectorGraphic(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  graphic: VectorGraphic,
  viewport: Rect,
): void {
  context.save();
  try {
    // Clip icon coverage at its viewport; texture padding stays transparent.
    context.beginPath();
    context.rect(viewport.x, viewport.y, viewport.width, viewport.height);
    context.clip();
    context.translate(viewport.x, viewport.y);
    context.scale(
      viewport.width / graphic.viewBox.width,
      viewport.height / graphic.viewBox.height,
    );
    context.translate(-graphic.viewBox.x, -graphic.viewBox.y);
    context.fillStyle = "white";
    context.strokeStyle = "white";
    for (const shape of graphic.shapes) {
      const path = browserPath(shape.path);
      if (shape.fill) context.fill(path, shape.fill);
      if (shape.stroke) {
        context.lineWidth = shape.stroke.width;
        context.lineCap = shape.stroke.cap;
        context.lineJoin = shape.stroke.join;
        context.miterLimit = shape.stroke.miterLimit ?? 10;
        context.stroke(path);
      }
    }
  } finally {
    context.restore();
  }
}
