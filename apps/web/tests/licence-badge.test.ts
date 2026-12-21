// @vitest-environment happy-dom
import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { AppComponent } from '../src/app/app.component';
import { GUIDE_TEXTS } from '../src/app/guide-texts';
import { SessionService, type Licence, type SessionState } from '../src/app/session.service';

const template = readFileSync('apps/web/src/app/app.component.html', 'utf-8');
const popover = template.slice(template.indexOf('<details #licenceMenu'), template.indexOf('</details>', template.indexOf('<details #licenceMenu')));
// What the badge lists is one template, shown by the popover and by the menu of a phone.
const shared = template.slice(template.indexOf('<ng-template #licenceContent'), template.indexOf('</ng-template>', template.indexOf('<ng-template #licenceContent')));

function view(state: SessionState, licence?: Licence, locale = 'en') {
  const session = new SessionService();
  session.state.set(state);
  if (licence) session.session.set({ subject: 'u', username: 'ana', name: 'Ana', email: 'ana@example.test', admin: licence.state === 'unrestricted', licence });
  const app = Object.assign(Object.create(AppComponent.prototype) as AppComponent, {
    session, locale: signal(locale), licencePermissions: [{ id: 'ai-tools', label: 'AI Tools' }, { id: 'change-control', label: 'Change control' }],
  });
  const found = app.licenceView();
  return { ...found, app, marks: Object.fromEntries(found.groups.flatMap(({ features }) => features.map(({ label, mark, included }) => [label, (included ? '+' : '-') + mark]))) };
}
const date = '2027-03-01T10:00:00Z';

