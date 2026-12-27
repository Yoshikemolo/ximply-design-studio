// @vitest-environment happy-dom
import '@angular/compiler';
import { beforeEach, describe, expect, it } from 'vitest';
import { EditorService } from '../src/app/editor.service';
import type { ToolId } from '../src/app/tools';
import { newLayer, type Layer } from '../../../packages/domain/src/document';
import { worldPoint } from '../../../packages/domain/src/curves';
import { polyline } from '../../../packages/domain/src/shapes';
import { curvesOutline, layerOutline } from '../../../packages/domain/src/hover-outline';

/** SC-0189: what the page lights under the pointer is what a press there takes. */
const square = (id: string, x: number, y: number, more: Partial<Layer> = {}): Layer => ({ ...newLayer('rectangle', id, { x, y }), id, x, y, width: 60, height: 60, fill: '#336699', ...more });
const triangle = (id: string, x: number, y: number, more: Partial<Layer> = {}): Layer => ({ ...square(id, x, y), kind: 'path', curves: [polyline([{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 30, y: 60 }], true)], ...more });
function page(layers: Layer[], tool: ToolId = 'select') {
  const editor = new EditorService();
  editor.document.update((d) => ({ ...d, width: 600, height: 400, layers }));
  editor.selectedIds.set([]); editor.selectedId.set(null);
  editor.setTool(tool);
  return editor;
}
const press = (editor: EditorService, x: number, y: number, keys: object = {}) => { editor.start({ x, y }, keys); editor.end(); };
const outlines = (editor: EditorService, ids: string[]) => editor.document().layers.filter((l) => ids.includes(l.id)).map(layerOutline).join('');
beforeEach(() => localStorage.clear());

describe('What a press would select', () => {
  const scene = () => [square('back', 20, 20), square('one', 200, 20, { groupPath: ['outer', 'inner'] }), square('two', 280, 20, { groupPath: ['outer', 'inner'] }), square('three', 360, 20, { groupPath: ['outer'] }), triangle('front', 50, 40), square('locked', 20, 200, { locked: true }), square('hidden', 120, 200, { visible: false })];

  it('lights with Select the very objects the press then selects, over the whole page', () => {
    let lit = 0, empty = 0;
    for (let x = 5; x < 460; x += 13) for (let y = 5; y < 290; y += 13) {
      const editor = page(scene()), preview = editor.selectionPreview({ x, y }, 'select');
      press(editor, x, y);
      expect(preview?.outline ?? '', `${x},${y}`).toBe(outlines(editor, editor.selectedIds()));
      if (preview) lit++; else empty++;
    }
    expect(lit).toBeGreaterThan(50); expect(empty).toBeGreaterThan(50);
  });
  it('lights one level more of a group with each press of Group selection', () => {
    const editor = page(scene(), 'groupSelect'), at = { x: 230, y: 50 }, seen: string[][] = [];
    for (let i = 0; i < 4; i++) {
      const preview = editor.selectionPreview(at, 'groupSelect')!;
      press(editor, at.x, at.y);
      expect(preview.outline).toBe(outlines(editor, editor.selectedIds()));
      seen.push([...editor.selectedIds()]);
    }
    expect(seen).toEqual([['one'], ['one', 'two'], ['one', 'two', 'three'], ['one', 'two', 'three']]);
    expect(editor.selectionPreview({ x: 310, y: 50 }, 'direct', true)!.outline).toBe(outlines(editor, ['two']));
  });
  it('lights with Direct selection the anchor, the segment or the path', () => {
    const editor = page([triangle('path', 100, 100, { rotation: 30 })], 'direct'), path = editor.document().layers[0], corner = worldPoint(path, { x: 60, y: 0 }), side = worldPoint(path, { x: 20, y: 0 }), middle = worldPoint(path, { x: 30, y: 20 });
    const dot = editor.selectionPreview(corner, 'direct')!;
    expect(dot.outline).toBe(''); expect(dot.dots[0].x).toBeCloseTo(corner.x, 6); expect(dot.dots[0].y).toBeCloseTo(corner.y, 6);
    press(editor, corner.x, corner.y);
    expect(editor.activeNodes()).toEqual(['0:1']);
    const segment = editor.selectionPreview(side, 'direct')!, a = worldPoint(path, { x: 0, y: 0 });
    expect(segment.dots).toEqual([]);
    expect(segment.outline.startsWith(`M${+a.x.toFixed(3)} ${+a.y.toFixed(3)}C`)).toBe(true);
    expect(segment.outline.match(/C/g)).toHaveLength(1);
    press(editor, side.x, side.y);
    expect(editor.activeSegments()).toEqual(['0:0']);
    expect(editor.selectionPreview(middle, 'direct')!.outline).toBe(layerOutline(path));
  });
  it('does not change what is selected, nor the document', () => {
    const editor = page(scene()), before = editor.document();
    for (const tool of ['select', 'direct', 'groupSelect'] as const) editor.selectionPreview({ x: 230, y: 50 }, tool);
    expect(editor.document()).toBe(before);
    expect(editor.selectedIds()).toEqual([]);
    expect(editor.canUndo?.() ?? false).toBe(false);
  });
  it('lights nothing over a handle of the selection, outside every object or with another tool', () => {
    const editor = page([square('one', 100, 100)]);
    press(editor, 120, 120);
    expect(editor.selectionPreview({ x: 100, y: 100 }, 'select')).toBeNull();
    expect(editor.selectionPreview({ x: 300, y: 300 }, 'select')).toBeNull();
    expect(editor.selectionPreview({ x: 115, y: 140 }, 'select')).not.toBeNull();
    for (const tool of ['brush', 'pen', 'hand', 'selectLasso'] as const) expect(editor.selectionPreview({ x: 115, y: 140 }, tool)).toBeNull();
  });
  it('respects the preference that leaves anchors unlit', () => {
    const editor = page([triangle('path', 100, 100)], 'direct');
    editor.highlightAnchors.set(false);
    expect(editor.selectionPreview({ x: 100, y: 100 }, 'direct')).toBeNull();
  });
});
describe('The outline of an object', () => {
  it('keeps the curves of a path and closes it', () => {
    expect(curvesOutline([polyline([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }], true)])).toBe('M0 0C0 0 10 0 10 0C10 0 0 5 0 5C0 5 0 0 0 0Z');
    expect(curvesOutline([polyline([{ x: 0, y: 0 }, { x: 10, y: 0 }])])).toBe('M0 0C0 0 10 0 10 0');
  });
  it('is the box of a text or a picture, turned with it', () => {
    const outline = layerOutline({ ...newLayer('image', 'p', { x: 10, y: 20 }), x: 10, y: 20, width: 40, height: 20, rotation: 90 });
    const numbers = outline.match(/-?[\d.]+/g)!.map(Number);
    expect([Math.min(...numbers.filter((_, i) => i % 2 === 0)), Math.max(...numbers.filter((_, i) => i % 2 === 0))]).toEqual([20, 40]);
    expect(outline.endsWith('Z')).toBe(true);
  });
});
