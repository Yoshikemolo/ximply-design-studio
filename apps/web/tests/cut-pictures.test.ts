// @vitest-environment happy-dom
import '@angular/compiler';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCanvas, loadImage, ImageData as NativeImageData } from '@napi-rs/canvas';
import { readFileSync } from 'node:fs';
import { EditorService } from '../src/app/editor.service';
import { TOOLS } from '../src/app/tools';
import { translate } from '../src/app/i18n';
import { defaultShortcuts } from '../../../packages/domain/src/shortcuts';
import { newLayer, parseDocument, type Layer } from '../../../packages/domain/src/document';
import { pictureSize, type Pixels } from '../../../packages/domain/src/agent-surfaces';

const pictures = {
  async read(source: string): Promise<Pixels> {
    const image = await loadImage(Buffer.from(source.split(',')[1], 'base64')), context = createCanvas(image.width, image.height).getContext('2d');
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height) as unknown as Pixels;
  },
  write(picture: Pixels): string {
    const canvas = createCanvas(picture.width, picture.height);
    canvas.getContext('2d').putImageData(new NativeImageData(new Uint8ClampedArray(picture.data), picture.width, picture.height), 0, 0);
    return canvas.toDataURL('image/png');
  },
};
/** 100 by 50 pixels, red on the left half and blue on the right one. */
const photo = (() => {
  const canvas = createCanvas(100, 50), context = canvas.getContext('2d');
  context.fillStyle = '#ff0000'; context.fillRect(0, 0, 50, 50);
  context.fillStyle = '#0000ff'; context.fillRect(50, 0, 50, 50);
  return canvas.toDataURL('image/png');
})();
/** Shown at twice its pixels, from 100,100 to 300,200. */
const image = (extra: Partial<Layer> = {}): Layer => ({ ...newLayer('image', 'photo', { x: 100, y: 100 }), name: 'Photo', width: 200, height: 100, source: photo, ...extra });
function withLayers(...layers: Layer[]) {
  const e = new EditorService();
  e.pictures = pictures;
  e.document.update((document) => ({ ...document, layers }));
  return e;
}
const click = (e: EditorService, x: number, y: number) => { e.start({ x, y }); e.end(); };
const drag = (e: EditorService, from: [number, number], to: [number, number], modifiers = {}) => {
  e.start({ x: from[0], y: from[1] }, modifiers);
  e.move({ x: to[0], y: to[1] }, modifiers);
  e.end();
};
const settled = (e: EditorService, status: string) => vi.waitFor(() => expect(e.status()).toBe(status));
beforeEach(() => localStorage.clear());

describe('the knife on a picture', () => {
  it('divides it where the line goes through, in one undo step', async () => {
    const e = withLayers(image({ groupPath: ['g'] }));
    e.setTool('knife');
    click(e, 160, 80); click(e, 160, 220);
    await settled(e, 'Cut into two pictures.');
    const pieces = [...e.document().layers].sort((a, b) => a.x - b.x);
    expect(pieces.map(({ kind, x, y, width, height }) => ({ kind, x, y, width, height }))).toEqual([
      { kind: 'image', x: 100, y: 100, width: 60, height: 100 }, { kind: 'image', x: 160, y: 100, width: 140, height: 100 },
    ]);
    expect(pieces.map((piece) => pictureSize(piece.source))).toEqual([{ width: 30, height: 50 }, { width: 70, height: 50 }]);
    expect(pieces.every((piece) => piece.groupPath?.[0] === 'g' && piece.name === 'Photo')).toBe(true);
    expect(e.selectedLayers()).toHaveLength(2);
    expect(parseDocument(JSON.stringify(e.document())).layers).toHaveLength(2);
    e.undo();
    expect(e.document().layers).toEqual([image({ groupPath: ['g'] })]);
  });
  it('cuts the frontmost object the line divides', async () => {
    const back: Layer = { ...newLayer('rectangle', 'back', { x: 80, y: 80 }), width: 300, height: 200 };
    const e = withLayers(back, image());
    e.setTool('knife');
    click(e, 160, 60); click(e, 160, 300);
    await settled(e, 'Cut into two pictures.');
    expect(e.document().layers[0]).toEqual(back);
    expect(e.document().layers).toHaveLength(3);
  });
  it('leaves it whole when the line stops inside, and when it is locked', () => {
    for (const layer of [image(), image({ locked: true })]) {
      const e = withLayers(layer);
      e.setTool('knife');
      click(e, 160, 80); click(e, 160, layer.locked ? 220 : 150);
      expect(e.status()).toContain('from side to side');
      expect(e.document().layers).toEqual([layer]);
    }
  });
  it('does not put back a picture that changed while it was cut', async () => {
    const e = withLayers(image());
    e.setTool('knife');
    click(e, 160, 80); click(e, 160, 220);
    e.document.update((document) => ({ ...document, layers: [] }));
    await settled(e, 'The document changed while cutting; cut again.');
    expect(e.document().layers).toHaveLength(0);
  });
  it('says so when the picture cannot be read', async () => {
    const e = withLayers(image());
    e.pictures = { ...pictures, read: () => Promise.reject(new Error('no')) };
    e.setTool('knife');
    click(e, 160, 80); click(e, 160, 220);
    await settled(e, 'This picture cannot be read.');
    expect(e.document().layers).toHaveLength(1);
  });
});