describe('what the licence badge shows (SC-0170)', () => {
  it('gives the visitor the whole drawing studio and says what signing in adds', () => {
    const { type, state, marks, note } = view('signed-out');
    expect([type, state]).toEqual(['Demo', 'Without signing in']);
    expect(marks).toEqual({ 'Full drawing studio': '+Included', 'Save online': '-Needs an account', 'AI Tools': '-Not included', 'Change control': '-Not included' });
    expect(note).toBe('Sign in to save online and to use the features of your licence.');
  });

  it('does not ask to sign in where that is not possible', () => {
    const local = view('not-configured');
    expect(local.marks).not.toHaveProperty('Save online');
    expect(local.note).toBe('Advanced mode is not configured on this server.');
    expect(view('unavailable').note).toContain('unreachable');
    expect(view('loading').note).toBe('Loading…');
  });

  it('gives an account without a licence the online documents and the way to get one', () => {
    const { type, state, marks, note } = view('signed-in', { state: 'none', expires: null, permissions: [] });
    expect([type, state]).toEqual(['Demo', 'Account without a licence']);
    expect(marks).toEqual({ 'Full drawing studio': '+Included', 'Save online': '+Included', 'AI Tools': '-Not included', 'Change control': '-Not included' });
    expect(note).toContain('how to get a licence');
  });

  it('lists the permissions of a valid licence, whatever its type', () => {
    for (const tier of ['free', 'enterprise'] as const) {
      const found = view('signed-in', { state: 'valid', expires: date, tier, permissions: ['change-control'] });
      expect(found.type).toBe(tier === 'free' ? 'Free' : 'Enterprise');
      expect(found.state).toMatch(/^Valid until 1 Mar 2027/);
      expect(found.marks).toMatchObject({ 'Save online': '+Included', 'AI Tools': '-Not included', 'Change control': '+Included' });
      expect(found.note).toBe('');
    }
  });

  it('names an expired or suspended licence and calls its features inactive, since the service no longer lists them', () => {
    const expired = view('signed-in', { state: 'expired', expires: '2026-11-01T10:00:00Z', tier: 'pro', permissions: [] });
    expect(expired.type).toBe('Pro');
    expect(expired.state).toMatch(/^Expired on 1 Nov 2026/);
    expect(expired.note).toContain('To renew it');
    const suspended = view('signed-in', { state: 'suspended', expires: date, tier: 'teams', permissions: [] });
    expect(suspended.type).toBe('Teams');
    expect(suspended.state).toMatch(/^Suspended, expires 1 Mar 2027/);
    expect(suspended.note).toContain('To resume it');
    for (const { marks } of [expired, suspended])
      expect(marks).toEqual({ 'Full drawing studio': '+Included', 'Save online': '+Included', 'AI Tools': '-Inactive', 'Change control': '-Inactive' });
  });

  it('tells the administrator that nothing is restricted, without claiming a licence', () => {
    const { app, type, state, marks, note } = view('signed-in', { state: 'unrestricted', expires: null, permissions: ['ai-tools', 'change-control'] });
    expect([app.modeBadge(), app.modeTone(), type, state]).toEqual(['Admin', 'admin', 'Administrator', 'Unrestricted']);
    expect(Object.values(marks)).toEqual(Array(4).fill('+Included'));
    expect(note).toContain('without a licence');
  });

  it('speaks Spanish in every state', () => {
    const licences: Licence[] = (['none', 'valid', 'expired', 'suspended', 'unrestricted'] as const).map((state) => ({ state, expires: date, tier: 'pro', permissions: [] }));
    const pairs = [...(['signed-out', 'not-configured', 'unavailable', 'loading'] as const).map((state) => [view(state), view(state, undefined, 'es')]),
      ...licences.map((licence) => [view('signed-in', licence), view('signed-in', licence, 'es')])];
    for (const [en, es] of pairs) {
      expect(es.state).not.toBe(en.state);
      if (en.note) expect(es.note).not.toBe(en.note);
      en.groups.forEach((group, i) => {
        expect(es.groups[i].title).not.toBe(group.title);
        group.features.forEach((feature, j) => {
          expect(es.groups[i].features[j].label).not.toBe(feature.label);
          expect(es.groups[i].features[j].mark).not.toBe(feature.mark);
        });
      });
    }
    expect(pairs[0][1].app.t('See other licences')).toBe('Ver otras licencias');
  });

  it('agrees with the table of the licence types page', () => {
    const table = GUIDE_TEXTS['en'].plans.sections[0].blocks[0] as { rows: readonly (readonly string[])[] };
    const yes = ({ groups }: ReturnType<typeof view>) => groups.flatMap(({ features }) => features.map(({ included }) => included ? 'Yes' : 'No'));
    expect(yes(view('signed-out'))).toEqual(table.rows[0].slice(1));
    expect(yes(view('signed-in', { state: 'none', expires: null, permissions: [] }))).toEqual(table.rows[1].slice(1));
  });

  it('is a labelled popover whose last control opens the licence types', () => {
    expect(popover).toContain('role="dialog" aria-labelledby="licence-type"');
    // The popover shows the shared content with the prefix that gives its title the id it is labelled by.
    expect(popover).toMatch(/<ng-container \*ngTemplateOutlet="licenceContent; context: \{ prefix: 'licence' \}" \/>\s*<\/div>\s*$/);
    expect(shared).toContain(`[id]="prefix + '-type'"`);
    // The state of each feature is written, not only drawn.
    expect(shared).toContain('{{ feature.mark }}');
    expect(shared).toMatch(/<button class="licence-types" \(click\)="openReading\('plans'\)">\{\{ t\("See other licences"\) \}\}<\/button>\s*$/);
    const app = Object.assign(Object.create(AppComponent.prototype) as AppComponent, { licenceMenuOpen: signal(false) });
    const focus = vi.fn();
    app.licenceMenuToggled(true, { focus } as unknown as HTMLElement);
    expect(app.licenceMenuOpen()).toBe(true);
    app.licenceMenuToggled(false, { focus } as unknown as HTMLElement);
    expect([app.licenceMenuOpen(), focus.mock.calls.length]).toEqual([false, 1]);
  });
});
