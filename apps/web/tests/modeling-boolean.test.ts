// @vitest-environment happy-dom
import '@angular/compiler';
import { Injector, runInInjectionContext, ɵChangeDetectionScheduler as Scheduler, ɵINJECTOR_SCOPE as SCOPE } from '@angular/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { EditorService } from '../src/app/editor.service';
import { ModelingService } from '../src/app/modeling.service';
import { translate } from '../src/app/i18n';
import type { Feature3D } from '../../../packages/domain/src/part3d';
import { PRIMITIVES, emptyScene, newNode } from '../../../packages/domain/src/scene3d';
import { packNumbers } from '../../../packages/domain/src/space3d';

/** SC-0175: combining pieces never loses one when the solid kernel cannot do it. */
const built = { positions: packNumbers([0, 0, 0, 1, 0, 0, 0, 1, 0]), normals: packNumbers([0, 0, 1, 0, 0, 1, 0, 0, 1]), indices: packNumbers([0, 1, 2], 'index'), lines: '' };
function workspace(code?: string) {
  const editor = new EditorService(), injector = Injector.create({ providers: [{ provide: SCOPE, useValue: 'root' }, { provide: Scheduler, useValue: { notify() {}, runningTick: false } }] });
  const modeling = runInInjectionContext(injector, () => new ModelingService(editor));
  modeling.commit({ ...emptyScene(), nodes: ['a', 'b', 'c'].map((id) => newNode(id, id, { shape: PRIMITIVES.box })) });
  // The last piece is the one that fails, when one does.
  (modeling as unknown as { kernel: unknown }).kernel = { buildPart: async (features: Feature3D[]) => ({ ...built, errors: code ? [{ feature: features.at(-1)!.id, code, message: '' }] : [] }) };
  modeling.pick('a'); modeling.pick('b', true); modeling.pick('c', true);
  return modeling;
}
beforeEach(() => localStorage.clear());

describe('booleans in the 3D workspace', () => {
  it('leaves one part when every piece can be combined', async () => {
    const modeling = workspace();
    await modeling.combine('union');
    expect(modeling.scene().nodes.map((node) => [node.id, node.shape?.type])).toEqual([['a', 'part']]);
  });
  it('keeps every piece as it was, chosen, and says why when one fails', async () => {
    for (const code of ['empty-result', 'nothing-to-cut', 'open-mesh', 'mesh-too-large', 'unsupported-placement', 'invalid-result', 'kernel']) {
      const modeling = workspace(code), before = modeling.layer()!.scene3d;
      await modeling.combine('subtract');
      expect(modeling.layer()!.scene3d).toBe(before);
      expect(modeling.selection()).toEqual(['a', 'b', 'c']);
      expect(modeling.message()).not.toBe('');
      expect(translate(modeling.message(), 'es')).not.toBe(modeling.message());
      expect(modeling.busy()).toBe('');
      expect(modeling.partErrors()).toEqual({});
    }
  });
});
