import { Injectable, computed, signal } from "@angular/core";
import { EditorService } from "./editor.service";
import { AgentRequestError, SessionService } from "./session.service";
import { AgentPainter, Asker, inParallel } from "./agent-painter";
import { AgentPixelsService } from "./agent-pixels";
import { contextData, fittedPicture, Frame, hasPictures, pngSize } from "../../../../packages/domain/src/agent-result";
import {
  AGENT_DETAILS, AgentDetail, containBox, detailPpi, fitsSurface, flatten, emptyPixels, largestPpi, layOver, Pixels, placePicture, requestsFor, seeThrough,
  separateUnits, surfaceFor, visualBounds,
} from "../../../../packages/domain/src/agent-surfaces";
import { cutSprites, removeSheet, sheetColour, trimPicture } from "../../../../packages/domain/src/sprites";
import type { Layer } from "../../../../packages/domain/src/document";
import { PAGE_PPI } from "../../../../packages/domain/src/rasterize";
import { AGENT_QUALITIES, AgentQuality,
  AGENT_ACTIONS, AgentAction, AgentOutput, AgentPlan, AgentRequest, AgentResult, AgentScope, AgentSeparation, LibraryPrompt, PromptOutput, SavedPrompt,
  filterPrompts, hiddenDefaults, promptLibrary, removePrompt, requestProblem, restoreDefaults, savePrompt, toggleFavourite,
} from "../../../../packages/domain/src/agent-prompts";
import { providerOutput, providerTitle } from "../../../../packages/domain/src/agent-providers";
import { AgentProvidersService } from "./agent-providers.service";

/** A step of a request as the panel shows it while the request is on its way. */
export type AgentPhase = "idle" | "capturing" | "sending" | "waiting" | "painting" | "inserting";
export interface ContextItem { id: "provider" | "prompt" | "data" | "selection" | "document" | "svg" | "original" | "modifiers"; label: string; detail: string }

/** Seconds to wait before asking again for what a provider refused only because of its pace. */
export const AGENT_WAITS: readonly number[] = [5, 20, 60];
/** Objects a request may paint one by one, since each is at least one request of the user's account. */
export const MAX_SEPARATE = 24;
const MAX_SPRITES = 300;
/** The longest side of a picture that only gives context. */
const CONTEXT_SIDE = 1536;

/** What a request of several parts needs to go on where it stopped: its captures and its answers. */
interface Job {
  base: AgentRequest;
  separate: AgentSeparation;
  detail: AgentDetail;
  layers: Layer[];
  page: { width: number; height: number; background: string };
  tab: string;
  name: string;
  memo: Map<string, Promise<unknown>>;
  answers: Map<string, AgentResult>;
  inserted: Map<number, string>;
}

/**
 * The agent tools panel's facade (FEAT-0029): the choices of the panel, the prompt library, and
 * the request cycle — capture the context, send it through the API, and insert the result as a
 * new object. The provider token never reaches the browser; the API holds it.
 */
