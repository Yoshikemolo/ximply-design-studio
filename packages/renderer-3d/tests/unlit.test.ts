// @vitest-environment happy-dom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PRIMITIVES, emptyScene, newMaterial, newNode, validScene } from '../../domain/src/scene3d';
import { Stage } from '../src/stage';
import { dressSurface } from '../src/surface-shader';
import { unlitForFile } from '../src/unlit';

/** SC-0194: a picture in the scene shows its own colours. The numbers on the screen are checked in a browser. */
const picture = 'data:image/png;base64,iVBORw0KGgo=';
const scene = (type: 'plane' | 'box', more: object = {}) => ({ ...emptyScene(), textures: [{ id: 't', name: 'T', source: picture }], materials: [newMaterial('m', 'M', { unlit: true, maps: { color: 't' }, ...more })], nodes: [newNode('n', 'N', { shape: PRIMITIVES[type] as never, material: 'm' })] });
const body = (stage: Stage) => (stage.object('n') as THREE.Mesh).material as THREE.MeshPhysicalMaterial;

describe('materials without lights', () => {
  it('are stored as an optional switch', () => {
    expect([validScene(scene('plane')), validScene(scene('plane', { unlit: false })), validScene(scene('plane', { unlit: 'yes' })), validScene(scene('plane', { unlit: null }))]).toEqual([true, true, false, false]);
  });
  it('write their own colours and share the exposure of the view', () => {
    const material = new THREE.MeshPhysicalMaterial(), exposure = { value: 2 }, shader = () => ({ uniforms: {} as Record<string, unknown>, fragmentShader: THREE.ShaderLib.physical.fragmentShader });
    dressSurface(material, { unlit: true }, exposure);
    const lone = shader();
    material.onBeforeCompile(lone as never, null as never);
    expect([lone.uniforms['xdsExposure'], /outgoingLight = xdsUntone\(diffuseColor\.rgb\);\s*#include <opaque_fragment>/.test(lone.fragmentShader), lone.fragmentShader.includes('vec3 xdsUntone(')]).toEqual([exposure, true, true]);
    const key = material.customProgramCacheKey();
    dressSurface(material, {}, exposure);
    const usual = shader();
    material.onBeforeCompile(usual as never, null as never);
    expect([usual.fragmentShader === THREE.ShaderLib.physical.fragmentShader, material.customProgramCacheKey() === key]).toEqual([true, false]);
  });
  it('do not let one side of a picture show on the other, unless it repeats or covers a body', () => {
    const stage = new Stage(), wrap = () => body(stage).map!.wrapS;
    stage.update(scene('plane'));
    expect(wrap()).toBe(THREE.ClampToEdgeWrapping);
    stage.update(scene('plane', { repeat: [2, 1] }));
    expect(wrap()).toBe(THREE.RepeatWrapping);
    const flat = scene('plane');
    stage.update(flat);
    stage.update({ ...flat, nodes: [{ ...flat.nodes[0], shape: PRIMITIVES.box as never }] });
    expect(wrap()).toBe(THREE.RepeatWrapping);
  });
  it('go to a file as glTF knows them', () => {
    const stage = new Stage();
    stage.update(scene('plane'));
    const map = body(stage).map;
    unlitForFile(stage.root);
    expect(body(stage)).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(body(stage).map).toBe(map);
  });
});
