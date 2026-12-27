import * as R from "replicad";
import { threadDepth, type EdgeQuery, type Feature3D, type Operation, type SketchPlane } from "../../domain/src/part3d";
import { validMesh, type Mesh3D, type Outline3D, type Vec3 } from "../../domain/src/scene3d";
import { untangled } from "../../domain/src/cap-repair3d";
import { roundBar } from "../../domain/src/round-mesh3d";
import { closedSurfaces, type ClosedSurface } from "../../domain/src/solid-mesh3d";
import { decompose4, localMatrix, packNumbers, packedLength, unpackFloats, unpackIndices } from "../../domain/src/space3d";
import type { BuildOptions, FeatureError, FeatureErrorCode, PartMesh } from "./protocol";

/**
 * The solid kernel of parts (FEAT-0014, ADR-0044): it evaluates the features of a part in order
 * with OpenCascade, through replicad, and turns the result into the packed mesh of the scene.
 *
 * It holds no state between calls but the loaded OpenCascade module, so the worker and the tests
 * call the same functions. It never runs anything it is given: features are data, read field by
 * field, and meshes are numbers.
 */

/** The OpenCascade module replicad works with, as its glue returns it. */
export type OpenCascade = Parameters<typeof R.setOC>[0];
type Solid3D = R.Shape3D;

/**
 * Triangles a closed mesh may have to be taken as a solid: each one becomes a face of the kernel,
 * and combining this many takes some fifteen seconds.
 */
export const MAX_MESH_TRIANGLES = 40_000;
/** Faces past which an ellipsoid is taken as flat faces as well. */
const MANY_FACES = 300;
/** Faces past which a result is not tidied: joining them would cost more than it saves. */
const MAX_TIDY_FACES = 20_000;
const EPSILON = 1e-9;

let loaded: OpenCascade | null = null;
/** Gives the kernel the OpenCascade module it works with; the worker and the tests load it each their own way. */
export function useOpenCascade(instance: OpenCascade): void {
  R.setOC(instance);
  loaded = instance;
}
export const kernelReady = (): boolean => loaded !== null;

class FeatureFailure extends Error {
  constructor(readonly code: FeatureErrorCode, message: string) { super(message); }
}
const fail = (code: FeatureErrorCode, message: string): never => { throw new FeatureFailure(code, message); };

/** What went wrong, from a failure of ours, an error of replicad or an exception of OpenCascade. */
function describe(error: unknown): Omit<FeatureError, "feature"> {
  if (error instanceof FeatureFailure) return { code: error.code, message: error.message };
  const reader = loaded as unknown as { getExceptionMessage?: (value: unknown) => [string, string] } | null;
  const wasm = (globalThis as { WebAssembly?: { Exception?: new (...args: never[]) => unknown } }).WebAssembly;
  if (wasm?.Exception && error instanceof wasm.Exception && reader?.getExceptionMessage) {
    try {
      const [type, message] = reader.getExceptionMessage(error);
      return { code: "kernel", message: `${type}${message ? `: ${message}` : ""}` };
    } catch { /* The message could not be read; the generic one follows. */ }
  }
  if (error instanceof Error && error.message) return { code: "kernel", message: error.message };
  return { code: "kernel", message: "The kernel could not build this feature" };
}

// ---- Vectors ------------------------------------------------------------------------------------
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const times = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
function unit(a: Vec3): Vec3 {
  const size = length(a);
  return size > EPSILON ? times(a, 1 / size) : fail("invalid-input", "A direction has no length");
}

// ---- Sketches -----------------------------------------------------------------------------------
interface Frame { origin: Vec3; x: Vec3; y: Vec3; normal: Vec3 }
/** The axes of a sketch plane: y completes x and the normal to the right. */
function frameOf(plane: SketchPlane): Frame {
  const normal = unit(plane.normal), x = unit(plane.xAxis);
  return { origin: plane.origin, x, y: cross(normal, x), normal };
}
/** The corners of a closed outline, without repeated neighbours or a repeated last corner. */
function corners(values: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < values.length; i += 2) {
    const point: [number, number] = [values[i], values[i + 1]], last = out.at(-1);
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > EPSILON) out.push(point);
  }
  while (out.length > 1 && Math.hypot(out[0][0] - out.at(-1)![0], out[0][1] - out.at(-1)![1]) <= EPSILON) out.pop();
  return out.length >= 3 ? out : fail("invalid-profile", "An outline needs three distinct corners");
}
function polygon(frame: Frame, values: readonly number[], lift: number): R.Face {
  const lifted = add(frame.origin, times(frame.normal, lift));
  const face = (ring: readonly number[]) => R.makePolygon(corners(ring).map(([u, v]) => add(add(lifted, times(frame.x, u)), times(frame.y, v))));
  const drawn = face(values);
  if (isValid(drawn)) return drawn;
  // A drawing may run over itself at a sharp tip, by less than can be seen: only then is it untangled.
  const clean = untangled(values);
  return clean ? face(clean) : drawn;
}
/**
 * A ring drawn as a circle: a regular polygon of 24 corners or more, all at one distance from
 * its middle and one step apart. Sketches draw circles that way, and a CAD program keeps them
 * round, so the kernel builds the true circle instead of its facets.
 */
