import { Injectable } from "@angular/core";
import type { Box } from "../../../../packages/domain/src/rasterize";
import { cropPicture, type Pixels } from "../../../../packages/domain/src/agent-surfaces";

/** A result over this many characters is kept as WebP, so that the project can still be saved. */
const COMPACT_OVER = 12_000_000;

/** Reads, writes and resizes pictures with the canvas of the browser, for the agent tools. */
@Injectable({ providedIn: "root" })
export class AgentPixelsService {
  async read(source: string): Promise<Pixels> {
    const image = new Image();
    image.src = source;
    try { await image.decode(); } catch { throw new Error("The picture the model returned cannot be read."); }
    const context = this.canvas(image.naturalWidth, image.naturalHeight);
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.naturalWidth, image.naturalHeight);
  }
  /** A PNG; a result that stays in the document may be a WebP with transparency when it is very large. */
  write(picture: Pixels, stays = false): string {
    const { canvas } = this.draw(picture);
    const png = canvas.toDataURL("image/png");
    if (!stays || png.length <= COMPACT_OVER) return png;
    const compact = canvas.toDataURL("image/webp", 0.95);
    return compact.startsWith("data:image/webp") ? compact : png;
  }
  /** A picture without transparency that stays in the document, as light as a photograph. */
  photo(picture: Pixels): string {
    const { canvas } = this.draw(picture), light = canvas.toDataURL("image/webp", 0.9);
    return light.startsWith("data:image/webp") ? light : canvas.toDataURL("image/png");
  }
  /** A region of a picture at another size; what lies past its edges is see-through. */
  resize(picture: Pixels, width: number, height: number, from: Box = { x: 0, y: 0, width: picture.width, height: picture.height }): Pixels {
    const context = this.canvas(width, height);
    const left = Math.max(0, from.x), top = Math.max(0, from.y);
    const right = Math.min(picture.width, from.x + from.width), bottom = Math.min(picture.height, from.y + from.height);
    if (right > left && bottom > top) {
      const across = width / from.width, down = height / from.height;
      context.imageSmoothingQuality = "high";
      // Only the region goes to a canvas, since the picture may be much larger than a piece.
      const x = Math.floor(left), y = Math.floor(top);
      const region = this.draw(cropPicture(picture, { x, y, width: Math.ceil(right) - x, height: Math.ceil(bottom) - y })).canvas;
      context.drawImage(region, left - x, top - y, right - left, bottom - top, (left - from.x) * across, (top - from.y) * down, (right - left) * across, (bottom - top) * down);
    }
    return context.getImageData(0, 0, width, height);
  }
  private canvas(width: number, height: number): CanvasRenderingContext2D {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext("2d", { willReadFrequently: true })!;
  }
  private draw(picture: Pixels): CanvasRenderingContext2D {
    const context = this.canvas(picture.width, picture.height), image = context.createImageData(picture.width, picture.height);
    image.data.set(picture.data);
    context.putImageData(image, 0, 0);
    return context;
  }
}
