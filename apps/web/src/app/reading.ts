/** The reading screen: addresses and inline links. The texts load only when a page is opened. */
export const LEGAL_PAGES = [
  { id: "privacy", path: "/legal/privacy", label: "Privacy policy" },
  { id: "cookies", path: "/legal/cookies", label: "Cookie policy" },
  { id: "terms", path: "/legal/terms", label: "Terms of use" },
  { id: "notice", path: "/legal/notice", label: "Legal notice" },
] as const;
export const GUIDE_PAGES = [
  { id: "guide", path: "/help/how-to-use", label: "How to use" },
  { id: "account", path: "/help/account", label: "Registration and licences" },
  { id: "plans", path: "/about/licences", label: "Licence types" },
] as const;
export const READING_PAGES = [...LEGAL_PAGES, ...GUIDE_PAGES];
export type LegalPage = (typeof LEGAL_PAGES)[number]["id"];
export type GuidePage = (typeof GUIDE_PAGES)[number]["id"];
export type ReadingPage = LegalPage | GuidePage;

export interface ReadingTable { head: readonly string[]; rows: readonly (readonly string[])[] }
/** A paragraph, a list or a table; links are written [label](address), outside tables. */
export type ReadingBlock = string | readonly string[] | ReadingTable;
export interface ReadingSection { title: string; blocks: readonly ReadingBlock[] }
export interface ReadingDocument { title: string; updated?: string; note?: string; intro: string; sections: readonly ReadingSection[] }

/** The page an address names, by exact membership. */
export function readingPage(path: string): ReadingPage | null {
  return READING_PAGES.find((page) => page.path === path)?.id ?? null;
}

export interface ReadingPart { text: string; href?: string; page?: ReadingPage }

/** Splits a text at its links. An address of another scheme stays as text. */
export function readingParts(text: string): ReadingPart[] {
  const parts: ReadingPart[] = [];
  let end = 0;
  for (const match of text.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
    const [whole, label, href] = match, page = readingPage(href);
    if (!page && !/^(https:\/\/|mailto:|\/assets\/)/.test(href)) continue;
    if (match.index > end) parts.push({ text: text.slice(end, match.index) });
    parts.push({ text: label, href, ...(page && { page }) });
    end = match.index + whole.length;
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}
