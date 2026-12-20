"""The 3D objects of a document (FEAT-0014, ADR-0043): the API checks them as strictly as the editor and keeps their meshes once in a history."""
import base64
import copy
import json
from pathlib import Path
import struct
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pydantic import ValidationError
from src.main import Layer
from src.scene3d import Scene
from src.vcs import extract_resources, restore_resources

ROOT = Path(__file__).resolve().parents[3]
# The same scene that the TypeScript checks read: both sides must agree on it.
FIXTURE = json.loads((ROOT / 'packages/domain/tests/fixtures/scene3d.json').read_text(encoding='utf-8'))
PICTURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='


def layer(scene=None, kind='image'):
    return {'id': 'object', 'name': '3D object', 'kind': kind, 'x': 0, 'y': 0, 'width': 640, 'height': 480, 'rotation': 0,
            'opacity': 1, 'visible': True, 'locked': False, 'blend': 'source-over', 'fill': '#000000', 'stroke': '#000000',
            'strokeWidth': 0, 'points': [], 'text': '', 'fontSize': 48, 'source': PICTURE,
            'adjustments': {'brightness': 100, 'contrast': 100, 'saturation': 100, 'blur': 0},
            'scene3d': copy.deepcopy(FIXTURE) if scene is None else scene}


def changed(edit):
    scene = copy.deepcopy(FIXTURE)
    edit(scene)
    return scene


class SceneTests(unittest.TestCase):
    def test_the_shared_scene_is_valid(self):
        Scene.model_validate(FIXTURE)
        self.assertEqual(Layer.model_validate(layer()).scene3d.nodes[1].parent, 'n-group')

    def test_a_scene_belongs_only_to_a_picture(self):
        with self.assertRaises(ValidationError):
            Layer.model_validate(layer(kind='rectangle'))

    def test_broken_scenes_are_refused(self):
        broken = {
            'unknown field': lambda s: s.update(script='alert(1)'),
            'parent missing': lambda s: s['nodes'][1].update(parent='nobody'),
            'child before parent': lambda s: s['nodes'].reverse(),
            'repeated id': lambda s: s['nodes'][2].update(id='n-base'),
            'material missing': lambda s: s['nodes'][1].update(material='nothing'),
            'texture missing': lambda s: s['materials'][0]['maps'].update(normal='nothing'),
            'remote texture': lambda s: s['textures'][0].update(source='https://example.com/a.png'),
            'svg texture': lambda s: s['textures'][0].update(source='data:image/svg+xml;base64,PHN2Zy8+'),
            'mesh missing': lambda s: s['nodes'][4]['shape'].update(mesh='nothing'),
            'corner out of range': lambda s: s['meshes'][0].update(indices=base64.b64encode(struct.pack('<3I', 0, 1, 9)).decode()),
            'not a number': lambda s: s['meshes'][0].update(positions=base64.b64encode(struct.pack('<9f', *[float('nan')] * 9)).decode()),
            'odd outline': lambda s: s['nodes'][3]['shape']['outlines'][0].update(points=[0, 0, 1]),
            'quaternion not unit': lambda s: s['nodes'][4].update(rotation=[1, 1, 1, 1]),
            'light and shape': lambda s: s['nodes'][5].update(shape={'type': 'sphere', 'radius': 1, 'segments': 8, 'rings': 8}),
            'camera unknown': lambda s: s['view'].update(camera='nobody'),
            'too fine': lambda s: s['nodes'][2]['shape'].update(segments=100000),
        }
        for name, edit in broken.items():
            with self.subTest(name), self.assertRaises(ValidationError):
                Scene.model_validate(changed(edit))

    def test_a_history_keeps_the_numbers_of_a_mesh_as_one_file(self):
        big = base64.b64encode(struct.pack('<300f', *range(300))).decode()
        document = {'layers': [layer(changed(lambda s: s['meshes'][0].update(positions=big)))]}
        resources = {}
        stored = extract_resources(document, resources)
        positions = stored['layers'][0]['scene3d']['meshes'][0]['positions']
        self.assertRegex(positions, r'^xds-resource:[0-9a-f]{64}\.bin$')
        self.assertEqual(resources[positions.split(':')[1]], base64.b64decode(big))
        # Short numbers stay in the document: a file for each would cost more than it saves.
        self.assertEqual(stored['layers'][0]['scene3d']['meshes'][0]['indices'], FIXTURE['meshes'][0]['indices'])
        self.assertEqual(restore_resources(stored, lambda name: resources[name]), document)

    def test_only_mesh_numbers_become_binary_files(self):
        text = 'A' * 400
        stored = extract_resources({'layers': [{'name': text, 'positions': 1}]}, {})
        self.assertEqual(stored['layers'][0]['name'], text)


if __name__ == '__main__':
    unittest.main()