describe('the scissors on a picture', () => {
  it('divide it between two points of its edge, showing the line', async () => {
    const e = withLayers(image());
    e.setTool('scissors');
    click(e, 200, 104);
    expect(e.cutPending()).toEqual({ tool: 'scissors', picture: 'photo', point: { x: 200, y: 100 } });
    e.move({ x: 210, y: 150 });
    expect(e.cutPreview()).toEqual({ x: 210, y: 150 });
    click(e, 200, 150);
    expect(e.status()).toBe('Choose the second cut point on the edge of the picture.');
    click(e, 200, 197);
    await settled(e, 'Cut into two pictures.');
    const colours = await Promise.all(e.document().layers.map(async (layer) => [...(await pictures.read(layer.source)).data.slice(0, 4)].join()));
    expect(colours.sort()).toEqual(['0,0,255,255', '255,0,0,255']);
    expect(e.cutPending()).toBeNull();
  });
  it('do nothing with two points of the same side', () => {
    const e = withLayers(image());
    e.setTool('scissors');
    click(e, 150, 100); click(e, 250, 100);
    expect(e.status()).toBe('Both cuts fall on the same side of the picture.');
    expect(e.document().layers).toHaveLength(1);
  });
});

describe('the Crop tool', () => {
  it('keeps the area that was dragged, with its pixels and in its place', async () => {
    const e = withLayers(image());
    e.setTool('crop');
    expect(e.cropFrame()).toBeNull();
    drag(e, [120, 110], [220, 170]);
    expect(e.cropFrame()).toMatchObject({ whole: false, area: { x: 20, y: 10, width: 100, height: 60 } });
    expect(e.document().layers).toEqual([image()]);
    expect(await e.applyCrop()).toBe(true);
    const [layer] = e.document().layers;
    expect(layer).toMatchObject({ id: 'photo', name: 'Photo', x: 120, y: 110, width: 100, height: 60 });
    expect(pictureSize(layer.source)).toEqual({ width: 50, height: 30 });
    const data = (await pictures.read(layer.source)).data;
    expect([...data.slice(39 * 4, 41 * 4)]).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
    expect(e.cropArea()).toBeNull();
    e.undo();
    expect(e.document().layers).toEqual([image()]);
  });
  it('offers the whole selected picture, and is adjusted and moved', () => {
    const e = withLayers(image());
    e.selectLayer('photo');
    e.setTool('crop');
    expect(e.cropFrame()!.whole).toBe(true);
    drag(e, [300, 200], [250, 180]);
    expect(e.cropArea()!.area).toEqual({ x: 0, y: 0, width: 150, height: 80 });
    drag(e, [150, 140], [170, 130]);
    expect(e.cropArea()!.area).toEqual({ x: 20, y: 0, width: 150, height: 80 });
    click(e, 150, 140);
    expect(e.cropArea()!.area).toEqual({ x: 20, y: 0, width: 150, height: 80 });
    expect(e.cropContains({ x: 150, y: 140 })).toBe(true);
    expect(e.cropContains({ x: 105, y: 140 })).toBe(false);
  });
  it('follows the axes of a turned and mirrored picture', async () => {
    const e = withLayers(image({ rotation: 90, flipX: true }));
    e.selectLayer('photo');
    e.setTool('crop');
    // Turned by 90 degrees about 200,150 it stands from 150,50 to 250,250.
    drag(e, [170, 70], [230, 150]);
    const { area } = e.cropFrame()!;
    expect([area.width, area.height].map(Math.round)).toEqual([80, 60]);
    await e.applyCrop();
    const [layer] = e.document().layers;
    expect(layer).toMatchObject({ rotation: 90, flipX: true, width: 80, height: 60 });
    expect(layer.x + layer.width / 2).toBeCloseTo(200, 6);
    expect(layer.y + layer.height / 2).toBeCloseTo(110, 6);
  });
  it('is forgotten by Escape, a change of tool and undo', () => {
    for (const leave of [(e: EditorService) => e.cancel(), (e: EditorService) => e.setTool('select'), (e: EditorService) => e.undo()]) {
      const e = withLayers(image());
      e.setTool('crop');
      drag(e, [120, 110], [220, 170]);
      leave(e);
      expect(e.cropArea()).toBeNull();
      expect(e.document().layers).toEqual([image()]);
    }
  });
  it('does not crop without an area, a locked picture or a shape', async () => {
    const e = withLayers(image());
    e.selectLayer('photo');
    e.setTool('crop');
    expect(await e.applyCrop()).toBe(false);
    for (const layer of [image({ locked: true }), { ...newLayer('rectangle', 'r', { x: 100, y: 100 }), width: 200, height: 100 }]) {
      const other = withLayers(layer);
      other.setTool('crop');
      drag(other, [120, 110], [220, 170]);
      expect(other.cropFrame()).toBeNull();
      expect(other.status()).toBe('Click on the picture to crop.');
    }
  });
});

describe('how the tools are offered', () => {
  it('has an icon, no invented shortcut and Spanish texts', () => {
    const tool = TOOLS.find((entry) => entry.id === 'crop')!;
    expect(readFileSync(`apps/web/public/assets/icons/${tool.icon}.svg`, 'utf8')).toContain('<svg');
    expect(defaultShortcuts()['tool.crop']).toEqual([]);
    expect(translate(tool.label, 'es')).toBe('Recortar imagen');
  });
});
