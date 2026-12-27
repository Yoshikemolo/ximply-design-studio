import { PolyError, type PolyMesh } from "../../../../packages/domain/src/polymesh3d";
import { remesh, type RemeshOptions } from "../../../../packages/domain/src/remesh3d";

/** Makes a mesh again away from the page, which goes on answering (SC-0192). Each worker does one job. */
onmessage = ({ data }: MessageEvent<{ mesh: PolyMesh; options: RemeshOptions }>) => {
  try { postMessage({ mesh: remesh(data.mesh, data.options) }); }
  catch (error) { postMessage({ why: error instanceof PolyError ? error.message : "" }); }
};