const QUALITY_KEY = "xds-agent-quality";
export function storedQuality(): AgentQuality {
  let stored: string | null = null;
  try { stored = localStorage.getItem(QUALITY_KEY); } catch { /* The usual one is used. */ }
  return AGENT_QUALITIES.find((item) => item.quality === stored)?.quality ?? "balanced";
}
@Injectable({ providedIn: "root" })
export class AgentToolsService {
  readonly scope = signal<AgentScope>("selection");
  readonly action = signal<AgentAction>("free");
  readonly prompt = signal("");
  readonly creativity = signal(0.5);
  /** Bitmap or vector result, as the user chose it (SC-0157). */
  readonly output = signal<AgentOutput>("bitmap");
  /** How much detail a bitmap result has, and whether its objects stay separate (SC-0162, SC-0163). */
  readonly detail = signal<AgentDetail>("auto");
  readonly separate = signal<AgentSeparation>("auto");
  readonly details = AGENT_DETAILS;
  /** The quality of a picture, kept in this browser since it decides what the person pays. */
  readonly quality = signal<AgentQuality>(storedQuality());
  readonly qualities = AGENT_QUALITIES;
  readonly qualityNote = computed(() => AGENT_QUALITIES.find((item) => item.quality === this.quality())!.note);
  setQuality(quality: AgentQuality) {
    this.quality.set(quality);
    try { localStorage.setItem(QUALITY_KEY, quality); } catch { /* It lasts until the page closes. */ }
  }
  /** The requests of the work in progress, or of the one that stopped halfway. */
  readonly progress = signal<{ done: number; total: number } | null>(null);
  readonly phase = signal<AgentPhase>("idle");
  /** What the last request carried, labelled, so the user sees what was sent. */
  readonly sent = signal<ContextItem[]>([]);
  readonly outcome = signal<{ ok: boolean; text: string } | null>(null);
  /** The models tried by the running request, in order, and the one that made the last result. */
  readonly tried = signal<string[]>([]);
  readonly usedModel = signal("");
  /** Seconds since the request was sent, shown while the model works. */
  readonly elapsed = signal(0);
  readonly saved = signal<SavedPrompt[]>([]);
  readonly library = computed<LibraryPrompt[]>(() => promptLibrary(this.saved()));
  /** Words that filter the saved prompts, and how titles read in the panel's language. */
  readonly search = signal("");
  readonly label = signal<(text: string) => string>((text) => text);
  readonly filtered = computed(() => filterPrompts(this.library(), this.search(), this.label()));
  readonly hiddenDefaults = computed(() => hiddenDefaults(this.saved()));
  readonly busy = computed(() => this.phase() !== "idle");
  readonly canRepeat = computed(() => this.lastRun() > 0 && !this.busy() && this.sameReceiver(this.last?.request ?? this.lastJob?.base));
  /** Whether a request of several parts stopped halfway and can go on without asking again for what it has. */
  readonly canContinue = computed(() => !this.busy() && !!this.stopped() && this.sameReceiver(this.stopped()!.base));
  private sameReceiver(request: AgentRequest | undefined): boolean {
    const provider = this.providers.active(), policy = this.providers.current()?.dataPolicy;
    return !!request && request.provider === provider && request.dataPolicy === policy;
  }
  readonly actions = AGENT_ACTIONS;
  private readonly lastRun = signal(0);
  private last?: { request: AgentRequest; frame: Frame; name: string };
  private lastJob?: Job;
  private readonly stopped = signal<Job | null>(null);
  private controller?: AbortController;
  private drawing: Promise<unknown> = Promise.resolve();
  private loaded = false;

  constructor(private readonly editor: EditorService, private readonly session: SessionService, private readonly providers: AgentProvidersService, private readonly pixels: AgentPixelsService) {}

  /** Whether the context holds pictures, which a vector result traces into shapes. */
  readonly pictures = computed(() => hasPictures(this.scope() === "document" ? this.editor.document().layers : this.editor.selectedLayers()));
  /** The result the request will ask for: Convert to paths and groups, and a provider without bitmaps, always draw vectors. */
  readonly result = computed(() => providerOutput(this.providers.current(), this.action(), this.output()));

  /** Why Generate is not available yet, or an empty string. */
  readonly problem = computed(() => {
    // Nothing is sent without saying who receives it (SC-0159).
    if (!this.providers.active()) return this.providers.configured().length ? "Choose the AI provider that receives the request." : "Connect an AI provider to generate.";
    return this.incomplete() || this.tooMuch();
  });
  /** The objects the request is about, while the panel shows what it will take. */
  private readonly subjects = computed(() => { this.editor.document(); this.editor.selectedIds(); return this.editor.agentLayers(this.scope()); });
  /** Whether every object gets its own picture, for an action that changes what is there. */
  private readonly apart = computed(() => this.separate() === "each" && this.canSeparate() && this.action() !== "free");
  readonly canSeparate = computed(() => this.result() === "bitmap" && !["split", "remove-object"].includes(this.action()));
  /** What a bitmap request will take: the size of its result and its requests, when they can be known before. */
  readonly work = computed<{ width: number; height: number; requests: number; objects: number } | null>(() => {
    const layers = this.subjects();
    if (this.result() !== "bitmap" || !layers.length || this.action() === "split") return null;
    const units = this.apart() ? separateUnits(layers) : [layers], ppi = detailPpi(this.detail(), layers, this.action() === "upscale");
    let requests = 0;
    for (const unit of units) {
      const box = visualBounds(unit), scale = (ppi ?? 0) / PAGE_PPI;
      requests += ppi ? requestsFor(Math.ceil(box.width * scale), Math.ceil(box.height * scale), this.action() !== "upscale") : 1;
    }
    const box = visualBounds(layers), scale = (ppi ?? 0) / PAGE_PPI;
    return { width: Math.round(box.width * scale), height: Math.round(box.height * scale), requests, objects: units.length };
  });
  private readonly tooMuch = computed(() => {
    if (this.result() !== "bitmap") return "";
    const layers = this.subjects(), detail = this.detail();
    if (layers.length && typeof detail === "number" && this.action() !== "split" && detail > largestPpi(layers)) return "The pixel image would be too large; choose a lower resolution.";
    return this.apart() && separateUnits(layers).length > MAX_SEPARATE ? "Choose 24 objects or fewer, or one picture for all." : "";
  });
  private readonly incomplete = computed(() => requestProblem(this.action(), this.prompt(), this.scope(), this.editor.selectedLayers().filter((layer) => !layer.guide).length));

