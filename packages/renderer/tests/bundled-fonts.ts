import { GlobalFonts } from "@napi-rs/canvas";

/**
 * The pixel tests draw text with the fonts the product carries, under the generic names they
 * use. The fonts of the machine are not a fixture: some hosts have none, and then no text is drawn.
 */
for (const [name, family] of [["cousine", "monospace"], ["arimo", "sans-serif"], ["tinos", "serif"]] as const)
  GlobalFonts.registerFromPath(`node_modules/@fontsource/${name}/files/${name}-latin-400-normal.woff2`, family);