export function roundRing(values: readonly number[]): { centre: [number, number]; radius: number } | null {
  const ring = corners(values);
  if (ring.length < 24) return null;
  const centre: [number, number] = [ring.reduce((sum, [u]) => sum + u, 0) / ring.length, ring.reduce((sum, [, v]) => sum + v, 0) / ring.length];
  const radius = ring.reduce((sum, [u, v]) => sum + Math.hypot(u - centre[0], v - centre[1]), 0) / ring.length;
  const step = 2 * radius * Math.sin(Math.PI / ring.length), close = (a: number, b: number) => Math.abs(a - b) <= 1e-7 * Math.max(1, radius);
  if (!(radius > EPSILON)) return null;
  for (let i = 0; i < ring.length; i++) {
    const [u, v] = ring[i], [nu, nv] = ring[(i + 1) % ring.length];
    if (!close(Math.hypot(u - centre[0], v - centre[1]), radius) || !close(Math.hypot(nu - u, nv - v), step)) return null;
  }
  return { centre, radius };
}
/** The face of a ring: a true circle when it is one, its polygon otherwise. */
function ringFace(frame: Frame, values: readonly number[], lift: number): R.Face {
  const round = roundRing(values);
  if (!round) return polygon(frame, values, lift);
  const lifted = add(frame.origin, times(frame.normal, lift)), centre = add(add(lifted, times(frame.x, round.centre[0])), times(frame.y, round.centre[1]));
  return R.makeFace(R.assembleWire([R.makeCircle(round.radius, centre, frame.normal)]));
}
/** The faces of a profile on its plane, moved along the normal by lift. */
function profileFaces(frame: Frame, profile: readonly Outline3D[], lift: number): R.Face[] {
  return profile.map((outline) => {
    const face = ringFace(frame, outline.points, lift);
    return outline.holes.length ? R.addHolesInFace(face, outline.holes.map((hole) => ringFace(frame, hole, lift).outerWire())) : face;
  });
}
/** How many faces a shape has, counted without the lists of replicad, whose time grows with the square of it. */
function faceCount(shape: Solid3D): number {
  const kinds = R.getOC().TopAbs_ShapeEnum, explorer = new (R.getOC().TopExp_Explorer)(shape.wrapped, kinds.TopAbs_FACE, kinds.TopAbs_SHAPE);
  let count = 0;
  for (; explorer.More(); explorer.Next()) count++;
  explorer.delete();
  return count;
}
/** Results already found valid, so that they are not checked twice. */
const sound = new WeakSet<Solid3D | R.Face>();
function isValid(shape: Solid3D | R.Face): boolean {
  if (sound.has(shape)) return true;
  const analyzer = new (R.getOC().BRepCheck_Analyzer)(shape.wrapped, true, false), valid = analyzer.IsValid();
  analyzer.delete();
  if (valid) sound.add(shape);
  return valid;
}
/**
 * The same solid with the faces that continue one another joined. OpenCascade joins them wrongly now
 * and then, above all where many small faces meet at shallow angles, and leaves an invalid solid, so
 * what it gives is kept only when it is valid and encloses the same volume.
 */
function tidy(shape: Solid3D): Solid3D {
  if (faceCount(shape) > MAX_TIDY_FACES) return shape;
  try {
    const joined = shape.simplify(), volume = R.measureVolume(shape);
    if (isValid(joined) && Math.abs(R.measureVolume(joined) - volume) <= Math.abs(volume) * 1e-6) return joined;
  } catch { /* It is used as it is. */ }
  return shape;
}
function joinTwo(how: "fuse" | "cut" | "intersect", a: Solid3D, b: Solid3D): Solid3D {
  return tidy(a[how](b, { simplify: false }));
}
function fuseAll(shapes: Solid3D[]): Solid3D {
  return shapes.slice(1).reduce((sum, shape) => joinTwo("fuse", sum, shape), shapes[0]);
}

// ---- Tools --------------------------------------------------------------------------------------
type Extrude = Extract<Feature3D, { type: "extrude" }>;
type Revolve = Extract<Feature3D, { type: "revolve" }>;
type Body = Extract<Feature3D, { type: "body" }>;

/**
 * An extrusion along the normal of its plane, from -back to depth, or centred on the plane when
 * symmetric. A draft tilts the side walls about the sketch plane: a positive angle narrows the
 * solid along the normal, as a mould draws it out.
 */
function extrudeTool(feature: Extrude): Solid3D {
  const frame = frameOf(feature.plane);
  const [from, to] = feature.symmetric ? [-feature.depth / 2, feature.depth / 2] : [-feature.back, feature.depth];
  if (to - from <= EPSILON) fail("no-depth", "The extrusion has no depth");
  const along = new R.Vector(times(frame.normal, to - from));
  let tool = fuseAll(profileFaces(frame, feature.profile, from).map((face) => R.basicFaceExtrusion(face, along)));
  if (feature.draft) {
    const neutral = new R.Plane(frame.origin, frame.x, frame.normal);
    tool = tool.draft(feature.draft, (faces) => faces.not((caps) => caps.parallelTo(neutral)), neutral);
  }
  return tool;
}
/** A profile turned about the x or y axis of its sketch, through the origin of the sketch. */
function revolveTool(feature: Revolve): Solid3D {
  const frame = frameOf(feature.plane);
  return fuseAll(profileFaces(frame, feature.profile, 0).map((face) => R.revolution(face, frame.origin, feature.axis === "x" ? frame.x : frame.y, feature.angle)));
}

