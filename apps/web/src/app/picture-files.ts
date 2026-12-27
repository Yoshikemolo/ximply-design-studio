/** Pictures that come from outside: files, and bitmaps held in the clipboard, such as a screenshot (SC-0194). */
const PICTURES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp", "image/avif"];
export const isPicture = (file: File): boolean => PICTURES.includes(file.type);

/** The files a paste or a drop brings. They have to be taken before the event ends. */
export function filesOf(data: DataTransfer | null | undefined): File[] {
  if (!data) return [];
  const files = Array.from(data.files ?? []);
  return files.length ? files : Array.from(data.items ?? []).filter((item) => item.kind === "file").flatMap((item) => item.getAsFile() ?? []);
}
/** Whether a drag brings files, which is all a browser tells before the drop. */
export const bringsFiles = (event: DragEvent): boolean => !!event.dataTransfer && Array.from(event.dataTransfer.types).includes("Files");

/** The picture in the clipboard, for the menus, which have no paste event. The browser may ask first. */
export async function clipboardPictures(): Promise<File[]> {
  try {
    const found: File[] = [];
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((one) => PICTURES.includes(one));
      if (type) found.push(new File([await item.getType(type)], "image.png", { type }));
    }
    return found;
  } catch { return []; }
}
/** Copying artwork takes the place of what the clipboard held, so that a paste always brings the newest. */
export function claimClipboard(): void {
  try { void navigator.clipboard?.writeText("Ximply Design Studio")?.catch(() => undefined); } catch { /* The browser does not let the page write there. */ }
}

/** A name for the layer or the piece: browsers call every bitmap of the clipboard "image.png". */
export const pictureName = (file: File): string => (/^(image\.\w+)?$/i.test(file.name) ? "Picture" : file.name.slice(0, 140));

/** The pixels of a picture file, at most 2048 on its longest side. The first frame, when it moves. */
export async function readPicture(file: File): Promise<HTMLCanvasElement> {
  if (!isPicture(file) || file.size > 20_000_000) throw new Error("Choose a PNG, JPEG, WebP, GIF, BMP or AVIF image under 20 MB.");
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error("The picture cannot be read."); }
  const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}
