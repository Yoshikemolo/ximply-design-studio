import { createKernelHandler } from "./handler";
import type { OpenCascade } from "./kernel";
import { KERNEL_GLUE, type KernelInit } from "./protocol";

/**
 * The worker of the solid kernel (ADR-0044). OpenCascade is not part of the application: its
 * glue and WebAssembly are a separate, replaceable module the build copies to the assets, which
 * this worker imports at run time from the origin of the application and nowhere else. Once it is
 * loaded, the worker gives up the ways to reach the network it does not need.
 */
interface WorkerScope {
  location: { href: string; origin: string };
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(message: unknown, transfer?: ArrayBuffer[]): void;
}
const scope = globalThis as unknown as WorkerScope;

/** Network interfaces the worker has no use for after the module is loaded. */
const NETWORK = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "WebTransport", "importScripts"];
function closeNetwork(): void {
  for (const name of NETWORK) {
    try { Object.defineProperty(globalThis, name, { value: undefined, writable: false, configurable: false }); } catch { /* Already absent or fixed. */ }
  }
}

let assets: URL | null = null;
async function load(): Promise<OpenCascade> {
  if (!assets) throw new Error("The worker was not told where the kernel is");
  const base = assets;
  const glue = (await import(/* @vite-ignore */ new URL(KERNEL_GLUE, base).href)) as { default: (module: { locateFile: (name: string) => string }) => Promise<OpenCascade> };
  const instance = await glue.default({ locateFile: (name) => new URL(name, base).href });
  closeNetwork();
  return instance;
}
const handle = createKernelHandler(load);

scope.onmessage = ({ data }) => {
  const init = data as Partial<KernelInit> | null;
  if (init?.kind === "init") {
    try {
      const url = new URL(String(init.assets), scope.location.href);
      // The module comes from the application itself, never from another origin.
      if (url.origin === scope.location.origin && !assets) assets = url;
    } catch { /* A bad address leaves the kernel unloaded, and requests say so. */ }
    return;
  }
  void handle(data).then(({ response, transfer }) => scope.postMessage(response, transfer));
};