/** A solid through the outlines of the sections in order, smooth or with straight sides (SC-0181). */
function loftTool(feature: Extract<Feature3D, { type: "loft" }>): Solid3D {
  const wires = feature.sections.map((section) => ringFace(frameOf(section.plane), section.points, 0).outerWire());
  const made = R.loft(wires, { ruled: feature.ruled }) as Solid3D;
  if (!made || made.isNull) fail("invalid-profile", "The sections cannot be joined");
  return made;
}
/** Two numbers are the same scale, give or take rounding. */
const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
/** A vector carried by the linear part of a matrix, and a point by all of it. */
const carry = (m: readonly number[], [x, y, z]: Vec3): Vec3 => [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z];
const carryPoint = (m: readonly number[], point: Vec3): Vec3 => add(carry(m, point), [m[12], m[13], m[14]]);
/** The turn of a unit quaternion and a move, without stretching. */
function placed(solid: Solid3D, [x, y, z, w]: readonly number[], position: Vec3): Solid3D {
  const half = Math.sqrt(Math.max(0, 1 - w * w));
  if (half > 1e-12) solid = solid.rotate((2 * Math.acos(Math.max(-1, Math.min(1, w))) * 180) / Math.PI, [0, 0, 0], [x / half, y / half, z / half]);
  return solid.translate(position);
}
/** What a circle about `centre`, through the ends of two radii at a right angle, becomes under a matrix: an ellipse. */
function carriedCircle(m: readonly number[], centre: Vec3, u: Vec3, v: Vec3): R.Wire {
  const p = carry(m, u), q = carry(m, v), turn = Math.atan2(2 * dot(p, q), dot(p, p) - dot(q, q)) / 2;
  const major = add(times(p, Math.cos(turn)), times(q, Math.sin(turn))), minor = add(times(q, Math.cos(turn)), times(p, -Math.sin(turn))), middle = carryPoint(m, centre), normal = unit(cross(major, minor));
  return R.assembleWire([same(length(major), length(minor)) ? R.makeCircle(length(major), middle, normal) : R.makeEllipse(length(major), length(minor), middle, normal, unit(major))]);
}
/** The axes of the ellipsoid a ball of radius one becomes under a matrix, longest side of each: Jacobi turns of M times its transpose. */
function ballAxes(m: readonly number[]): { axes: Vec3[]; sizes: number[] } {
  const row = (i: number): Vec3 => [m[i], m[4 + i], m[8 + i]], a = [0, 1, 2].map((i) => [0, 1, 2].map((j) => dot(row(i), row(j)))), e = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 30; sweep++) for (const [i, j] of [[0, 1], [0, 2], [1, 2]]) {
    if (Math.abs(a[i][j]) <= 1e-15 * Math.sqrt(a[i][i] * a[j][j])) continue;
    const turn = Math.atan2(2 * a[i][j], a[i][i] - a[j][j]) / 2, c = Math.cos(turn), s = Math.sin(turn);
    for (const rows of [a, e]) for (let k = 0; k < 3; k++) [rows[k][i], rows[k][j]] = [c * rows[k][i] + s * rows[k][j], c * rows[k][j] - s * rows[k][i]];
    for (let k = 0; k < 3; k++) [a[i][k], a[j][k]] = [c * a[i][k] + s * a[j][k], c * a[j][k] - s * a[i][k]];
  }
  return { axes: [0, 1, 2].map((j) => [e[0][j], e[1][j], e[2][j]] as Vec3), sizes: [0, 1, 2].map((j) => Math.sqrt(a[j][j])) };
}
type RoundOrBox = Exclude<Body["shape"], { type: "mesh" } | { type: "part" }>;
/** A primitive at its own size, centred on its insertion point. */
function primitive(shape: RoundOrBox): Solid3D {
  switch (shape.type) {
    case "box": return R.makeBox(times(shape.size, -0.5), times(shape.size, 0.5));
    case "sphere": return R.makeSphere(shape.radius);
    case "cylinder": return R.makeCylinder(shape.radius, shape.height, [0, -shape.height / 2, 0], [0, 1, 0]);
    case "cone": {
      const h = shape.height / 2;
      if (shape.bottom <= EPSILON && shape.top <= EPSILON) fail("invalid-input", "A cone needs a radius at one end at least");
      return R.revolution(polygon(frameOf({ origin: [0, 0, 0], normal: [0, 0, 1], xAxis: [1, 0, 0] }), [0, -h, shape.bottom, -h, shape.top, h, 0, h], 0), [0, 0, 0], [0, 1, 0], 360);
    }
    case "torus": {
      if (shape.tube >= shape.radius) fail("invalid-input", "The tube of a torus must be thinner than its radius");
      const maker = new (R.getOC().BRepPrimAPI_MakeTorus)(shape.radius, shape.tube), solid = R.cast(maker.Shape()) as Solid3D;
      maker.delete();
      return solid;
    }
  }
}
/**
 * A primitive under a matrix that stretches it unevenly or slants it, still exact where the result
 * is: a slanted box, a ball turned ellipsoid, the oblique cylinder or cone between two ellipses.
 * Null for a torus, which has no such surface.
 */
function stretched(shape: RoundOrBox, m: readonly number[]): Solid3D | null {
  switch (shape.type) {
    case "box": {
      const [x, y, z] = times(shape.size, 0.5);
      return R.basicFaceExtrusion(R.makePolygon(([[-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z]] as Vec3[]).map((corner) => carryPoint(m, corner))), new R.Vector(carry(m, [0, 0, 2 * z])));
    }
    case "sphere": {
      const { axes, sizes } = ballAxes(m), [x, y] = axes, z = cross(x, y);
      return placed(R.makeEllipsoid(sizes[0] * shape.radius, sizes[1] * shape.radius, sizes[2] * shape.radius), decompose4([...x, 0, ...y, 0, ...z, 0, 0, 0, 0, 1]).rotation, [m[12], m[13], m[14]]);
    }
    case "cylinder":
      return R.basicFaceExtrusion(R.makeFace(carriedCircle(m, [0, -shape.height / 2, 0], [shape.radius, 0, 0], [0, 0, shape.radius])), new R.Vector(carry(m, [0, shape.height, 0])));
    case "cone": {
      const h = shape.height / 2, end = (radius: number, y: number) => (radius > EPSILON ? carriedCircle(m, [0, y, 0], [radius, 0, 0], [0, 0, radius]) : null), bottom = end(shape.bottom, -h), top = end(shape.top, h);
      const wires = [bottom, top].filter((wire) => wire !== null);
      if (!wires.length) fail("invalid-input", "A cone needs a radius at one end at least");
      return R.loft(wires, { ruled: true, ...(bottom ? {} : { startPoint: carryPoint(m, [0, -h, 0]) }), ...(top ? {} : { endPoint: carryPoint(m, [0, h, 0]) }) });
    }
    case "torus": return null;
  }
}
/**
 * A body of the part. It is centred on its insertion point as the primitives of the scene are:
 * cylinders and cones stand along Y with the bottom radius below, a torus lies about Z, and a part
 * is where its own features put it. The matrix places it. Bodies keep their exact surfaces; only a
 * torus or a part stretched unevenly is taken as a fine mesh of itself.
 */
