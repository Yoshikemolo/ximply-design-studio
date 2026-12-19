// @vitest-environment happy-dom
import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutosaveService, PROBLEM_NOTICE_MS, SAVED_NOTICE_MS } from '../src/app/autosave.service';
import { EditorService, MAX_KEPT_DOCUMENT } from '../src/app/editor.service';
import { GUIDE_TEXTS } from '../src/app/guide-texts';
import { translate } from '../src/app/i18n';
import { AUTOSAVE_MINUTES, PreferencesService } from '../src/app/preferences.service';

const MINUTE = 60_000;
let hidden = false;
let running: AutosaveService[] = [];
const setup = () => {
  const editor = new EditorService(), preferences = new PreferencesService();
  const autosave = new AutosaveService(editor, preferences);
  running.push(autosave);
  return { editor, preferences, autosave };
};
const draw = (e: EditorService) => { e.setTool('rectangle'); e.start({ x: 10, y: 10 }); e.move({ x: 60, y: 50 }); e.end(); };
const stored = (id: string) => JSON.parse(localStorage.getItem('xds-workspace:' + id) ?? 'null') as { name: string; layers: unknown[] } | null;
const index = () => JSON.parse(localStorage.getItem('xds-workspace') ?? 'null') as { tabs: { id: string; dirty: boolean; stale?: boolean }[] };
const setHidden = (value: boolean) => { hidden = value; document.dispatchEvent(new Event('visibilitychange')); };
/** The storage of a browser that counts what is written and can refuse documents, as a full one does. */
class BrowserStorage {
  readonly items = new Map<string, string>();
  writes = 0;
  full = false;
  getItem(key: string) { return this.items.get(key) ?? null; }
  setItem(key: string, value: string) {
    if (this.full && key.startsWith('xds-workspace:')) throw new DOMException('full', 'QuotaExceededError');
    this.writes++;
    this.items.set(key, value);
  }
  removeItem(key: string) { this.items.delete(key); }
}
let storage: BrowserStorage;

