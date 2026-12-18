// @vitest-environment happy-dom
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { AgentProvidersService } from '../src/app/agent-providers.service';
import { translate } from '../src/app/i18n';
import type { SessionService } from '../src/app/session.service';
import { AGENT_ACTIONS, AGENT_OFFER } from '../../../packages/domain/src/agent-prompts';
import { DATA_POLICIES, PROVIDER_TOKENS, providerOutput, providerTitle, receiverText, type AgentProvider, type DataPolicy, type ProviderId, type ProviderList } from '../../../packages/domain/src/agent-providers';

const SECRET = 'sk-ant-api03-' + 'x'.repeat(40);
const provider = (id: ProviderId, name: string, company: string, configured: boolean, noBitmap = ''): AgentProvider =>
  ({ provider: id, name, company, noBitmap, configured, updatedAt: null });

/** The API: which tokens a user has and which provider is in use. */
class FakeSession {
  saved = new Set<ProviderId>();
  active: ProviderId | null = null;
  dataPolicy: DataPolicy = 'private';
  calls: unknown[][] = [];
  refuse = '';
  check: () => Promise<{ ok: boolean; detail: string }> = async () => ({ ok: true, detail: 'fine' });
  private list(): ProviderList {
    return { active: this.active, providers: [provider('openai', 'OpenAI', 'OpenAI', this.saved.has('openai')),
      provider('anthropic', 'Claude', 'Anthropic', this.saved.has('anthropic'), 'no pictures'), { ...provider('openrouter', 'OpenRouter', 'OpenRouter', this.saved.has('openrouter')), dataPolicy: this.dataPolicy }] };
  }
  private act(...call: unknown[]) { this.calls.push(call); if (this.refuse) throw new Error(this.refuse); }
  async providers() { this.act('providers'); return this.list(); }
  async chooseProvider(id: ProviderId) { this.act('choose', id); this.active = id; return this.list(); }
  async saveToken(token: string, id: ProviderId, dataPolicy?: DataPolicy) { this.act('save', id, token, ...(dataPolicy ? [dataPolicy] : [])); this.saved.add(id); if (dataPolicy) this.dataPolicy = dataPolicy; }
  async setDataPolicy(id: ProviderId, dataPolicy: DataPolicy) { this.act('policy', id, dataPolicy); this.dataPolicy = dataPolicy; return this.list(); }
  async removeToken(id: ProviderId) { this.act('remove', id); this.saved.delete(id); if (this.active === id) this.active = null; }
  testToken(id: ProviderId) { this.act('test', id); return this.check(); }
}
async function setup() {
  const session = new FakeSession();
  const ai = new AgentProvidersService(session as unknown as SessionService);
  await ai.load();
  session.calls = [];
  return { session, ai };
}