  chooseAction(action: AgentAction) { this.action.set(this.action() === action ? "free" : action); }
  setCreativity(value: number) { if (Number.isFinite(value)) this.creativity.set(Math.min(1, Math.max(0, value))); }

  /** Loads the user's saved prompts once per session; the defaults are always there. */
  async loadPrompts(force = false) {
    if (this.loaded && !force) return;
    try {
      this.saved.set(await this.session.savedPrompts());
      this.loaded = true;
    } catch (error) {
      this.outcome.set({ ok: false, text: (error as Error).message });
    }
  }
  usePrompt(prompt: SavedPrompt) {
    this.prompt.set(prompt.prompt);
    this.action.set(prompt.action);
    this.creativity.set(prompt.creativity);
    // The panel chooses the 3D result; bitmap or vector stays as it was for the next request.
    if (prompt.output !== "scene3d") this.output.set(prompt.output ?? "bitmap");
  }
  async savePrompt(title: string, output: PromptOutput = this.result()): Promise<boolean> {
    try {
      return await this.storePrompts(savePrompt(this.saved(), { title, prompt: this.prompt(), action: this.action(), creativity: this.creativity(), output }, () => crypto.randomUUID()), "The prompt was saved.");
    } catch (error) {
      this.outcome.set({ ok: false, text: (error as Error).message });
      return false;
    }
  }
  toggleFavourite(id: string) { return this.storePrompts(toggleFavourite(this.saved(), id), ""); }
  removePrompt(id: string) { return this.storePrompts(removePrompt(this.saved(), id), "The prompt was removed."); }
  restoreDefaults() { return this.storePrompts(restoreDefaults(this.saved()), "The default prompts are back."); }
  private async storePrompts(prompts: SavedPrompt[], done: string): Promise<boolean> {
    const before = this.saved();
    this.saved.set(prompts);
    try {
      this.saved.set(await this.session.savePrompts(prompts));
      if (done) this.outcome.set({ ok: true, text: done });
      return true;
    } catch (error) {
      this.saved.set(before);
      this.outcome.set({ ok: false, text: (error as Error).message });
      return false;
    }
  }

  /** Captures the context, sends the request and inserts what comes back as a new object. */
  async generate(): Promise<boolean> {
    if (this.busy()) return false;
    const problem = this.problem();
    if (problem) { this.outcome.set({ ok: false, text: problem }); return false; }
    this.outcome.set(null);
    this.progress.set(null);
    this.stopped.set(null);
    if (this.inParts()) return this.run(this.job());
    this.phase.set("capturing");
    const vector = this.result() === "vector";
    const context = await this.editor.agentContext(this.scope(), 144, vector);
    if (!context) { this.phase.set("idle"); this.outcome.set({ ok: false, text: this.editor.status() || "The context could not be captured." }); return false; }
    const provider = this.providers.active()!, dataPolicy = this.providers.current()?.dataPolicy;
    const request: AgentRequest = { provider, ...(dataPolicy ? { dataPolicy } : {}), prompt: this.prompt().trim(), action: this.action(), scope: this.scope(), creativity: this.creativity(), output: this.result(),
      ...(vector ? {} : { quality: this.quality() }),
      ...(vector && this.pictures() ? { pictures: true } : {}), ...context };
    delete (request as Partial<typeof context>).frame;
    delete (request as Partial<typeof context>).count;
    const title = this.actions.find((item) => item.action === request.action)?.title ?? "Generated";
    const name = request.prompt ? `${title}: ${request.prompt.slice(0, 60)}` : title;
    return this.send(request, context.frame, name);
  }