function bodyTool(feature: Body, bodies: Readonly<Record<string, Mesh3D>>, facets: boolean): Solid3D {
  const { shape, matrix } = feature, m = matrix;
  const size = Math.abs(m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]));
  if (!(size > EPSILON ** 3)) fail("unsupported-placement", "A body placed with no size cannot be built");
  if (shape.type === "mesh") {
    const mesh = Object.hasOwn(bodies, shape.mesh) ? bodies[shape.mesh] : undefined;
    return meshSolid(mesh ?? fail("missing-mesh", "The part names a mesh the scene does not have"), matrix);
  }
  // Turned, moved and evenly sized, mirrored or not: everything keeps its surfaces.
  const place = decompose4(matrix), scale = Math.abs(place.scale[1]), near = (value: number, index: number) => Math.abs(value - matrix[index]) <= 1e-6 * Math.max(scale, Math.abs(matrix[index]));
  const even = place.scale.every((value) => same(Math.abs(value), scale)) && localMatrix(place).every(near);
  if (!even && shape.type !== "part" && !(facets && shape.type === "sphere")) {
    const solid = stretched(shape, matrix);
    if (solid) return solid;
  }
  let solid: Solid3D;
  if (shape.type === "part") {
    // A feature that cannot be built is left out here as it is where the part is seen.
    const inner = evaluateFeatures(shape.features, bodies, {}, facets);
    solid = inner.shape ?? fail(inner.errors[0]?.code ?? "empty-result", inner.errors[0]?.message ?? "The part has no solid to use");
  } else solid = primitive(shape);
  if (!even) return facetted(solid, matrix);
  if (place.scale[0] < 0) solid = solid.mirror([1, 0, 0], [0, 0, 0]);
  if (scale !== 1) solid = solid.scale(scale, [0, 0, 0]);
  return placed(solid, place.rotation, place.position);
}
/**
 * Whether features give a solid of many faces. OpenCascade meets a plane with an ellipsoid, a
 * general surface for it, in a tenth of a second: with hundreds of faces it would run for minutes
 * and out of memory, so an ellipsoid among them is taken as flat faces too.
 */
function manyFaces(features: readonly Feature3D[], bodies: Readonly<Record<string, Mesh3D>>): boolean {
  let count = 0;
  for (const feature of features) {
    if (feature.suppressed) continue;
    if (feature.type === "extrude" || feature.type === "revolve") for (const { points, holes } of feature.profile) for (const ring of [points, ...holes]) count += ring.length / 2;
    else if (feature.type === "pattern") count *= feature.count;
    else if (feature.type === "body" && feature.shape.type === "mesh" && Object.hasOwn(bodies, feature.shape.mesh)) count += packedLength(bodies[feature.shape.mesh].indices) / 3;
    else if (feature.type === "body" && feature.shape.type === "part" && manyFaces(feature.shape.features, bodies)) return true;
  }
  return count > MANY_FACES;
}
/** A solid as the flat faces of a fine mesh of it, under a matrix its surfaces cannot follow. */
function facetted(solid: Solid3D, matrix: readonly number[]): Solid3D {
  for (const angularTolerance of [0.13, 0.26, 0.52]) {
    const mesh = solid.mesh({ tolerance: diagonal(solid) / 500, angularTolerance });
    if (mesh.triangles.length / 3 <= MAX_MESH_TRIANGLES / 4 || angularTolerance > 0.5) return trianglesSolid(mesh.vertices, mesh.triangles, matrix);
  }
  return fail("mesh-too-large", "The body needs too many flat faces");
}
/** A closed stored mesh taken as a solid. */
function meshSolid(mesh: Mesh3D, matrix: readonly number[]): Solid3D {
  if (!validMesh(mesh)) fail("invalid-mesh", "The stored mesh does not hold together");
  return trianglesSolid(unpackFloats(mesh.positions), unpackIndices(mesh.indices), matrix);
}
/** The solid triangles enclose: each closed surface in them a body, or a cavity of the others. */
function trianglesSolid(positions: ArrayLike<number>, indices: ArrayLike<number>, m: readonly number[]): Solid3D {
  if (indices.length / 3 > MAX_MESH_TRIANGLES) fail("mesh-too-large", `A mesh taken as a solid may have ${MAX_MESH_TRIANGLES} triangles at most`);
  // Two corners nearer than the precision of the kernel, once placed, are one for it.
  const least = 3e-7 / Math.min(...[0, 4, 8].map((at) => Math.max(1e-12, Math.hypot(m[at], m[at + 1], m[at + 2]))));
  const closed = closedSurfaces(positions, indices, least) ?? fail("open-mesh", "The mesh does not close a volume");
  const points = Array.from({ length: closed.points.length / 3 }, (_, i) => carryPoint(m, [closed.points[i * 3], closed.points[i * 3 + 1], closed.points[i * 3 + 2]]));
  const mirrored = dot(cross(carry(m, [1, 0, 0]), carry(m, [0, 1, 0])), carry(m, [0, 0, 1])) < 0;
  const bodies: { solid: Solid3D; box: Vec3[] }[] = [], cavities: { solid: Solid3D; box: Vec3[] }[] = [];
  for (const surface of closed.surfaces) {
    const low: Vec3 = [Infinity, Infinity, Infinity], high: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const corner of surface.triangles) for (let axis = 0; axis < 3; axis++) { low[axis] = Math.min(low[axis], points[corner][axis]); high[axis] = Math.max(high[axis], points[corner][axis]); }
    // A cylinder that was turned into a mesh is round again, so its rim can take a thread or a round.
    const bar = roundBar(points, surface.triangles);
    let item = { solid: bar ? (R.makeCylinder(bar.radius, bar.height, bar.base, bar.axis) as Solid3D) : surfaceSolid(points, surface, mirrored), box: [low, high] };
    if (surface.cavity) { cavities.push(item); continue; }
    // Bodies that may meet become one; the others lie side by side.
    for (let i = bodies.length - 1; i >= 0; i--) {
      const other = bodies[i];
      if ([0, 1, 2].some((axis) => other.box[0][axis] > item.box[1][axis] || item.box[0][axis] > other.box[1][axis])) continue;
      const ends = [0, 1].map((end) => [0, 1, 2].map((axis) => Math[end ? "max" : "min"](other.box[end][axis], item.box[end][axis])) as Vec3);
      item = { solid: joinTwo("fuse", other.solid, item.solid), box: ends };
      bodies.splice(i, 1);
      i = bodies.length;
    }
    bodies.push(item);
  }
  const whole = bodies.length === 1 ? bodies[0].solid : (R.makeCompound(bodies.map((item) => item.solid)) as Solid3D);
  return cavities.reduce((solid, cavity) => joinTwo("cut", solid, cavity.solid), whole);
}
/** One closed surface as a solid: its triangles as faces that share their edges and corners, so nothing has to be sewn. */
function surfaceSolid(points: readonly Vec3[], { triangles, mates, flat }: ClosedSurface, mirrored: boolean): Solid3D {
  const oc = R.getOC(), garbage: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(item: T): T => { garbage.push(item); return item; };
  try {
    const point = (corner: number) => keep(new oc.gp_Pnt(...points[corner]));
    const vertices = new Map<number, InstanceType<OpenCascade["TopoDS_Vertex"]>>(), edges: InstanceType<OpenCascade["TopoDS_Edge"]>[] = [];
    const vertex = (corner: number) => {
      let found = vertices.get(corner);
      if (!found) vertices.set(corner, (found = keep(keep(new oc.BRepBuilderAPI_MakeVertex(point(corner))).Vertex())));
      return found;
    };
    const edge = (side: number) => {
      const next = side % 3 === 2 ? side - 2 : side + 1;
      return (edges[side] ??= edges[mates[side]] = keep(keep(new oc.BRepBuilderAPI_MakeEdge(vertex(triangles[side]), vertex(triangles[next]))).Edge()));
    };
    const builder = keep(new oc.TopoDS_Builder()), shell = keep(new oc.TopoDS_Shell());
    builder.MakeShell(shell);
    for (let at = 0; at < triangles.length; at += 3) {
      const [a, b, c] = [points[triangles[at]], points[triangles[at + 1]], points[triangles[at + 2]]], normal = unit(cross(unit(minus(b, a)), unit(minus(c, a))));
      const plane = keep(new oc.gp_Pln(point(triangles[at]), keep(new oc.gp_Dir(...times(normal, mirrored ? -1 : 1)))));
      const wire = keep(keep(new oc.BRepBuilderAPI_MakeWire(edge(at), edge(at + 1), edge(at + 2))).Wire());
      builder.Add(shell, keep(keep(new oc.BRepBuilderAPI_MakeFace(plane, wire, true)).Face()));
    }
    shell.Closed(true);
    const solid = R.cast(keep(new oc.ShapeFix_Solid()).SolidFromShell(shell)) as Solid3D;
    // Joining the flat faces first saves time later when there are many, as in the mesh of a part.
    return flat * 60 > triangles.length ? tidy(solid) : solid;
  } finally {
    garbage.forEach((item) => item.delete());
  }
}

