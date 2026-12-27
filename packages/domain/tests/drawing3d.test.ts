import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Layer, newLayer } from "../src/document";
import { type Anchor, flatten } from "../src/curves";
import { drawingOutlines, drawingPath, drawingProfile, drawingScale } from "../src/drawing3d";
import { pageInk, pruneScene, validScene } from "../src/scene3d";
import { packNumbers } from "../src/space3d";

/** Drawings of the page as the start of 3D pieces (FEAT-0014, SC-0171). */
const rect = (id: string, x: number, y: number, width: number, height: number): Layer => ({ ...newLayer("rectangle", id, { x, y }), width, height });
const path = (id: string, points: { x: number; y: number }[], closed = false): Layer => ({ ...newLayer("path", id, { x: 0, y: 0 }), points, ...(closed ? { closed: true } : {}) }) as Layer;
const pairs = (flat: readonly number[]) => Array.from({ length: flat.length / 2 }, (_, i) => [flat[2 * i], flat[2 * i + 1]]);
const signedArea = (flat: readonly number[]) => pairs(flat).reduce((sum, [x, y], i, all) => { const [u, v] = all[(i + 1) % all.length]; return sum + x * v - u * y; }, 0) / 2;

describe("drawings as 3D pieces", () => {
  it("makes the longest side one metre about the middle of the drawing", () => {
    expect(drawingScale([rect("a", 100, 50, 200, 100)])).toEqual({ x: 200, y: 100, scale: 1 / 200 });
    expect(drawingScale([])).toBeNull();
  });

  it("turns a ring into one outline with its hole, and a shape in the hole into a solid again", () => {
    const layers = [rect("outer", 0, 0, 100, 100), rect("hole", 25, 25, 50, 50), rect("island", 40, 40, 20, 20)];
    const outlines = drawingOutlines(layers, drawingScale(layers)!);
    expect(outlines).toHaveLength(2);
    const [outer, island] = outlines;
    expect(outer.holes).toHaveLength(1);
    expect(island.holes).toHaveLength(0);
    // Outlines turn counterclockwise and holes clockwise, with y up as in space.
    expect(signedArea(outer.points)).toBeCloseTo(1, 6);
    expect(signedArea(outer.holes[0])).toBeCloseTo(-0.25, 6);
    expect(signedArea(island.points)).toBeCloseTo(0.04, 6);
    // The page grows down and space grows up: the top of the page is the top of the piece.
    const ys = pairs(outer.points).map(([, y]) => y);
    expect(Math.max(...ys)).toBeCloseTo(0.5, 6);
  });

  it("puts points only at the anchors of straight stretches, and along the curves", () => {
    const at = (x: number, y: number, into = { x, y }, out = { x, y }): Anchor => ({ point: { x, y }, incoming: into, outgoing: out, smooth: false });
    const shape = (nodes: Anchor[], more: Partial<Layer> = {}): Layer => ({ ...path("shape", []), width: 100, height: 100, curves: [{ closed: true, nodes }], ...more });
    const count = (layer: Layer) => { const [outline] = drawingOutlines([layer], drawingScale([layer])!); return outline.points.length / 2; };
    expect(count(shape([at(0, 0), at(100, 0), at(100, 100), at(0, 100)]))).toBe(4);
    // Handles along the line leave it straight; an anchor drawn in the middle of a side is kept.
    expect(count(shape([at(0, 0, undefined, { x: 30, y: 0 }), at(100, 0, { x: 60, y: 0 }), at(100, 50), at(100, 100), at(0, 100)], { rotation: 25 }))).toBe(5);
    // One curved side: its 24 stretches, and the other three sides as they are.
    const arch = shape([at(0, 0, undefined, { x: 30, y: -40 }), at(100, 0, { x: 70, y: -40 }), at(100, 100), at(0, 100)]), [outline] = drawingOutlines([arch], drawingScale([arch])!);
    expect(outline.points.length / 2).toBe(4 + 23);
    const place = drawingScale([arch])!, dense = flatten(arch.curves![0]).slice(0, -1).flatMap((p) => [p.x, p.y]);
    expect(Math.abs(signedArea(outline.points))).toBeCloseTo(Math.abs(signedArea(dense)) * place.scale ** 2, 9);
  });

  it("leaves open paths out of the outlines", () => {
    const line = path("line", [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    expect(drawingOutlines([line], drawingScale([line])!)).toEqual([]);
  });

  it("turns a profile about the axis chosen, never behind it", () => {
    const layers = [rect("cup", 100, 0, 50, 100)], place = drawingScale(layers)!;
    for (const axis of ["left", "middle", "right"] as const) {
      const profile = drawingProfile(layers, place, axis)!, xs = pairs(profile).map(([x]) => x);
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...xs)).toBeCloseTo(axis === "middle" ? 0.25 : 0.5, 6);
    }
    // About its middle only half turns, as both halves would make the same body.
    const middle = pairs(drawingProfile(layers, place, "middle")!);
    expect(middle.filter(([x]) => x === 0).length).toBeGreaterThanOrEqual(2);
  });

  it("follows a path in space as it is drawn, with fewer points when it has many", () => {
    const points = Array.from({ length: 1000 }, (_, i) => ({ x: i, y: Math.sin(i / 50) * 100 }));
    const wave = path("wave", points), result = drawingPath([wave], drawingScale([wave])!)!;
    expect(result.closed).toBe(false);
    expect(result.path.length / 3).toBeLessThanOrEqual(401);
    expect(result.path.slice(-3)).toEqual([expect.closeTo(0.5, 6), expect.any(Number), 0]);
    const square = rect("square", 0, 0, 10, 10);
    expect(drawingPath([square], drawingScale([square])!)!.closed).toBe(true);
  });
});

