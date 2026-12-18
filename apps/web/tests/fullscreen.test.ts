// @vitest-environment happy-dom
import '@angular/compiler';
import { existsSync, readFileSync } from 'node:fs';
import { signal } from '@angular/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppComponent } from '../src/app/app.component';

describe('full screen button (FEAT-0004)', () => {
  let shown: Element | null, host: { fullscreen: ReturnType<typeof signal<boolean>>; editor: { status: ReturnType<typeof signal<string>> }; t: (text: string) => string };
  const toggle = () => AppComponent.prototype.toggleFullscreen.call(host as unknown as AppComponent);
  const changed = () => AppComponent.prototype.fullscreenChanged.call(host as unknown as AppComponent);
  beforeEach(() => {
    shown = null;
    host = { fullscreen: signal(false), editor: { status: signal('') }, t: (text) => text };
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => shown });
    document.documentElement.requestFullscreen = vi.fn(async () => { shown = document.documentElement; });
    document.exitFullscreen = vi.fn(async () => { shown = null; });
  });
  it('enters, and leaves when it is pressed again', async () => {
    await toggle(); changed();
    expect(host.fullscreen()).toBe(true);
    await toggle(); changed();
    expect(host.fullscreen()).toBe(false);
    expect(document.exitFullscreen).toHaveBeenCalledOnce();
  });
  it('follows the browser when Escape leaves the full screen', async () => {
    await toggle(); changed();
    shown = null; changed();
    expect(host.fullscreen()).toBe(false);
  });
  it('says so when the browser refuses', async () => {
    document.documentElement.requestFullscreen = vi.fn(async () => { throw new TypeError('denied'); });
    await toggle();
    expect(host.editor.status()).toBe('The browser did not allow the full screen.');
  });
  it('is hidden where the browser has no full screen, and has both icons', () => {
    const template = readFileSync('apps/web/src/app/app.component.html', 'utf-8');
    expect(template).toMatch(/@if \(fullscreenAvailable\) \{\s*<button class="theme-toggle" \(click\)="toggleFullscreen\(\)"/);
    for (const icon of ['fullscreen', 'fullscreen-exit']) expect(existsSync(`apps/web/public/assets/icons/${icon}.svg`)).toBe(true);
  });
});