  /** Sends the last request again, with the same context and choices, for another variant. */
  repeat(): Promise<boolean> {
    if (this.lastJob && !this.last && this.canRepeat()) return this.run({ ...this.lastJob, answers: new Map(), inserted: new Map() });
    if (!this.last || !this.canRepeat()) return Promise.resolve(false);
    return this.send(this.last.request, this.last.frame, this.last.name);
  }

  /** Goes on with a request that stopped halfway, asking only for what is missing. */
  continue(): Promise<boolean> {
    const job = this.stopped();
    return job && this.canContinue() ? this.run(job) : Promise.resolve(false);
  }

  cancel() { this.controller?.abort(); }

  private async send(request: AgentRequest, frame: Frame, name: string): Promise<boolean> {
    const receiver = this.providers.providers().find((item) => item.provider === request.provider);
    this.sent.set([...(receiver ? [{ id: "provider" as const, label: "Sent to", detail: providerTitle(receiver) }] : []), ...describe(request)]);
    this.phase.set("sending");
    this.tried.set([]);
    this.usedModel.set("");
    this.elapsed.set(0);
    this.controller = new AbortController();
    const waiting = setTimeout(() => { if (this.phase() === "sending") this.phase.set("waiting"); }, 600);
    const clock = setInterval(() => this.elapsed.update((seconds) => seconds + 1), 1000);
    try {
      const result = await this.session.generate(request, this.controller.signal, (event) => {
        if (event.type === "trying") this.tried.update((models) => [...models, event.model]);
      });
      this.usedModel.set(result.model ?? "");
      this.phase.set("inserting");
      this.last = { request, frame, name };
      this.lastJob = undefined;
      this.lastRun.update((count) => count + 1);
      const inserted = result.kind === "svg" ? this.editor.insertAgentDrawing(result.svg, frame, name)
        : result.kind === "image" && this.insertPicture(result.png, frame, name);
      this.outcome.set({ ok: inserted, text: this.editor.status() });
      return inserted;
    } catch (error) {
      const aborted = this.controller.signal.aborted;
      this.outcome.set({ ok: false, text: aborted ? "The request was cancelled." : (error as Error).message });
      return false;
    } finally {
      clearTimeout(waiting);
      clearInterval(clock);
      this.controller = undefined;
      this.phase.set("idle");
    }
  }
  private insertPicture(png: string, frame: Frame, name: string): boolean {
    const size = pngSize(png);
    if (!size) { this.editor.status.set("The picture the model returned cannot be read."); return false; }
    return this.editor.insertAgentPicture(png, size.width, size.height, frame, name);
  }

  /** Whether a request needs several steps: a plan of its objects, one picture each, or more than one surface. */
  private inParts(): boolean {
    if (this.result() !== "bitmap") return false;
    if (this.action() === "split" || (this.action() === "free" && this.separate() !== "one") || this.apart()) return true;
    return !!detailPpi(this.detail(), this.subjects(), this.action() === "upscale") && (this.work()?.requests ?? 1) > 1;
  }
  /** The request as it is now: what the person changes later does not alter it. */
  private job(): Job {
    const provider = this.providers.active()!, dataPolicy = this.providers.current()?.dataPolicy, page = this.editor.document();
    const base: AgentRequest = { provider, ...(dataPolicy ? { dataPolicy } : {}), prompt: this.prompt().trim(), action: this.action(), scope: this.scope(), creativity: this.creativity(), output: "bitmap", quality: this.quality() };
    const title = this.actions.find((item) => item.action === base.action)?.title ?? "Generated";
    return { base, separate: this.canSeparate() ? this.separate() : "one", detail: this.detail(), layers: this.editor.agentLayers(this.scope()), page: { width: page.width, height: page.height, background: page.background },
      tab: this.editor.activeTabId(), name: base.prompt ? `${title}: ${base.prompt.slice(0, 60)}` : title, memo: new Map(), answers: new Map(), inserted: new Map() };
  }