describe("the shared 3D scene", () => {
  const fixture = JSON.parse(readFileSync("packages/domain/tests/fixtures/scene3d.json", "utf8"));
  it("is valid here as it is for the API", () => {
    expect(validScene(fixture)).toBe(true);
  });
  it("is refused with the same breakages as the API", () => {
    const broken = (edit: (scene: typeof fixture) => void) => { const scene = structuredClone(fixture); edit(scene); return validScene(scene); };
    expect(broken((s) => (s.script = "alert(1)"))).toBe(false);
    expect(broken((s) => (s.nodes[1].parent = "nobody"))).toBe(false);
    expect(broken((s) => s.nodes.reverse())).toBe(false);
    expect(broken((s) => (s.textures[0].source = "https://example.com/a.png"))).toBe(false);
    expect(broken((s) => (s.nodes[4].rotation = [1, 1, 1, 1]))).toBe(false);
    expect(broken((s) => (s.view.camera = "nobody"))).toBe(false);
    expect(broken((s) => (s.world.effects.bloom = 4))).toBe(false);
    expect(broken((s) => (s.world.picture = "nothing"))).toBe(false);
    expect(broken((s) => { delete s.world.picture; s.world.environment = "picture"; })).toBe(false);
    expect(broken((s) => (s.world.environment = "hdr"))).toBe(false);
    expect(broken((s) => (s.world.environment = "picture"))).toBe(true);
    expect(broken((s) => (s.world.effects.occlusion = -0.1))).toBe(false);
    expect(broken((s) => (s.world.effects.ground = 1))).toBe(false);
    expect(broken((s) => (s.world.effects.grain = 0.5))).toBe(false);
  });
  it("refuses the same broken parts and layouts as the API", () => {
    const broken = (edit: (scene: any) => void) => { const scene = structuredClone(fixture); edit(scene); return validScene(scene); };
    const part = (s: any) => s.nodes.find((node: any) => node.id === "n-part").shape, features = (s: any) => part(s).features;
    const edits: ((s: any) => void)[] = [
      (s) => (part(s).rollback = 11),
      (s) => (features(s)[1].id = "f-base"),
      (s) => (features(s)[2].edges.feature = "f-ring"),
      (s) => (features(s)[2].edges.feature = "nobody"),
      (s) => features(s).push({ id: "f-x", name: "X", suppressed: false, type: "loft" }),
      (s) => (features(s)[0].name = ""),
      (s) => (features(s)[0].plane.normal = [0, 2, 0]),
      (s) => (features(s)[0].plane.xAxis = [0, 1, 0]),
      (s) => (features(s)[0].operation = "xor"),
      (s) => (features(s)[0].draft = 90),
      (s) => (features(s)[3].edges.points = [0, 0]),
      (s) => (features(s)[6].count = 1),
      (s) => (features(s)[1].matrix = [1, 0, 0]),
      (s) => (features(s)[1].shape = { type: "capsule", radius: 1 }),
      (s) => (features(s)[1].shape = { type: "mesh", mesh: "nothing" }),
      (s) => (part(s).mesh = "nothing"),
      (s) => (features(s)[0].script = "x"),
      (s) => (features(s)[8].pitch = 0),
      (s) => (features(s)[8].length = -0.01),
      (s) => (features(s)[8].depth = 0),
      (s) => (features(s)[8].depth = null),
      (s) => (features(s)[8].edges.points = [0, 0, 0, 1, 1, 1]),
      (s) => (features(s)[8].edges = { kind: "all" }),
      (s) => (features(s)[8].turn = "both"),
      (s) => (features(s)[8].external = "yes"),
      (s) => delete features(s)[8].external,
      (s) => (features(s)[9].sections = features(s)[9].sections.slice(0, 1)),
      (s) => (features(s)[9].sections[0].points = [0, 0, 1, 1]),
      (s) => (features(s)[9].ruled = "yes"),
      (s) => (features(s)[9].sections[1].plane.xAxis = [0, 1, 0]),
      (s) => (features(s)[9].operation = "xor"),
      (s) => (s.meshes.at(-1).lines = packNumbers([0, 0, 0])),
      (s) => (s.meshes.at(-1).lines = packNumbers([Infinity, 0, 0, 0, 0, 0])),
      (s) => (s.layout.split = "quad"),
      (s) => (s.layout.main = 2),
      (s) => (s.layout.panes[0].shading = "toon"),
      (s) => (s.layout.panes[0].shading = null),
      (s) => (s.layout.panes[0].name = ""),
      (s) => (s.layout.panes[1].view.camera = "nobody"),
      (s) => (s.nodes.at(-1).shape.detail = 7),
      (s) => (s.nodes.at(-1).shape.radius = 0),
    ];
    expect(broken(() => undefined)).toBe(true);
    // A thread may leave its depth out for the ISO metric one, or give it.
    expect(broken((s) => (features(s)[8].depth = 0.001))).toBe(true);
    edits.forEach((edit, index) => expect(broken(edit), `edit ${index}`).toBe(false));
  });
});

