import type { Feature3D } from "../../domain/src/part3d";
import type { Mesh3D } from "../../domain/src/scene3d";
import { KERNEL_ASSETS, type BuildOptions, type KernelInit, type KernelRequest, type KernelResponse, type PartMesh } from "./protocol";

/**
 * The page side of the solid kernel (ADR-0044): it starts the worker the first time a part is
 * built, so OpenCascade is downloaded only when someone models, and answers each call by its id.
 * Requests are evaluated one after another by the worker; a crash of the worker fails the calls
 * in flight and the next call starts a new one.
 */
export interface KernelWorker {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  terminate(): void;
}
const startWorker = (): KernelWorker => new Worker(new URL("./worker", import.meta.url), { type: "module" });

export class CadKernel {
  private worker: KernelWorker | null = null;
  private next = 1;
  private readonly waiting = new Map<number, { resolve: (value: KernelResponse) => void; reject: (reason: Error) => void }>();

  /** The assets address defaults to the folder of the module under the base of the page. */
  constructor(private readonly assets: () => string = () => new URL(KERNEL_ASSETS, document.baseURI).href, private readonly start: () => KernelWorker = startWorker) {}

  /** The mesh of the features, evaluated in order; features that fail are listed and left out. */
  async buildPart(features: Feature3D[], bodies: Record<string, Mesh3D>, options: BuildOptions = {}): Promise<PartMesh> {
    const response = await this.ask({ kind: "build", features, bodies, options });
    // A kernel that ran out of memory fails from then on: the next call starts another one.
    if (!this.waiting.size && (response.ok ? response.kind === "build" && response.result.errors.some((error) => error.message.includes("OutOfMemory")) : response.message === "The solid kernel failed")) this.dispose();
    if (response.ok && response.kind === "build") return response.result;
    throw new Error(response.ok ? "Unexpected answer of the solid kernel" : response.message);
  }
  /** The part as a STEP file in millimetres. */
  async exportStep(features: Feature3D[], bodies: Record<string, Mesh3D>, options: BuildOptions = {}): Promise<ArrayBuffer> {
    const response = await this.ask({ kind: "step", features, bodies, options });
    if (response.ok && response.kind === "step") return response.result;
    throw new Error(response.ok ? "Unexpected answer of the solid kernel" : response.message);
  }
  /** The solids of a STEP file as one mesh in metres. The bytes are handed over to the worker. */
  async readStep(data: ArrayBuffer, options: BuildOptions = {}): Promise<PartMesh> {
    const response = await this.ask({ kind: "read-step", data, options }, [data]);
    if (response.ok && response.kind === "read-step") return response.result;
    throw new Error(response.ok ? "Unexpected answer of the solid kernel" : response.message);
  }
  /** Stops the worker and frees the memory of OpenCascade; calls in flight fail. */
  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.failAll("The solid kernel was stopped");
  }

  private ask(request: KernelRequest extends infer R ? (R extends unknown ? Omit<R, "id"> : never) : never, transfer: Transferable[] = []): Promise<KernelResponse> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      try {
        this.ensure().postMessage({ ...request, id }, transfer);
      } catch (error) {
        this.waiting.delete(id);
        reject(error instanceof Error ? error : new Error("The solid kernel could not be reached"));
      }
    });
  }
  private ensure(): KernelWorker {
    if (this.worker) return this.worker;
    const worker = this.start();
    worker.onmessage = ({ data }) => {
      const response = data as KernelResponse;
      const waiter = this.waiting.get(response?.id);
      if (!waiter) return;
      this.waiting.delete(response.id);
      waiter.resolve(response);
    };
    worker.onerror = () => {
      worker.terminate();
      if (this.worker === worker) this.worker = null;
      this.failAll("The solid kernel stopped");
    };
    worker.postMessage({ kind: "init", assets: this.assets() } satisfies KernelInit);
    this.worker = worker;
    return worker;
  }
  private failAll(message: string): void {
    for (const waiter of this.waiting.values()) waiter.reject(new Error(message));
    this.waiting.clear();
  }
}
