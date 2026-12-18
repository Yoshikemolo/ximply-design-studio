/** Addresses and inline links of the legal documents; the texts load only when one is opened. */
export const LEGAL_PAGES = [
  { id: "privacy", label: "Privacy policy" },
  { id: "cookies", label: "Cookie policy" },
  { id: "terms", label: "Terms of use" },
  { id: "notice", label: "Legal notice" },
] as const;
export type LegalPage = (typeof LEGAL_PAGES)[number]["id"];

/** The document an address names, by exact membership. */
export function legalPage(path: string): LegalPage | null {
  return LEGAL_PAGES.find(({ id }) => path === `/legal/${id}`)?.id ?? null;
}

export interface LegalPart { text: string; href?: string; page?: LegalPage }

/** Splits a text at its [label](address) links. An address of another scheme stays as text. */
export function legalParts(text: string): LegalPart[] {
  const parts: LegalPart[] = [];
  let end = 0;
  for (const match of text.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
    const [whole, label, href] = match, page = legalPage(href);
    if (!page && !/^(https:\/\/|mailto:|\/assets\/)/.test(href)) continue;
    if (match.index > end) parts.push({ text: text.slice(end, match.index) });
    parts.push({ text: label, href, ...(page && { page }) });
    end = match.index + whole.length;
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}
