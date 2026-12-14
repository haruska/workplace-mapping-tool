import type { Edge, Shape } from "../model/types";

export type Point = { x: number; y: number };
/** x, y = top-left corner. */
export type Rect = { x: number; y: number; width: number; height: number };

/** Straight midpoint plus the handle offset. */
export function midpoint(s: Point, t: Point, offset: Point | null): Point {
  return {
    x: (s.x + t.x) / 2 + (offset?.x ?? 0),
    y: (s.y + t.y) / 2 + (offset?.y ?? 0),
  };
}

/**
 * Quadratic control point that puts the curve on `m` at t = 0.5:
 * B(0.5) = (s + 2c + t) / 4 = m, so c = 2m - (s + t) / 2.
 */
export function controlPoint(s: Point, t: Point, m: Point): Point {
  return {
    x: 2 * m.x - (s.x + t.x) / 2,
    y: 2 * m.y - (s.y + t.y) / 2,
  };
}

export function offsetFromHandle(
  sCenter: Point,
  tCenter: Point,
  handle: Point,
): Point {
  const straight = midpoint(sCenter, tCenter, null);
  return { x: handle.x - straight.x, y: handle.y - straight.y };
}

function rectCenter(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/**
 * Where the ray from the rect's center toward `toward` exits the shape
 * inscribed in the rect. A ray with no direction returns the center.
 */
export function borderPoint(
  rect: Rect,
  toward: Point,
  shape: Shape = "rectangle",
): Point {
  const c = rectCenter(rect);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;

  const a = rect.width / 2;
  const b = rect.height / 2;

  switch (shape) {
    case "rectangle": {
      const kx = a / Math.abs(dx);
      const ky = b / Math.abs(dy);
      if (kx <= ky) {
        return { x: c.x + Math.sign(dx) * a, y: c.y + (dy / Math.abs(dx)) * a };
      }
      return { x: c.x + (dx / Math.abs(dy)) * b, y: c.y + Math.sign(dy) * b };
    }
    case "ellipse": {
      // (x/a)^2 + (y/b)^2 = 1 along the ray c + (dx, dy) / scale.
      const scale = Math.hypot(dx / a, dy / b);
      return { x: c.x + dx / scale, y: c.y + dy / scale };
    }
    case "diamond": {
      // |x|/a + |y|/b = 1 along the ray c + (dx, dy) / scale.
      const scale = Math.abs(dx) / a + Math.abs(dy) / b;
      return { x: c.x + dx / scale, y: c.y + dy / scale };
    }
  }
}

/**
 * SVG path and handle for an edge between two node rects. With an offset the
 * curve bends through the handle; its endpoints enter each shape toward a
 * provisional control point, then the control point is refitted to those
 * clipped endpoints so the drawn curve still passes through the handle. Without
 * an offset the edge is a straight line, drawn as a degenerate quadratic so
 * both cases share one path format.
 */
export function edgePath(
  s: Rect,
  t: Rect,
  offset: Point | null,
  sShape: Shape = "rectangle",
  tShape: Shape = "rectangle",
): { path: string; handle: Point } {
  const sCenter = rectCenter(s);
  const tCenter = rectCenter(t);
  const handle = midpoint(sCenter, tCenter, offset);
  const provisional = offset ? controlPoint(sCenter, tCenter, handle) : null;
  const start = borderPoint(s, provisional ?? tCenter, sShape);
  const end = borderPoint(t, provisional ?? sCenter, tShape);
  const control = provisional ? controlPoint(start, end, handle) : handle;

  return {
    path: `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`,
    handle,
  };
}

export function dashArray(style: Edge["style"]): string | undefined {
  switch (style) {
    case "solid":
      return undefined;
    case "dashed":
      return "8 6";
    case "dotted":
      return "2 4";
  }
}

export function markers(direction: Edge["direction"]): {
  start: boolean;
  end: boolean;
} {
  return { start: direction === "bidirected", end: direction !== "undirected" };
}
