import * as THREE from 'three';

/**
 * A material without lights shows its colours as they are, as a picture on the page does (SC-0194).
 * The view passes everything through the film tone of three.js at the end, so what is written here
 * is the colour that tone turns into the wanted one: the same steps, backwards.
 */
const UNTONE = `
uniform float xdsExposure;
vec3 xdsUntone(vec3 shown) {
  const mat3 into = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 outOf = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  vec3 y = clamp(inverse(outOf) * clamp(shown, 0.0, 1.0), 0.0, 1.0);
  vec3 a = 1.0 - 0.983729 * y, b = 0.0245786 - 0.4329510 * y, c = -0.000090537 - 0.238081 * y;
  return inverse(into) * ((-b + sqrt(b * b - 4.0 * a * c)) / (2.0 * a)) * 0.6 / max(xdsExposure, 1e-4);
}
`;
/** Sets a material to ignore the lights, or to take them again. The exposure is shared with the view. */
export function setUnlit(material: THREE.MeshPhysicalMaterial, unlit: boolean, exposure: { value: number }): void {
  material.userData['unlit'] = unlit;
  material.customProgramCacheKey = () => (unlit ? 'xds-unlit' : '');
  material.onBeforeCompile = (shader) => {
    if (!unlit) return;
    shader.uniforms['xdsExposure'] = exposure;
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', UNTONE + 'void main() {').replace('#include <opaque_fragment>', 'outgoingLight = xdsUntone(diffuseColor.rgb);\n#include <opaque_fragment>');
  };
}
/** The same material for a file, where glTF knows it as one without lights. */
export function unlitForFile(root: THREE.Object3D): void {
  const made = new Map<THREE.Material, THREE.MeshBasicMaterial>();
  root.traverse((item) => {
    if (!(item instanceof THREE.Mesh) || !(item.material as THREE.Material).userData['unlit']) return;
    const from = item.material as THREE.MeshPhysicalMaterial;
    if (!made.has(from)) made.set(from, new THREE.MeshBasicMaterial({ name: from.name, color: from.color, map: from.map, alphaMap: from.alphaMap, opacity: from.opacity, transparent: from.transparent, side: from.side }));
    item.material = made.get(from)!;
  });
}
