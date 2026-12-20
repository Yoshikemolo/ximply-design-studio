// @vitest-environment happy-dom
import '@angular/compiler';
import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { AgentToolsService, describe as parts } from '../src/app/agent-tools.service';
import { AgentProvidersService } from '../src/app/agent-providers.service';
import { EditorService } from '../src/app/editor.service';
import { SessionService } from '../src/app/session.service';
import { translate } from '../src/app/i18n';
import { AGENT_QUALITIES, type AgentRequest } from '../../../packages/domain/src/agent-prompts';

const create = () => new AgentToolsService(new EditorService(), {} as SessionService, {} as AgentProvidersService);
beforeEach(() => localStorage.clear());

describe('the quality of a picture (SC-0168)', () => {
  it('starts balanced, is kept in the browser, and ignores anything else stored', () => {
    const first = create();
    expect(first.quality()).toBe('balanced');
    first.setQuality('best');
    expect(create().quality()).toBe('best');
    localStorage.setItem('xds-agent-quality', 'max');
    expect(create().quality()).toBe('balanced');
  });
  it('says what each choice means, in both languages', () => {
    const tools = create();
    for (const { quality, title, note } of AGENT_QUALITIES) {
      tools.setQuality(quality);
      expect(tools.qualityNote()).toBe(note);
      for (const text of [title, note]) expect(translate(text, 'es')).not.toBe(text);
    }
  });
  it('is told among the parts of a picture request, and not of a list of objects', () => {
    const request: AgentRequest = { prompt: '', action: 'enhance', scope: 'selection', creativity: 0.1, output: 'bitmap', quality: 'fast' };
    expect(parts(request).at(-1)!.detail).toBe('enhance, bitmap, fast, 10%');
    expect(parts({ ...request, output: 'plan' }).at(-1)!.detail).toBe('enhance, plan, 10%');
  });
  it('is offered only for pictures, from a provider that makes them', () => {
    const template = readFileSync('apps/web/src/app/app.component.html', 'utf8');
    const at = template.indexOf('id="agent-quality"');
    expect(template.slice(template.lastIndexOf('@if', at), at)).toContain("agent.result() === 'bitmap' && agent.action() !== 'split' && !ai.current()?.noBitmap");
  });
});
