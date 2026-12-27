import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import opencascade from 'replicad-opencascadejs';
import { XY_PLANE, type Feature3D } from '../../domain/src/part3d';
import { packNumbers, unpackFloats } from '../../domain/src/space3d';
import { CadKernel, type KernelWorker } from '../src/client';
import { createKernelHandler } from '../src/handler';
import { KERNEL_ASSETS, KERNEL_GLUE, KERNEL_WASM } from '../src/protocol';

/** The page side of the kernel against a worker that runs the real handler in this process. */
const cube: Feature3D = { id: 'cube', name: 'Cube', suppressed: false, type: 'extrude', plane: XY_PLANE, profile: [{ points: [0, 0, 2, 0, 2, 1, 0, 1], holes: [] }], depth: 1, back: 0, symmetric: false, draft: 0, operation: 'new' };
const load = vi.fn(async () => opencascade());
const handle = createKernelHandler(load);

class LocalWorker implements KernelWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly sent: unknown[] = [];
  terminated = false;
  postMessage(message: unknown): void {
    this.sent.push(message);
    if ((message as { kind?: string }).kind === 'init') return;
    void handle(message).then(({ response }) => this.onmessage?.({ data: response } as MessageEvent));
  }
  terminate(): void { this.terminated = true; }
}

describe('client and handler', () => {
  it('starts the worker at the first call, tells it where the module is and builds through it', async () => {
    const workers: LocalWorker[] = [];
    const kernel = new CadKernel(() => 'https://studio.example/assets/cad-kernel/', () => { const worker = new LocalWorker(); workers.push(worker); return worker; });
    expect(workers).toHaveLength(0);
    const mesh = await kernel.buildPart([cube], {});
    expect(mesh.errors).toEqual([]);
    expect(Math.max(...unpackFloats(mesh.positions))).toBeCloseTo(2, 6);
    const step = await kernel.exportStep([cube], {});
    expect(new TextDecoder().decode(step).startsWith('ISO-10303-21;')).toBe(true);
    expect(workers).toHaveLength(1);
    expect(workers[0].sent[0]).toEqual({ kind: 'init', assets: 'https://studio.example/assets/cad-kernel/' });
    expect(load).toHaveBeenCalledTimes(1);
  }, 60_000);

  it('refuses requests that are not valid data before loading anything', async () => {
    const counting = vi.fn(async () => opencascade()), strict = createKernelHandler(counting);
    const refused = async (request: unknown) => (await strict(request)).response;
    expect(await refused({ id: 1, kind: 'eval', features: [], bodies: {}, options: {} })).toEqual({ id: 1, ok: false, message: 'Unknown request' });
    expect(await refused({ id: 2, kind: 'build', features: [{ ...cube, depth: '1' }], bodies: {}, options: {} })).toMatchObject({ ok: false, message: 'Invalid request' });
    expect(await refused({ id: 3, kind: 'build', features: [cube, cube], bodies: {}, options: {} })).toMatchObject({ ok: false });
    expect(await refused({ id: 5, kind: 'read-step', data: 'ISO-10303-21;', options: {} })).toMatchObject({ ok: false, message: 'Invalid request' });
    expect(await refused({ id: 6, kind: 'read-step', data: new ArrayBuffer(0), options: {} })).toMatchObject({ ok: false, message: 'Invalid request' });
    expect(await refused({ id: 7, kind: 'read-step', data: new ArrayBuffer(8), options: { tolerance: -1 } })).toMatchObject({ ok: false, message: 'Invalid request' });
    expect(await refused({ id: 4, kind: 'build', features: [], bodies: { a: { id: 'b', positions: packNumbers([0, 0, 0]), indices: '' } }, options: {} })).toMatchObject({ ok: false });
    expect(await refused({ id: 5, kind: 'build', features: [], bodies: {}, options: { tolerance: -1 } })).toMatchObject({ ok: false });
    expect(await refused({ id: 6, kind: 'build', features: [], bodies: {}, options: { script: 'x' } })).toMatchObject({ ok: false });
    expect(counting).not.toHaveBeenCalled();
  });

  it('says so when the module cannot be loaded, and tries again on the next request', async () => {
    let attempts = 0;
    const flaky = createKernelHandler(async () => { attempts++; throw new Error('offline'); });
    expect((await flaky({ id: 1, kind: 'build', features: [], bodies: {}, options: {} })).response).toEqual({ id: 1, ok: false, message: 'The solid kernel could not be loaded' });
    await flaky({ id: 2, kind: 'build', features: [], bodies: {}, options: {} });
    expect(attempts).toBe(2);
  });

  it('starts another worker after one that ran out of memory', async () => {
    const workers: KernelWorker[] = [], full = { positions: '', normals: '', indices: '', lines: '', errors: [{ feature: 'cube', code: 'kernel', message: 'Standard_OutOfMemory: malloc failed' }] };
    const kernel = new CadKernel(() => '/assets/cad-kernel/', () => {
      const worker: KernelWorker = { onmessage: null, onerror: null, terminate: vi.fn(), postMessage: (message) => { const { id } = message as { id?: number }; if (id) worker.onmessage?.({ data: { id, ok: true, kind: 'build', result: full } } as MessageEvent); } };
      workers.push(worker);
      return worker;
    });
    expect((await kernel.buildPart([cube], {})).errors).toEqual(full.errors);
    expect(workers[0].terminate).toHaveBeenCalledTimes(1);
    await kernel.buildPart([cube], {});
    expect(workers).toHaveLength(2);
  });

  it('fails the calls in flight when the worker crashes or is stopped, and starts a new one after', async () => {
    const silent: KernelWorker[] = [];
    const kernel = new CadKernel(() => '/assets/cad-kernel/', () => {
      const worker: KernelWorker = { onmessage: null, onerror: null, postMessage: () => undefined, terminate: vi.fn() };
      silent.push(worker);
      return worker;
    });
    const crashed = kernel.buildPart([cube], {});
    silent[0].onerror?.(new Event('error') as ErrorEvent);
    await expect(crashed).rejects.toThrow('The solid kernel stopped');
    expect(silent[0].terminate).toHaveBeenCalled();
    const stopped = kernel.buildPart([cube], {});
    expect(silent).toHaveLength(2);
    kernel.dispose();
    await expect(stopped).rejects.toThrow('The solid kernel was stopped');
  });
});

