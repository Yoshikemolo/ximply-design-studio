import { Injectable, computed, signal } from "@angular/core";
import { EditorService } from "./editor.service";
import { SessionService } from "./session.service";
import { AgentProvidersService } from "./agent-providers.service";
import { AgentPixelsService } from "./agent-pixels";
import { ModelingService } from "./modeling.service";
import { DEFAULT_RASTER_OPTIONS, PAGE_PPI } from "../../../../packages/domain/src/rasterize";
import { cropPicture, visualBounds, type Pixels } from "../../../../packages/domain/src/agent-surfaces";
import { emptyScene, freeName } from "../../../../packages/domain/src/scene3d";
import { BuiltPart, generatedParts, Generation3dRequest, GenerationError, mergeGeneration, parseGeneration, plainText, textureCrops } from "../../../../packages/domain/src/scene3d-generation";
import type { Layer } from "../../../../packages/domain/src/document";

/** The longest side, in pixels, of the picture of the selection the model receives. */
export const GENERATE_3D_SIDE = 1536;
/** The longest side of a texture cut from that picture. */
const TEXTURE_SIDE = 1024;

export type Generate3dPhase = "idle" | "capturing" | "sending" | "building";

/**
 * Generate 3D object from selection (SC-0174): the selected illustration goes, as a picture, to
 * the provider the user connected in AI Tools, with the skill that says how to build the object;
 * what comes back is checked again here and becomes a new group of 3D pieces, as one step of
 * History. Textures are cut from the same picture that was sent, never fetched or invented.
 * The provider token stays in the API.
 */
@Injectable({ providedIn: "root" })
export class Generate3dService {
  readonly phase = signal<Generate3dPhase>("idle");
  readonly message = signal<{ ok: boolean; text: string } | null>(null);
  /** The models tried by the running request, as the API names them. */
  readonly tried = signal<string[]>([]);
  /** Seconds since the running request started, shown in AI Tools while it works. */
  readonly elapsed = signal(0);
  readonly busy = computed(() => this.phase() !== "idle");
  /** Whether the command is offered at all: the user has at least one provider token saved. */
  readonly available = computed(() => this.providers.configured().length > 0);
  /** What the command would send: visible artwork of the selection that is not a 3D object already. */
  readonly subjects = computed<Layer[]>(() => this.editor.selectedLayers().filter((layer) => !layer.scene3d && !layer.guide && !layer.dimension && this.editor.isShown(layer)));
  /** Whether the command can run now; the reason is given when it is run anyway. */
  readonly enabled = computed(() => this.available() && !this.busy() && this.subjects().length > 0);
  private controller?: AbortController;

  constructor(private readonly editor: EditorService, private readonly session: SessionService, private readonly providers: AgentProvidersService,
              private readonly pixels: AgentPixelsService, private readonly modeling: ModelingService) {}

  /** Reads which providers have a token, once, so that the command knows whether to show itself. */
  async prepare(): Promise<void> {
    if (!this.providers.ready()) await this.providers.load();
  }

  cancel(): void { this.controller?.abort(); }

