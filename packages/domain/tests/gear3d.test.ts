import { describe, expect, it } from "vitest";
import { gearFeature, gearGeometry, gearOutline } from "../src/gear3d";
import { FLOOR_PLANE, XY_PLANE } from "../src/part3d";
import { validFeatures } from "../src/scene3d";

/**
 * Gears against oracles that do not use the involute: circles and areas from the definition of a
 * standard spur gear, counts and symmetries of the sampled outline, and two gears turned together
 * by their ratio that must never overlap while they touch.
 */
type Point = [number, number];
const pairs = (values: readonly number[]): Point[] => Array.from({ length: values.length / 2 }, (_, i) => [values[2 * i], values[2 * i + 1]]);
const radiusOf = ([x, y]: Point) => Math.hypot(x, y);
/** Twice the signed area by the shoelace formula, halved: positive when counterclockwise. */
function area(points: readonly Point[]): number {
  let sum = 0;
  points.forEach(([x, y], i) => { const [nx, ny] = points[(i + 1) % points.length]; sum += x * ny - nx * y; });
  return sum / 2;
}
/** Strictly inside a polygon, by the parity of crossings of a ray along +x. */
function inside([px, py]: Point, polygon: readonly Point[]): boolean {
  let result = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i], [xj, yj] = polygon[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) result = !result;
  }
  return result;
}
const turned = (points: readonly Point[], angle: number, dx = 0): Point[] => points.map(([x, y]) => [x * Math.cos(angle) - y * Math.sin(angle) + dx, x * Math.sin(angle) + y * Math.cos(angle)]);
/** Each polygon with three more points along every side, so that sides are sampled as well as corners. */
const densified = (points: readonly Point[]): Point[] => points.flatMap(([x, y], i) => {
  const [nx, ny] = points[(i + 1) % points.length];
  return [0, 0.25, 0.5, 0.75].map((t): Point => [x + (nx - x) * t, y + (ny - y) * t]);
});
/** Points nearest one another, each set within the other: a crude but independent distance. */
function gap(a: readonly Point[], b: readonly Point[]): number {
  let best = Infinity;
  for (const p of a) for (const q of b) best = Math.min(best, Math.hypot(p[0] - q[0], p[1] - q[1]));
  return best;
}

