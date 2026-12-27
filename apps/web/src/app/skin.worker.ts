import { type SidePicture } from "../../../../packages/domain/src/project3d";
import { type ShapeJob, shapeBodies } from "../../../../packages/domain/src/shape3d";
import { type SkinBody, makeSkins } from "../../../../packages/domain/src/skin3d";

/** Sculpts bodies (SC-0198) or lays pictures on them (SC-0197) away from the page. Each worker does one job. */
onmessage = ({ data }: MessageEvent<{ shape: ShapeJob } | { bodies: SkinBody[]; sides: SidePicture[]; size: number }>) => {
  try { postMessage({ done: "shape" in data ? shapeBodies(data.shape) : makeSkins(data.bodies, data.sides, data.size) }); }
  catch (error) { postMessage({ why: error instanceof Error ? error.message : String(error) }); }
};
