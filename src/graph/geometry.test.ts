import { describe, expect, test } from "vitest";
import {
  borderPoint,
  controlPoint,
  dashArray,
  edgePath,
  markers,
  midpoint,
  offsetFromHandle,
  type Point,
} from "./geometry";

describe("midpoint", () => {
  test("without offset is the straight midpoint", () => {
    expect(midpoint({ x: 0, y: 0 }, { x: 10, y: 20 }, null)).toEqual({
      x: 5,
      y: 10,
    });
  });

  test("adds the offset to the straight midpoint", () => {
    expect(midpoint({ x: 0, y: 0 }, { x: 10, y: 20 }, { x: 7, y: -3 })).toEqual({
      x: 12,
      y: 7,
    });
  });
});

describe("controlPoint", () => {
  test("makes the curve pass through the midpoint", () => {
    const s = { x: 0, y: 0 };
    const t = { x: 100, y: 0 };
    const m = { x: 50, y: 40 };
    const c = controlPoint(s, t, m);
    expect(0.25 * s.y + 0.5 * c.y + 0.25 * t.y).toBeCloseTo(40);
  });

  test("equals the straight midpoint when the handle is the straight midpoint", () => {
    expect(
      controlPoint({ x: 0, y: 0 }, { x: 100, y: 50 }, { x: 50, y: 25 }),
    ).toEqual({ x: 50, y: 25 });
  });
});

describe("offsetFromHandle", () => {
  test("inverts midpoint", () => {
    const s = { x: 0, y: 0 };
    const t = { x: 100, y: 50 };
    const o = { x: 7, y: -3 };
    expect(offsetFromHandle(s, t, midpoint(s, t, o))).toEqual(o);
  });
});

describe("borderPoint", () => {
  test("exits the right edge of a rectangle", () => {
    expect(borderPoint({ x: 0, y: 0, width: 100, height: 40 }, { x: 500, y: 20 })).toEqual(
      { x: 100, y: 20 },
    );
  });

  const r = { x: 0, y: 0, width: 100, height: 40 };
  const diagonal = { x: 150, y: 120 };

  test("exits a rectangle through the edge the diagonal ray hits first", () => {
    expect(borderPoint(r, diagonal, "rectangle")).toEqual({ x: 70, y: 40 });
  });

  test("exits the ellipse inscribed in the rect", () => {
    const t = 100 / Math.sqrt(29);
    const e = borderPoint(r, diagonal, "ellipse");
    expect(e.x).toBeCloseTo(50 + t);
    expect(e.y).toBeCloseTo(20 + t);
  });

  test("exits the diamond inscribed in the rect", () => {
    const d = borderPoint(r, diagonal, "diamond");
    expect(d.x).toBeCloseTo(50 + 100 / 7);
    expect(d.y).toBeCloseTo(20 + 100 / 7);
  });

  test("returns the center when toward is the center", () => {
    const rect = { x: 10, y: 20, width: 100, height: 40 };
    expect(borderPoint(rect, { x: 60, y: 40 }, "ellipse")).toEqual({ x: 60, y: 40 });
  });
});

type Curve = { s: Point; c: Point; t: Point };

function parseQuadratic(path: string): Curve {
  const match = /^M (\S+) (\S+) Q (\S+) (\S+) (\S+) (\S+)$/.exec(path);
  if (!match) throw new Error(`unexpected path: ${path}`);
  const [sx, sy, cx, cy, tx, ty] = match.slice(1).map(Number);
  return { s: { x: sx, y: sy }, c: { x: cx, y: cy }, t: { x: tx, y: ty } };
}

function curveMidpoint({ s, c, t }: Curve): Point {
  return {
    x: 0.25 * s.x + 0.5 * c.x + 0.25 * t.x,
    y: 0.25 * s.y + 0.5 * c.y + 0.25 * t.y,
  };
}

describe("edgePath", () => {
  test("straight edge runs between the facing borders", () => {
    const s = { x: 0, y: 0, width: 100, height: 40 };
    const t = { x: 300, y: 0, width: 100, height: 40 };
    expect(edgePath(s, t, null)).toEqual({
      path: "M 100 20 Q 200 20 300 20",
      handle: { x: 200, y: 20 },
    });
  });

  test("offset edge bends toward the handle and enters the shapes toward the control point", () => {
    const s = { x: 0, y: 0, width: 100, height: 40 };
    const t = { x: 300, y: 0, width: 100, height: 40 };
    const { path, handle } = edgePath(s, t, { x: 0, y: 100 });
    const curve = parseQuadratic(path);
    expect(curve.s).toEqual({ x: 65, y: 40 });
    expect(curve.t).toEqual({ x: 335, y: 40 });
    expect(handle).toEqual({ x: 200, y: 120 });
    expect(curve.c.y).toBeGreaterThan(handle.y);
  });

  test("curve passes through handle when clipped", () => {
    const s = { x: 0, y: 0, width: 100, height: 40 };
    const t = { x: 400, y: 200, width: 120, height: 60 };
    const { path, handle } = edgePath(s, t, { x: 30, y: -60 });
    const mid = curveMidpoint(parseQuadratic(path));
    expect(mid.x).toBeCloseTo(handle.x);
    expect(mid.y).toBeCloseTo(handle.y);
  });

  test("null offset curve midpoint lies on the straight segment between the clipped endpoints", () => {
    const s = { x: 0, y: 0, width: 100, height: 40 };
    const t = { x: 300, y: 0, width: 100, height: 40 };
    const { path } = edgePath(s, t, null);
    const { s: start, t: end } = parseQuadratic(path);
    const mid = curveMidpoint(parseQuadratic(path));
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    expect((mid.x - start.x) * dy - (mid.y - start.y) * dx).toBeCloseTo(0);
    const lengthSquared = dx * dx + dy * dy;
    const along = ((mid.x - start.x) * dx + (mid.y - start.y) * dy) / lengthSquared;
    expect(along).toBeGreaterThanOrEqual(0);
    expect(along).toBeLessThanOrEqual(1);
  });

  test("honours the shape of each endpoint", () => {
    const s = { x: 0, y: 0, width: 100, height: 40 };
    const t = { x: 200, y: 200, width: 100, height: 40 };
    const curve = parseQuadratic(edgePath(s, t, null, "diamond", "ellipse").path);
    expect(curve.s.x).toBeCloseTo(50 + 100 / 7);
    expect(curve.s.y).toBeCloseTo(20 + 100 / 7);
    expect(curve.t.x).toBeCloseTo(250 - 100 / Math.sqrt(29));
    expect(curve.t.y).toBeCloseTo(220 - 100 / Math.sqrt(29));
    expect(curve.c).toEqual({ x: 150, y: 120 });
  });
});

describe("dashArray", () => {
  test("maps styles to SVG dash patterns", () => {
    expect(dashArray("solid")).toBeUndefined();
    expect(dashArray("dashed")).toBe("8 6");
    expect(dashArray("dotted")).toBe("2 4");
  });
});

describe("markers", () => {
  test("maps directions to arrow placement", () => {
    expect(markers("directed")).toEqual({ start: false, end: true });
    expect(markers("bidirected")).toEqual({ start: true, end: true });
    expect(markers("undirected")).toEqual({ start: false, end: false });
  });
});
