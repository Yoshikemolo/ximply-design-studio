import {
  containBox, cropPicture, emptyPixels, fitsSurface, isBlank, joinTile, matchTone, layOver, placePicture, seeThrough, surfaceFor, tileGrid,
  type Pixels,
} from "../../../../packages/domain/src/agent-surfaces";
import type { AgentRequest, AgentResult } from "../../../../packages/domain/src/agent-prompts";
import type { AgentPixelsService } from "./agent-pixels";

/** Requests of one person on their way at a time; the service serves everyone with a few. */
export const AGENT_PARALLEL = 2;

/**
 * Runs work over a list with a few at a time. After a failure nothing new starts, but what is on
 * its way ends, since it is already paid for and its answer is kept for Continue.
 */
export async function inParallel<T>(items: readonly T[], work: (item: T, index: number) => Promise<void>, lanes = AGENT_PARALLEL): Promise<void> {
  let next = 0, failed = false, reason: unknown;
  const lane = async () => {
    while (!failed && next < items.length) {
      const index = next++;
      try { await work(items[index], index); } catch (error) { if (!failed) { failed = true; reason = error; } }
    }
  };
  await Promise.all(Array.from({ length: Math.min(lanes, items.length) }, lane));
  if (failed) throw reason;
}

/** How the painter asks the model: answers are kept under their key, and a useless one is forgotten. */
export interface Asker {
  ask(key: string, request: AgentRequest): Promise<AgentResult>;
  forget(key: string): void;
  /** Announces requests that will follow, or with a negative number, that are not needed. */
  expect(requests: number): void;
}

/**
 * Paints pictures of any size with a model that only paints small ones (FEAT-0029, SC-0162).
 * First the whole picture on one surface, which fixes the composition and the style; then each
 * piece again with its full detail, from its enlarged region; and the pieces are joined.
 */
export class AgentPainter {
  constructor(private readonly pixels: AgentPixelsService, private readonly asker: Asker) {}

  /** The picture after the change, at its own size. Rescaling keeps what is there, so its pieces need no guide. */
  async paint(key: string, base: AgentRequest, source: Pixels): Promise<Pixels> {
    const fits = fitsSurface(source.width, source.height);
    if (base.action === "upscale" && !fits) return this.detail(key, base, source.width, source.height, { source });
    this.asker.expect(1);
    const surface = surfaceFor(source.width, source.height), box = containBox(source.width, source.height, surface);
    const sheet = this.pixels.write(placePicture(this.pixels.resize(source, box.width, box.height), surface.width, surface.height, box.x, box.y));
    const picture = await this.answer(key + " whole", { ...base, size: surface.size, part: { kind: "whole" }, ...(base.scope === "document" ? { documentPng: sheet } : { selectionPng: sheet }) }, surface);
    const guide = cropPicture(picture, box);
    return fits ? this.pixels.resize(guide, source.width, source.height) : this.detail(key, base, source.width, source.height, { guide, source });
  }

  /** A picture of the given size made of pieces, from a finished small one or from the source itself. */
  async detail(key: string, base: AgentRequest, width: number, height: number, from: { guide?: Pixels; source?: Pixels }): Promise<Pixels> {
    const { guide, source } = from, whole = (guide ?? source)!;
    const grid = tileGrid(width, height), { surface } = grid, target = emptyPixels(width, height);
    const small = containBox(width, height, { width: 1024, height: 1024 });
    const overview = this.pixels.write(this.pixels.resize(whole, small.width, small.height));
    this.asker.expect(grid.tiles.length);
    // Pieces arrive in any order and are joined in the order of the grid, keeping few in memory.
    const waiting = new Map<number, Pixels | null>();
    let joined = 0;
    await inParallel(grid.tiles, async (tile, index) => {
      const box = { x: tile.x, y: tile.y, width: surface.width, height: surface.height };
      const across = whole.width / width, down = whole.height / height;
      const draft = this.pixels.resize(whole, surface.width, surface.height, { x: box.x * across, y: box.y * down, width: box.width * across, height: box.height * down });
      if (isBlank(draft)) {
        this.asker.expect(-1);
        waiting.set(index, null);
      } else {
        // Only what is inside the picture counts: a piece may be larger than what is left of it.
        const inside = { x: Math.max(0, -box.x), y: Math.max(0, -box.y), width: Math.min(surface.width, width), height: Math.min(surface.height, height) };
        const transparent = seeThrough(cropPicture(draft, inside));
        const { selectionData: _data, ...rest } = base;
        const painted = await this.answer(`${key} ${tile.column} ${tile.row}`, {
          ...rest, scope: "selection", size: surface.size, selectionPng: this.pixels.write(draft), documentPng: overview,
          ...(guide && source ? { originalPng: this.pixels.write(this.pixels.resize(source, surface.width, surface.height, { ...box, x: box.x * source.width / width, y: box.y * source.height / height, width: box.width * source.width / width, height: box.height * source.height / height })) } : {}),
          part: { kind: "tile", column: tile.column + 1, row: tile.row + 1, columns: grid.columns, rows: grid.rows, guided: !!guide, transparent },
        }, surface);
        const piece = transparent ? painted : layOver(painted, draft);
        matchTone(piece, draft);
        waiting.set(index, piece);
      }
      while (waiting.has(joined)) {
        const piece = waiting.get(joined);
        if (piece) joinTile(target, piece, grid.tiles[joined]);
        waiting.delete(joined++);
      }
    });
    return target;
  }

  /** The picture of an answer, exactly at the size of its surface. A picture of another shape would not match its place. */
  async answer(key: string, request: AgentRequest, surface: { width: number; height: number }): Promise<Pixels> {
    for (let attempt = 1; ; attempt++) {
      const result = await this.asker.ask(key, request);
      const picture = result.kind === "image" ? await this.pixels.read(result.png) : null;
      if (picture && Math.abs(picture.width / picture.height / (surface.width / surface.height) - 1) < 0.04) {
        return picture.width === surface.width && picture.height === surface.height ? picture : this.pixels.resize(picture, surface.width, surface.height);
      }
      this.asker.forget(key);
      if (attempt === 2) throw new Error("The model returned a picture of another shape, so it cannot be joined.");
      this.asker.expect(1);
    }
  }
}
