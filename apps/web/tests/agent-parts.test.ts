// @vitest-environment happy-dom
import '@angular/compiler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCanvas, loadImage, ImageData as NativeImageData } from '@napi-rs/canvas';
import { EditorService } from '../src/app/editor.service';
import { AGENT_WAITS, AgentToolsService } from '../src/app/agent-tools.service';
import { AgentProvidersService } from '../src/app/agent-providers.service';
import { AgentPixelsService } from '../src/app/agent-pixels';
import { inParallel } from '../src/app/agent-painter';
import { AgentRequestError, type SessionService } from '../src/app/session.service';
import { newLayer, type Layer } from '../../../packages/domain/src/document';
import { cropPicture, pictureSize, type Pixels } from '../../../packages/domain/src/agent-surfaces';
import type { Box } from '../../../packages/domain/src/rasterize';
import type { AgentPlan, AgentRequest, AgentResult } from '../../../packages/domain/src/agent-prompts';

// Each case works on millions of real pixels, which takes a slow machine that measures coverage over 5 seconds.
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  localStorage.clear();
  const canvases = new WeakMap<object, any>();
  const native = (element: any) => {
    let canvas = canvases.get(element);
    if (!canvas) { canvas = createCanvas(element.width, element.height); canvases.set(element, canvas); }
    return canvas;
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function(this: HTMLCanvasElement) { return native(this).getContext('2d') as never; });
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function(this: HTMLCanvasElement) { return native(this).toDataURL('image/png'); });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

/** The same port as the browser's, over a canvas that works without one. */
class NativePixels extends AgentPixelsService {
  override async read(source: string): Promise<Pixels> {
    const image = await loadImage(Buffer.from(source.split(',')[1], 'base64')), context = createCanvas(image.width, image.height).getContext('2d');
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height) as unknown as Pixels;
  }
  override write(picture: Pixels): string { return this.paper(picture).toDataURL('image/png'); }
  override resize(picture: Pixels, width: number, height: number, from: Box = { x: 0, y: 0, width: picture.width, height: picture.height }): Pixels {
    const context = createCanvas(width, height).getContext('2d'), x = Math.floor(from.x), y = Math.floor(from.y);
    const region = cropPicture(picture, { x, y, width: Math.ceil(from.x + from.width) - x, height: Math.ceil(from.y + from.height) - y });
    context.drawImage(this.paper(region), from.x - x, from.y - y, from.width, from.height, 0, 0, width, height);
    return context.getImageData(0, 0, width, height) as unknown as Pixels;
  }
  private paper(picture: Pixels) {
    const canvas = createCanvas(picture.width, picture.height);
    canvas.getContext('2d').putImageData(new NativeImageData(new Uint8ClampedArray(picture.data), picture.width, picture.height), 0, 0);
    return canvas;
  }
}
const pixels = new NativePixels();
const rect = (id: string, x: number, y: number, width: number, height: number, extra: Partial<Layer> = {}): Layer =>
  ({ ...newLayer('rectangle', id, { x, y }), name: id, width, height, fill: '#3366ff', strokeWidth: 0, ...extra });
const drawing = (width: number, height: number, paint: (context: any) => void) => { const canvas = createCanvas(width, height); paint(canvas.getContext('2d')); return canvas.toDataURL('image/png'); };
/** An object of 400 x 600 pixels alone on the surface that was asked for. */
const dot = (request: AgentRequest) => drawing(+request.size!.split('x')[0], +request.size!.split('x')[1], (context) => { context.fillStyle = '#cc0000'; context.fillRect(312, 212, 400, 600); });
const plan = (mode: AgentPlan['mode'], ...objects: [string, number, number, number, number][]): AgentResult =>
  ({ kind: 'plan', mode, style: 'ink', objects: objects.map(([name, ...box]) => ({ name, description: name + ' drawn', box: box as [number, number, number, number] })) });

