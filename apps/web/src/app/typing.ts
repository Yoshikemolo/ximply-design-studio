const KEYS = ["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"];
/**
 * Whether a key pressed on a control writes in it. Lists, switches and sliders keep the focus after
 * being used and do nothing with Delete, which then deletes what is chosen.
 */
export function writes(target: EventTarget | null): boolean {
  const field = (target as HTMLElement | null)?.closest?.('input,textarea,select,[contenteditable="true"]');
  return !!field && field.tagName !== "SELECT" && !(field.tagName === "INPUT" && KEYS.includes((field as HTMLInputElement).type));
}
export const erases = (event: KeyboardEvent): boolean => (event.key === "Delete" || event.key === "Backspace") && !event.ctrlKey && !event.metaKey && !event.altKey;