describe('connecting a provider (FEAT-0029, SC-0159)', () => {
  it('saves the typed token, uses the provider and keeps nothing of the token', async () => {
    const { session, ai } = await setup();
    expect([ai.ready(), ai.configured(), ai.current()]).toEqual([true, [], undefined]);
    ai.edit('anthropic');
    ai.draft.set('too short');
    expect(ai.canSave()).toBe(false);
    ai.draft.set(` ${SECRET} `);
    expect(ai.canSave()).toBe(true);
    await ai.save(true);
    expect(session.calls).toEqual([['save', 'anthropic', SECRET], ['choose', 'anthropic']]);
    expect(ai.current()?.name).toBe('Claude');
    expect(ai.message()).toEqual({ text: 'The token was saved.', provider: 'Claude', outcome: 'ok' });
    const held = JSON.stringify([ai.draft(), ai.message(), ai.providers(), { ...localStorage }, { ...sessionStorage }]);
    expect(held).not.toContain(SECRET);
  });

  it('does not change the provider in use when another token is saved from Settings', async () => {
    const { session, ai } = await setup();
    session.saved.add('openai'); session.active = 'openai';
    ai.edit('openrouter'); ai.draft.set('sk-or-v1-' + 'y'.repeat(30));
    await ai.save(false);
    expect([ai.active(), ai.configured().map((item) => item.provider)]).toEqual(['openai', ['openai', 'openrouter']]);
    await ai.use('openrouter');
    expect([ai.active(), ai.message()?.text]).toEqual(['openrouter', '{provider} receives the requests from now on.']);
  });

  it('forgets the typed token when the save is refused or another provider is chosen', async () => {
    const { session, ai } = await setup();
    ai.draft.set(SECRET);
    ai.edit('openrouter');
    expect(ai.draft()).toBe('');
    ai.draft.set(SECRET);
    session.refuse = 'An OpenRouter API token starts with sk-or-';
    await ai.save(true);
    expect([ai.draft(), ai.message()?.outcome, ai.message()?.text]).toEqual(['', 'error', 'An OpenRouter API token starts with sk-or-']);
    expect(ai.current()).toBeUndefined();
  });

  it('says what it is doing while testing, and how the test ended', async () => {
    const { session, ai } = await setup();
    session.saved.add('anthropic'); await ai.load(); ai.edit('anthropic');
    let finish!: (value: { ok: boolean; detail: string }) => void;
    session.check = () => new Promise((resolve) => { finish = resolve; });
    const running = ai.test();
    expect([ai.busy(), ai.message()]).toEqual(['testing', { text: 'Contacting {provider} with your token…', provider: 'Claude', outcome: 'pending' }]);
    ai.edit('openai');
    expect(ai.editing()).toBe('anthropic');
    finish({ ok: false, detail: 'Claude refused the token' });
    await running;
    expect([ai.busy(), ai.message()?.outcome, ai.message()?.text]).toEqual(['', 'error', 'Claude refused the token']);
  });

  it('asks again which provider to use after the one in use loses its token', async () => {
    const { session, ai } = await setup();
    session.saved = new Set(['openai', 'anthropic', 'openrouter']); session.active = 'anthropic';
    await ai.load(); ai.edit('anthropic');
    await ai.remove();
    expect([ai.active(), ai.configured()].flat()).toHaveLength(3);
    expect(ai.current()).toBeUndefined();
  });

  it('shows a failed reading and recovers, and forgets everything when the user leaves', async () => {
    const { session, ai } = await setup();
    ai.reset();
    session.refuse = 'The server is unreachable.';
    await ai.load();
    expect([ai.ready(), ai.message()?.text]).toEqual([false, 'The server is unreachable.']);
    session.refuse = '';
    session.saved.add('openai'); session.active = 'openai';
    await ai.load();
    expect([ai.ready(), ai.message()]).toEqual([true, null]);
    ai.draft.set(SECRET);
    ai.reset();
    expect([ai.ready(), ai.providers(), ai.active(), ai.draft()]).toEqual([false, [], null, '']);
  });
});

describe('the token form in Settings', () => {
  it('takes the focus to the categories when Settings opens, not while a token is typed', async () => {
    const { AppComponent } = await import('../src/app/app.component');
    const { signal } = await import('@angular/core');
    const form = Object.assign(Object.create(AppComponent.prototype), { settings: signal(true), settingsCategory: signal('tokens') });
    document.body.innerHTML = '<nav><button id="settings-tab-tokens"></button></nav><input>';
    const nav = { nativeElement: document.querySelector('nav')! }, field = document.querySelector('input')!;
    form.settingsNavHost = nav;
    expect(document.activeElement?.id).toBe('settings-tab-tokens');
    field.focus();
    form.settingsNavHost = { ...nav };
    expect(document.activeElement).toBe(field);
    form.settingsNavHost = undefined;
    form.settingsNavHost = nav;
    expect(document.activeElement?.id).toBe('settings-tab-tokens');
  });
});

