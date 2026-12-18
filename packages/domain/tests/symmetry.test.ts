import { describe, expect, it } from 'vitest';
import { anchor, CurvePath, flatten } from '../src/curves';
import { Point } from '../src/document';
import { axisCrossing, axisDistance, axisRotationHandle, defaultAxis, mirrorPath, moveAxisEnd, projectOnAxis, reflectPoint, rotateAxis, symmetricPaths, SymmetryAxis } from '../src/symmetry';

const page = { x: 0, y: 0, width: 1000, height: 800 };
const vertical: SymmetryAxis = { a: { x: 500, y: 100 }, b: { x: 500, y: 700 } };
const slanted: SymmetryAxis = { a: { x: 120, y: 90 }, b: { x: 610, y: 430 } };
const close = (actual: Point, x: number, y: number, digits = 9) => { expect(actual.x).toBeCloseTo(x, digits); expect(actual.y).toBeCloseTo(y, digits); };
const angle = (axis: SymmetryAxis) => (Math.atan2(axis.b.y - axis.a.y, axis.b.x - axis.a.x) * 180) / Math.PI;
const size = (axis: SymmetryAxis) => Math.hypot(axis.b.x - axis.a.x, axis.b.y - axis.a.y);
/** The textbook matrix [cos 2t, sin 2t; sin 2t, -cos 2t] about a point of the line. */
const byMatrix = (p: Point, axis: SymmetryAxis): Point => {
  const t = Math.atan2(axis.b.y - axis.a.y, axis.b.x - axis.a.x), c = Math.cos(2 * t), s = Math.sin(2 * t), x = p.x - axis.b.x, y = p.y - axis.b.y;
  return { x: axis.b.x + c * x + s * y, y: axis.b.y + s * x - c * y };
};
const smooth = (x: number, y: number, dx: number, dy: number) => ({ point: { x, y }, incoming: { x: x - dx, y: y - dy }, outgoing: { x: x + dx, y: y + dy }, smooth: true });

describe('the reflection', () => {
  it('is exact on axes whose image is known', () => {
    close(reflectPoint({ x: 420, y: 333 }, vertical), 580, 333);
    close(reflectPoint({ x: 30, y: 200 }, { a: { x: 0, y: 50 }, b: { x: 9, y: 50 } }), 30, -100);
    close(reflectPoint({ x: 7, y: 2 }, { a: { x: 0, y: 0 }, b: { x: 5, y: 5 } }), 2, 7);
  });
  it('agrees with the reflection matrix, undoes itself and keeps the points of the axis', () => {
    for (const p of [{ x: 0, y: 0 }, { x: 333, y: -71 }, { x: 1e4, y: 25 }]) {
      const image = reflectPoint(p, slanted), expected = byMatrix(p, slanted);
      close(image, expected.x, expected.y, 7);
      close(reflectPoint(image, slanted), p.x, p.y, 7);
      expect(axisDistance(image, slanted)).toBeCloseTo(axisDistance(p, slanted), 7);
    }
    const foot = projectOnAxis({ x: 300, y: 10 }, slanted);
    close(reflectPoint(foot, slanted), foot.x, foot.y);
  });
  it('does not depend on the direction of the axis', () => {
    const there = reflectPoint({ x: 40, y: 90 }, slanted), back = reflectPoint({ x: 40, y: 90 }, { a: slanted.b, b: slanted.a });
    close(there, back.x, back.y, 7);
  });
  it('mirrors every point of a curve, not only its anchors', () => {
    const half: CurvePath = { closed: false, nodes: [smooth(100, 100, 40, -60), smooth(300, 350, 10, 80)] };
    const drawn = flatten(half, 16), mirrored = flatten(mirrorPath(half, slanted), 16);
    expect(mirrored).toHaveLength(drawn.length);
    drawn.forEach((p, i) => { const image = byMatrix(p, slanted); close(mirrored[i], image.x, image.y, 6); });
  });
});

