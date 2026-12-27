import { type SideSource, type SkinBody, makeSkins } from "../../../../packages/domain/src/skin3d";

/** Sculpts bodies and lays pictures on them away from the page (SC-0197). Each worker does one job. */
onmessage = ({ data }: MessageEvent<{ bodies: SkinBody[]; sides: SideSource[]; size: number }>) => {
  try { postMessage({ skins: makeSkins(data.bodies, data.sides, data.size) }); }
  catch (error) { postMessage({ why: error instanceof Error ? error.message : String(error) }); }
};