describe('the replaceable module', () => {
  const angular = JSON.parse(readFileSync('angular.json', 'utf8'));
  const assets: { glob: string; input: string; output: string }[] = angular.projects.studio.architect.build.options.assets.filter((item: unknown) => typeof item === 'object');
  it('is copied with its licence to the folder the client loads it from', () => {
    const folder = `/${KERNEL_ASSETS.replace(/\/$/, '')}`;
    const module = assets.find((item) => item.input === 'node_modules/replicad-opencascadejs/dist');
    expect(module).toEqual({ glob: 'replicad_single.{js,wasm}', input: 'node_modules/replicad-opencascadejs/dist', output: folder });
    expect(assets).toContainEqual({ glob: 'LICENSE', input: 'node_modules/replicad-opencascadejs', output: folder });
    for (const name of [KERNEL_GLUE, KERNEL_WASM]) expect(existsSync(join(module!.input, name))).toBe(true);
    expect(readFileSync('node_modules/replicad-opencascadejs/LICENSE', 'utf8')).toContain('GNU LESSER GENERAL PUBLIC LICENSE');
    expect(readFileSync('apps/web/public/assets/cad-kernel/NOTICE.txt', 'utf8')).toContain('replicad-opencascadejs');
  });

  it('is never imported by the application or the kernel sources, only loaded at run time', () => {
    const sources = (folder: string): string[] => readdirSync(folder).flatMap((name) => {
      const path = join(folder, name);
      return statSync(path).isDirectory() ? sources(path) : path.endsWith('.ts') ? [path] : [];
    });
    for (const path of [...sources('apps/web/src'), ...sources('packages/cad-kernel/src')]) expect(readFileSync(path, 'utf8'), path).not.toMatch(/from\s+["']replicad-opencascadejs|import\(\s*["']replicad-opencascadejs/);
  });
});