// ---- Combining ----------------------------------------------------------------------------------
function combine(current: Solid3D | null, tool: Solid3D, operation: Operation): Solid3D {
  if (!current) return operation === "new" || operation === "add" ? tool : fail("nothing-to-cut", "There is no solid yet to cut or intersect");
  switch (operation) {
    case "new": return R.makeCompound([current, tool]) as Solid3D;
    case "add": return joinTwo("fuse", current, tool);
    case "remove": return joinTwo("cut", current, tool);
    case "intersect": return joinTwo("intersect", current, tool);
  }
}
/** A result is kept only when OpenCascade finds it valid and it holds some volume. */
function checked(shape: Solid3D): Solid3D {
  if (!isValid(shape)) fail("invalid-result", "The result is not a valid solid");
  if (!shape.solids.length || !(R.measureVolume(shape) > EPSILON ** 3)) fail("empty-result", "The result has no volume left");
  return shape;
}

// ---- Picking ------------------------------------------------------------------------------------
function diagonal(shape: Solid3D): number {
  const [low, high] = shape.boundingBox.bounds;
  return Math.hypot(high[0] - low[0], high[1] - low[1], high[2] - low[2]);
}
/** For each point, the nearest element within the tolerance, once each. */
function nearest<T extends R.Edge | R.Face>(elements: T[], points: readonly number[], tolerance: number): T[] {
  const chosen = new Set<number>();
  for (let i = 0; i + 2 < points.length; i += 3) {
    const query = new R.DistanceQuery(R.makeVertex([points[i], points[i + 1], points[i + 2]]));
    let best = -1, distance = Infinity;
    elements.forEach((element, index) => {
      const value = query.distanceTo(element);
      if (value < distance) { distance = value; best = index; }
    });
    query.delete();
    if (best >= 0 && distance <= tolerance) chosen.add(best);
  }
  return [...chosen].map((index) => elements[index]);
}
/**
 * The edges that can be rounded or chamfered: not the seam where a closed face meets itself, as
 * on the side of a cylinder, nor the point an edge shrinks to at the pole of a sphere.
 */
