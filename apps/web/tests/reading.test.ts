// @vitest-environment happy-dom
import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GUIDE_PAGES, LEGAL_PAGES, READING_PAGES, ReadingDocument, readingPage, readingParts } from '../src/app/reading';
import { GUIDE_TEXTS } from '../src/app/guide-texts';
import { TIERS } from '../src/app/session.service';
import { defaultShortcuts } from '../../../packages/domain/src/shortcuts';
import { LEGAL_TEXTS } from '../src/app/legal-texts';
import { translate } from '../src/app/i18n';

const template = readFileSync('apps/web/src/app/app.component.html', 'utf-8');
const styles = readFileSync('packages/design-system/styles/studio.scss', 'utf-8');
const pages = READING_PAGES.map(page => page.id);
const all: Record<string, Record<string, ReadingDocument>> = Object.fromEntries(Object.keys(LEGAL_TEXTS).map(language => [language, { ...LEGAL_TEXTS[language], ...GUIDE_TEXTS[language] }]));
const blocks = (language: string, id: string) => all[language][id].sections.flatMap(section => section.blocks);
const flat = (language: string, id: string): string[] => blocks(language, id).flatMap(block =>
  typeof block === 'string' ? [block] : 'head' in block ? [...block.head, ...block.rows.flat()] : [...block]);

describe('legal information and guide (SC-0160, SC-0161)', () => {
  it('has every document in every language of the interface, with the same structure', () => {
    const languages = [...template.slice(template.indexOf('class="language"')).split('</select>')[0].matchAll(/value="(\w+)"/g)].map(match => match[1]);
    for (const texts of [LEGAL_TEXTS, GUIDE_TEXTS]) expect(Object.keys(texts).sort()).toEqual([...languages].sort());
    for (const id of pages) {
      const shape = (language: string) => all[language][id].sections.map(section => section.blocks.map(block => (typeof block === 'string' ? 0 : 'head' in block ? [block.head.length, ...block.rows.map(row => row.length)] : block.length)));
      for (const language of languages) expect(shape(language)).toEqual(shape('es'));
    }
  });
  it('identifies the company in the notice and in the privacy policy', () => {
    for (const language of Object.keys(LEGAL_TEXTS)) for (const id of ['notice', 'privacy'] as const)
      for (const fact of ['Ximplicity Software Solutions, S.L.', 'B21907332', 'C/ Rafael Alberti, 28942 Fuenlabrada (Madrid)', 'M-852835', 'info@ximplicity.es'])
        expect(flat(language, id).join('\n')).toContain(fact);
  });
  it('turns every link written in a text into a safe one', () => {
    for (const language of Object.keys(LEGAL_TEXTS)) for (const id of pages) for (const text of flat(language, id))
      expect(readingParts(text).filter(part => part.href)).toHaveLength((text.match(/\]\(/g) ?? []).length);
    expect(readingParts('a [b](/legal/terms) c')).toEqual([{ text: 'a ' }, { text: 'b', href: '/legal/terms', page: 'terms' }, { text: ' c' }]);
    expect(readingParts('[x](javascript:alert)')).toEqual([{ text: '[x](javascript:alert)' }]);
  });
  it('resolves an address only by exact membership', () => {
    expect(READING_PAGES.map(page => readingPage(page.path))).toEqual(pages);
    for (const path of ['/', '/legal', '/legal/', '/legal/other', '/legal/terms/x', '/about', '/help', '/about/other']) expect(readingPage(path)).toBeNull();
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
    expect(menu).toContain('openReading(page.id)');
    expect(template.slice(template.indexOf('<footer>'), template.indexOf('</footer>'))).toContain('class="legal-links"');
    expect(styles).toMatch(/@media \(max-width: 1240px\) \{ \.studio-shell > footer \.legal-links \{ display: none; \} \}/);
    const phoneFooter = template.slice(template.indexOf('class="menu-footer"')).split('</div>')[0];
    expect(phoneFooter).not.toContain('legal');
    for (const { label } of READING_PAGES) expect(translate(label, 'es')).not.toBe(label);
  });
  it('offers the guide in Help and the licence types in About', () => {
    const menu = (name: string) => template.slice(template.indexOf(`<summary>{{ t("${name}") }}</summary>`)).split('</details>')[0];
    expect(menu('Help')).toContain("openReading('guide')");
    expect(menu('Help')).toContain("openReading('account')");
    expect(menu('About')).toContain("openReading('plans')");
  });
  it('describes every licence type, all alike while the service grants them the same', () => {
    for (const language of Object.keys(GUIDE_TEXTS)) {
      const table = blocks(language, 'plans').find(block => typeof block === 'object' && 'head' in block) as { rows: string[][] };
      const types = table.rows.slice(2);
      expect(types.map(([name]) => name)).toEqual(TIERS.map(tier => tier.label));
      expect(new Set(types.map(([, ...cells]) => cells.join())).size).toBe(1);
    }
    expect(readFileSync('services/api/src/identity.py', 'utf-8')).toContain('every tier grants the same for now');
  });
  it('states the limits and the shortcuts the product has', () => {
    const service = readFileSync('services/api/src/main.py', 'utf-8');
    expect(service).toMatch(/MAX_OWNER_DOCUMENTS\D+50\b/);
    expect(service).toMatch(/MAX_OWNER_STORAGE\D+250_000_000\b/);
    const keys = defaultShortcuts() as Record<string, string[]>;
    const tools = { select: 'V', direct: 'A', pen: 'P', path: 'N', paintbrush: 'B', rectangle: 'M', ellipse: 'L', text: 'T', eyedropper: 'I' };
    for (const [tool, key] of Object.entries(tools)) expect(keys['tool.' + tool]).toEqual([key]);
    expect(['fit', 'undo', 'redo', 'duplicate', 'group', 'save'].map(id => keys[id][0])).toEqual(['Mod+0', 'Mod+Z', 'Mod+Shift+Z', 'Mod+Alt+D', 'Mod+G', 'Mod+S']);
  });
  it('tells the user nothing about how the service works inside', () => {
    for (const language of Object.keys(GUIDE_TEXTS)) for (const { id } of GUIDE_PAGES)
      expect(flat(language, id).join(' ')).not.toMatch(/keycloak|x-iam|xds-|realm|jwt|pkce|docker|nginx|administrador|administrator/i);
  });
});