describe("the panorama around a scene (SC-0183)", () => {
  it("keeps the texture of the panorama when unused textures are dropped", () => {
    const scene = structuredClone(JSON.parse(readFileSync(new URL("./fixtures/scene3d.json", import.meta.url), "utf8")));
    scene.materials.forEach((material: { maps: Record<string, string> }) => (material.maps = {}));
    expect(pruneScene(scene).textures.map((texture: { id: string }) => texture.id)).toEqual([scene.world.picture]);
    delete scene.world.picture;
    expect(pruneScene(scene).textures).toEqual([]);
  });
});

describe("the stroke of a 3D object on the page (SC-0184)", () => {
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/scene3d.json", import.meta.url), "utf8"));
  const object = (shading: string | undefined, stroke: string, strokeWidth: number) => {
    const scene = structuredClone(fixture);
    if (shading) scene.layout.panes[scene.layout.main].shading = shading;
    else delete scene.layout.panes[scene.layout.main].shading;
    return { stroke, strokeWidth, scene3d: scene };
  };
  it("colours and widens the lines of the wireframe and outline looks, in pixels of the picture", () => {
    expect(pageInk(object("outline", "#e0262b", 4), 2)).toEqual({ color: "#e0262b", width: 8 });
    expect(pageInk(object("wire", "#00ff00", 1.5), 1)).toEqual({ color: "#00ff00", width: 1.5 });
  });
  it("keeps the usual ink without a colour and one pixel without a width", () => {
    expect(pageInk(object("outline", "none", 3), 1)).toEqual({ color: "#1b2330", width: 3 });
    expect(pageInk(object("wire", "none", 2), 1)).toEqual({ color: "#4b5a73", width: 2 });
    expect(pageInk(object("outline", "#123456", 0), 3)).toEqual({ color: "#123456", width: 1 });
  });
  it("changes nothing for other looks or an object without a stroke", () => {
    for (const shading of ["rendered", "material", "solid", undefined]) expect(pageInk(object(shading, "#e0262b", 4), 1)).toBeUndefined();
    expect(pageInk(object("outline", "none", 0), 1)).toBeUndefined();
    expect(pageInk({ stroke: "#e0262b", strokeWidth: 4 }, 1)).toBeUndefined();
  });
});
