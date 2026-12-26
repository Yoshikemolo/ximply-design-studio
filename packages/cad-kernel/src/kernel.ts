import * as R from "replicad";
import { threadDepth, type EdgeQuery, type Feature3D, type Operation, type SketchPlane } from "../../domain/src/part3d";
import { validMesh, type Mesh3D, type Outline3D, type Vec3 } from "../../domain/src/scene3d";
import { decompose4, localMatrix, packNumbers, unpackFloats, unpackIndices } from "../../domain/src/space3d";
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

/** Triangles a closed mesh may have to be taken as a solid: each one becomes a face of the kernel. */
export const MAX_MESH_TRIANGLES = 10_000;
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
  return R.makePolygon(corners(values).map(([u, v]) => add(add(lifted, times(frame.x, u)), times(frame.y, v))));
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
function fuseAll(shapes: Solid3D[]): Solid3D {
  return shapes.slice(1).reduce((sum, shape) => sum.fuse(shape), shapes[0]);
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
/**
 * A body of the part. It is centred on its insertion point as the primitives of the scene are:
 * cylinders and cones stand along Y with the bottom radius below, a torus lies about Z. The
 * matrix places it; a box and a sphere may be stretched along their axes, round bodies only
 * evenly across them, and a stored mesh takes the whole matrix.
 */
function bodyTool(feature: Body, bodies: Readonly<Record<string, Mesh3D>>): Solid3D {
  const { shape, matrix } = feature;
  if (shape.type === "mesh") {
    const mesh = Object.hasOwn(bodies, shape.mesh) ? bodies[shape.mesh] : undefined;
    return meshSolid(mesh ?? fail("missing-mesh", "The part names a mesh the scene does not have"), matrix);
  }
  const place = decompose4(matrix), rebuilt = localMatrix(place);
  if (rebuilt.some((value, index) => index % 4 !== 3 && Math.abs(value - matrix[index]) > 1e-6 * Math.max(1, Math.abs(matrix[index]))))
    fail("unsupported-placement", "A slanted placement can only be given to a stored mesh");
  const [sx, sy, sz] = place.scale.map(Math.abs) as Vec3;
  if (Math.min(sx, sy, sz) <= EPSILON) fail("unsupported-placement", "A body placed with no size cannot be built");
  const round = () => same(sx, sz) || fail("unsupported-placement", "A round body can only be stretched evenly across its axis");
  let solid: Solid3D;
  switch (shape.type) {
    case "box": {
      const half: Vec3 = [shape.size[0] * sx / 2, shape.size[1] * sy / 2, shape.size[2] * sz / 2];
      solid = R.makeBox(times(half, -1), half);
      break;
    }
    case "sphere":
      solid = same(sx, sy) && same(sx, sz) ? R.makeSphere(shape.radius * sx) : R.makeEllipsoid(shape.radius * sx, shape.radius * sy, shape.radius * sz);
      break;
    case "cylinder":
      round();
      solid = R.makeCylinder(shape.radius * sx, shape.height * sy, [0, -shape.height * sy / 2, 0], [0, 1, 0]);
      break;
    case "cone": {
      round();
      const h = shape.height * sy / 2, bottom = shape.bottom * sx, top = shape.top * sx;
      if (bottom <= EPSILON && top <= EPSILON) fail("invalid-input", "A cone needs a radius at one end at least");
      const profile = [0, -h, bottom, -h, top, h, 0, h];
      const face = polygon(frameOf({ origin: [0, 0, 0], normal: [0, 0, 1], xAxis: [1, 0, 0] }), profile, 0);
      solid = R.revolution(face, [0, 0, 0], [0, 1, 0], 360);
      break;
    }
    case "torus": {
      if (!same(sx, sy) || !same(sx, sz)) fail("unsupported-placement", "A torus can only be scaled evenly");
      if (shape.tube * sx >= shape.radius * sx) fail("invalid-input", "The tube of a torus must be thinner than its radius");
      const maker = new (R.getOC().BRepPrimAPI_MakeTorus)(shape.radius * sx, shape.tube * sx);
      solid = R.cast(maker.Shape()) as Solid3D;
      maker.delete();
      break;
    }
  }
  const [x, y, z, w] = place.rotation, half = Math.sqrt(Math.max(0, 1 - w * w));
  if (half > 1e-12) solid = solid.rotate((2 * Math.acos(Math.max(-1, Math.min(1, w))) * 180) / Math.PI, [0, 0, 0], [x / half, y / half, z / half]);
  return solid.translate(place.position);
}
/** A closed stored mesh taken as a solid: each triangle a face, sewn into a shell and closed. */
function meshSolid(mesh: Mesh3D, matrix: readonly number[]): Solid3D {
  if (!validMesh(mesh)) fail("invalid-mesh", "The stored mesh does not hold together");
  const positions = unpackFloats(mesh.positions), indices = unpackIndices(mesh.indices);
  if (indices.length / 3 > MAX_MESH_TRIANGLES) fail("mesh-too-large", `A mesh taken as a solid may have ${MAX_MESH_TRIANGLES} triangles at most`);
  const m = matrix, corner = (index: number): Vec3 => {
    const [px, py, pz] = [positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]];
    return [m[0] * px + m[4] * py + m[8] * pz + m[12], m[1] * px + m[5] * py + m[9] * pz + m[13], m[2] * px + m[6] * py + m[10] * pz + m[14]];
  };
  // A matrix that mirrors turns the faces inside out, so their corners go the other way round.
  const mirrored = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]) < 0;
  const faces: R.Face[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = corner(indices[i]), b = corner(indices[i + 1]), c = corner(indices[i + 2]);
    if (length(cross(add(b, times(a, -1)), add(c, times(a, -1)))) <= 1e-18) continue;
    faces.push(R.makePolygon(mirrored ? [a, c, b] : [a, b, c]));
  }
  if (faces.length < 4) fail("open-mesh", "The mesh does not close a volume");
  let solid: Solid3D;
  try {
    const shell = R.weldShellsAndFaces(faces);
    if (!R.getOC().BRep_Tool.IsClosed(shell.wrapped)) throw new Error("open");
    solid = R.makeSolid([shell]);
  } catch {
    return fail("open-mesh", "The mesh does not close a volume");
  }
  if (!(R.measureVolume(solid) > EPSILON ** 2)) fail("open-mesh", "The mesh does not close a volume");
  try { return solid.simplify(); } catch { return solid; }
}

