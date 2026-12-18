// @vitest-environment happy-dom
import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppComponent } from '../src/app/app.component';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('projects on the server (SC-0146)', () => {
  let app: AppComponent, account: ReturnType<typeof signal<boolean>>, request: ReturnType<typeof vi.fn>, plain: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    account = signal(true);
    request = vi.fn(async () => json([]));
    plain = vi.fn(async () => json([]));
    vi.stubGlobal('fetch', plain);
    app = Object.assign(Object.create(AppComponent.prototype), {
      serverAccount: account, session: { request }, apiToken: signal('local-token'), projects: signal([]), confirmation: signal(null), locale: signal('en'),
      editor: { status: signal(''), markSaved: vi.fn(), document: () => ({ name: 'Poster' }) },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('saves with the session of the user and never with the token of the operator', async () => {
    await app.saveServer();
    expect(request.mock.calls[0]).toEqual(['/api/projects', { method: 'POST', body: JSON.stringify({ name: 'Poster' }) }]);
    expect(plain).not.toHaveBeenCalled();
    expect(app.editor.status()).toBe('Project saved to your account');
  });
  it('keeps the token of a local server without an account', async () => {
    account.set(false);
    await app.refreshProjects();
    expect(plain.mock.calls[0][1].headers.Authorization).toBe('Bearer local-token');
    expect(request).not.toHaveBeenCalled();
  });
  it('deletes only after the question is answered', async () => {
    app.deleteServer({ id: 'a/b', name: 'Poster' });
    expect(request).not.toHaveBeenCalled();
    request.mockImplementation(async (_path: string, init: RequestInit) => (init.method === 'DELETE' ? new Response(null, { status: 204 }) : json([])));
    app.confirm();
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(request.mock.calls[0]).toEqual(['/api/projects/a%2Fb', { method: 'DELETE' }]);
  });
  it('explains a full account, an ended session and an unreachable server', async () => {
    for (const [answer, message] of [[json({}, 507), 'no room left'], [json({}, 401), 'sign-in has ended'], [null, 'unreachable']] as const) {
      request.mockResolvedValueOnce(answer);
      await expect(app.serverRequest('projects')).rejects.toThrow(message);
    }
  });
  it('offers to sign in instead of asking a visitor for a token', () => {
    const template = readFileSync('apps/web/src/app/app.component.html', 'utf-8');
    const dialog = template.slice(template.indexOf('id="server-title"'), template.indexOf('class="spatial-overlay"'));
    const visitor = dialog.slice(dialog.indexOf('session.state() === "signed-out"'), dialog.indexOf('Local preview: enter'));
    expect(visitor).toContain('session.signIn()');
    expect(visitor).not.toContain('apiToken');
  });
});