function roundable(shape: Solid3D): R.Edge[] {
  const tool = R.getOC().BRep_Tool, seams: R.Edge[] = [];
  for (const face of shape.faces) for (const edge of face.edges) if (tool.IsClosed(edge.wrapped, face.wrapped)) seams.push(edge);
  return shape.edges.filter((edge) => !tool.Degenerated(edge.wrapped) && !seams.some((seam) => seam.isSame(edge)));
}
/** Points in the middle of the edges a feature made: those that were not on the solid before it. */
function madeEdges(previous: Solid3D | null, next: Solid3D, tolerance: number): number[] {
  const before = previous ? new R.DistanceQuery(R.makeCompound(previous.edges)) : null, out: number[] = [];
  for (const edge of roundable(next)) {
    const middle = edge.pointAt(0.5).toTuple();
    if (!before || before.distanceTo(R.makeVertex(middle)) > tolerance) out.push(...middle);
  }
  before?.delete();
  return out;
}
function edgesOf(shape: Solid3D, query: EdgeQuery, made: ReadonlyMap<string, readonly number[]>, tolerance: number): R.Edge[] | "all" {
  if (query.kind === "all") return "all";
  const points = query.kind === "picked" ? query.points : made.get(query.feature) ?? [];
  const edges = nearest(roundable(shape), points, tolerance);
  return edges.length ? edges : fail("no-edges", "No edge of the solid is near the chosen points");
}

// ---- Threads ------------------------------------------------------------------------------------
type Thread = Extract<Feature3D, { type: "thread" }>;
/** The circle of a round edge: its centre, radius and the unit normal of its plane. */
function circleOf(edge: R.Edge): { centre: Vec3; radius: number; normal: Vec3 } {
  const oc = R.getOC(), adaptor = new oc.BRepAdaptor_Curve(edge.wrapped), circle = adaptor.Circle();
  const location = circle.Location(), axis = circle.Axis(), direction = axis.Direction();
  const out = { centre: [location.X(), location.Y(), location.Z()] as Vec3, radius: circle.Radius(), normal: unit([direction.X(), direction.Y(), direction.Z()]) };
  [direction, axis, location, circle, adaptor].forEach((item) => item.delete());
  return out;
}
/**
 * A helix of a pitch and a height about an axis through start, as a line on the unrolled cylinder.
 * replicad builds the same, but approximates its 3D curve within a hundredth of a millimetre, a
 * percent of the depth of a fine thread; this one keeps within a millionth of the radius.
 */
function helixWire(pitch: number, height: number, radius: number, start: Vec3, axis: Vec3, left: boolean): R.Wire {
  const oc = R.getOC(), garbage: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(item: T): T => { garbage.push(item); return item; };
  try {
    const line = keep(new oc.Geom2d_Line(keep(new oc.gp_Pnt2d(0, 0)), keep(new oc.gp_Dir2d(left ? -2 * Math.PI : 2 * Math.PI, pitch))));
    const end = (height / pitch) * Math.hypot(2 * Math.PI, pitch);
    const segment = keep(new oc.GC_MakeSegment2d(keep(line.Value(0)), keep(line.Value(end))));
    const frame = keep(new oc.gp_Ax3(keep(new oc.gp_Pnt(...start)), keep(new oc.gp_Dir(...axis))));
    const surface = keep(new oc.Geom_CylindricalSurface(frame, radius));
    const edge = keep(new oc.BRepBuilderAPI_MakeEdge(keep(segment.Value()), surface)).Edge();
    const wire = keep(new oc.BRepBuilderAPI_MakeWire(edge)).Wire();
    oc.BRepLib.BuildCurves3d(wire, radius * 1e-6, oc.GeomAbs_Shape.GeomAbs_C2, 14, 200);
    return new R.Wire(wire);
  } finally {
    garbage.forEach((item) => item.delete());
  }
}
/**
 * How closely, as a part of its depth, the surfaces of a thread follow the true screw motion: a
 * thousandth keeps the volume of the grooves within a few millionths of its analytic value.
 */
const SWEEP_TOLERANCE = 1e-3;
/**
 * A section swept along a spine in the Frenet frame, closed into a solid. OpenCascade approximates
 * the swept surfaces within a tenth of a millimetre by default, as much as a tenth of the depth of
 * a fine thread in a part measured in metres, so the tolerance is given here.
 */
function sweepAlong(section: R.Wire, spine: R.Wire, tolerance: number): Solid3D {
  const oc = R.getOC(), builder = new oc.BRepOffsetAPI_MakePipeShell(spine.wrapped);
  try {
    builder.SetMode(true);
    builder.SetTolerance(tolerance, tolerance, 1e-3);
    builder.Add(section.wrapped, false, false);
    builder.Build();
    if (!builder.MakeSolid()) fail("kernel", "The thread could not be closed into a solid");
    return R.cast(builder.Shape()) as Solid3D;
  } finally {
    builder.delete();
  }
}
/**
 * The tool a thread cuts with: a 60 degree V groove turned along a helix about the axis of the
 * round face, so the solid keeps the crests and loses the grooves. On a screw the V points inwards
 * from the cylinder, its crest left at the radius it had; in a nut it points outwards from the
 * hole, whose radius stays the minor radius of the thread, as a tap cuts it.
 *
 * The section lies in a plane through the axis, as standards draw it, and the sweep keeps it there:
 * the Frenet frame of a helix turns and climbs with it, so the section moves by one screw motion.
 * It starts outside the material, before the rim, and its middle stops half a groove short of the
 * length, so the groove runs out of the rim and ends where the thread ends. The V reaches a tenth of
 * a pitch past the surface, so that the cut does not end on the surface it cuts.
 */