  private async run(job: Job): Promise<boolean> {
    this.last = undefined;
    this.lastJob = job;
    this.stopped.set(null);
    this.outcome.set(null);
    this.tried.set([]);
    this.usedModel.set("");
    this.sent.set([]);
    this.elapsed.set(0);
    this.progress.set({ done: 0, total: 0 });
    this.phase.set("capturing");
    const controller = (this.controller = new AbortController());
    const clock = setInterval(() => this.elapsed.update((seconds) => seconds + 1), 1000);
    try {
      const text = await this.perform(job, controller.signal);
      this.outcome.set({ ok: true, text });
      return true;
    } catch (error) {
      const text = controller.signal.aborted ? "The request was cancelled." : (error as Error).message;
      // What was answered is kept, so that nobody pays twice for it.
      if (job.answers.size) this.stopped.set(job);
      this.outcome.set({ ok: false, text });
      return false;
    } finally {
      clearInterval(clock);
      this.lastRun.update((count) => count + 1);
      this.controller = undefined;
      this.phase.set("idle");
    }
  }

  /** Asks the model through the job: an answer it already has is not asked for again, and a refusal for pace is retried. */
  private asker(job: Job, signal: AbortSignal): Asker {
    const count = (done: number, total: number) => this.progress.update((now) => ({ done: (now?.done ?? 0) + done, total: (now?.total ?? 0) + total }));
    return {
      expect: (requests) => count(0, requests),
      forget: (key) => { job.answers.delete(key); },
      ask: async (key, request) => {
        const kept = job.answers.get(key);
        if (kept) { count(1, 0); return kept; }
        this.phase.set("painting");
        const receiver = this.providers.providers().find((item) => item.provider === request.provider);
        this.sent.set([...(receiver ? [{ id: "provider" as const, label: "Sent to", detail: providerTitle(receiver) }] : []), ...describe(request)]);
        for (let attempt = 0; ; attempt++) {
          try {
            if (signal.aborted) throw new DOMException("aborted", "AbortError");
            const models: string[] = [];
            const answer = await this.session.generate(request, signal, (event) => { if (event.type === "trying") { models.push(event.model); this.tried.set([...models]); } });
            job.answers.set(key, answer);
            if (answer.model) this.usedModel.set(answer.model);
            count(1, 0);
            return answer;
          } catch (error) {
            if (!(error instanceof AgentRequestError && error.retry) || attempt >= AGENT_WAITS.length || signal.aborted) throw error;
            await this.wait(AGENT_WAITS[attempt], signal);
          }
        }
      },
    };
  }
  /** Waits, unless the person cancels. */
  private wait(seconds: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, seconds * 1000);
      signal.addEventListener("abort", () => { clearTimeout(timer); reject(new DOMException("aborted", "AbortError")); }, { once: true });
    });
  }

  /** What is captured or computed once per job, so that Continue and Repeat work on the same drawing. */
  private once<T>(job: Job, key: string, make: () => Promise<T> | T): Promise<T> {
    const kept = job.memo.get(key) as Promise<T> | undefined;
    if (kept) return kept;
    const made = (async () => make())();
    job.memo.set(key, made);
    // A capture that failed is made again the next time.
    made.catch(() => job.memo.delete(key));
    return made;
  }
  private capture(job: Job, key: string, layers: readonly Layer[], ppi: number): Promise<{ source: string; frame: Frame }> {
    return this.once(job, key, async () => {
      // One drawing at a time: several objects are asked for at once, and the renderer is one.
      const turn = this.drawing.then(() => {
        this.sameDocument(job);
        return this.editor.rasterizePng({ ppi, antialias: "art", margin: 0 }, layers.map((layer) => layer.id));
      });
      this.drawing = turn.catch(() => undefined);
      const picture = await turn;
      if (!picture) throw new Error(this.editor.status() || "The context could not be captured.");
      return { source: picture.source, frame: picture.frame };
    });
  }
  private sameDocument(job: Job) {
    if (this.editor.activeTabId() !== job.tab) throw new Error("Go back to the document of this request and choose Continue.");
  }
  /** The whole page as a picture that only gives context, with its colour and its empty space. */
  private pagePicture(job: Job): Promise<string> {
    return this.once(job, "page", async () => {
      const { page } = job, size = containBox(page.width, page.height, { width: CONTEXT_SIDE, height: CONTEXT_SIDE });
      const hex = /^#([0-9a-f]{6})/i.exec(page.background)?.[1] ?? "ffffff", paper = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
      const sheet = flatten(emptyPixels(size.width, size.height), paper), all = this.editor.agentLayers("document");
      if (!all.length) return this.pixels.write(sheet);
      const scale = size.width / page.width, drawn = await this.capture(job, "page layers", all, Math.min(scale * PAGE_PPI, largestPpi(all)));
      const art = this.pixels.resize(await this.pixels.read(drawn.source), Math.max(1, Math.round(drawn.frame.width * scale)), Math.max(1, Math.round(drawn.frame.height * scale)));
      return this.pixels.write(layOver(placePicture(art, size.width, size.height, Math.round(drawn.frame.x * scale), Math.round(drawn.frame.y * scale)), sheet));
    });
  }

  private async perform(job: Job, signal: AbortSignal): Promise<string> {
    const asker = this.asker(job, signal), painter = new AgentPainter(this.pixels, asker);
    const ppi = detailPpi(job.detail, job.layers, job.base.action === "upscale");
    if (job.base.action === "split") return this.split(job, asker, painter, signal);
    if (job.base.action === "free" && job.separate !== "one") {
      const plan = await this.plan(job, asker, signal);
      if (plan.mode === "split") return this.split(job, asker, painter, signal, plan);
      if (plan.mode === "create") return this.create(job, plan, asker, painter);
    }
    const units = job.separate === "each" && job.base.action !== "free" ? separateUnits(job.layers) : [job.layers];
    await inParallel(units, async (unit, index) => {
      const { source, frame } = await this.changed(job, "unit " + index, unit, ppi, asker, painter);
      this.insert(job, index, { source, frame, name: units.length > 1 ? unit[0].name : job.name }, units.length > 1);
    });
    return this.finish(job, units.length);
  }

  /** One picture of the request after the change: one answer as it comes, or as many pieces as its size takes. */
  private async changed(job: Job, key: string, layers: readonly Layer[], ppi: number | null, asker: Asker, painter: AgentPainter): Promise<{ source: string; frame: Frame }> {
    const { base } = job, whole = base.scope === "document" && job.separate !== "each";
    if (!layers.length) {
      // An empty page is where something new is asked for.
      const page = await this.pagePicture(job);
      asker.expect(1);
      return this.fitted(await asker.ask(key, { ...base, documentPng: page }), { x: 0, y: 0, width: job.page.width, height: job.page.height });
    }
    const drawn = await this.capture(job, key, layers, ppi ?? 144);
    const size = pngSize(drawn.source), large = !!ppi && !!size && !fitsSurface(size.width, size.height);
    const request: AgentRequest = whole ? base : { ...base, scope: "selection", documentPng: await this.pagePicture(job), selectionData: contextData(layers) };
    if (large) return { source: this.pixels.write(await painter.paint(key, request, await this.pixels.read(drawn.source)), true), frame: drawn.frame };
    asker.expect(1);
    return this.fitted(await asker.ask(key, { ...request, ...(whole ? { documentPng: drawn.source } : { selectionPng: drawn.source }) }), drawn.frame);
  }
  private fitted(result: AgentResult, frame: Frame): { source: string; frame: Frame } {
    const size = result.kind === "image" ? pngSize(result.png) : null;
    if (result.kind !== "image" || !size) throw new Error("The picture the model returned cannot be read.");
    return { source: result.png, frame: fittedPicture(size.width, size.height, frame) };
  }

  /** Asks which objects the request is about. When the model cannot say, an automatic request goes on as one picture. */
  private async plan(job: Job, asker: Asker, signal: AbortSignal): Promise<AgentPlan> {
    const { base, layers } = job, selection = base.scope === "selection" && layers.length > 0;
    const request: AgentRequest = { ...base, output: "plan", documentPng: await this.pagePicture(job) };
    if (selection) {
      const box = visualBounds(layers), ppi = Math.min(300, largestPpi(layers), (CONTEXT_SIDE * PAGE_PPI) / Math.max(box.width, box.height));
      request.selectionPng = (await this.capture(job, "context", layers, ppi)).source;
    }
    asker.expect(1);
    try {
      const answer = await asker.ask("plan", request);
      return answer.kind === "plan" ? answer : { mode: "single", style: "", objects: [] };
    } catch (error) {
      if (job.separate === "each" || signal.aborted) throw error;
      asker.expect(-1);
      return { mode: "single", style: "", objects: [] };
    }
  }

  /** Cuts what the context shows into its illustrations, with its own pixels. */
  private async split(job: Job, asker: Asker, painter: AgentPainter, signal: AbortSignal, known?: AgentPlan): Promise<string> {
    const { base, layers } = job;
    if (!layers.length) throw new Error("The document has nothing visible to send.");
    const ppi = detailPpi(job.detail === "model" ? "auto" : job.detail, layers, false) ?? Math.min(144, largestPpi(layers));
    const drawn = await this.capture(job, "sheet", layers, Math.min(ppi, largestPpi(layers)));
    const source = await this.once(job, "sheet pixels", () => this.pixels.read(drawn.source));
    let plan = known, unnamed = false;
    if (!plan || base.scope === "document") {
      // The boxes refer to the picture that is cut, not to the page around it.
      const box = containBox(source.width, source.height, { width: CONTEXT_SIDE, height: CONTEXT_SIDE });
      const { selectionData: _data, ...rest } = base;
      const picture = box.width < source.width ? this.pixels.write(this.pixels.resize(source, box.width, box.height)) : drawn.source;
      asker.expect(1);
      try {
        const answer = await asker.ask("split", { ...rest, action: "split", scope: "selection", output: "plan", selectionPng: picture });
        plan = answer.kind === "plan" ? answer : undefined;
      } catch (error) {
        if (signal.aborted) throw error;
        // The see-through gaps still tell most illustrations apart.
        asker.expect(-1);
        plan = undefined;
        unnamed = true;
      }
    }
    const clear = await this.once(job, "clear pixels", async () => {
      const alone = withoutSheet(source) ?? withoutSheet(await painter.paint("background", { ...base, scope: "selection", action: "remove-background", prompt: "" }, source));
      // A cut with its background would look like a result, and it is not one.
      if (!alone) throw new Error("The model did not return a transparent background, so the picture was not split.");
      return alone;
    });
    const boxes = (plan?.objects ?? []).map(({ box: [x, y, width, height] }) => ({ x: x * clear.width, y: y * clear.height, width: width * clear.width, height: height * clear.height }));
    const sprites = cutSprites(clear, boxes);
    if (sprites.length < 2) throw new Error("Only one illustration was found, so nothing was split.");
    if (sprites.length > MAX_SPRITES) throw new Error("Too many separate parts were found; choose a smaller selection.");
    const { frame } = drawn, across = frame.width / clear.width, down = frame.height / clear.height;
    this.phase.set("inserting");
    this.sameDocument(job);
    const ids = this.editor.insertAgentObjects(sprites.map(({ picture, box, named }, index) => ({
      source: this.pixels.write(picture, true), name: plan?.objects[named]?.name ?? `Object ${index + 1}`,
      frame: { x: frame.x + box.x * across, y: frame.y + box.y * down, width: box.width * across, height: box.height * down },
    })), { over: layers.map((layer) => layer.id) });
    if (!ids) throw new Error(this.editor.status());
    return unnamed ? "The picture was split by its see-through gaps, since the model did not name its objects." : "The picture was split into separate objects.";
  }

  /** Paints each new object on a surface of its own and inserts it as soon as it arrives. */
  private async create(job: Job, plan: AgentPlan, asker: Asker, painter: AgentPainter): Promise<string> {
    const { base, page } = job, objects = plan.objects.slice(0, MAX_SEPARATE), context = await this.pagePicture(job);
    const selected = await (job.memo.get("context") as Promise<{ source: string }> | undefined);
    asker.expect(objects.length);
    await inParallel(objects, async (object, index) => {
      const [x, y, width, height] = object.box, box = { x: x * page.width, y: y * page.height, width: width * page.width, height: height * page.height };
      const surface = surfaceFor(box.width, box.height), key = "object " + index;
      const answer = await painter.answer(key, { ...base, size: surface.size, documentPng: context, ...(selected ? { selectionPng: selected.source } : {}),
        part: { kind: "object", name: object.name, description: object.description, style: plan.style } }, surface);
      const alone = trimPicture(withoutSheet(answer) ?? answer)?.picture;
      if (!alone) { asker.forget(key); throw new Error("The model returned an empty picture for an object."); }
      const frame = fittedPicture(alone.width, alone.height, box), picture = await this.enlarged(job, key, object, alone, frame, painter);
      this.insert(job, index, { source: this.pixels.write(picture, true), frame, name: object.name }, true);
    });
    return this.finish(job, objects.length);
  }
  /** An object with the resolution the person chose, when one surface falls short of it. */
  private async enlarged(job: Job, key: string, object: AgentPlan["objects"][number], alone: Pixels, frame: Frame, painter: AgentPainter): Promise<Pixels> {
    if (typeof job.detail !== "number") return alone;
    const scale = Math.min(job.detail / PAGE_PPI, 8192 / Math.max(frame.width, frame.height)), width = Math.round(frame.width * scale), height = Math.round(frame.height * scale);
    if (width <= alone.width * 1.15) return alone;
    const { selectionData: _data, ...rest } = job.base;
    return painter.detail(key + " detail", { ...rest, prompt: `${object.name}. ${object.description}`.slice(0, 4000) }, width, height, { guide: alone });
  }

  /** Inserts one part of the job once, in the order of the request whatever arrives first. */
  private insert(job: Job, index: number, object: { source: string; frame: Frame; name: string }, several: boolean) {
    if (job.inserted.has(index)) return;
    this.sameDocument(job);
    const here = new Set(this.editor.document().layers.map((layer) => layer.id));
    const placed = [...job.inserted].filter(([, id]) => here.has(id)).sort(([a], [b]) => a - b);
    const below = placed.filter(([at]) => at < index).pop(), above = placed.find(([at]) => at > index);
    const ids = this.editor.insertAgentObjects([object], { over: below ? [below[1]] : job.layers.map((layer) => layer.id), ...(!below && above ? { under: above[1] } : {}), select: !several });
    if (!ids) throw new Error(this.editor.status());
    job.inserted.set(index, ids[0]);
  }
  private finish(job: Job, count: number): string {
    if (count < 2) return "The result was inserted as a new object.";
    const here = new Set(this.editor.document().layers.map((layer) => layer.id)), ids = [...job.inserted].sort(([a], [b]) => a - b).map(([, id]) => id).filter((id) => here.has(id));
    this.editor.selectedIds.set(ids);
    this.editor.selectedId.set(ids[0] ?? null);
    return "The results were inserted as separate objects.";
  }
}

