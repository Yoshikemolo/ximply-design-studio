import { Injectable, OnDestroy, signal } from "@angular/core";
import { EditorService } from "./editor.service";
import { PreferencesService } from "./preferences.service";
import { translate } from "./i18n";

export interface AutosaveNotice { kind: "saved" | "size" | "space"; at: Date; name: string }
const NOTICE_TEXTS: Record<AutosaveNotice["kind"], string> = {
  saved: "Autosaved at {time}",
  size: "“{name}” is too large to keep in this browser. Save it to a file: File > Save project.",
  space: "This browser has no room left for the changes of “{name}”. Save it to a file: File > Save project.",
};
/** How long a notice stays before the tip comes back; a problem takes longer to read. */
export const SAVED_NOTICE_MS = 6000;
export const PROBLEM_NOTICE_MS = 15000;

/**
 * Autosave (SC-0164): keeps the open documents in this browser once their changes have waited
 * the chosen time. It never writes to the server, where every save is a new copy, nor
 * downloads files. On or off, the changes are also kept when the page is hidden or closed, and
 * the editor keeps them when the user changes document.
 */
@Injectable({ providedIn: "root" })
export class AutosaveService implements OnDestroy {
  /** What the footer says instead of the tip, for a few seconds. */
  readonly notice = signal<AutosaveNotice | null>(null);
  /** The last result, which Settings > Files shows until the next one. */
  readonly last = signal<AutosaveNotice | null>(null);
  private timer?: ReturnType<typeof setTimeout>;
  private noticeTimer?: ReturnType<typeof setTimeout>;
  /** A notice raised while nobody could see the page. */
  private owed: AutosaveNotice | null = null;
  /** Documents whose problem has been told; one that is stored again leaves the list. */
  private told = new Set<string>();
  private readonly leave = () => this.keep();
  private readonly visibility = () => {
    if (window.document.hidden) { this.keep(); return; }
    const owed = this.owed;
    this.owed = null;
    if (owed) this.show(owed);
  };
  constructor(private readonly editor: EditorService, private readonly preferences: PreferencesService) {
    editor.onKeeping = () => { this.reportProblems(); this.schedule(); };
    window.addEventListener("pagehide", this.leave);
    window.document.addEventListener("visibilitychange", this.visibility);
    this.reportProblems();
    this.schedule();
  }
  ngOnDestroy() {
    this.editor.onKeeping = undefined;
    window.removeEventListener("pagehide", this.leave);
    window.document.removeEventListener("visibilitychange", this.visibility);
    clearTimeout(this.timer);
    clearTimeout(this.noticeTimer);
  }
  /** Changes the choices, which apply at once to the changes already waiting. */
  configure(enabled: boolean, minutes = this.preferences.autosaveMinutes()): boolean {
    const kept = this.preferences.setAutosave(enabled, minutes);
    if (!kept) this.editor.status.set("Settings could not be saved.");
    this.schedule();
    return kept;
  }
  text(notice: AutosaveNotice | null, locale: string): string {
    if (!notice) return "";
    const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(notice.at);
    return translate(NOTICE_TEXTS[notice.kind], locale).replace("{time}", time).replace("{name}", () => notice.name);
  }
  /** The wait starts with the first change, so no change waits longer than the chosen time. */
  private schedule() {
    clearTimeout(this.timer);
    const since = this.editor.waitingSince;
    if (!since || !this.preferences.autosave()) return;
    const wait = this.preferences.autosaveMinutes() * 60_000;
    // A clock that is set back must not lengthen the wait.
    this.timer = setTimeout(() => this.keep(), Math.min(wait, Math.max(0, since + wait - Date.now())));
  }
  private keep() {
    if (this.editor.keepChanges() && this.preferences.autosave()) this.tell("saved", this.editor.activeTabId());
  }
  private reportProblems() {
    const problems = this.editor.keepProblems;
    for (const [id, kind] of problems) if (!this.told.has(id)) this.tell(kind, id);
    this.told = new Set(problems.keys());
  }
  private tell(kind: AutosaveNotice["kind"], id: string) {
    const notice = { kind, at: new Date(), name: this.editor.tabs().find((tab) => tab.id === id)?.name ?? "" };
    this.last.set(notice);
    if (window.document.hidden) this.owed = notice;
    else this.show(notice);
  }
  private show(notice: AutosaveNotice) {
    clearTimeout(this.noticeTimer);
    this.notice.set(notice);
    this.noticeTimer = setTimeout(() => this.notice.set(null), notice.kind === "saved" ? SAVED_NOTICE_MS : PROBLEM_NOTICE_MS);
  }
}
