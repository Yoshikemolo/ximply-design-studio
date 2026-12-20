import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mixColors, paperLuminance } from '../../../packages/domain/src/paint';

const html = readFileSync('apps/web/src/app/app.component.html', 'utf8');
const about = html.slice(html.indexOf('class="about-dialog"'), html.indexOf('</section>\n  </div>', html.indexOf('class="about-dialog"')));

describe('the about screen', () => {
  it('shows the logo of the header beside the name of the product', () => {
    const brand = about.slice(about.indexOf('class="about-brand"'), about.indexOf('id="about-title"'));
    expect(brand).toContain('src="/assets/icons/ximplicity-x.svg"');
  });

  it('shows the SHA-256 of the licence the build carries, counted with LF line endings', () => {
    expect(about).toContain('licence.sha256');
    const data = JSON.parse(readFileSync('apps/web/public/assets/changelog/index.json', 'utf8'));
    const text = readFileSync('LICENSE', 'utf8').replace(/\r\n/g, '\n');
    expect(data.licence.sha256).toBe(createHash('sha256').update(text, 'utf8').digest('hex'));
    expect(data.licence.name).toBe(text.split('\n')[0].trim());
  });

  it('ends with the credits of the footer, the same template the footer uses', () => {
    expect(about).toContain('<footer class="about-credits"><ng-container *ngTemplateOutlet="footerCredits">');
    const credits = html.slice(html.indexOf('<ng-template #footerCredits>'), html.indexOf('</ng-template>', html.indexOf('<ng-template #footerCredits>')));
    for (const icon of ['linkedin.svg', 'ximplicity.svg', 'github.svg']) expect(credits).toContain(icon);
    expect(credits).toContain('Jorge Rodriguez Rengel');
  });
});

describe('an empty page', () => {
  const component = readFileSync('apps/web/src/app/app.component.ts', 'utf8');
  const limit = (name: string, sign: string) => Number(new RegExp(`${name}\\(\\) \\{ return paperLuminance\\(this\\.backgroundPaint\\(\\)\\) ${sign} ([\\d.]+); \\}`).exec(component)![1]);
  const contrast = (a: string, b: string) => {
    const [dark, light] = [paperLuminance(a), paperLuminance(b)].sort((x, y) => x - y);
    return (light + 0.05) / (dark + 0.05);
  };

  it('shows the brand above its call to action, without its disc on a light page only', () => {
    const welcome = html.slice(html.indexOf('class="canvas-welcome"'), html.indexOf('Try a sample'));
    expect(welcome).toContain('class="welcome-brand"');
    expect(welcome).toContain(`[src]="lightPage() ? '/assets/icons/ximplicity-x-outline.svg' : '/assets/icons/ximplicity-x.svg'"`);
    expect(welcome).toContain('design studio');
    expect(welcome).not.toContain('welcome-mark');
    // The geometry of the registered mark: only the disc goes and the ring turns black.
    const icon = (name: string) => readFileSync(`apps/web/public/assets/icons/${name}.svg`, 'utf8').replace(/\r\n/g, '\n');
    expect(icon('ximplicity-x-outline')).toBe(icon('ximplicity-x').replace('fill="black" stroke="white"', 'stroke="black"'));
    const manifest = JSON.parse(readFileSync('apps/web/public/assets/icons/manifest.json', 'utf8'));
    expect(manifest.assets.find((asset: { id: string }) => asset.id === 'ximplicity-x-outline').sha256).toBe(createHash('sha256').update(icon('ximplicity-x-outline')).digest('hex'));
    // The blue x stands on the page itself only where it reads.
    const light = limit('lightPage', '>=');
    for (const page of ['#ffffff', '#fff8e7', 'none']) expect(paperLuminance(page), page).toBeGreaterThanOrEqual(light);
    for (const page of ['#000000', '#1b4fa0', '#3b82f6', '#00b140']) expect(paperLuminance(page), page).toBeLessThan(light);
    for (let v = 0; v < 256; v++) {
      const page = '#' + v.toString(16).padStart(2, '0').repeat(3);
      if (paperLuminance(page) >= light) expect(contrast('#0066ff', page), page).toBeGreaterThanOrEqual(2.99);
    }
  });

  it('writes on the page in an ink for the page, not for the interface theme', () => {
    expect(html).toContain('class="canvas-welcome" [class.on-dark]="darkPage()"');
    const styles = readFileSync('packages/design-system/styles/studio.scss', 'utf8');
    const welcome = styles.slice(styles.indexOf('.canvas-welcome {'), styles.indexOf('.canvas-welcome button {'));
    expect(welcome).not.toMatch(/var\(--(text|muted)\)/);
    // Contrast of the soft ink of "design studio" and the help text, on a cream and the pages a swatch offers.
    const ink = /--page-ink: (#\w{6});/.exec(welcome)![1], light = /&\.on-dark \{ --page-ink: (#\w{6}); \}/.exec(welcome)![1];
    const soft = Number(/var\(--page-ink\) (\d+)%, transparent/.exec(welcome)![1]) / 100;
    for (const page of ['#ffffff', '#fff8e7', '#d6d9de', '#000000', '#1b4fa0', '#00b140']) {
      const chosen = paperLuminance(page) < limit('darkPage', '<') ? light : ink;
      expect(contrast(mixColors(page, chosen, soft), page), page).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps the name, the licence and the version picker above the line and the credits at the foot, scrolling only the notes', () => {
    const head = about.slice(about.indexOf('class="about-head"'), about.indexOf('class="release-notes"'));
    expect(head).toContain('id="about-title"');
    expect(head).toContain('class="licence-hash"');
    // The name of the product sits level with the version picker and the close button, with
    // the tagline below it and no heading over the licence or link above the name.
    const header = head.slice(0, head.indexOf('</header>'));
    expect(header).toContain('class="release-picker"');
    expect(header).toContain('class="about-close"');
    expect(header).toContain('t("Create with precision feels simple")');
    expect(head).not.toContain('XIMPLICITY');
    expect(head).not.toContain('t("Licence")');
    expect(head).toContain(`[attr.aria-label]="t('Version')"`);
    expect(about.indexOf('class="release-notes"')).toBeLessThan(about.indexOf('class="about-credits"'));
    const styles = readFileSync('packages/design-system/styles/studio.scss', 'utf8');
    expect(styles).toMatch(/\.about-dialog \{\s*display: flex;\s*flex-direction: column;\s*overflow: hidden;/);
    expect(styles).toMatch(/\.about-head \{[^}]*border-bottom: 1px solid var\(--border\);/);
    expect(styles).toMatch(/\.about-dialog > \.release-notes \{[^}]*overflow-y: auto;/);
    expect(styles).toMatch(/@media \(max-height: 560px\) \{\s*\.about-dialog \{ overflow-y: auto; \}/);
  });
});