function threadTool(shape: Solid3D, feature: Thread, tolerance: number): Solid3D {
  const circles = roundable(shape).filter((edge) => edge.geomType === "CIRCLE" && edge.isClosed);
  const [edge] = nearest(circles, feature.edges.points, tolerance);
  if (!edge) return fail("no-edges", "No circular edge of the solid is near the chosen point");
  const { centre, radius, normal } = circleOf(edge);
  const face = shape.faces.find((item) => item.geomType === "CYLINDRE" && item.edges.some((other) => other.isSame(edge)));
  if (!face) return fail("invalid-input", "The chosen circle is not the rim of a cylinder or a hole");
  // Into the material: towards the middle of the round face along its axis.
  const side = dot(minus(face.center.toTuple() as Vec3, centre), normal);
  if (Math.abs(side) <= EPSILON) return fail("invalid-input", "The round face has no length along its axis");
  const axis = times(normal, Math.sign(side));
  const extent = Math.max(...face.edges.flatMap((item) => Array.from({ length: 17 }, (_, step) => dot(minus(item.pointAt(step / 16).toTuple() as Vec3, centre), axis))));
  const rim = edge.pointAt(0.25).toTuple() as Vec3, radial = minus(minus(rim, centre), times(axis, dot(minus(rim, centre), axis)));
  const outwards = dot(face.normalAt(rim).toTuple() as Vec3, radial) > 0;
  if (outwards !== feature.external) return fail("invalid-input", feature.external ? "An external thread needs the rim of a cylinder, not of a hole" : "An internal thread needs the rim of a hole, not of a cylinder");
  const pitch = feature.pitch, depth = feature.depth ?? threadDepth(pitch, feature.external), height = (Math.sqrt(3) / 2) * pitch;
  if (depth > 0.8 * height) fail("invalid-input", "The thread is deeper than a 60 degree groove of its pitch allows");
  if (feature.external && depth >= radius) fail("invalid-input", "The thread is as deep as the radius of the cylinder");
  if (feature.length < pitch) fail("invalid-input", "A thread must be one pitch long at least");
  if (feature.length > extent * (1 + 1e-6)) fail("invalid-input", "The thread is longer than the round face it is cut along");
  const past = 0.1 * pitch, half = (depth + past) / Math.sqrt(3);
  if (!feature.external && radius <= past) fail("invalid-input", "The hole is too small for this thread");
  const from = -half - 0.05 * pitch, to = feature.length - depth / Math.sqrt(3);
  const start = add(centre, times(axis, from));
  const helix = helixWire(pitch, to - from, radius, start, axis, feature.turn === "left");
  const first = minus(helix.startPoint.toTuple() as Vec3, start), out = unit(minus(first, times(axis, dot(first, axis))));
  const at = (across: number, along: number): Vec3 => add(add(start, times(out, across)), times(axis, along));
  const [apex, base] = feature.external ? [radius - depth, radius + past] : [radius + depth, radius - past];
  const section = R.makePolygon([at(apex, 0), at(base, -half), at(base, half)]).outerWire();
  const groove = sweepAlong(section, helix, depth * SWEEP_TOLERANCE);
  return joinTwo("cut", shape, groove);
}

// ---- Evaluation ---------------------------------------------------------------------------------
interface Evaluation { shape: Solid3D | null; errors: FeatureError[]; made: ReadonlyMap<string, readonly number[]> }
/** The steps whose new edges a later fillet or chamfer names. */
const referencedBy = (features: readonly Feature3D[]) => new Set(features.flatMap((item) => ((item.type === "fillet" || item.type === "chamfer") && item.edges.kind === "feature" ? [item.edges.feature] : [])));
/** Builds the features in order; a feature that fails is reported and left out, and the rest go on. */
export function evaluateFeatures(features: readonly Feature3D[], bodies: Readonly<Record<string, Mesh3D>>, options: BuildOptions = {}, facets = manyFaces(features, bodies), from?: { at: number; shape: Solid3D | null; made: ReadonlyMap<string, readonly number[]>; errors: readonly FeatureError[] }): Evaluation {
  if (!loaded) throw new Error("The solid kernel is not loaded");
  const referenced = referencedBy(features), made = new Map<string, readonly number[]>(from?.made), errors: FeatureError[] = [...(from?.errors ?? [])];
  let current: Solid3D | null = from?.shape ?? null;
  for (const feature of features.slice(from?.at ?? 0)) {
    if (feature.suppressed) continue;
    try {
      const tolerance = options.pickTolerance ?? (current ? Math.max(1e-6, diagonal(current) / 100) : 1e-6);
      const next = checked(apply(feature, current, bodies, made, tolerance, facets));
      if (referenced.has(feature.id)) made.set(feature.id, madeEdges(current, next, options.pickTolerance ?? Math.max(1e-7, diagonal(next) * 1e-6)));
      current = next;
    } catch (error) {
      errors.push({ feature: feature.id, ...describe(error) });
    }
  }
  return { shape: current, errors, made };
}
function apply(feature: Feature3D, current: Solid3D | null, bodies: Readonly<Record<string, Mesh3D>>, made: ReadonlyMap<string, readonly number[]>, tolerance: number, facets: boolean): Solid3D {
  const solid = (): Solid3D => current ?? fail("nothing-to-change", "There is no solid yet to change");
  switch (feature.type) {
    case "extrude": return combine(current, extrudeTool(feature), feature.operation);
    case "revolve": return combine(current, revolveTool(feature), feature.operation);
    case "loft": return combine(current, loftTool(feature), feature.operation);
    case "body": {
      const next = combine(current, bodyTool(feature, bodies, facets), feature.operation);
      if (current && feature.operation === "remove") {
        // A tool that misses the solid takes nothing from it: said, so that the piece is not used up for nothing.
        const before = R.measureVolume(current);
        if (Math.abs(before - R.measureVolume(next)) <= before * 1e-9) fail("nothing-to-cut", "The tool does not touch the solid");
      }
      return next;
    }
    case "fillet": {
      const edges = edgesOf(solid(), feature.edges, made, tolerance);
      return edges === "all" ? solid().fillet(feature.radius) : solid().fillet((edge) => (edges.some((item) => item.isSame(edge)) ? feature.radius : null));
    }
    case "chamfer": {
      const edges = edgesOf(solid(), feature.edges, made, tolerance);
      return edges === "all" ? solid().chamfer(feature.distance) : solid().chamfer((edge) => (edges.some((item) => item.isSame(edge)) ? feature.distance : null));
    }
    case "shell": {
      if (Math.abs(feature.thickness) <= EPSILON) fail("invalid-input", "A shell needs a thickness");
      const faces = nearest(solid().faces, feature.faces.points, tolerance);
      if (!faces.length) fail("no-faces", "Choose at least one face of the solid to open");
      // Positive thickness keeps the walls inside the outer surface; negative grows them outwards.
      return solid().shell(feature.thickness, (finder) => finder.inList(faces));
    }
    case "mirror": {
      const frame = frameOf(feature.plane);
      return joinTwo("fuse", solid(), solid().clone().mirror(frame.normal, frame.origin));
    }
    case "thread": return threadTool(solid(), feature, tolerance);
    case "pattern": {
      const base = solid(), axis = unit(feature.direction), copies = [base];
      const full = feature.mode === "circular" && Math.abs(Math.abs(feature.step) - 360) <= 1e-9;
      const turn = feature.step / (full ? feature.count : feature.count - 1);
      for (let index = 1; index < feature.count; index++) {
        const copy = base.clone();
        copies.push(feature.mode === "linear" ? copy.translate(times(axis, feature.step * index)) : copy.rotate(turn * index, feature.point, axis));
      }
      return fuseAll(copies);
    }
  }
}