/** A model that gives back what it is shown with another tone, as long as a test does not say otherwise. */
class Model {
  requests: AgentRequest[] = [];
  running = 0; most = 0;
  reply: (request: AgentRequest, count: number) => AgentResult | Promise<AgentResult> | undefined | void = () => undefined;
  async generate(request: AgentRequest, signal?: AbortSignal): Promise<AgentResult> {
    const count = this.requests.push(request);
    this.most = Math.max(this.most, ++this.running);
    try {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      const said = await this.reply(request, count);
      if (said) return said;
      const shown = await pixels.read((request.selectionPng ?? request.documentPng)!), tone = (count % 3) * 10;
      for (let at = 0; at < shown.data.length; at += 4) shown.data[at] += tone;
      return { kind: 'image', png: pixels.write(shown), model: 'image-model' };
    } finally { this.running--; }
  }
}
function setup(layers: Layer[], selected: string[] = layers.map((layer) => layer.id)) {
  const editor = new EditorService();
  editor.document.update((document) => ({ ...document, layers }));
  editor.selectedIds.set(selected); editor.selectedId.set(selected[0] ?? null);
  const model = new Model(), providers = new AgentProvidersService(model as unknown as SessionService);
  providers.providers.set([{ provider: 'openai', name: 'OpenAI', company: 'OpenAI', noBitmap: '', configured: true, updatedAt: null }]);
  providers.active.set('openai');
  const tools = new AgentToolsService(editor, model as unknown as SessionService, providers, pixels);
  const added = () => editor.document().layers.filter((layer) => !layers.some((item) => item.id === layer.id));
  return { editor, model, tools, added };
}

