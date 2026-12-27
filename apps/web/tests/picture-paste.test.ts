// @vitest-environment happy-dom
import '@angular/compiler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppComponent } from '../src/app/app.component';
import { EditorService } from '../src/app/editor.service';
import { bringsFiles, clipboardPictures, filesOf, pictureName, readPicture } from '../src/app/picture-files';
import { parseDocument } from '../../../packages/domain/src/document';

/** SC-0194: pictures pasted or dropped from outside. */
const picture = (name = 'photo.png', type = 'image/png') => new File([new Uint8Array(8)], name, { type });
const data = (files: File[], types: string[] = files.length ? ['Files'] : []) => ({ files, items: [], types, dropEffect: 'none' }) as unknown as DataTransfer;
let size = { width: 400, height: 200 };

beforeEach(() => {
  localStorage.clear();
  size = { width: 400, height: 200 };
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ ...size, close() {} })));
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => tag === 'canvas' ? { width: 0, height: 0, getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/png;base64,AAAA' } : create(tag)) as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('picture files', () => {
  it('are taken from the files of a paste, or from its items', () => {
    const file = picture();
    expect([filesOf(data([file])), filesOf(null)]).toEqual([[file], []]);
    expect(filesOf({ files: [], items: [{ kind: 'string' }, { kind: 'file', getAsFile: () => file }, { kind: 'file', getAsFile: () => null }] } as never)).toEqual([file]);
    expect([bringsFiles({ dataTransfer: data([file]) } as never), bringsFiles({ dataTransfer: data([], ['text/x-xds-layer']) } as never)]).toEqual([true, false]);
  });
  it('have a name even when the clipboard gives none', () => expect(['image.png', '', 'cat.jpg'].map((name) => pictureName(picture(name)))).toEqual(['Picture', 'Picture', 'cat.jpg']));
  it('are read at 2048 pixels at most, and refused when they are not pictures', async () => {
    size = { width: 4096, height: 1024 };
    expect(await readPicture(picture('a.bmp', 'image/bmp'))).toMatchObject({ width: 2048, height: 512 });
    await expect(readPicture(picture('a.txt', 'text/plain'))).rejects.toThrow('Choose a PNG');
    vi.stubGlobal('createImageBitmap', async () => { throw new DOMException('no'); });
    await expect(readPicture(picture())).rejects.toThrow('The picture cannot be read.');
  });
  it('come from the clipboard of the system for the menus, and none when it cannot be read', async () => {
    const blob = new Blob(['x'], { type: 'image/png' });
    vi.stubGlobal('navigator', { clipboard: { read: async () => [{ types: ['text/html', 'image/png'], getType: async () => blob }, { types: ['text/plain'] }] } });
    expect((await clipboardPictures()).map((file) => [file.name, file.type])).toEqual([['image.png', 'image/png']]);
    vi.stubGlobal('navigator', { clipboard: { read: async () => { throw new Error('denied'); } } });
    expect(await clipboardPictures()).toEqual([]);
  });
});

describe('pictures on the page', () => {
  it('are centred on the place, fitted to the page with all their pixels, in one step', async () => {
    const e = new EditorService(), page = e.document(), before = page.layers.length;
    await e.placePictures([picture(), picture('image.png')], { x: 300, y: 300 });
    const [one, two] = e.document().layers.slice(-2);
    expect([one.x, one.y, one.width, one.height, one.name, two.name, two.x, e.selectedIds().length]).toEqual([100, 200, 400, 200, 'photo.png', 'Picture', 120, 2]);
    expect(parseDocument(JSON.stringify(e.document())).layers.length).toBe(before + 2);
    e.undo();
    expect(e.document().layers).toHaveLength(before);
    size = { width: 2000, height: 500 };
    e.document.update((d) => ({ ...d, width: 1000, height: 800 }));
    await e.placePictures([picture()], { x: 500, y: 400 });
    expect(e.document().layers.at(-1)).toMatchObject({ x: 0, y: 275, width: 1000, height: 250 });
  });
  it('leave the page alone when one of them cannot be read', async () => {
    const e = new EditorService(), before = e.document();
    await expect(e.placePictures([picture(), picture('a.txt', 'text/plain')], { x: 0, y: 0 })).rejects.toThrow();
    expect(e.document()).toBe(before);
  });
});