/** A picture without the plain sheet behind it, as it is when it has see-through areas, or null when it is solid. */
function withoutSheet(picture: Pixels): Pixels | null {
  const colour = sheetColour(picture);
  return colour ? removeSheet(picture, colour) : seeThrough(picture) ? picture : null;
}

/** The labelled parts of a request, in the order the panel lists them. */
export function describe(request: AgentRequest): ContextItem[] {
  const items: ContextItem[] = [];
  if (request.prompt) items.push({ id: "prompt", label: "Prompt", detail: `${request.prompt.length} characters` });
  if (request.selectionData) items.push({ id: "data", label: "Selected objects as data", detail: kilobytes(request.selectionData.length) });
  if (request.selectionPng) items.push({ id: "selection", label: request.part?.kind === "tile" ? "Piece as PNG" : "Selection as PNG", detail: kilobytes(request.selectionPng.length * 0.75) });
  if (request.originalPng) items.push({ id: "original", label: "Original region as PNG", detail: kilobytes(request.originalPng.length * 0.75) });
  if (request.documentPng) items.push({ id: "document", label: request.part?.kind === "tile" ? "Whole picture as PNG" : "Whole document as PNG", detail: kilobytes(request.documentPng.length * 0.75) });
  if (request.selectionSvg) items.push({ id: "svg", label: "Drawing as SVG", detail: kilobytes(request.selectionSvg.length) });
  items.push({ id: "modifiers", label: "Modifiers", detail: `${request.action}, ${request.output ?? "bitmap"}, ${request.quality && request.output !== "plan" ? request.quality + ", " : ""}${Math.round(request.creativity * 100)}%` });
  return items;
}
function kilobytes(bytes: number): string { return `${Math.max(1, Math.round(bytes / 1024))} KB`; }
