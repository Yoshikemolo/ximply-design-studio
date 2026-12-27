import * as THREE from 'three';
import { type CompiledGraph, type MaterialGraph, compileGraph } from '../../domain/src/material-graph';
import { UNTONE } from './unlit';

/** What of a stored material is drawn by code of its own: its nodes (ADR-0046) and its lack of lights (SC-0194). */
export interface SurfaceCode { graph?: MaterialGraph; unlit?: boolean }

const compiled = new WeakMap<MaterialGraph, CompiledGraph>();
/** A graph in the document never changes in place, so it is translated once. */
export function compiledGraph(graph: MaterialGraph): CompiledGraph {
  let known = compiled.get(graph);
  if (!known) compiled.set(graph, (known = compileGraph(graph)));
  return known;
}
const VERTEX = '#include <begin_vertex>\n  xdsPlace = position;\n  xdsNormal = normal;\n  xdsUv = uv;';
const VARYINGS = 'varying vec3 xdsPlace;\nvarying vec3 xdsNormal;\nvarying vec2 xdsUv;\n';
const START = `
  XdsAt xdsAt;
  vec3 xdsPx = dFdx(xdsPlace), xdsPy = dFdy(xdsPlace);
  xdsAt.place = vec4(xdsPlace, length(abs(xdsPx) + abs(xdsPy)));
  xdsAt.normal = xdsNormal;
  xdsAt.uv = xdsUv;
  #ifdef FLAT_SHADED
    xdsAt.facing = 1.0 - abs(dot(normalize(vViewPosition), normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)))));
  #else
    xdsAt.facing = 1.0 - abs(dot(normalize(vViewPosition), normalize(vNormal)));
  #endif
  XdsSurface xds = XdsSurface(vec3(1.0), 0.0, 1.0, vec3(0.0), 1.0, 1.0, 1.0);
`;
const ONCE = '  xdsSurface(xdsAt, true, xds);\n';
/** The height here and one pixel to each side, for its relief. */
const THRICE = `
  vec3 xdsRise = vec3(0.0);
  {
    vec2 ux = dFdx(xdsUv), uy = dFdy(xdsUv);
    for (int k = 0; k < xdsCounts.z; k++) {
      XdsAt side = xdsAt;
      if (k == 1) { side.place.xyz += xdsPx; side.uv += ux; }
      if (k == 2) { side.place.xyz += xdsPy; side.uv += uy; }
      float height = xdsSurface(side, k == 0, xds);
      if (k == 0) xdsRise.x = height; else if (k == 1) xdsRise.y = height; else xdsRise.z = height;
    }
  }
`;
/** The slope of the height bends the light, in the sizes of the piece as it is seen. */
const RELIEF = `
  {
    vec3 vx = dFdx(-vViewPosition), vy = dFdy(-vViewPosition);
    float scale = (length(vx) + length(vy)) / max(length(xdsPx) + length(xdsPy), 1e-9);
    vec2 rise = (xdsRise.yz - xdsRise.x) * scale;
    vec3 r1 = cross(vy, normal), r2 = cross(normal, vx);
    float det = dot(vx, r1) * faceDirection;
    vec3 bent = abs(det) * normal - sign(det) * (rise.x * r1 + rise.y * r2);
    if (dot(bent, bent) > 1e-30) normal = normalize(bent);
  }
`;
/** Corners of a cube, cells around one, and places the height is asked for. */
const COUNTS = { value: new THREE.Vector3(8, 27, 3) };
function put(text: string, at: string, by: string): string {
  if (!text.includes(at)) throw new Error('The shader of three.js has changed: ' + at);
  return text.replace(at, () => by);
}
/** The values each material draws with. Three.js keeps the first holder it was given with the shader, so it is always the same one. */
const holders = new WeakMap<THREE.Material, { value: THREE.Vector4[] }>();
/** Joins the code of a material to the physical shader of three.js. */
export function dressSurface(material: THREE.MeshPhysicalMaterial, { graph, unlit = false }: SurfaceCode, exposure: { value: number }): void {
  const made = graph && compiledGraph(graph), values = holders.get(material) ?? { value: [] }, gives = (name: string) => !!made?.outputs.includes(name);
  holders.set(material, values);
  if (made) values.value = made.values.map((four) => new THREE.Vector4(...four));
  material.userData['unlit'] = unlit;
  material.userData['nodes'] = !!graph;
  material.customProgramCacheKey = () => (unlit ? 'xds-unlit' : '') + (made?.code ?? '');
  material.onBeforeCompile = (shader) => {
    let text = shader.fragmentShader;
    if (made) {
      shader.uniforms['xdsValues'] = values;
      shader.uniforms['xdsCounts'] = COUNTS;
      shader.vertexShader = put(put(shader.vertexShader, 'void main() {', VARYINGS + 'void main() {'), '#include <begin_vertex>', VERTEX);
      text = put(text, 'void main() {', VARYINGS + made.code + 'void main() {');
      text = put(text, '#include <color_fragment>', '#include <color_fragment>\n' + START + (gives('height') ? THRICE : ONCE) + (gives('color') ? '  diffuseColor.rgb *= max(xds.color, 0.0);\n' : '') + (gives('opacity') ? '  diffuseColor.a *= clamp(xds.opacity, 0.0, 1.0);\n' : ''));
      if (gives('roughness')) text = put(text, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = clamp(xds.roughness, 0.0, 1.0);');
      if (gives('metalness')) text = put(text, '#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor = clamp(xds.metalness, 0.0, 1.0);');
      if (gives('height')) text = put(text, '#include <normal_fragment_maps>', '#include <normal_fragment_maps>' + RELIEF);
      if (gives('glow')) text = put(text, '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += max(xds.glow, 0.0);');
      if (gives('clearcoat')) text = put(text, '#include <lights_physical_fragment>', put(THREE.ShaderChunk.lights_physical_fragment, 'material.clearcoat = clearcoat;', 'material.clearcoat = clearcoat * clamp(xds.clearcoat, 0.0, 1.0);'));
      if (gives('transmission')) text = put(text, '#include <transmission_fragment>', put(THREE.ShaderChunk.transmission_fragment, 'material.transmission = transmission;', 'material.transmission = transmission * clamp(xds.transmission, 0.0, 1.0);'));
    }
    if (unlit) {
      shader.uniforms['xdsExposure'] = exposure;
      text = put(put(text, 'void main() {', UNTONE + 'void main() {'), '#include <opaque_fragment>', 'outgoingLight = xdsUntone(diffuseColor.rgb);\n#include <opaque_fragment>');
    }
    shader.fragmentShader = text;
  };
}
