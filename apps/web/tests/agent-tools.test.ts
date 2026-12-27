// @vitest-environment happy-dom
import '@angular/compiler';
import { signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { EditorService } from '../src/app/editor.service';
import { AgentToolsService, describe as describeRequest } from '../src/app/agent-tools.service';
import { AgentProvidersService } from '../src/app/agent-providers.service';
import { translate } from '../src/app/i18n';
import type { SessionService } from '../src/app/session.service';
import type { ProviderId } from '../../../packages/domain/src/agent-providers';
import { newLayer, type Layer } from '../../../packages/domain/src/document';
import { DEFAULT_PROMPTS, type AgentRequest, type AgentResult, type SavedPrompt } from '../../../packages/domain/src/agent-prompts';

beforeEach(() => {
  localStorage.clear();
  const canvases = new WeakMap<HTMLCanvasElement, ReturnType<typeof createCanvas>>();
  const native = (element: HTMLCanvasElement) => {
    let canvas = canvases.get(element);
    if (!canvas) { canvas = createCanvas(element.width, element.height); canvases.set(element, canvas); }
    return canvas;
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function(this: HTMLCanvasElement) { return native(this).getContext('2d') as never; });
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function(this: HTMLCanvasElement) { return native(this).toDataURL('image/png'); });
});
afterEach(() => vi.restoreAllMocks());

const rect = (id: string, x: number, y: number, width: number, height: number, extra: Partial<Layer> = {}): Layer =>
  ({ ...newLayer('rectangle', id, { x, y }), width, height, fill: '#3366ff', ...extra });
/** A real 20 x 10 PNG, as the model would return it. */
const picture = () => createCanvas(20, 10).toDataURL('image/png');

class FakeSession {
  requests: AgentRequest[] = [];
  stored: SavedPrompt[] = [];
  answer: () => Promise<AgentResult> = async () => ({ kind: 'image', png: picture() });
  failSaving = false;
  generate(request: AgentRequest, signal?: AbortSignal): Promise<AgentResult> {
    this.requests.push(request);
    if (signal?.aborted) return Promise.reject(new DOMException('aborted', 'AbortError'));
    return new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      this.answer().then(resolve, reject);
    });
  }
  async savedPrompts() { return this.stored; }
  async savePrompts(prompts: SavedPrompt[]) {
    if (this.failSaving) throw new Error('The server is unreachable.');
    this.stored = prompts;
    return prompts;
  }
}

/** The providers as the API describes them, with a token for those named. */
const described = (...configured: ProviderId[]) => ([['openai', 'OpenAI', 'OpenAI', ''], ['anthropic', 'Claude', 'Anthropic', 'Claude only draws'], ['openrouter', 'OpenRouter', 'OpenRouter', '']] as const)
  .map(([provider, name, company, noBitmap]) => ({ provider, name, company, noBitmap, configured: configured.includes(provider), updatedAt: null }));

function setup(layers: Layer[], selected: string[], active: ProviderId | null = 'openai', configured: ProviderId[] = active ? [active] : []) {
  const editor = new EditorService();
  editor.document.update((d) => ({ ...d, layers }));
  editor.selectedIds.set(selected); editor.selectedId.set(selected[0] ?? null);
  const session = new FakeSession();
  const providers = new AgentProvidersService(session as unknown as SessionService);
  providers.providers.set(described(...configured)); providers.active.set(active);
  const tools = new AgentToolsService(editor, session as unknown as SessionService, providers);
  return { editor, session, tools, providers };
}