  /**
   * Sends the selection and adds what comes back: to the 3D object `into` when it is given and
   * can change, otherwise as a new 3D object of the page. Returns the id of that object, or null.
   */
  async generate(options: { prompt?: string; into?: string | null } = {}): Promise<string | null> {
    if (this.busy()) return null;
    const problem = this.problem();
    if (problem) { this.message.set({ ok: false, text: problem }); return null; }
    const layers = this.subjects(), provider = this.providers.active()!, dataPolicy = this.providers.current()?.dataPolicy;
    const name = plainText(layers.length === 1 ? layers[0].name : "Selection").slice(0, 140) || "Selection";
    this.message.set(null);
    this.tried.set([]);
    this.elapsed.set(0);
    this.phase.set("capturing");
    const controller = (this.controller = new AbortController());
    const clock = setInterval(() => this.elapsed.update((seconds) => seconds + 1), 1000);
    try {
      const box = visualBounds(layers), side = Math.max(box.width, box.height, 1);
      const ppi = Math.min(DEFAULT_RASTER_OPTIONS.ppi, Math.max(1, (GENERATE_3D_SIDE * PAGE_PPI) / side));
      const picture = await this.editor.rasterizePng({ ...DEFAULT_RASTER_OPTIONS, ppi }, layers.map((layer) => layer.id));
      if (!picture) throw new Error(this.editor.status() || "The selection could not be captured.");
      this.phase.set("sending");
      const request: Generation3dRequest = { provider, ...(dataPolicy ? { dataPolicy } : {}), prompt: (options.prompt ?? "").trim(), selectionPng: picture.source };
      const result = await this.session.generate3d(request, controller.signal, (event) => {
        if (event.type === "trying") this.tried.update((models) => [...models, event.model]);
      });
      this.phase.set("building");
      // The service checked the answer; it is checked again, since it came from a model.
      const generation = parseGeneration(result.generation);
      const textures = await this.cut(picture.source, generation), parts = await this.build(generation);
      return this.place(generation, name, textures, options.into ?? null, parts);
    } catch (error) {
      const text = controller.signal.aborted ? "The request was cancelled."
        : error instanceof GenerationError ? "The model answered with a 3D object that cannot be used." : (error as Error).message;
      this.message.set({ ok: false, text });
      return null;
    } finally {
      clearInterval(clock);
      this.controller = undefined;
      this.phase.set("idle");
    }
  }

  /** Why the command cannot run now, or "" when it can. */
  problem(): string {
    if (!this.available()) return "Connect an AI provider in AI Tools first.";
    if (!this.providers.active()) return "Choose the AI provider that receives the request.";
    return this.subjects().length ? "" : "Select the illustration to build in 3D.";
  }

  /** The texture regions, cut from the pixels that were sent and kept no larger than needed. */
  private async cut(source: string, generation: ReturnType<typeof parseGeneration>): Promise<Record<string, string>> {
    if (!generation.textures.length) return {};
    const whole = await this.pixels.read(source), cut: Record<string, string> = {};
    for (const { id, box } of textureCrops(generation, whole.width, whole.height)) {
      let piece: Pixels = cropPicture(whole, box);
      const scale = Math.min(1, TEXTURE_SIDE / Math.max(piece.width, piece.height));
      if (scale < 1) piece = this.pixels.resize(piece, Math.max(1, Math.round(piece.width * scale)), Math.max(1, Math.round(piece.height * scale)));
      cut[id] = this.pixels.write(piece);
    }
    return cut;
  }

  /**
   * Builds the parts of the answer with the solid kernel. A feature it cannot build stays in the
   * list of the part, switched off; a part with nothing left stays as an empty piece.
   */
  private async build(generation: ReturnType<typeof parseGeneration>): Promise<{ built: Record<string, BuiltPart>; failed: number; empty: number }> {
    const built: Record<string, BuiltPart> = {};
    let failed = 0, empty = 0;
    for (const { id, features } of generatedParts(generation)) {
      let part: BuiltPart | null = null;
      try { part = await this.modeling.partMesh(features); } catch { part = null; }
      if (part) { built[id] = part; failed += part.failed.length; } else empty++;
    }
    return { built, failed, empty };
  }

  /** One step of History: the object grows, or a new one appears; then its picture is drawn. */
  private place(generation: ReturnType<typeof parseGeneration>, name: string, textures: Record<string, string>, into: string | null, parts: { built: Record<string, BuiltPart>; failed: number; empty: number }): string | null {
    const target = into ? this.editor.document().layers.find((layer) => layer.id === into && layer.scene3d) : undefined;
    if (target && this.editor.isEffectivelyLocked(target)) throw new Error("Unlock the 3D object on the page to change it.");
    const { scene } = mergeGeneration(target?.scene3d ?? emptyScene(), generation, { name, makeId: () => crypto.randomUUID(), textures, parts: parts.built });
    const id = target ? this.editor.changeScene(target.id, scene) : this.editor.addScene(scene, freeName(this.editor.document().layers, `3D: ${name}`));
    if (!id) throw new Error(this.editor.status() || "This change does not fit in the 3D object.");
    void this.modeling.render(id);
    this.message.set({ ok: true, text: parts.empty ? "The 3D object was added; some parts could not be built and stay as empty pieces."
      : parts.failed ? "The 3D object was added; steps of its parts that could not be built are switched off in their lists." : "The 3D object was added." });
    return id;
  }
}