describe("the outline of a spur gear", () => {
  it("reaches the outer and root circles of a standard gear, one and 1.25 modules about the pitch circle", () => {
    for (const [teeth, module] of [[6, 0.004], [17, 0.001], [20, 0.002], [57, 0.0005], [300, 0.0001]]) {
      const radii = pairs(gearOutline({ teeth, module }).points).map(radiusOf);
      expect(Math.max(...radii)).toBeCloseTo((module * teeth) / 2 + module, 12);
      expect(Math.min(...radii)).toBeCloseTo((module * teeth) / 2 - 1.25 * module, 12);
    }
    expect(gearGeometry(20, 0.002)).toEqual({ pitch: 0.02, base: 0.02 * Math.cos(Math.PI / 9), outer: 0.022, root: 0.0175 });
  });

  it("has as many teeth as asked: runs of points above the pitch circle", () => {
    for (const teeth of [6, 7, 13, 20, 41, 42, 120, 300]) {
      const radii = pairs(gearOutline({ teeth, module: 0.001 }).points).map(radiusOf), pitch = (0.001 * teeth) / 2;
      const runs = radii.filter((radius, i) => radius > pitch && radii[(i + radii.length - 1) % radii.length] <= pitch).length;
      expect(runs).toBe(teeth);
    }
  });

  it("makes each tooth half the circular pitch thick on the pitch circle, less the backlash", () => {
    for (const [teeth, backlash] of [[20, 0], [33, 0.0001]]) {
      const module = 0.002, pitch = (module * teeth) / 2, points = pairs(gearOutline({ teeth, module, backlash }).points);
      // The first tooth points along +x: find where its rising flank (below the x axis) crosses the pitch circle.
      const index = points.findIndex((point, i) => i > 0 && radiusOf(points[i - 1]) < pitch && radiusOf(point) >= pitch);
      const [a, b] = [points[index - 1], points[index]], [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      // The point of the chord a b on the pitch circle: |a + t (b - a)| = pitch, a quadratic in t.
      const qa = dx * dx + dy * dy, qb = 2 * (a[0] * dx + a[1] * dy), qc = a[0] * a[0] + a[1] * a[1] - pitch * pitch;
      const t = (-qb + Math.sqrt(qb * qb - 4 * qa * qc)) / (2 * qa), crossing: Point = [a[0] + dx * t, a[1] + dy * t];
      const thickness = 2 * Math.abs(Math.atan2(crossing[1], crossing[0])) * pitch, expected = (Math.PI * module) / 2 - backlash;
      // The chord lies inside the convex flank, by at most its sag L^2 / (8 rho), where rho, the radius
      // of curvature of an involute at radius r, is sqrt(r^2 - base^2) and is smallest at a. Along the
      // pitch circle, which the flank crosses at the pressure angle, that sag thins each side by sag / cos.
      const base = gearGeometry(teeth, module).base, sag = qa / (8 * Math.sqrt(radiusOf(a) ** 2 - base ** 2));
      expect(thickness).toBeLessThanOrEqual(expected + 1e-12);
      expect(expected - thickness).toBeLessThanOrEqual((2 * sag) / Math.cos(Math.PI / 9) + 1e-12);
      expect(expected - thickness).toBeLessThan(module * 0.002);
    }
  });

  it("is symmetric about each tooth and repeats from tooth to tooth", () => {
    const teeth = 23, points = pairs(gearOutline({ teeth, module: 0.003, pressureAngle: 25 }).points);
    const matched = (moved: Point[]) => moved.every((p) => points.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-12));
    expect(matched(points.map(([x, y]): Point => [x, -y]))).toBe(true);
    expect(matched(turned(points, (2 * Math.PI) / teeth))).toBe(true);
    expect(matched(turned(points, (2 * Math.PI * 5) / teeth))).toBe(true);
  });

  it("winds counterclockwise with a clockwise bore, its area between the root and outer discs", () => {
    for (const [teeth, pressureAngle, bore] of [[6, 14.5, 0], [20, 20, 0.008], [100, 30, 0.05]]) {
      const module = 0.002, outline = gearOutline({ teeth, module, pressureAngle, bore }), { outer, root } = gearGeometry(teeth, module, pressureAngle);
      const outside = area(pairs(outline.points));
      expect(outside).toBeGreaterThan(Math.PI * root * root);
      expect(outside).toBeLessThan(Math.PI * outer * outer);
      expect(outline.holes.length).toBe(bore > 0 ? 1 : 0);
      if (bore > 0) {
        const hole = pairs(outline.holes[0]);
        expect(area(hole)).toBeLessThan(0);
        hole.forEach((point) => expect(radiusOf(point)).toBeCloseTo(bore, 12));
      }
    }
  });

  it("meshes with a gear of the same module at m (z1 + z2) / 2, turned by half a tooth, without overlapping", () => {
    const module = 0.002;
    // Pairs without involute interference at 20 degrees: the tip circle of each stays inside the
    // point where the line of action touches the base circle of the other.
    for (const [z1, z2] of [[20, 30], [17, 17], [25, 60]]) {
      const centre = (module * (z1 + z2)) / 2, a = densified(pairs(gearOutline({ teeth: z1, module }).points)), b = densified(pairs(gearOutline({ teeth: z2, module }).points));
      // The first tooth of A points at B; B shows it a gap, half a tooth past pointing back at A.
      const placed = (turn: number, distance: number): [Point[], Point[]] => [turned(a, turn), turned(b, Math.PI + Math.PI / z2 - (turn * z1) / z2, distance)];
      // Only the points about the pitch point, where the teeth engage, are checked against the other gear.
      const pitchPoint: Point = [(module * z1) / 2, 0], engaged = (points: Point[]) => points.filter(([x, y]) => Math.hypot(x - pitchPoint[0], y - pitchPoint[1]) < 4 * module);
      for (let step = 0; step < 12; step++) {
        const [first, second] = placed(((2 * Math.PI) / z1) * (step / 12), centre);
        const near = [engaged(first), engaged(second)];
        expect(near[0].some((point) => inside(point, second)), `${z1}/${z2} step ${step}`).toBe(false);
        expect(near[1].some((point) => inside(point, first)), `${z1}/${z2} step ${step}`).toBe(false);
        // They touch: the outlines come within a fiftieth of a module of each other.
        expect(gap(near[0], near[1])).toBeLessThan(module / 50);
      }
      // Closer by a tenth of a module they cut into each other: the check above can see an overlap.
      const [first, second] = placed(0.3 / z1, centre - 0.1 * module);
      expect(engaged(first).some((point) => inside(point, second)) || engaged(second).some((point) => inside(point, first))).toBe(true);
      // Without the half tooth, tooth meets tooth.
      const facing = turned(b, Math.PI, centre);
      expect(engaged(a).some((point) => inside(point, facing))).toBe(true);
    }
  }, 30_000); // Sampling twelve phases of three pairs takes several seconds under coverage on a shared runner.

  it("refuses gears that cannot be made", () => {
    const bad = [
      { teeth: 5, module: 0.001 }, { teeth: 301, module: 0.001 }, { teeth: 20.5, module: 0.001 },
      { teeth: 20, module: 0 }, { teeth: 20, module: -0.001 }, { teeth: 20, module: Number.NaN },
      { teeth: 20, module: 0.001, pressureAngle: 14 }, { teeth: 20, module: 0.001, pressureAngle: 31 },
      { teeth: 20, module: 0.001, bore: -0.001 }, { teeth: 20, module: 0.001, bore: 0.00875 },
      { teeth: 20, module: 0.001, backlash: -0.0001 }, { teeth: 20, module: 0.001, backlash: 0.0015 },
    ];
    for (const options of bad) expect(() => gearOutline(options), JSON.stringify(options)).toThrow(RangeError);
    expect(() => gearOutline({ teeth: 6, module: 0.001, pressureAngle: 30 })).not.toThrow();
  });
});

describe("a gear feature", () => {
  it("extrudes the outline by the face width as a new solid, on the plane given", () => {
    const feature = gearFeature({ id: "g", name: "Gear", teeth: 24, module: 0.0015, bore: 0.004, width: 0.01, plane: FLOOR_PLANE });
    expect(feature).toMatchObject({ id: "g", name: "Gear", type: "extrude", plane: FLOOR_PLANE, depth: 0.01, back: 0, symmetric: false, draft: 0, operation: "new", suppressed: false });
    expect(feature.type === "extrude" && feature.profile).toEqual([gearOutline({ teeth: 24, module: 0.0015, bore: 0.004 })]);
    expect(validFeatures([feature])).toBe(true);
    expect(gearFeature({ id: "h", name: "Gear", teeth: 300, module: 0.0001, width: 0.001 })).toMatchObject({ plane: XY_PLANE });
    expect(validFeatures([gearFeature({ id: "h", name: "Gear", teeth: 300, module: 0.0001, width: 0.001 })])).toBe(true);
    expect(() => gearFeature({ id: "g", name: "Gear", teeth: 24, module: 0.0015, width: 0 })).toThrow(RangeError);
  });
});