beforeEach(() => {
  storage = new BrowserStorage();
  vi.stubGlobal('localStorage', storage);
  hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  vi.useFakeTimers({ now: new Date(2026, 11, 19, 14, 0, 0) });
});
afterEach(() => {
  for (const service of running) service.ngOnDestroy();
  running = [];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('autosave (SC-0164)', () => {
  it('stores the changes once they have waited five minutes, and not before', () => {
    const { editor, autosave } = setup(), id = editor.activeTabId();
    draw(editor);
    vi.advanceTimersByTime(4 * MINUTE);
    draw(editor);
    vi.advanceTimersByTime(MINUTE - 1);
    expect(stored(id)).toBeNull();
    expect(autosave.notice()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(stored(id)!.layers).toHaveLength(2);
    expect(autosave.notice()?.kind).toBe('saved');
    // The copy in the browser is not a saved project: closing the tab must still ask.
    expect(editor.dirty()).toBe(true);
  });

  it('neither stores nor announces anything while nothing changes', () => {
    const { editor, autosave } = setup();
    vi.advanceTimersByTime(60 * MINUTE);
    setHidden(true); setHidden(false);
    window.dispatchEvent(new Event('pagehide'));
    expect(storage.writes).toBe(0);
    draw(editor);
    vi.advanceTimersByTime(5 * MINUTE);
    const writes = storage.writes;
    expect(writes).toBeGreaterThan(0);
    vi.advanceTimersByTime(60 * MINUTE);
    expect(storage.writes).toBe(writes);
    expect(autosave.notice()).toBeNull();
  });

  it('never downloads a file nor calls the server', () => {
    const { editor } = setup(), download = vi.spyOn(editor, 'download'), request = vi.spyOn(globalThis, 'fetch');
    draw(editor);
    vi.advanceTimersByTime(5 * MINUTE);
    expect(stored(editor.activeTabId())).not.toBeNull();
    expect(download).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('announces the time in the language of the interface and then gives the tip back', () => {
    const { editor, autosave } = setup();
    draw(editor);
    const tip = editor.status();
    vi.advanceTimersByTime(5 * MINUTE);
    expect(autosave.text(autosave.notice(), 'es')).toBe('Guardado automático a las 14:05');
    expect(autosave.text(autosave.notice(), 'en')).toMatch(/^Autosaved at 02:05\sPM$/);
    expect(editor.status()).toBe(tip);
    vi.advanceTimersByTime(SAVED_NOTICE_MS - 1);
    expect(autosave.notice()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(autosave.notice()).toBeNull();
    expect(autosave.text(null, 'es')).toBe('');
  });

  it('applies a new frequency to the changes already waiting', () => {
    const { editor, autosave } = setup(), id = editor.activeTabId();
    draw(editor);
    vi.advanceTimersByTime(3 * MINUTE);
    expect(autosave.configure(true, 10)).toBe(true);
    vi.advanceTimersByTime(6 * MINUTE);
    expect(stored(id)).toBeNull();
    autosave.configure(true, 2);
    vi.advanceTimersByTime(0);
    expect(stored(id)).not.toBeNull();
  });

  it('a save by the user starts the wait again', () => {
    const { editor, autosave } = setup();
    editor.download = vi.fn();
    draw(editor);
    vi.advanceTimersByTime(4 * MINUTE);
    void editor.save();
    vi.advanceTimersByTime(5 * MINUTE);
    expect(autosave.notice()).toBeNull();
  });

  it('turned off, saves on no schedule but still keeps the changes on leaving, without a notice', () => {
    const { editor, autosave } = setup(), id = editor.activeTabId();
    autosave.configure(false);
    draw(editor);
    vi.advanceTimersByTime(60 * MINUTE);
    expect(stored(id)).toBeNull();
    setHidden(true); setHidden(false);
    expect(stored(id)!.layers).toHaveLength(1);
    expect(autosave.notice()).toBeNull();
  });

  it('keeps the changes when the page closes', () => {
    const { editor } = setup();
    draw(editor);
    window.dispatchEvent(new Event('pagehide'));
    const reopened = new EditorService();
    expect(reopened.document().layers).toHaveLength(1);
    expect(reopened.dirty()).toBe(true);
  });

  it('tells on return, with its own time, a save made while the page was hidden', () => {
    const { editor, autosave } = setup();
    draw(editor);
    setHidden(true);
    expect(autosave.notice()).toBeNull();
    vi.advanceTimersByTime(30 * MINUTE);
    setHidden(false);
    expect(autosave.text(autosave.notice(), 'es')).toBe('Guardado automático a las 14:00');
  });

  it('keeps the changes of a document on switching to another and on closing another', () => {
    const { editor } = setup(), first = editor.activeTabId();
    draw(editor);
    editor.newDocument();
    const second = editor.activeTabId();
    expect(stored(first)!.layers).toHaveLength(1);
    draw(editor);
    editor.switchDocument(first);
    expect(stored(second)!.layers).toHaveLength(1);
    draw(editor);
    editor.closeDocument(second);
    expect(stored(first)!.layers).toHaveLength(2);
    expect(stored(second)).toBeNull();
    expect(new EditorService().tabOrder()).toEqual([first]);
  });

  it('never announces a save that failed, says so once, and recovers', () => {
    const { editor, autosave } = setup(), id = editor.activeTabId();
    editor.rename('Plano');
    storage.full = true;
    vi.advanceTimersByTime(5 * MINUTE);
    expect(autosave.notice()?.kind).toBe('space');
    expect(autosave.text(autosave.notice(), 'es')).toContain('no queda sitio para los cambios de «Plano»');
    vi.advanceTimersByTime(PROBLEM_NOTICE_MS);
    expect(autosave.notice()).toBeNull();
    for (let n = 0; n < 3; n++) { draw(editor); vi.advanceTimersByTime(5 * MINUTE); expect(autosave.notice()).toBeNull(); }
    storage.full = false;
    draw(editor);
    vi.advanceTimersByTime(5 * MINUTE);
    expect(autosave.notice()?.kind).toBe('saved');
    expect(stored(id)!.layers).toHaveLength(4);
  });

  it('keeps the earlier copy of a document that outgrows the browser, marked as unsaved', () => {
    const { editor, autosave } = setup(), id = editor.activeTabId();
    editor.download = vi.fn();
    draw(editor);
    vi.advanceTimersByTime(5 * MINUTE + SAVED_NOTICE_MS);
    const stringify = JSON.stringify;
    vi.spyOn(JSON, 'stringify').mockImplementation(((value: unknown, ...rest: []) => (value as { layers?: unknown[] })?.layers?.length === 2 ? 'x'.repeat(MAX_KEPT_DOCUMENT) : stringify(value, ...rest)) as typeof JSON.stringify);
    draw(editor);
    // Even saved to a file, the copy left in the browser is an earlier one.
    void editor.save();
    expect(autosave.notice()?.kind).toBe('size');
    expect(stored(id)!.layers).toHaveLength(1);
    expect(index().tabs).toEqual([{ id, dirty: true, stale: true }]);
    const reopened = new EditorService();
    expect(reopened.dirty()).toBe(true);
    expect(reopened.status()).toContain('could not keep the last changes');
  });

  it('remembers the choices in this browser and ignores invalid ones', () => {
    const { preferences, autosave } = setup();
    expect([preferences.autosave(), preferences.autosaveMinutes()]).toEqual([true, 5]);
    autosave.configure(false, 15);
    expect(autosave.configure(true, 7)).toBe(false);
    const next = new PreferencesService();
    expect([next.autosave(), next.autosaveMinutes()]).toEqual([false, 15]);
    localStorage.setItem('xds-file-settings', '{"autosave":"no","minutes":0.01}');
    const invalid = new PreferencesService();
    expect([invalid.autosave(), invalid.autosaveMinutes()]).toEqual([true, 5]);
    localStorage.setItem('xds-file-settings', '{broken');
    expect(new PreferencesService().autosaveMinutes()).toBe(5);
  });
});

describe('autosave in the interface (SC-0164)', () => {
  const template = readFileSync('apps/web/src/app/app.component.html', 'utf-8');
  const styles = readFileSync('packages/design-system/styles/studio.scss', 'utf-8');
  it('has a toggle in File that states whether it is on', () => {
    const file = template.slice(template.indexOf('<summary>{{ t("File") }}</summary>')).split('</details>')[0];
    expect(file).toMatch(/role="menuitemcheckbox" \[attr\.aria-checked\]="preferences\.autosave\(\)" \(click\)="autosave\.configure\(!preferences\.autosave\(\)\)"/);
  });
  it('has its own Files category with the frequencies', () => {
    expect(readFileSync('apps/web/src/app/app.component.ts', 'utf-8')).toContain('{ id: "files", label: "Files", icon: "save" }');
    const form = template.slice(template.indexOf("@case ('files')")).split("@case ('measurement')")[0];
    expect(form).toContain('@for (minutes of autosaveMinutes;');
    expect([...AUTOSAVE_MINUTES]).toContain(5);
  });
  it('is announced once and politely, and respects reduced motion', () => {
    expect(template).toContain('<span class="visually-hidden" role="status">{{ autosave.text(autosave.notice(), locale()) }}</span>');
    expect(template).toMatch(/class="autosave-notice"[^>]*aria-hidden="true"/);
    const reduced = styles.slice(styles.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toMatch(/\.autosave-notice,[^}]*animation: none/);
  });
  it('is translated, and the guide states the default frequency and where to change it', () => {
    for (const key of ['Files', 'Autosave', 'Autosave in this browser', 'Autosave in the browser', 'Save after changes', 'Every minute', 'Every {count} minutes']) expect(translate(key, 'es')).not.toBe(key);
    const guide = (language: string) => JSON.stringify(GUIDE_TEXTS[language]);
    for (const language of ['en', 'es']) {
      expect(guide(language)).toContain(['Edit', 'Settings', 'Files'].map(key => translate(key, language)).join(' > '));
      expect(guide(language)).toMatch(/ 5 (minutes|minutos) /);
    }
  });
});