describe('the paste and the drop', () => {
  function shell(open = false) {
    const no = () => false, none = () => null, app = Object.create(AppComponent.prototype) as Record<string, unknown>;
    const modelingView = { bring: vi.fn(async () => undefined) }, editor = { paste: vi.fn(() => true), placePictures: vi.fn(async () => undefined), importFile: vi.fn(async () => undefined), document: () => ({ width: 1000, height: 800 }), status: { set: vi.fn() } };
    const dropping = Object.assign(vi.fn(() => false), { set: vi.fn() });
    Object.assign(app, { confirmation: none, transformDialog: none, contextMenu: none, about: no, reading: none, dialog: no, settings: no, spatial: no, textEditing: none, modelingOpen: () => open, modelingView, editor, dropping,
      canvas: { nativeElement: { getBoundingClientRect: () => ({ left: 100, top: 100, width: 500, height: 400 }) } }, viewport: { nativeElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 700, height: 600 }) } } });
    return { app: app as unknown as AppComponent, editor, modelingView, set: (more: object) => Object.assign(app, more) };
  }
  const event = (dataTransfer: DataTransfer, target: Element = document.body, more: object = {}) => ({ clipboardData: dataTransfer, dataTransfer, target, defaultPrevented: false, preventDefault: vi.fn(), ...more }) as never;

  it('put the picture in the middle of what is seen, or under the pointer', async () => {
    const { app, editor } = shell(), canvas = document.createElement('div'), file = picture();
    canvas.className = 'canvas-viewport';
    app.pasted(event(data([file])));
    app.filesDropped(event(data([file]), canvas, { clientX: 200, clientY: 200 }));
    app.filesDropped(event(data([file]), canvas, { clientX: 5000, clientY: 0 }));
    expect(editor.placePictures.mock.calls).toEqual([[[file], { x: 500, y: 400 }], [[file], { x: 200, y: 200 }], [[file], { x: 1000, y: 0 }]]);
  });
  it('take the artwork copied here when the clipboard has no picture', () => {
    const { app, editor } = shell();
    app.pasted(event(data([], ['text/plain'])));
    expect([editor.paste.mock.calls.length, editor.placePictures.mock.calls.length]).toEqual([1, 0]);
  });
  it('give a picture to the 3D view while it is open', () => {
    const { app, editor, modelingView } = shell(true), file = picture();
    app.pasted(event(data([file])));
    app.pasted(event(data([], ['text/plain'])));
    expect([modelingView.bring.mock.calls.length, editor.paste.mock.calls.length, editor.placePictures.mock.calls.length]).toEqual([1, 0, 0]);
  });
  it('leave text to the fields and nothing behind a dialog', () => {
    const { app, editor, set } = shell(), field = document.createElement('input'), file = picture();
    app.pasted(event(data([], ['text/plain']), field));
    app.pasted(event(data([file], ['text/plain', 'Files']), field));
    expect([editor.paste.mock.calls.length, editor.placePictures.mock.calls.length]).toEqual([0, 0]);
    app.pasted(event(data([file]), field));
    expect(editor.placePictures).toHaveBeenCalledTimes(1);
    set({ settings: () => true });
    app.pasted(event(data([file])));
    expect(editor.placePictures).toHaveBeenCalledTimes(1);
  });
  it('take a file dropped elsewhere without placing it, so the browser does not open it', () => {
    const { app, editor } = shell(), drop = event(data([picture()])), layer = event(data([], ['text/x-xds-layer']));
    app.filesDropped(drop);
    app.filesDropped(layer);
    expect([(drop as { preventDefault: { mock: { calls: unknown[] } } }).preventDefault.mock.calls.length, (layer as { preventDefault: { mock: { calls: unknown[] } } }).preventDefault.mock.calls.length, editor.placePictures.mock.calls.length]).toEqual([1, 0, 0]);
  });
});