describe('a result larger than what the model paints (FEAT-0029, SC-0162)', () => {
  // 480 x 300 units at 300 ppi are 2000 x 1250 pixels: a guide and three pieces.
  const wide = () => [rect('a', 100, 100, 240, 300, { fill: '#804020' }), rect('b', 340, 100, 240, 300, { fill: '#208040' })];

  it('paints the whole, then its pieces, and joins them at the size and place of the selection', async () => {
    const { model, tools, added } = setup(wide());
    tools.action.set('enhance'); tools.detail.set(300);
    expect(tools.work()).toMatchObject({ width: 2000, height: 1250, requests: 4 });
    expect(await tools.generate()).toBe(true);
    expect(model.requests.map((request) => request.part?.kind)).toEqual(['whole', 'tile', 'tile', 'tile']);
    expect(model.most).toBeLessThanOrEqual(2);
    for (const request of model.requests) expect(pictureSize(request.selectionPng!)).toEqual({ width: +request.size!.split('x')[0], height: +request.size!.split('x')[1] });
    expect(model.requests[1].originalPng).toMatch(/^data:image\/png/);
    expect(model.requests[1].selectionData).toBeUndefined();
    // A solid picture stays solid, though its pieces are taller than it.
    expect(model.requests[2].part).toMatchObject({ guided: true, transparent: false, columns: 3, rows: 1 });
    const [result] = added();
    expect([result.x, result.y, result.width, result.height].map(Math.round)).toEqual([100, 100, 480, 300]);
    const picture = await pixels.read(result.source), row = (y: number) => Array.from({ length: picture.width }, (_, x) => picture.data[(y * picture.width + x) * 4]);
    // Widened to whole pixels of the page grid.
    expect([picture.width, picture.height]).toEqual([2001, 1251]);
    // The pieces came in different tones; nothing of that is left but the one of the whole picture.
    for (const y of [100, 625, 1150]) {
      const left = row(y).slice(10, 980), right = row(y).slice(1020, 1990);
      expect(Math.max(...left) - Math.min(...left)).toBeLessThanOrEqual(3);
      expect(Math.max(...right) - Math.min(...right)).toBeLessThanOrEqual(3);
    }
    expect(tools.progress()).toEqual({ done: 4, total: 4 });
    expect(tools.outcome()).toEqual({ ok: true, text: 'The result was inserted as a new object.' });
  });

  it('rescales piece by piece without a guide, and asks nothing for empty pieces', async () => {
    const { model, tools, added } = setup([rect('a', 0, 0, 100, 100), rect('b', 1100, 0, 100, 100)]);
    tools.action.set('upscale'); tools.detail.set(300);
    expect(await tools.generate()).toBe(true);
    expect(model.requests.every((request) => request.part?.kind === 'tile' && !request.part.guided)).toBe(true);
    expect(model.requests.length).toBeLessThan(tools.work()!.requests);
    expect(tools.progress()).toEqual({ done: model.requests.length, total: model.requests.length });
    const picture = await pixels.read(added()[0].source);
    expect([picture.data[(200 * picture.width + 2000) * 4 + 3], picture.data[(200 * picture.width + 200) * 4 + 3]]).toEqual([0, 255]);
  });

  it('sends one request, as always, when the result fits or the size is left to the model', async () => {
    for (const detail of ['auto', 'model'] as const) {
      const { model, tools } = setup(wide());
      tools.action.set('enhance'); tools.detail.set(detail);
      expect(await tools.generate()).toBe(true);
      expect(model.requests).toHaveLength(1);
      expect(model.requests[0].part).toBeUndefined();
    }
  });

  it('keeps what was answered when something fails, and Continue asks only for the rest', async () => {
    const { model, tools, added } = setup(wide());
    model.reply = (_, count) => { if (count === 3) throw new Error('OpenAI answered 500'); };
    tools.action.set('enhance'); tools.detail.set(300);
    expect(await tools.generate()).toBe(false);
    expect([tools.outcome()?.text, tools.canContinue(), added().length]).toEqual(['OpenAI answered 500', true, 0]);
    const before = model.requests.length;
    expect(await tools.continue()).toBe(true);
    expect(model.requests.length - before).toBe(4 - (before - 1));
    expect([added().length, tools.canContinue()]).toEqual([1, false]);
  });

  it('asks again by itself for a refusal that only concerns the pace, and not for others', async () => {
    const { model, tools } = setup(wide());
    const waited = vi.spyOn(tools as unknown as { wait(seconds: number): Promise<void> }, 'wait').mockResolvedValue();
    model.reply = (_, count) => { if (count <= 2) throw new AgentRequestError('OpenAI limits', true); };
    tools.action.set('enhance'); tools.detail.set(300);
    expect(await tools.generate()).toBe(true);
    expect(model.requests).toHaveLength(6);
    expect(waited.mock.calls.map(([seconds]) => seconds)).toEqual([5, 20]);
    expect(AGENT_WAITS.length).toBe(3);
  });

  it('stops when the person cancels, also while it waits', async () => {
    const { model, tools, added } = setup(wide());
    model.reply = () => { throw new AgentRequestError('OpenAI limits', true); };
    tools.action.set('enhance'); tools.detail.set(300);
    const running = tools.generate();
    await vi.waitFor(() => expect(model.requests).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    tools.cancel();
    expect(await running).toBe(false);
    expect([tools.outcome()?.text, model.requests.length, added().length]).toEqual(['The request was cancelled.', 1, 0]);
  });

  it('refuses a picture of another shape after a second try, since it would not match its place', async () => {
    const { model, tools } = setup(wide());
    model.reply = () => ({ kind: 'image', png: drawing(1024, 512, () => undefined) });
    tools.action.set('enhance'); tools.detail.set(300);
    expect(await tools.generate()).toBe(false);
    expect([model.requests.length, tools.outcome()?.text]).toEqual([2, 'The model returned a picture of another shape, so it cannot be joined.']);
  });

  it('says before sending that a result would be too large', () => {
    const { tools } = setup([rect('a', 0, 0, 3000, 3000)]);
    tools.action.set('enhance'); tools.detail.set(300);
    expect(tools.problem()).toBe('The pixel image would be too large; choose a lower resolution.');
  });

  it('does not put the result in another document', async () => {
    const { editor, model, tools, added } = setup(wide());
    const first = editor.activeTabId();
    model.reply = (_, count) => { if (count === 4) editor.newDocument(); };
    tools.action.set('enhance'); tools.detail.set(300);
    expect(await tools.generate()).toBe(false);
    expect(tools.outcome()?.text).toBe('Go back to the document of this request and choose Continue.');
    expect(editor.document().layers).toHaveLength(0);
    editor.switchDocument(first);
    const asked = model.requests.length;
    expect(await tools.continue()).toBe(true);
    expect([model.requests.length, added().length]).toEqual([asked, 1]);
  });
});

describe('several objects of their own (FEAT-0029, SC-0163)', () => {
  it('paints each new object alone and inserts it trimmed in its place, in the order of the plan', async () => {
    const { editor, model, tools, added } = setup([rect('a', 0, 0, 50, 50)]);
    const order: string[] = [];
    model.reply = async (request) => {
      if (request.output === 'plan') return plan('create', ['Sun', 0.1, 0.1, 0.2, 0.2], ['Tree', 0.5, 0.5, 0.2, 0.4], ['Cat', 0.7, 0.1, 0.2, 0.2]);
      const name = (request.part as { name: string }).name;
      if (name === 'Sun') await new Promise((resolve) => setTimeout(resolve, 40));
      order.push(name);
      return { kind: 'image', png: dot(request) };
    };
    tools.prompt.set('a sun, a tree and a cat');
    expect(await tools.generate()).toBe(true);
    expect(order).not.toEqual(['Sun', 'Tree', 'Cat']);
    expect(model.requests[1].part).toEqual({ kind: 'object', name: 'Sun', description: 'Sun drawn', style: 'ink' });
    const { width, height } = editor.document(), made = added();
    expect(made.map((layer) => layer.name)).toEqual(['Sun', 'Tree', 'Cat']);
    // The visible part, 400 x 600, fills the height of its box and keeps its shape.
    expect(made[0].height).toBeCloseTo(height * 0.2, 0);
    expect(made[0].width / made[0].height).toBeCloseTo(400 / 600, 2);
    expect(made[0].x + made[0].width / 2).toBeCloseTo(width * 0.2, 0);
    expect(editor.selectedIds()).toEqual(made.map((layer) => layer.id));
    expect(tools.outcome()?.text).toBe('The results were inserted as separate objects.');
  });

  it('works on an empty page, and leaves the choice of one picture alone', async () => {
    const { model, tools, added } = setup([]);
    tools.scope.set('document'); tools.prompt.set('two stars');
    model.reply = (request) => (request.output === 'plan' ? plan('create', ['One', 0, 0, 0.5, 0.5], ['Two', 0.5, 0.5, 0.5, 0.5]) : { kind: 'image', png: dot(request) });
    expect(await tools.generate()).toBe(true);
    expect(added()).toHaveLength(2);
    expect(model.requests).toHaveLength(3);
    const other = setup([rect('a', 0, 0, 50, 50)]);
    other.tools.prompt.set('two stars'); other.tools.separate.set('one');
    expect(await other.tools.generate()).toBe(true);
    expect(other.model.requests.map((request) => request.output)).toEqual(['bitmap']);
  });

  it('goes on as one picture when the model sees one object or cannot say', async () => {
    for (const answer of [() => plan('single'), () => { throw new Error('OpenAI answered 500'); }]) {
      const { model, tools, added } = setup([rect('a', 0, 0, 50, 50)]);
      model.reply = (request) => (request.output === 'plan' ? answer() : undefined);
      tools.prompt.set('make it glow');
      expect(await tools.generate()).toBe(true);
      expect(model.requests.map((request) => request.output)).toEqual(['plan', 'bitmap']);
      expect(added()).toHaveLength(1);
    }
  });

  it('changes each selected object on its own when asked, and keeps its place', async () => {
    const { model, tools, added } = setup([rect('a', 0, 0, 50, 50), rect('b', 100, 0, 50, 50, { groupPath: ['G'] }), rect('c', 150, 0, 50, 50, { groupPath: ['G'] })]);
    tools.action.set('style'); tools.prompt.set('ink'); tools.separate.set('each');
    expect(tools.work()).toMatchObject({ objects: 2, requests: 2 });
    expect(await tools.generate()).toBe(true);
    expect(model.requests).toHaveLength(2);
    expect(added().map((layer) => [layer.name, Math.round(layer.x), Math.round(layer.width)])).toEqual([['a', 0, 50], ['b', 100, 100]]);
  });

  it('continues with the objects that are missing', async () => {
    const { model, tools, added } = setup([]);
    tools.scope.set('document'); tools.prompt.set('two stars');
    let broken = true;
    model.reply = (request) => {
      if (request.output === 'plan') return plan('create', ['One', 0, 0, 0.5, 0.5], ['Two', 0.5, 0.5, 0.5, 0.5]);
      if (broken && (request.part as { name: string }).name === 'One') throw new Error('OpenAI answered 500');
      return { kind: 'image', png: dot(request) };
    };
    expect(await tools.generate()).toBe(false);
    expect(added().map((layer) => layer.name)).toEqual(['Two']);
    broken = false;
    expect(await tools.continue()).toBe(true);
    expect(added().map((layer) => layer.name)).toEqual(['One', 'Two']);
    expect(model.requests).toHaveLength(4);
  });
});

describe('splitting a picture into sprites (FEAT-0029, SC-0163)', () => {
  const sheet = () => [rect('a', 0, 0, 100, 100, { fill: '#cc0000' }), rect('b', 200, 0, 100, 100, { fill: '#0000cc' })];

  it('cuts out the original pixels, see-through around them, in one undo step', async () => {
    const { editor, model, tools, added } = setup(sheet());
    model.reply = () => plan('split', ['Red', 0, 0, 0.4, 1], ['Blue', 0.6, 0, 0.4, 1]);
    tools.action.set('split');
    expect(tools.problem()).toBe('');
    expect(await tools.generate()).toBe(true);
    expect(model.requests).toHaveLength(1);
    const made = added();
    expect(made.map((layer) => [layer.name, Math.round(layer.x), Math.round(layer.width), Math.round(layer.height)])).toEqual([['Red', 0, 100, 100], ['Blue', 200, 100, 100]]);
    expect([...(await pixels.read(made[1].source)).data.slice(4000, 4004)]).toEqual([0, 0, 204, 255]);
    editor.undo();
    expect(editor.document().layers).toHaveLength(2);
  });

  it('does the same for a free request in the words of the person', async () => {
    const { model, tools, added } = setup(sheet());
    model.reply = () => plan('split', ['Red', 0, 0, 0.4, 1], ['Blue', 0.6, 0, 0.4, 1]);
    tools.prompt.set('divide it into separate sprites');
    expect(await tools.generate()).toBe(true);
    expect([model.requests.length, added().length]).toEqual([1, 2]);
  });

  it('removes a plain sheet by itself', async () => {
    const { model, tools, added } = setup([rect('paper', 0, 0, 320, 120, { fill: '#ffffff' }), rect('a', 10, 10, 100, 100, { fill: '#cc0000' }), rect('b', 210, 10, 100, 100, { fill: '#0000cc' })]);
    model.reply = () => plan('split', ['Red', 0, 0, 0.4, 1], ['Blue', 0.6, 0, 0.4, 1]);
    tools.action.set('split');
    expect(await tools.generate()).toBe(true);
    expect(model.requests).toHaveLength(1);
    expect(added().map((layer) => Math.round(layer.width))).toEqual([100, 100]);
  });

  it('asks for the background to be removed when it is not plain, and never keeps it', async () => {
    const photo = () => [rect('left', 0, 0, 160, 120, { fill: '#88aa66' }), rect('right', 160, 0, 160, 120, { fill: '#446688' }), ...sheet().map((layer) => ({ ...layer, id: layer.id + '2', x: layer.x + 10, y: 10 }))];
    const listed = plan('split', ['Red', 0, 0, 0.4, 1], ['Blue', 0.6, 0, 0.4, 1]);
    const solid = setup(photo());
    solid.model.reply = (request) => (request.output === 'plan' ? listed : undefined);
    solid.tools.action.set('split');
    expect(await solid.tools.generate()).toBe(false);
    expect([solid.model.requests[1].action, solid.added().length]).toEqual(['remove-background', 0]);
    expect(solid.tools.outcome()?.text).toBe('The model did not return a transparent background, so the picture was not split.');
    const { model, tools, added } = setup(photo());
    model.reply = (request) => (request.output === 'plan' ? listed : { kind: 'image', png: drawing(1536, 1024, (context) => { context.fillRect(100, 300, 400, 400); context.fillRect(1000, 300, 400, 400); }) });
    tools.action.set('split');
    expect(await tools.generate()).toBe(true);
    expect(added().map((layer) => layer.name)).toEqual(['Red', 'Blue']);
  });

  it('still splits by the gaps when the model does not answer, and says so', async () => {
    const { model, tools, added } = setup(sheet());
    model.reply = () => { throw new Error('OpenAI answered 500'); };
    tools.action.set('split');
    expect(await tools.generate()).toBe(true);
    expect(added().map((layer) => layer.name)).toEqual(['Object 1', 'Object 2']);
    expect(tools.outcome()?.text).toContain('since the model did not name its objects');
  });

  it('says when there is nothing to split', async () => {
    const { model, tools, added } = setup([rect('a', 0, 0, 100, 100)]);
    model.reply = () => plan('split', ['Red', 0, 0, 1, 1]);
    tools.action.set('split');
    expect(await tools.generate()).toBe(false);
    expect([tools.outcome()?.text, added().length]).toEqual(['Only one illustration was found, so nothing was split.', 0]);
  });
});

describe('running a few at a time', () => {
  it('starts nothing new after a failure and waits for what is on its way', async () => {
    const ended: number[] = [];
    const work = inParallel([0, 1, 2, 3], async (item) => {
      if (item === 0) throw new Error('first');
      await new Promise((resolve) => setTimeout(resolve, 10));
      ended.push(item);
    });
    await expect(work).rejects.toThrow('first');
    expect(ended).toEqual([1]);
  });
});
