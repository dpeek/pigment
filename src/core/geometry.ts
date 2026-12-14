/** A point in local or scene coordinates, expressed in logical (CSS) pixels. */
export type Point = {
  x: number;
  y: number;
};

/** An axis-aligned rectangle. Width and height must be nonnegative. */
export type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/**
 * A transform from local coordinates to parent coordinates, using column vectors:
 *
 *     [ a  c  tx ] [ x ]
 *     [ b  d  ty ] [ y ]
 *     [ 0  0   1 ] [ 1 ]
 *
 * Core calculations use JavaScript's double-precision numbers. GPU packing rounds
 * values to f32; backend comparisons must account for that numerical boundary.
 */
export type Affine2D = {
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
};

export const IDENTITY: Readonly<Affine2D> = Object.freeze({
  a: 1,
  b: 0,
  c: 0,
  d: 1,
  tx: 0,
  ty: 0,
});

export function translation(x: number, y: number): Affine2D {
  return { a: 1, b: 0, c: 0, d: 1, tx: x, ty: y };
}

export function scaling(x: number, y: number = x): Affine2D {
  return { a: x, b: 0, c: 0, d: y, tx: 0, ty: 0 };
}

/** Positive radians rotate clockwise when screen coordinates increase downward. */
export function rotation(radians: number): Affine2D {
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return { a: cosine, b: sine, c: -sine, d: cosine, tx: 0, ty: 0 };
}

/** Apply inner first, then outer: compose(outer, inner) = outer × inner. */
export function compose(outer: Affine2D, inner: Affine2D): Affine2D {
  return {
    a: outer.a * inner.a + outer.c * inner.b,
    b: outer.b * inner.a + outer.d * inner.b,
    c: outer.a * inner.c + outer.c * inner.d,
    d: outer.b * inner.c + outer.d * inner.d,
    tx: outer.a * inner.tx + outer.c * inner.ty + outer.tx,
    ty: outer.b * inner.tx + outer.d * inner.ty + outer.ty,
  };
}

/** Return the inverse, or null when the transform has no finite inverse. */
export function invert(transform: Affine2D): Affine2D | null {
  const { a, b, c, d, tx, ty } = transform;
  if (![a, b, c, d, tx, ty].every(Number.isFinite)) return null;
  // Normalize before the determinant so uniformly tiny or large scales remain
  // invertible without an arbitrary absolute determinant threshold.
  const magnitude = Math.max(
    Math.abs(a),
    Math.abs(b),
    Math.abs(c),
    Math.abs(d),
  );
  if (magnitude === 0) return null;
  const na = a / magnitude;
  const nb = b / magnitude;
  const nc = c / magnitude;
  const nd = d / magnitude;
  const determinant = na * nd - nb * nc;
  if (determinant === 0) return null;
  const factor = 1 / magnitude / determinant;
  const inverse = {
    a: nd * factor,
    b: -nb * factor,
    c: -nc * factor,
    d: na * factor,
    tx: 0,
    ty: 0,
  };
  inverse.tx = -(inverse.a * tx + inverse.c * ty);
  inverse.ty = -(inverse.b * tx + inverse.d * ty);
  return Object.values(inverse).every(Number.isFinite) ? inverse : null;
}

export function transformPoint(transform: Affine2D, point: Point): Point {
  return {
    x: transform.a * point.x + transform.c * point.y + transform.tx,
    y: transform.b * point.x + transform.d * point.y + transform.ty,
  };
}

/** Return the axis-aligned bounds of all four transformed rectangle corners. */
export function transformBounds(transform: Affine2D, rect: Rect): Rect {
  const corners = [
    transformPoint(transform, { x: rect.x, y: rect.y }),
    transformPoint(transform, { x: rect.x + rect.width, y: rect.y }),
    transformPoint(transform, { x: rect.x, y: rect.y + rect.height }),
    transformPoint(transform, {
      x: rect.x + rect.width,
      y: rect.y + rect.height,
    }),
  ];
  const left = Math.min(...corners.map((point) => point.x));
  const top = Math.min(...corners.map((point) => point.y));
  const right = Math.max(...corners.map((point) => point.x));
  const bottom = Math.max(...corners.map((point) => point.y));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Whether the entire positive-area rectangle is visible inside the clip. */
export function rectFitsClip(rect: Rect, clip: Rect): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.x >= clip.x &&
    rect.y >= clip.y &&
    rect.x + rect.width <= clip.x + clip.width &&
    rect.y + rect.height <= clip.y + clip.height
  );
}

/** Return the positive-area intersection. Empty or merely touching regions yield null. */
export function intersectRects(a: Rect, b: Rect): Rect | null {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= left || bottom <= top) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}