describe('the axis', () => {
  it('starts vertical in the middle, and fits when it is turned', () => {
    const axis = defaultAxis(page);
    expect(axis).toEqual({ a: { x: 500, y: 80 }, b: { x: 500, y: 720 } });
    const turned = rotateAxis(axis, { x: 528, y: 400 }, { x: 500, y: 428 }, page);
    expect(size(turned)).toBeCloseTo(640, 6);
  });
  it('moves one end and leaves the other, on the increment when constrained', () => {
    expect(moveAxisEnd(vertical, 'b', { x: 640, y: 655 }, page)).toEqual({ a: vertical.a, b: { x: 640, y: 655 } });
    const held = moveAxisEnd(vertical, 'b', { x: 640, y: 655 }, page, 45)!;
    expect(held.a).toEqual(vertical.a);
    expect(angle(held)).toBeCloseTo(90, 9);
    expect(angle(moveAxisEnd(vertical, 'a', { x: 250, y: 400 }, page, 45)!)).toBeCloseTo(45, 9);
  });
  it('never loses its direction or an end outside the page', () => {
    expect(moveAxisEnd(vertical, 'b', { x: 501, y: 101 }, page)).toBeNull();
    const out = moveAxisEnd(vertical, 'b', { x: 500 + 1000, y: 100 + 1000 }, page)!;
    close(out.b, 1000, 600);
  });
  it('turns about its centre by the angle of the pointer, on the increment when constrained', () => {
    const start = { x: 528, y: 400 }, to = (degrees: number) => ({ x: 500 + 200 * Math.cos((degrees * Math.PI) / 180), y: 400 + 200 * Math.sin((degrees * Math.PI) / 180) });
    const free = rotateAxis(vertical, start, to(20), page);
    expect(angle(free)).toBeCloseTo(110, 9);
    close({ x: (free.a.x + free.b.x) / 2, y: (free.a.y + free.b.y) / 2 }, 500, 400);
    expect(angle(rotateAxis(vertical, start, to(20), page, true, 45))).toBeCloseTo(90, 9);
    expect(angle(rotateAxis(vertical, start, to(30), page, true, 45))).toBeCloseTo(135, 9);
    expect(angle(rotateAxis(vertical, start, to(20), page, true, 15))).toBeCloseTo(105, 9);
  });
  it('shortens evenly when a turn would leave the page', () => {
    const tall: SymmetryAxis = { a: { x: 100, y: 0 }, b: { x: 100, y: 800 } };
    const flat = rotateAxis(tall, { x: 100, y: 300 }, { x: 200, y: 400 }, page);
    // The top end goes clockwise to the right, as the pointer does.
    close(flat.a, 200, 400);
    close(flat.b, 0, 400);
  });
  it('keeps the rotation handle at its distance and inside the page', () => {
    const handle = axisRotationHandle(vertical, 28, page);
    expect(axisDistance(handle, vertical)).toBeCloseTo(28, 9);
    expect(handle.y).toBeCloseTo(400, 9);
    const edge = axisRotationHandle({ a: { x: 990, y: 100 }, b: { x: 990, y: 700 } }, 28, page);
    close(edge, 962, 400);
    close(axisRotationHandle({ a: { x: 10, y: 100 }, b: { x: 10, y: 700 } }, 28, page), 38, 400);
  });
  it('finds where a constrained segment meets it, only within reach', () => {
    close(axisCrossing({ x: 400, y: 300 }, { x: 495, y: 300 }, vertical, 10)!, 500, 300);
    close(axisCrossing({ x: 400, y: 300 }, { x: 496, y: 396 }, vertical, 10)!, 500, 400);
    expect(axisCrossing({ x: 400, y: 300 }, { x: 480, y: 300 }, vertical, 10)).toBeNull();
    expect(axisCrossing({ x: 495, y: 300 }, { x: 495, y: 500 }, vertical, 10)).toBeNull();
  });
});

describe('a half with its mirror', () => {
  const isSymmetric = (paths: CurvePath[], axis: SymmetryAxis) => {
    const points = paths.flatMap((path) => path.nodes.flatMap((node) => [node.point, node.incoming, node.outgoing]));
    for (const p of points) { const image = byMatrix(p, axis); expect(points.some((q) => Math.hypot(q.x - image.x, q.y - image.y) < 1e-6)).toBe(true); }
  };
  it('closes into one path when both ends are on the axis, with no anchor twice', () => {
    const half: CurvePath = { closed: false, nodes: [smooth(500, 200, 60, 0), smooth(650, 400, 0, 70), anchor({ x: 500, y: 600 })] };
    const [path, ...rest] = symmetricPaths(half, vertical);
    expect(rest).toEqual([]);
    expect(path.closed).toBe(true);
    expect(path.nodes.map(({ point }) => [point.x, point.y])).toEqual([[500, 200], [650, 400], [500, 600], [350, 400]]);
    isSymmetric([path], vertical);
    // A handle square to the axis runs straight through it; a corner stays a corner.
    expect(path.nodes.map((node) => node.smooth)).toEqual([true, true, false, true]);
    expect(path.nodes[0].incoming).toEqual({ x: 440, y: 200 });
  });
  it('makes a corner of slanted handles on the axis', () => {
    const [path] = symmetricPaths({ closed: false, nodes: [smooth(500, 200, 60, -60), anchor({ x: 500, y: 600 })] }, vertical);
    expect(path.nodes).toHaveLength(2);
    expect(path.nodes[0]).toMatchObject({ outgoing: { x: 560, y: 140 }, incoming: { x: 440, y: 140 }, smooth: false });
  });
  it('joins into one open path at the one end that is on the axis, whichever it is', () => {
    const nodes = [anchor({ x: 500, y: 200 }), smooth(600, 300, 10, 30), anchor({ x: 700, y: 500 })];
    const [out] = symmetricPaths({ closed: false, nodes }, vertical);
    expect([out.closed, out.nodes.map(({ point }) => point.x)]).toEqual([false, [300, 400, 500, 600, 700]]);
    isSymmetric([out], vertical);
    const [back, ...rest] = symmetricPaths({ closed: false, nodes: [...nodes].reverse().map((n) => ({ ...n, incoming: n.outgoing, outgoing: n.incoming })) }, vertical);
    expect(rest).toEqual([]);
    expect(back.nodes.map(({ point }) => point.x)).toEqual([700, 600, 500, 400, 300]);
    isSymmetric([back], vertical);
  });
  it('stays two paths away from the axis, and when the half is closed', () => {
    const nodes = [anchor({ x: 520, y: 200 }), anchor({ x: 700, y: 500 })];
    const two = symmetricPaths({ closed: false, nodes }, vertical);
    expect(two.map((path) => path.nodes.map(({ point }) => point.x))).toEqual([[520, 700], [480, 300]]);
    const closed = symmetricPaths({ closed: true, nodes: [anchor({ x: 500, y: 200 }), anchor({ x: 700, y: 500 }), anchor({ x: 500, y: 600 })] }, slanted);
    expect(closed.map((path) => path.closed)).toEqual([true, true]);
    isSymmetric(closed, slanted);
  });
  it('is its own mirror when it lies on the axis, and one anchor is left alone', () => {
    expect(symmetricPaths({ closed: false, nodes: [anchor({ x: 500, y: 200 }), anchor({ x: 500, y: 300 })] }, vertical)).toHaveLength(1);
    expect(symmetricPaths({ closed: false, nodes: [anchor({ x: 600, y: 200 })] }, vertical)).toHaveLength(1);
  });
});