// ---- Results ------------------------------------------------------------------------------------
function meshOf(shape: Solid3D, options: BuildOptions): Omit<PartMesh, "errors"> {
  // Finer than a hundred-thousandth of the part, or than a hundredth of a radian, would only spend
  // memory and time: a torus of a metre meshed at a tenth of a millimetre has some 800 000 triangles.
  const size = diagonal(shape), tolerance = Math.max(options.tolerance ?? size / 1000, size * 1e-5, 1e-7);
  const angularTolerance = Math.max(options.angularTolerance ?? 0.1, 0.01);
  const faces = shape.mesh({ tolerance, angularTolerance }), edges = shape.meshEdges({ tolerance, angularTolerance });
  return { positions: packNumbers(faces.vertices), normals: packNumbers(faces.normals), indices: packNumbers(faces.triangles, "index"), lines: packNumbers(edges.lines) };
}
/** What a part was after its last step, to go on from it: a step added to a part does not build the ones before it again. */
interface Built { key: string; shape: Solid3D | null; made: ReadonlyMap<string, readonly number[]>; errors: readonly FeatureError[] }
/** Each solid holds memory of the kernel, so only those of the last parts are kept. */
const MAX_BUILT = 4;
let built: Built[] = [];
/** Two different hashes of a text, enough to tell one stored mesh from another without keeping both. */
function printOf(text: string): string {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (let i = 0; i < text.length; i++) { const code = text.charCodeAt(i); a = Math.imul(a ^ code, 0x01000193); b = Math.imul(b ^ code, 0x5bd1e995) ^ (b >>> 13); }
  return `${text.length}.${a >>> 0}.${b >>> 0}`;
}
/** Names of a part after each of its steps: everything that says what is built goes into them. */
function stepKeys(features: readonly Feature3D[], bodies: Readonly<Record<string, Mesh3D>>, options: BuildOptions, facets: boolean): string[] {
  const prints = new Map<string, string>(), body = (id: string) => {
    let print = prints.get(id);
    if (print === undefined) { const mesh = Object.hasOwn(bodies, id) ? bodies[id] : undefined; print = mesh ? printOf(mesh.positions) + printOf(mesh.indices) : "none"; prints.set(id, print); }
    return print;
  };
  let key = `${facets}|${options.pickTolerance ?? ""}`;
  return features.map((feature) => (key = printOf(key + JSON.stringify(feature, (name, value: unknown) => (name === "mesh" && typeof value === "string" ? body(value) : value)))));
}
/** The mesh of a part: its faces, its edges as lines and the features that failed. Empty lists when nothing was built. */
export function buildPartNow(features: readonly Feature3D[], bodies: Readonly<Record<string, Mesh3D>>, options: BuildOptions = {}): PartMesh {
  const facets = manyFaces(features, bodies), keys = stepKeys(features, bodies, options, facets), referenced = referencedBy(features);
  // The furthest step built already; the edges that later steps ask for must have been noted then.
  let from: Built | undefined, at = keys.length;
  while (at > 0 && !(from = built.find((item) => item.key === keys[at - 1] && features.slice(0, at).every(({ id, suppressed }) => suppressed || !referenced.has(id) || item.made.has(id) || item.errors.some((error) => error.feature === id))))) at--;
  const { shape, errors, made } = evaluateFeatures(features, bodies, options, facets, from && { ...from, at });
  if (keys.length) built = [{ key: keys.at(-1)!, shape, made, errors }, ...built.filter((item) => item.key !== keys.at(-1))].slice(0, MAX_BUILT);
  return shape ? { ...meshOf(shape, options), errors: [...errors] } : { positions: "", normals: "", indices: "", lines: "", errors };
}
/**
 * The solids of a STEP file as one mesh in metres (SC-0180). OpenCascade converts what it reads
 * from the unit the file was written in to the unit of its session, which writing a STEP file
 * also sets, so it is set to metres, the unit of the scene, before each reading. The file is
 * data: only its geometry is kept.
 */
export async function readStepNow(data: ArrayBuffer, options: BuildOptions = {}): Promise<PartMesh> {
  let shape: Solid3D;
  try {
    R.getOC().Interface_Static.SetCVal("xstep.cascade.unit", "M");
    shape = (await R.importSTEP(new Blob([data]))) as Solid3D;
  } catch {
    throw new Error("The STEP file cannot be read");
  }
  if (!shape || shape.isNull || !(diagonal(shape) > 0)) throw new Error("The STEP file has no solids");
  return { ...meshOf(shape, options), errors: [] };
}
/** The part as a STEP file in millimetres, the unit CAD programs expect; the scene keeps metres. */
export async function exportStepNow(features: readonly Feature3D[], bodies: Readonly<Record<string, Mesh3D>>, options: BuildOptions = {}): Promise<ArrayBuffer> {
  const { shape } = evaluateFeatures(features, bodies, options);
  if (!shape) throw new Error("The part has no solid to export");
  return R.exportSTEP([{ shape, name: "Part" }], { unit: "MM", modelUnit: "M" }).arrayBuffer();
}