describe('sending the context (FEAT-0029, SC-0150, SC-0151)', () => {
  it('sends the prompt, the selection as data and PNG, the document PNG and the modifiers', async () => {
    const { session, tools } = setup([rect('a', 10, 10, 40, 20), rect('b', 100, 100, 10, 10)], ['a']);
    tools.action.set('style'); tools.prompt.set(' watercolour '); tools.setCreativity(0.8);
    expect(await tools.generate()).toBe(true);
    const [request] = session.requests;
    expect(request).toMatchObject({ prompt: 'watercolour', action: 'style', scope: 'selection', creativity: 0.8 });
    expect(request.selectionPng).toMatch(/^data:image\/png;base64,/);
    expect(request.documentPng).toMatch(/^data:image\/png;base64,/);
    expect(JSON.parse(request.selectionData!).map((layer: Layer) => layer.id)).toEqual(['a']);
    expect(Object.keys(request)).not.toContain('frame');
    expect(describeRequest(request).map((item) => item.label)).toEqual(['Prompt', 'Selected objects as data', 'Selection as PNG', 'Whole document as PNG', 'Modifiers']);
  });

  it('sends only the document when it is the context', async () => {
    const { session, tools } = setup([rect('a', 10, 10, 40, 20)], []);
    tools.scope.set('document'); tools.action.set('enhance');
    await tools.generate();
    expect(session.requests[0].selectionPng).toBeUndefined();
    expect(session.requests[0].selectionData).toBeUndefined();
    expect(session.requests[0].documentPng).toMatch(/^data:image\/png/);
  });

  it('sends nothing and explains why when the request is incomplete', async () => {
    const { session, tools } = setup([rect('a', 10, 10, 40, 20)], []);
    tools.action.set('enhance');
    expect(await tools.generate()).toBe(false);
    expect(tools.outcome()).toEqual({ ok: false, text: 'Select objects, or choose the whole document as the context.' });
    tools.scope.set('document'); tools.action.set('style');
    expect(await tools.generate()).toBe(false);
    expect(tools.outcome()?.text).toBe('Write what the model should do.');
    expect(session.requests).toEqual([]);
  });
});

