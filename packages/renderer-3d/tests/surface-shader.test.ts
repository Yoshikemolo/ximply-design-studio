// @vitest-environment happy-dom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { READY_MATERIALS } from '../../domain/src/material-library';
import { changeNode } from '../../domain/src/material-graph';
import { emptyScene, newMaterial, newNode, PRIMITIVES, validScene } from '../../domain/src/scene3d';
import { Stage } from '../src/stage';
import { dressSurface } from '../src/surface-shader';
import { swatchScene } from '../src/swatch';

/** SC-0195: how the pattern of a material joins the shader of three.js. */
const shader = () => ({ uniforms: {} as Record<string, { value: THREE.Vector4[] }>, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader });
const compile = (material: THREE.Material) => { const text = shader(); material.onBeforeCompile(text as never, null as never); return text; };
const ready = (id: string) => READY_MATERIALS.find((item) => item.id === id)!;

describe('the shader of a graph', () => {
  it('finds its places in the shader of three.js for every ready material', () => {
    for (const { id, graph } of READY_MATERIALS) if (graph) {
      const material = new THREE.MeshPhysicalMaterial();
      dressSurface(material, { graph }, { value: 1 });
      const { fragmentShader, vertexShader, uniforms } = compile(material);
      expect([id, /xdsSurface\((xdsAt, true|side, k == 0), xds\)/.test(fragmentShader), vertexShader.includes('xdsPlace = position'), uniforms['xdsValues'].value.length > 0]).toEqual([id, true, true, true]);
    }
  });
  it('gives new values to a shader already made', () => {
    // Two marbles are built alike: three.js draws the second with the program of the first and asks nothing.
    const material = new THREE.MeshPhysicalMaterial(), one = ready('marble-carrara').graph!, other = ready('marble-green').graph!;
    dressSurface(material, { graph: one }, { value: 1 });
    const key = material.customProgramCacheKey(), { uniforms } = compile(material), before = uniforms['xdsValues'].value.map((four) => four.toArray());
    dressSurface(material, { graph: other }, { value: 1 });
    expect(material.customProgramCacheKey()).toBe(key);
    expect(uniforms['xdsValues'].value.map((four) => four.toArray())).not.toEqual(before);
    const wide = changeNode(other, other.nodes.find((node) => node.kind === 'coordinates')!.id, { size: 7 });
    dressSurface(material, { graph: wide }, { value: 1 });
    expect(uniforms['xdsValues'].value.some((four) => four.toArray().includes(7))).toBe(true);
  });
  it('comes and goes with the material in a stage', () => {
    const stage = new Stage(), scene = (graph?: object) => ({ ...emptyScene(), materials: [newMaterial('m', 'M', graph ? { graph: graph as never } : {})], nodes: [newNode('n', 'N', { shape: PRIMITIVES.box, material: 'm' })] });
    const key = () => ((stage.object('n') as THREE.Mesh).material as THREE.Material).customProgramCacheKey();
    stage.update(scene(ready('oak').graph));
    expect(key().length).toBeGreaterThan(1000);
    stage.update(scene());
    expect(key()).toBe('');
  });
  it('is shown on a ball, with squares behind what lets light through', () => {
    const picture = (id: string) => { const { name, look, graph } = ready(id); return swatchScene(newMaterial(id, name, { ...look, ...(graph ? { graph } : {}) })); };
    expect([picture('glass-frosted'), picture('oak')].map((scene) => [validScene(scene), scene.nodes.length])).toEqual([[true, 2], [true, 1]]);
  });
});