// ---- Combining ----------------------------------------------------------------------------------
function combine(current: Solid3D | null, tool: Solid3D, operation: Operation): Solid3D {
  if (!current) return operation === "new" || operation === "add" ? tool : fail("nothing-to-cut", "There is no solid yet to cut or intersect");
  switch (operation) {
    case "new": return R.makeCompound([current, tool]) as Solid3D;
    case "add": return current.fuse(tool);
    case "remove": return current.cut(tool);
    case "intersect": return current.intersect(tool);
  }
}
/** A result is kept only when OpenCascade finds it valid and it holds some volume. */
function checked(shape: Solid3D): Solid3D {
  const analyzer = new (R.getOC().BRepCheck_Analyzer)(shape.wrapped, true, false);
  const valid = analyzer.IsValid();
  analyzer.delete();
  if (!valid) fail("invalid-result", "The result is not a valid solid");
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
function edgesOf(shape: Solid3D, query: EdgeQuery, made: ReadonlyMap<string, number[]>, tolerance: number): R.Edge[] | "all" {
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
  return shape.cut(groove);
}

// ---- Evaluation ---------------------------------------------------------------------------------
interface Evaluation { shape: Solid3D | null; errors: FeatureError[] }
/** Builds the features in order; a feature that fails is reported and left out, and the rest go on. */
export function evaluateFeatures(features: readonly Feature3D[], bodies: Readonly<Record<string, Mesh3D>>, options: BuildOptions = {}): Evaluation {
  if (!loaded) throw new Error("The solid kernel is not loaded");
  const referenced = new Set(features.flatMap((item) => ((item.type === "fillet" || item.type === "chamfer") && item.edges.kind === "feature" ? [item.edges.feature] : [])));
  const made = new Map<string, number[]>(), errors: FeatureError[] = [];
  let current: Solid3D | null = null;
  for (const feature of features) {
    if (feature.suppressed) continue;
    try {
      const tolerance = options.pickTolerance ?? (current ? Math.max(1e-6, diagonal(current) / 100) : 1e-6);
      const next = checked(apply(feature, current, bodies, made, tolerance));
      if (referenced.has(feature.id)) made.set(feature.id, madeEdges(current, next, options.pickTolerance ?? Math.max(1e-7, diagonal(next) * 1e-6)));
      current = next;
    } catch (error) {
      errors.push({ feature: feature.id, ...describe(error) });
    }
  }
  return { shape: current, errors };
}
function apply(feature: Feature3D, current: Solid3D | null, bodies: Readonly<Record<string, Mesh3D>>, made: ReadonlyMap<string, number[]>, tolerance: number): Solid3D {
  const solid = (): Solid3D => current ?? fail("nothing-to-change", "There is no solid yet to change");
  switch (feature.type) {
    case "extrude": return combine(current, extrudeTool(feature), feature.operation);
    case "revolve": return combine(current, revolveTool(feature), feature.operation);
    case "loft": return combine(current, loftTool(feature), feature.operation);
    case "body": {
      const next = combine(current, bodyTool(feature, bodies), feature.operation);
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
      return solid().fuse(solid().clone().mirror(frame.normal, frame.origin));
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
/** The mesh of a part: its faces, its edges as lines and the features that failed. Empty lists when nothing was built. */
export function buildPartNow(features: readonly Feature3D[], bodies: Readonly<Record<string, Mesh3D>>, options: BuildOptions = {}): PartMesh {
  const { shape, errors } = evaluateFeatures(features, bodies, options);
  return shape ? { ...meshOf(shape, options), errors } : { positions: "", normals: "", indices: "", lines: "", errors };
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
