// @vitest-environment happy-dom
import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LEGAL_PAGES, legalPage, legalParts } from '../src/app/legal';
import { LEGAL_TEXTS } from '../src/app/legal-texts';
import { translate } from '../src/app/i18n';

const template = readFileSync('apps/web/src/app/app.component.html', 'utf-8');
const styles = readFileSync('packages/design-system/styles/studio.scss', 'utf-8');
const ids = LEGAL_PAGES.map(page => page.id);
const flat = (language: string, id: (typeof ids)[number]) => LEGAL_TEXTS[language][id].sections.flatMap(section => section.blocks.flat());

describe('legal information (SC-0160)', () => {
  it('has every document in every language of the interface, with the same structure', () => {
    const languages = [...template.slice(template.indexOf('class="language"')).split('</select>')[0].matchAll(/value="(\w+)"/g)].map(match => match[1]);
    expect(Object.keys(LEGAL_TEXTS).sort()).toEqual(languages.sort());
    for (const id of ids) {
      const shape = (language: string) => LEGAL_TEXTS[language][id].sections.map(({ blocks }) => blocks.map(block => (typeof block === 'string' ? 0 : block.length)));
      for (const language of languages) expect(shape(language)).toEqual(shape('es'));
    }
  });
  it('identifies the company in the notice and in the privacy policy', () => {
    for (const language of Object.keys(LEGAL_TEXTS)) for (const id of ['notice', 'privacy'] as const)
      for (const fact of ['Ximplicity Software Solutions, S.L.', 'B21907332', 'C/ Rafael Alberti, 28942 Fuenlabrada (Madrid)', 'M-852835', 'info@ximplicity.es'])
        expect(flat(language, id).join('\n')).toContain(fact);
  });
  it('turns every link written in a text into a safe one', () => {
    for (const language of Object.keys(LEGAL_TEXTS)) for (const id of ids) for (const text of flat(language, id))
      expect(legalParts(text).filter(part => part.href)).toHaveLength((text.match(/\]\(/g) ?? []).length);
    expect(legalParts('a [b](/legal/terms) c')).toEqual([{ text: 'a ' }, { text: 'b', href: '/legal/terms', page: 'terms' }, { text: ' c' }]);
    expect(legalParts('[x](javascript:alert)')).toEqual([{ text: '[x](javascript:alert)' }]);
  });
  it('resolves an address only by exact membership', () => {
    expect(ids.map(id => legalPage(`/legal/${id}`))).toEqual(ids);
    for (const path of ['/', '/legal', '/legal/', '/legal/other', '/legal/terms/x', '/about']) expect(legalPage(path)).toBeNull();
  });
  it('names the browser storage the studio uses', () => {
    const cookies = flat('en', 'cookies').join('\n');
    const keys = ['app.component.ts', 'editor.service.ts', 'preferences.service.ts', 'session.service.ts']
      .flatMap(file => [...readFileSync(`apps/web/src/app/${file}`, 'utf-8').matchAll(/"(xds-(?:workspace|theme|locale|session-\w+|[\w-]+-settings))"/g)].map(match => match[1]));
    for (const key of new Set(keys)) expect(cookies.includes(key) || key.endsWith('-settings'), key).toBe(true);
  });
  it('is in the About menu always and in the footer only where it fits', () => {
    const menu = template.slice(template.indexOf('<summary>{{ t("About") }}</summary>')).split('</details>')[0];
    expect(menu).toContain('openAbout()');
    expect(menu).toContain('openLegal(page.id)');
    expect(template).not.toContain('t("Help")');
    expect(template.slice(template.indexOf('<footer>'), template.indexOf('</footer>'))).toContain('class="legal-links"');
    expect(styles).toMatch(/@media \(max-width: 1240px\) \{ \.studio-shell > footer \.legal-links \{ display: none; \} \}/);
    const phoneFooter = template.slice(template.indexOf('class="menu-footer"')).split('</div>')[0];
    expect(phoneFooter).not.toContain('legal');
    for (const { label } of LEGAL_PAGES) expect(translate(label, 'es')).not.toBe(label);
  });
});
