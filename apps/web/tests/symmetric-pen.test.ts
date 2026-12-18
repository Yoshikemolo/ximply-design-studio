// @vitest-environment happy-dom
import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { EditorService } from '../src/app/editor.service';
import { TOOL_FAMILIES, TOOLS } from '../src/app/tools';
import { worldPoint } from '../../../packages/domain/src/curves';
import { svgExport, Layer } from '../../../packages/domain/src/document';
import { COMMANDS } from '../../../packages/domain/src/shortcuts';

beforeEach(() => localStorage.clear());
type At = [number, number];
const round = (n: number) => Math.round(n * 1000) / 1000 + 0;
const points = (layer: Layer, path = 0): At[] => layer.curves![path].nodes.map((node) => { const p = worldPoint(layer, node.point); return [round(p.x), round(p.y)]; });
const handle = (layer: Layer, path: number, index: number, part: 'incoming' | 'outgoing'): At => { const p = worldPoint(layer, layer.curves![path].nodes[index][part]); return [round(p.x), round(p.y)]; };
const drag = (e: EditorService, from: At, to: At, modifiers = {}) => { e.start({ x: from[0], y: from[1] }); e.move({ x: to[0], y: to[1] }, modifiers); e.end(); };
const click = (e: EditorService, x: number, y: number, modifiers = {}) => { e.start({ x, y }, modifiers); e.end(); };
const layers = (e: EditorService) => e.document().layers;
const ends = (e: EditorService) => { const { a, b } = e.symmetryAxis()!; return [[round(a.x), round(a.y)], [round(b.x), round(b.y)]]; };
const turn = (e: EditorService) => { const { a, b } = e.symmetryAxis()!; return round((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI); };

/** A page of 1000 by 800 with the axis at x = 500, from 80 to 720, at 100 percent. */
function pen() {
  const e = new EditorService();
  e.document.update((d) => ({ ...d, width: 1000, height: 800, layers: [] }));
  e.zoom.set(1);
  e.setTool('symmetricPen');
  return e;
}

describe('the symmetric Pen in the tools', () => {
  it('follows the Pen in its family, with an icon file and no invented shortcut', () => {
    const family = TOOL_FAMILIES.find((each) => each.id === 'pen')!;
    expect(family.tools.slice(0, 2)).toEqual(['pen', 'symmetricPen']);
    const icon = TOOLS.find((tool) => tool.id === 'symmetricPen')!.icon;
    expect(readFileSync(`apps/web/public/assets/icons/${icon}.svg`, 'utf8')).toContain('<svg');
    expect(COMMANDS.find((command) => command.id === 'tool.symmetricPen')!.keys).toEqual([]);
  });
});

describe('drawing with a mirror', () => {
  it('mirrors each anchor and its handles while it is being placed', () => {
    const e = pen();
    expect(ends(e)).toEqual([[500, 80], [500, 720]]);
    click(e, 600, 200);
    e.start({ x: 700, y: 400 });
    e.move({ x: 720, y: 460 });
    const layer = layers(e)[0];
    expect(points(layer, 1)).toEqual([[400, 200], [300, 400]]);
    expect(handle(layer, 0, 1, 'outgoing')).toEqual([720, 460]);
    expect(handle(layer, 1, 1, 'outgoing')).toEqual([280, 460]);
    expect(handle(layer, 1, 1, 'incoming')).toEqual([320, 340]);
    e.end();
    expect(layers(e)).toHaveLength(1);
  });

  it('closes into one path when the drawing returns to the axis, without doubled anchors', () => {
    const e = pen();
    click(e, 503, 200);
    click(e, 700, 400);
    click(e, 496, 600);
    expect(e.penId()).toBeNull();
    const [layer, ...rest] = layers(e);
    expect(rest).toEqual([]);
    expect(layer.curves!.map((path) => path.closed)).toEqual([true]);
    expect(points(layer)).toEqual([[500, 200], [700, 400], [500, 600], [300, 400]]);
    // The next press starts another object, and it is the axis that stays.
    click(e, 600, 300);
    expect(layers(e)).toHaveLength(2);
    expect(ends(e)).toEqual([[500, 80], [500, 720]]);
  });

  it('makes one open path with one end on the axis, and a group of two with none', () => {
    const e = pen();
    click(e, 500, 200);
    click(e, 600, 300);
    e.finishPath();
    expect(points(layers(e)[0])).toEqual([[400, 300], [500, 200], [600, 300]]);
    expect(layers(e)[0].curves![0].closed).toBe(false);
    click(e, 650, 500);
    click(e, 750, 600);
    e.setTool('select');
    const [, drawn, mirror] = layers(e);
    expect([points(drawn), points(mirror)]).toEqual([[[650, 500], [750, 600]], [[350, 500], [250, 600]]]);
    expect(drawn.groupPath).toHaveLength(1);
    expect(mirror.groupPath).toEqual(drawn.groupPath);
    expect(e.selectedIds()).toEqual([drawn.id, mirror.id]);
  });

  it('closes away from the axis on its first anchor, as the Pen does', () => {
    const e = pen();
    click(e, 600, 200); click(e, 700, 200); click(e, 700, 300); click(e, 600, 200);
    expect(layers(e).map((layer) => layer.curves!.map((path) => path.closed))).toEqual([[true], [true]]);
    expect(e.penId()).toBeNull();
  });

  it('keeps a Shift angle when the anchor lands on the axis', () => {
    const e = pen();
    click(e, 400, 300);
    click(e, 497, 399, { shift: true });
    expect(points(layers(e)[0])[0]).toEqual([600, 300].map((n, i) => (i ? n : 1000 - n)));
    expect(points(layers(e)[0])[1]).toEqual([500, 400]);
  });

  it('never edits, continues or joins other paths', () => {
    const e = pen();
    e.setTool('pen');
    click(e, 600, 200); click(e, 700, 200);
    e.setTool('symmetricPen');
    const other = JSON.stringify(layers(e)[0].curves);
    click(e, 700, 200); click(e, 800, 300); click(e, 600, 200);
    e.finishPath();
    expect(JSON.stringify(layers(e)[0].curves)).toBe(other);
    expect(layers(e)).toHaveLength(3);
  });

  it('finishes before a command of the path panel acts on the drawing', () => {
    const e = pen();
    click(e, 500, 200); click(e, 600, 300);
    e.pathAction('extend');
    expect(e.tool()).toBe('pen');
    expect(points(layers(e)[0])).toEqual([[400, 300], [500, 200], [600, 300]]);
  });

  it('lets Ctrl move an anchor of either side, and the other follows', () => {
    const e = pen();
    click(e, 600, 200); click(e, 700, 400);
    e.start({ x: 300, y: 400 }, { ctrl: true }, 'direct');
    e.move({ x: 250, y: 450 }, { ctrl: true });
    e.end();
    expect(points(layers(e)[0], 0)).toEqual([[600, 200], [750, 450]]);
    expect(points(layers(e)[0], 1)).toEqual([[400, 200], [250, 450]]);
    expect(e.penId()).toBe(layers(e)[0].id);
  });
});

describe('the axis while drawing', () => {
  it('moves by either end and takes the mirror with it, leaving the drawn side', () => {
    const e = pen();
    click(e, 600, 200); click(e, 700, 400);
    e.start({ x: 500, y: 80 });
    e.move({ x: 550, y: 80 });
    e.move({ x: 600, y: 80 });
    expect(points(layers(e)[0], 0)).toEqual([[600, 200], [700, 400]]);
    const during = points(layers(e)[0], 1);
    expect(during).not.toEqual([[400, 200], [300, 400]]);
    e.end();
    expect(ends(e)).toEqual([[600, 80], [500, 720]]);
    expect(points(layers(e)[0], 1)).toEqual(during);
    expect(e.penId()).toBe(layers(e)[0].id);
  });

  it('constrains an end and a turn with Shift to the increment of the bounding box', () => {
    const e = pen();
    drag(e, [500, 720], [640, 655], { shift: true });
    expect(turn(e)).toBe(90);
    const knob = e.axisHandles()!.rotate, centre = e.axisHandles()!.centre;
    expect(Math.hypot(knob.x - centre.x, knob.y - centre.y)).toBeCloseTo(28, 6);
    // From the side of the centre to 30 degrees on: free it turns 30, constrained it goes to 45.
    const side = Math.atan2(knob.y - centre.y, knob.x - centre.x), to = (degrees: number): At => [centre.x + 200 * Math.cos(side + (degrees * Math.PI) / 180), centre.y + 200 * Math.sin(side + (degrees * Math.PI) / 180)];
    drag(e, [knob.x, knob.y], to(30));
    expect(turn(e)).toBeCloseTo(120, 3);
    e.undo();
    expect(turn(e)).toBe(90);
    drag(e, [knob.x, knob.y], to(30), { shift: true });
    expect(turn(e)).toBe(135);
    e.undo();
    e.snapAngle.set(15);
    drag(e, [knob.x, knob.y], to(37), { shift: true });
    expect(turn(e)).toBe(120);
  });

  it('is taken within ten pixels of the screen at any zoom', () => {
    const e = pen();
    for (const zoom of [0.25, 1, 4]) {
      e.zoom.set(zoom);
      e.hoverPath({ x: 500 + 9 / zoom, y: 80 });
      expect(e.axisHover()).toBe('a');
      e.hoverPath({ x: 500 + 11 / zoom, y: 80 });
      expect(e.axisHover()).toBeNull();
    }
  });

  it('announces that the next press closes the shape', () => {
    const e = pen();
    click(e, 500, 200); click(e, 700, 400);
    e.hoverPath({ x: 503, y: 600 });
    expect(e.pathCursor()).toBe('close');
    e.hoverPath({ x: 560, y: 600 });
    expect(e.pathCursor()).toBeNull();
  });

  it('comes into view where the person is looking, and stays when it is in view', () => {
    const e = pen();
    e.showSymmetryAxis({ x: 400, y: 300, width: 300, height: 200 });
    expect(ends(e)).toEqual([[500, 80], [500, 720]]);
    e.showSymmetryAxis({ x: 0, y: 0, width: 200, height: 100 });
    expect(ends(e)).toEqual([[100, 10], [100, 90]]);
  });
});

describe('undo, Escape and the document', () => {
  it('undoes one action at a time and goes on drawing', () => {
    const e = pen();
    click(e, 500, 200); click(e, 700, 400);
    drag(e, [500, 720], [600, 720]);
    e.undo();
    expect(ends(e)).toEqual([[500, 80], [500, 720]]);
    expect(points(layers(e)[0], 1)).toEqual([[500, 200], [300, 400]]);
    e.redo();
    expect(ends(e)).toEqual([[500, 80], [600, 720]]);
    e.undo();
    click(e, 500, 600);
    expect(layers(e)[0].curves).toHaveLength(1);
    // The closing belongs to the last anchor: one undo takes both back, and drawing resumes.
    e.undo();
    expect(points(layers(e)[0], 0)).toEqual([[500, 200], [700, 400]]);
    click(e, 650, 500);
    expect(points(layers(e)[0], 1)).toEqual([[500, 200], [300, 400], [350, 500]]);
    e.undo(); e.undo(); e.undo();
    expect(layers(e)).toEqual([]);
  });

  it('brings an axis back that was moved with nothing drawn', () => {
    const e = pen();
    drag(e, [500, 80], [300, 80]);
    e.undo();
    expect(ends(e)).toEqual([[500, 80], [500, 720]]);
  });

  it('puts the axis back when its drag is cancelled', () => {
    const e = pen();
    click(e, 600, 200); click(e, 700, 400);
    const before = JSON.stringify(e.document());
    e.start({ x: 500, y: 80 });
    e.move({ x: 300, y: 80 });
    e.cancel();
    expect(ends(e)).toEqual([[500, 80], [500, 720]]);
    expect(JSON.stringify(e.document())).toBe(before);
  });

  it('never puts the axis in the document or in what is exported', () => {
    const e = pen();
    const blank = JSON.stringify(e.document());
    drag(e, [500, 80], [300, 80]);
    expect(JSON.stringify(e.document())).toBe(blank);
    click(e, 600, 200); click(e, 700, 400);
    e.finishPath();
    expect(JSON.stringify(e.document())).not.toMatch(/axis/i);
    // Each of the two objects is written as its fill and its stroke, and nothing else is drawn.
    const svg = svgExport(e.document());
    expect((svg.match(/<path/g) ?? []).length).toBe(2 * layers(e).length);
    expect(svg).not.toMatch(/<line|<circle|stroke-dasharray|e5343d/i);
  });

  it('leaves the axis of one document out of another', () => {
    const e = pen();
    drag(e, [500, 80], [300, 80]);
    e.newDocument();
    const { width } = e.document();
    expect(ends(e)[0][0]).toBe(width / 2);
    e.setTool('select');
    expect(e.axisHandles()).toBeNull();
  });
});