describe('inserting the result (FEAT-0029, SC-0153)', () => {
  it('inserts the picture as a new object fitted into the selection, above it, as one undo step', async () => {
    const { editor, tools } = setup([rect('a', 10, 10, 40, 20), rect('b', 100, 100, 10, 10)], ['a']);
    tools.action.set('enhance');
    await tools.generate();
    const layers = editor.document().layers;
    expect(layers.map((layer) => layer.id).slice(0, 1)).toEqual(['a']);
    expect(layers).toHaveLength(3);
    const created = layers[1];
    // The frame is the visual bounds, the 2 px stroke included: 9, 9, 42 x 22; the 2:1 picture fits it by width.
    expect(created).toMatchObject({ kind: 'image', x: 9, y: 9.5, width: 42, height: 21, name: 'Improve quality' });
    expect(editor.selectedIds()).toEqual([created.id]);
    expect(tools.outcome()).toEqual({ ok: true, text: 'The result was inserted as a new object.' });
    editor.undo();
    expect(editor.document().layers.map((layer) => layer.id)).toEqual(['a', 'b']);
  });

  it('places the result outside the groups of the selection', async () => {
    const { editor, tools } = setup([rect('a', 0, 0, 20, 20, { groupPath: ['G'] }), rect('c', 0, 0, 20, 20, { groupPath: ['G'] }), rect('d', 50, 50, 5, 5)], ['a']);
    tools.action.set('enhance');
    await tools.generate();
    const layers = editor.document().layers;
    expect(layers.map((layer) => layer.id).slice(0, 2)).toEqual(['a', 'c']);
    expect(layers[2].groupPath ?? []).toEqual([]);
  });

  it('inserts a drawing as editable paths fitted into the frame', async () => {
    const { editor, session, tools } = setup([rect('a', 100, 100, 50, 50)], ['a']);
    session.answer = async () => ({ kind: 'svg', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect x="0" y="0" width="10" height="10" fill="#f00"/><path d="M0 0L10 10" stroke="#000"/></svg>' });
    tools.action.set('vectorize');
    expect(await tools.generate()).toBe(true);
    const created = editor.document().layers.filter((layer) => layer.id !== 'a');
    expect(created.length).toBeGreaterThanOrEqual(2);
    expect(created.every((layer) => layer.kind !== 'image')).toBe(true);
    expect(editor.selectedIds()).toEqual(created.map((layer) => layer.id));
    expect(tools.outcome()?.text).toBe('The result was inserted as editable paths.');
  });

  it('reports a refusal of the API and inserts nothing', async () => {
    const { editor, session, tools } = setup([rect('a', 0, 0, 10, 10)], ['a']);
    session.answer = async () => { throw new Error('OpenAI refused the token'); };
    tools.action.set('enhance');
    expect(await tools.generate()).toBe(false);
    expect(tools.outcome()).toEqual({ ok: false, text: 'OpenAI refused the token' });
    expect(editor.document().layers).toHaveLength(1);
    expect(tools.phase()).toBe('idle');
  });

  it('cancels a request on its way', async () => {
    const { editor, session, tools } = setup([rect('a', 0, 0, 10, 10)], ['a']);
    session.answer = () => new Promise(() => undefined);
    tools.action.set('enhance');
    const running = tools.generate();
    await vi.waitFor(() => expect(session.requests).toHaveLength(1));
    expect(tools.busy()).toBe(true);
    tools.cancel();
    expect(await running).toBe(false);
    expect(tools.outcome()?.text).toBe('The request was cancelled.');
    expect(editor.document().layers).toHaveLength(1);
  });

  it('repeats the last request with the same context and choices', async () => {
    const { editor, session, tools } = setup([rect('a', 0, 0, 10, 10)], ['a']);
    tools.action.set('upscale');
    expect(tools.canRepeat()).toBe(false);
    await tools.generate();
    tools.action.set('style'); tools.prompt.set('changed');
    expect(tools.canRepeat()).toBe(true);
    await tools.repeat();
    expect(session.requests[1]).toEqual(session.requests[0]);
    expect(editor.document().layers).toHaveLength(3);
  });
});

describe('the provider that receives the request (FEAT-0029, SC-0159)', () => {
  it('names the receiver in the request and in what the panel says it sent', async () => {
    const { session, tools } = setup([rect('a', 0, 0, 10, 10)], ['a'], 'openrouter');
    tools.action.set('enhance');
    expect(await tools.generate()).toBe(true);
    expect(session.requests[0].provider).toBe('openrouter');
    expect(tools.sent()[0]).toEqual({ id: 'provider', label: 'Sent to', detail: 'OpenRouter' });
  });

  it('sends nothing while no provider is connected or chosen', async () => {
    for (const [configured, reason] of [[[], 'Connect an AI provider to generate.'], [['openai', 'anthropic'], 'Choose the AI provider that receives the request.']] as const) {
      const { session, tools } = setup([rect('a', 0, 0, 10, 10)], ['a'], null, [...configured]);
      tools.action.set('enhance');
      expect(tools.problem()).toBe(reason);
      expect(await tools.generate()).toBe(false);
      expect(session.requests).toEqual([]);
    }
  });

  it('asks a provider without bitmaps for a vector, and goes back to the choice with another', () => {
    const { tools, providers } = setup([rect('a', 0, 0, 10, 10)], ['a'], 'anthropic', ['anthropic', 'openai']);
    tools.action.set('enhance');
    expect([tools.output(), tools.result()]).toEqual(['bitmap', 'vector']);
    providers.active.set('openai');
    expect(tools.result()).toBe('bitmap');
  });

  it('sends the data option shown, and does not repeat a request under another one', async () => {
    const { session, tools, providers } = setup([rect('a', 0, 0, 10, 10)], ['a'], 'openrouter');
    const option = (dataPolicy: 'private' | 'account') => providers.providers.update((list) => list.map((item) => item.provider === 'openrouter' ? { ...item, dataPolicy } : item));
    option('private');
    tools.action.set('enhance');
    await tools.generate();
    expect(session.requests[0]).toMatchObject({ provider: 'openrouter', dataPolicy: 'private' });
    expect(tools.canRepeat()).toBe(true);
    option('account');
    expect(tools.canRepeat()).toBe(false);
  });

  it('does not repeat a request towards a provider that is no longer the one shown', async () => {
    const { session, tools, providers } = setup([rect('a', 0, 0, 10, 10)], ['a'], 'openai', ['openai', 'openrouter']);
    tools.action.set('enhance');
    await tools.generate();
    providers.active.set('openrouter');
    expect(tools.canRepeat()).toBe(false);
    expect(await tools.repeat()).toBe(false);
    expect(session.requests).toHaveLength(1);
  });
});

describe('the prompt library (FEAT-0029, SC-0152)', () => {
  it('loads, saves, marks favourite and removes prompts through the session', async () => {
    const { session, tools } = setup([], []);
    session.stored = [{ id: 'x', title: 'Mine', prompt: 'p', action: 'style', creativity: 0.3, favorite: false }];
    await tools.loadPrompts();
    expect(tools.library()[0].id).toBe('x');
    tools.prompt.set('Glow'); tools.action.set('reinterpret'); tools.setCreativity(0.9);
    expect(await tools.savePrompt('Neon')).toBe(true);
    const neon = session.stored.find((prompt) => prompt.title === 'Neon')!;
    expect(neon).toMatchObject({ prompt: 'Glow', action: 'reinterpret', creativity: 0.9 });
    await tools.toggleFavourite(neon.id);
    expect(tools.library()[0]).toMatchObject({ id: neon.id, favorite: true });
    tools.usePrompt(tools.library().find((prompt) => prompt.id === 'x')!);
    expect([tools.prompt(), tools.action(), tools.creativity()]).toEqual(['p', 'style', 0.3]);
    await tools.removePrompt('x');
    expect(session.stored.map((prompt) => prompt.id)).toEqual([neon.id]);
  });

  it('keeps the list as it was when the server refuses to save', async () => {
    const { session, tools } = setup([], []);
    session.failSaving = true;
    tools.prompt.set('Glow');
    expect(await tools.savePrompt('Neon')).toBe(false);
    expect(tools.saved()).toEqual([]);
    expect(tools.outcome()).toEqual({ ok: false, text: 'The server is unreachable.' });
  });
});

describe('an empty document (FEAT-0029, SC-0150)', () => {
  it('says there is nothing to send and sends nothing', async () => {
    const { session, tools } = setup([], []);
    tools.scope.set('document'); tools.action.set('enhance');
    expect(await tools.generate()).toBe(false);
    expect(tools.outcome()).toEqual({ ok: false, text: 'The document has nothing visible to send.' });
    expect(session.requests).toEqual([]);
  });
});

describe('bitmap or vector result (FEAT-0029, SC-0157)', () => {
  it('sends the drawing as SVG and asks for a vector result when the user chooses one', async () => {
    const { session, tools } = setup([rect('a', 10, 10, 40, 20)], ['a']);
    session.answer = async () => ({ kind: 'svg', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g id="shape"><rect width="10" height="10" fill="#f00"/></g></svg>' });
    tools.action.set('style'); tools.prompt.set('red'); tools.output.set('vector');
    expect(await tools.generate()).toBe(true);
    const [request] = session.requests;
    expect(request.output).toBe('vector');
    expect(request.selectionSvg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="42" height="22" viewBox="9 9 42 22">/);
    expect(request.selectionSvg).not.toContain('100%');
    expect(describeRequest(request).map((item) => item.label)).toContain('Drawing as SVG');
    expect(tools.outcome()?.text).toBe('The result was inserted as editable paths.');
  });

  it('sends no SVG for a bitmap result', async () => {
    const { session, tools } = setup([rect('a', 10, 10, 40, 20)], ['a']);
    tools.action.set('enhance');
    await tools.generate();
    expect([session.requests[0].output, session.requests[0].selectionSvg]).toEqual(['bitmap', undefined]);
  });

  it('traces pictures into a vector result, sending them as pixels only', async () => {
    const picture = { ...newLayer('image', 'p', { x: 0, y: 0 }), width: 10, height: 10, source: createCanvas(4, 4).toDataURL('image/png') };
    const { editor, session, tools } = setup([picture, rect('a', 20, 0, 10, 10)], ['p', 'a']);
    // The test canvas cannot paint a real picture; what matters here is what the request carries.
    vi.spyOn(editor, 'rasterizePng').mockResolvedValue({ source: 'data:image/png;base64,AAAA', frame: { x: 0, y: 0, width: 30, height: 10 } } as never);
    session.answer = async () => ({ kind: 'svg', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g id="traced"><rect width="10" height="10" fill="#f00"/></g></svg>' });
    tools.action.set('vectorize');
    expect(tools.pictures()).toBe(true);
    expect(tools.problem()).toBe('');
    expect(await tools.generate()).toBe(true);
    const [request] = session.requests;
    expect([request.output, request.pictures]).toEqual(['vector', true]);
    expect(request.selectionSvg).not.toContain('<image');
    expect(request.selectionSvg).not.toContain('base64');
    expect(request.selectionPng).toMatch(/^data:image\/png/);
  });

  it('marks no pictures for a drawing of shapes only', async () => {
    const { session, tools } = setup([rect('a', 0, 0, 10, 10)], ['a']);
    tools.action.set('vectorize');
    await tools.generate();
    expect(session.requests[0].pictures).toBeUndefined();
  });

  it('remembers the result type with a saved prompt', async () => {
    const { session, tools } = setup([], []);
    tools.prompt.set('Recolour'); tools.output.set('vector');
    await tools.savePrompt('Palette');
    expect(session.stored[0].output).toBe('vector');
    tools.output.set('bitmap');
    tools.usePrompt(session.stored[0]);
    expect(tools.output()).toBe('vector');
  });

  it('selects the 3D result with the prompt for it, saves it, and leaves it with any other', async () => {
    const { AppComponent } = await import('../src/app/app.component');
    const { session, tools } = setup([], []);
    const app = Object.assign(Object.create(AppComponent.prototype), { agent: tools, agent3d: signal(false), libraryOpen: signal(true), promptTitle: signal('My 3D') });
    const shipped = tools.library().find((prompt) => prompt.id === 'default-image-to-3d')!;
    tools.action.set('style'); tools.output.set('vector');
    app.useLibraryPrompt(shipped);
    expect([app.agent3d(), app.libraryOpen(), tools.action(), tools.prompt()]).toEqual([true, false, 'free', shipped.prompt]);
    expect(tools.output()).toBe('vector');
    await app.saveAgentPrompt();
    expect(session.stored[0]).toMatchObject({ title: 'My 3D', output: 'scene3d' });
    app.useLibraryPrompt(tools.library().find((prompt) => prompt.id === 'default-watercolour')!);
    expect([app.agent3d(), tools.output()]).toEqual([false, 'bitmap']);
    app.useLibraryPrompt(tools.library().find((prompt) => prompt.title === 'My 3D')!);
    expect(app.agent3d()).toBe(true);
  });

  it('shows the title of every default in Spanish', () => {
    for (const { title } of DEFAULT_PROMPTS) expect(translate(title, 'es'), title).not.toBe(title);
  });
});

describe('which model works (FEAT-0029, SC-0154)', () => {
  it('lists the models tried while the request runs and keeps the one that made the result', async () => {
    const { session, tools } = setup([rect('a', 0, 0, 10, 10)], ['a']);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    (session as any).generate = async (request: AgentRequest, _signal?: AbortSignal, onEvent?: (event: any) => void) => {
      session.requests.push(request);
      onEvent?.({ type: 'trying', model: 'gpt-image-2.5-flare' });
      onEvent?.({ type: 'trying', model: 'gpt-image-2' });
      await gate;
      return { kind: 'image', png: createCanvas(20, 10).toDataURL('image/png'), model: 'gpt-image-2' };
    };
    tools.action.set('enhance');
    const running = tools.generate();
    await vi.waitFor(() => expect(tools.tried()).toEqual(['gpt-image-2.5-flare', 'gpt-image-2']));
    release();
    expect(await running).toBe(true);
    expect(tools.usedModel()).toBe('gpt-image-2');
    expect(session.requests[0].quality).toBe('balanced');
  });

  it('describes the model being tried and the one it left', () => {
    const template = readFileSync('apps/web/src/app/app.component.html', 'utf-8');
    expect(template).toContain('agentModelNote()');
    expect(template).toContain('Made with {model}');
    const source = readFileSync('apps/web/src/app/app.component.ts', 'utf-8');
    expect(source).toContain('Trying the best model to do this: {model}');
    expect(source).toContain('{previous} is not available; trying {model}');
  });
});