describe('the data option of OpenRouter (SC-0159)', () => {
  const ROUTER = 'sk-or-v1-' + 'y'.repeat(30);
  it('shows the private option marked and saves the one the user leaves', async () => {
    const { session, ai } = await setup();
    expect(ai.policy()).toBeUndefined();
    ai.edit('openrouter');
    expect(ai.policy()).toBe('private');
    ai.draft.set(ROUTER);
    await ai.save(true);
    await ai.protect('account');
    expect(ai.policy()).toBe('account');
    expect(session.calls).toEqual([['save', 'openrouter', ROUTER, 'private'], ['choose', 'openrouter'], ['policy', 'openrouter', 'account']]);
    expect(ai.message()).toMatchObject({ text: 'The data option was saved.', outcome: 'ok' });
  });

  it('keeps the choice made before saving, sends nothing until then, and starts private for the next user', async () => {
    const { session, ai } = await setup();
    ai.edit('openrouter'); ai.draft.set(ROUTER);
    await ai.protect('account');
    expect([session.calls, ai.policy(), ai.draft()]).toEqual([[], 'account', ROUTER]);
    await ai.save(true);
    expect(session.calls[0]).toEqual(['save', 'openrouter', ROUTER, 'account']);
    ai.reset();
    expect(ai.newPolicy()).toBe('private');
  });

  it('keeps showing the stored option when a change is refused', async () => {
    const { session, ai } = await setup();
    session.saved.add('openrouter'); await ai.load(); ai.edit('openrouter');
    session.refuse = 'The server is unreachable.';
    await ai.protect('account');
    expect([ai.policy(), ai.message()?.outcome]).toEqual(['private', 'error']);
  });
});

describe('what the panel says of a provider', () => {
  it('says who receives the drawing and under which option, in both languages', () => {
    const texts = [receiverText({}), receiverText({ dataPolicy: 'private' }), receiverText({ dataPolicy: 'account' })];
    expect(new Set(texts).size).toBe(3);
    expect(texts[1]).toContain('only to companies that do not train on them');
    expect(texts[2]).toContain('may store them or train on them');
    for (const text of [...texts, ...DATA_POLICIES.flatMap((item) => [item.title, item.text])]) expect(translate(text, 'es'), text).not.toBe(text);
  });

  it('names the company behind it and the result it can give', () => {
    const claude = provider('anthropic', 'Claude', 'Anthropic', true, 'no pictures'), openai = provider('openai', 'OpenAI', 'OpenAI', true);
    expect([providerTitle(claude), providerTitle(openai)]).toEqual(['Claude (Anthropic)', 'OpenAI']);
    expect([providerOutput(claude, 'enhance', 'bitmap'), providerOutput(openai, 'enhance', 'bitmap'), providerOutput(openai, 'vectorize', 'bitmap'), providerOutput(undefined, 'free', 'vector')])
      .toEqual(['vector', 'bitmap', 'vector', 'vector']);
  });

  it('has a Spanish text for the form, its messages and the reasons of the service', () => {
    const source = readFileSync('services/api/src/providers.py', 'utf-8');
    const reasons = [...source.matchAll(/'((?:An? \w+ API token starts|Claude reads)[^']+)'/g)].map(([, text]) => text);
    expect(reasons).toHaveLength(4);
    const texts = [...reasons, ...Object.values(PROVIDER_TOKENS).map((item) => item.about), 'Contacting {provider} with your token…', '{provider} API token', 'Save and use', 'Connect an AI provider'];
    for (const text of texts) expect(translate(text, 'es'), text).not.toBe(text);
  });

  it('offers a visitor exactly the actions that exist, in both languages', () => {
    const offered = AGENT_OFFER.flatMap((item) => item.actions);
    expect([...offered].sort()).toEqual([...AGENT_ACTIONS.map((item) => item.action), 'free'].sort());
    for (const { icon, title, text } of AGENT_OFFER) {
      for (const words of [title, text]) expect(translate(words, 'es'), words).not.toBe(words);
      expect(readFileSync(`apps/web/public/assets/icons/${icon}.svg`, 'utf-8')).toContain('<svg');
    }
    const template = readFileSync('apps/web/src/app/app.component.html', 'utf-8');
    const panel = template.slice(template.indexOf('class="agent-offer"'), template.indexOf('</section>', template.indexOf('class="agent-offer"')));
    for (const [, text] of panel.matchAll(/t\("([^"]+)"\)/g)) expect(translate(text, 'es'), text).not.toBe(text);
    expect(panel).toContain('(click)="session.signIn()"');
    expect(panel).toContain('(click)="session.register()"');
    expect(panel).toContain('sign-in-icon');
  });

  it('asks for the token in a password field that browsers do not fill in', () => {
    const template = readFileSync('apps/web/src/app/app.component.html', 'utf-8');
    const fields = [...template.matchAll(/<input[^>]*ai\.draft\(\)[^>]*>/g)].map(([tag]) => tag);
    expect(fields).toHaveLength(1);
    expect(fields[0]).toContain('type="password"');
    expect(fields[0]).toContain('autocomplete="off"');
  });
});
