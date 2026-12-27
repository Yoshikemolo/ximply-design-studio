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

    def test_the_shared_scene_holds_a_part_and_a_divided_layout(self):
        scene = Scene.model_validate(FIXTURE)
        part = next(node for node in scene.nodes if node.id == 'n-part').shape
        self.assertEqual((part.type, part.rollback, len(part.features)), ('part', 1, 10))
        self.assertEqual(part.meshes(), ['g-part'])
        self.assertEqual(len(base64.b64decode(scene.meshes[-1].lines)) % 24, 0)
        self.assertEqual(scene.nodes[-1].shape.type, 'icoSphere')
        self.assertEqual((scene.layout.split, scene.layout.main, scene.layout.panes[0].shading, scene.layout.panes[1].shading), ('columns', 1, 'wire', None))

    def test_broken_parts_and_layouts_are_refused(self):
        part = lambda s: next(node for node in s['nodes'] if node['id'] == 'n-part')['shape']
        features = lambda s: part(s)['features']
        broken = {
            'rollback past the end': lambda s: part(s).update(rollback=11),
            'repeated feature': lambda s: features(s)[1].update(id='f-base'),
            'edge query names a later feature': lambda s: features(s)[2]['edges'].update(feature='f-ring'),
            'edge query names nothing': lambda s: features(s)[2]['edges'].update(feature='nobody'),
            'unknown feature': lambda s: features(s).append({'id': 'f-x', 'name': 'X', 'suppressed': False, 'type': 'loft'}),
            'feature without a name': lambda s: features(s)[0].update(name=''),
            'normal not unit': lambda s: features(s)[0]['plane'].update(normal=[0, 2, 0]),
            'x axis off the plane': lambda s: features(s)[0]['plane'].update(xAxis=[0, 1, 0]),
            'unknown operation': lambda s: features(s)[0].update(operation='xor'),
            'draft too steep': lambda s: features(s)[0].update(draft=90),
            'odd picked points': lambda s: features(s)[3]['edges'].update(points=[0, 0]),
            'pattern of one': lambda s: features(s)[6].update(count=1),
            'short matrix': lambda s: features(s)[1].update(matrix=[1, 0, 0]),
            'unknown body': lambda s: features(s)[1].update(shape={'type': 'capsule', 'radius': 1}),
            'body mesh missing': lambda s: features(s)[1].update(shape={'type': 'mesh', 'mesh': 'nothing'}),
            'part mesh missing': lambda s: part(s).update(mesh='nothing'),
            'unknown field in a feature': lambda s: features(s)[0].update(script='x'),
            'thread without pitch': lambda s: features(s)[8].update(pitch=0),
            'thread of negative length': lambda s: features(s)[8].update(length=-0.01),
            'thread without depth': lambda s: features(s)[8].update(depth=0),
            'thread with null depth': lambda s: features(s)[8].update(depth=None),
            'thread on two points': lambda s: features(s)[8]['edges'].update(points=[0, 0, 0, 1, 1, 1]),
            'thread on all edges': lambda s: features(s)[8].update(edges={'kind': 'all'}),
            'thread of unknown turn': lambda s: features(s)[8].update(turn='both'),
            'thread side not a flag': lambda s: features(s)[8].update(external='yes'),
            'thread side missing': lambda s: features(s)[8].pop('external'),
            'loft of one section': lambda s: features(s)[9].update(sections=features(s)[9]['sections'][:1]),
            'loft section of two points': lambda s: features(s)[9]['sections'][0].update(points=[0, 0, 1, 1]),
            'loft ruled not a flag': lambda s: features(s)[9].update(ruled='yes'),
            'loft plane askew': lambda s: features(s)[9]['sections'][1]['plane'].update(xAxis=[0, 1, 0]),
            'loft of unknown operation': lambda s: features(s)[9].update(operation='xor'),
            'lines not in pairs': lambda s: s['meshes'][-1].update(lines=base64.b64encode(struct.pack('<3f', 0, 0, 0)).decode()),
            'lines not numbers': lambda s: s['meshes'][-1].update(lines=base64.b64encode(struct.pack('<6f', *[float('inf')] * 6)).decode()),
            'panes do not fit the split': lambda s: s['layout'].update(split='quad'),
            'main view outside': lambda s: s['layout'].update(main=2),
            'unknown shading': lambda s: s['layout']['panes'][0].update(shading='toon'),
            'null shading': lambda s: s['layout']['panes'][0].update(shading=None),
            'pane without a name': lambda s: s['layout']['panes'][0].update(name=''),
            'pane camera unknown': lambda s: s['layout']['panes'][1]['view'].update(camera='nobody'),
            'ico sphere too fine': lambda s: s['nodes'][-1]['shape'].update(detail=7),
            'ico sphere without radius': lambda s: s['nodes'][-1]['shape'].update(radius=0),
        }
        for name, edit in broken.items():
            with self.subTest(name), self.assertRaises(ValidationError):
                Scene.model_validate(changed(edit))

    def test_a_part_may_use_another_as_a_body(self):
        features = lambda s: next(node for node in s['nodes'] if node['id'] == 'n-part')['shape']['features']
        box = {'id': 'f-in', 'name': 'Inner', 'suppressed': False, 'type': 'body', 'shape': {'type': 'box', 'size': [1, 1, 1]},
               'matrix': [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 'operation': 'new'}
        holding = lambda inner: {**box, 'shape': {'type': 'part', 'features': inner}}
        fillet = {'id': 'f-round', 'name': 'Round', 'suppressed': False, 'type': 'fillet', 'edges': {'kind': 'feature', 'feature': 'f-in'}, 'radius': 0.1}
        nested = lambda times, inner: inner if times == 0 else nested(times - 1, holding([inner]))
        with_body = lambda shape: changed(lambda s: features(s)[1].update(shape=shape))
        stored = {**box, 'shape': {'type': 'mesh', 'mesh': 'g-part'}}
        scene = Scene.model_validate(with_body({'type': 'part', 'features': [box, fillet, {**stored, 'id': 'f-mesh'}]}))
        self.assertEqual(next(node for node in scene.nodes if node.id == 'n-part').shape.meshes(), ['g-part', 'g-part'])
        # The list of the part is the first of eight lists of features.
        Scene.model_validate(with_body(nested(7, box)['shape']))
        many = [holding([{**box, 'id': f'f-{index}'} for index in range(200)]) | {'id': f'p-{part}'} for part in range(5)]
        for name, shape in {
            'no features': {'type': 'part', 'features': []},
            'repeated feature': {'type': 'part', 'features': [box, box]},
            'edge query names a later feature': {'type': 'part', 'features': [fillet, box]},
            'unknown field': {'type': 'part', 'features': [box], 'mesh': 'g-part'},
            'inner mesh missing': {'type': 'part', 'features': [{**stored, 'shape': {'type': 'mesh', 'mesh': 'nothing'}}]},
            'too deep': nested(8, box)['shape'],
            'too many features': {'type': 'part', 'features': many},
        }.items():
            with self.subTest(name), self.assertRaises(ValidationError):
                Scene.model_validate(with_body(shape))

    def test_a_thread_takes_the_iso_depth_or_a_given_one(self):
        thread = lambda s: next(node for node in s['nodes'] if node['id'] == 'n-part')['shape']['features'][8]
        part = lambda scene: next(node for node in scene.nodes if node.id == 'n-part').shape
        default = part(Scene.model_validate(FIXTURE)).features[8]
        self.assertEqual((default.type, default.depth, default.external, default.turn, default.edges.points), ('thread', None, True, 'right', [0.25, 0.05, 0]))
        given = part(Scene.model_validate(changed(lambda s: thread(s).update(depth=0.001, external=False, turn='left')))).features[8]
        self.assertEqual((given.depth, given.external, given.turn), (0.001, False, 'left'))

    def test_an_ico_sphere_has_a_radius_and_a_detail_up_to_six(self):
        def ico(**shape):
            node = {**copy.deepcopy(FIXTURE['nodes'][1]), 'id': 'n-ico-test', 'parent': None, 'shape': {'type': 'icoSphere', 'radius': 0.5, 'detail': 3, **shape}}
            return changed(lambda s: s['nodes'].append(node))
        self.assertEqual(Scene.model_validate(ico()).nodes[-1].shape.detail, 3)
        for shape in ({'detail': 7}, {'detail': -1}, {'detail': 2.5}, {'radius': 0}, {'segments': 8}):
            with self.subTest(shape), self.assertRaises(ValidationError):
                Scene.model_validate(ico(**shape))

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
            'glow too strong': lambda s: s['world']['effects'].update(bloom=4),
            'panorama unknown': lambda s: s['world'].update(picture='nothing'),
            'panorama light without a picture': lambda s: (s['world'].pop('picture'), s['world'].update(environment='picture')),
            'unknown light around': lambda s: s['world'].update(environment='hdr'),
            'darkness below none': lambda s: s['world']['effects'].update(occlusion=-0.1),
            'ground not a flag': lambda s: s['world']['effects'].update(ground=1),
            'effect unknown': lambda s: s['world']['effects'].update(grain=0.5),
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

    def test_material_graphs_are_checked_as_in_the_editor(self):
        cases = json.loads((Path(__file__).parents[3] / 'packages/domain/tests/fixtures/material-graphs.json').read_text(encoding='utf-8'))
        for name, graph in cases['valid'].items():
            with self.subTest(name):
                scene = Scene.model_validate(changed(lambda s, graph=graph: s['materials'][0].update(graph=graph)))
                self.assertEqual(scene.model_dump(exclude_unset=True)['materials'][0]['graph'], graph)
        for name, graph in {**cases['invalid'], 'null': None}.items():
            with self.subTest(name), self.assertRaises(ValidationError):
                Scene.model_validate(changed(lambda s, graph=graph: s['materials'][0].update(graph=graph)))

    def test_a_material_without_lights_is_kept(self):
        scene = Scene.model_validate(changed(lambda s: s['materials'][0].update(unlit=True)))
        self.assertIs(scene.model_dump(exclude_unset=True)['materials'][0]['unlit'], True)
        for value in (None, 'yes', 1):
            with self.subTest(value=value), self.assertRaises(ValidationError):
                Scene.model_validate(changed(lambda s, value=value: s['materials'][0].update(unlit=value)))

    def test_a_deformation_and_modifiers_are_checked_as_in_the_editor(self):
        at = next(i for i, node in enumerate(FIXTURE['nodes']) if node.get('shape'))
        bare = next(i for i, node in enumerate(FIXTURE['nodes']) if not node.get('shape'))
        lattice = {'kind': 'ffd2', 'count': [2, 2, 2], 'min': [0, 0, 0], 'max': [1, 1, 1], 'points': [0.5] * 24, 'subdivide': 0, 'on': True}
        divide = {'id': 'a', 'on': True, 'render': 2, 'options': {'how': 'subdivide', 'levels': 1, 'smooth': True, 'angle': None, 'corners': False, 'limit': True}}
        collapse = {'id': 'b', 'on': False, 'options': {'how': 'simplify', 'by': 'collapse', 'ratio': 0.5, 'symmetry': None, 'triangulate': False}}
        planar = {'id': 'c', 'on': True, 'options': {'how': 'simplify', 'by': 'planar', 'angle': 5, 'all': False}}
        back = {'id': 'd', 'on': True, 'options': {'how': 'simplify', 'by': 'unsubdivide', 'iterations': 2}}
        scene = Scene.model_validate(changed(lambda s: s['nodes'][at].update(deform=lattice, modifiers=[divide, collapse, planar, back])))
        kept = scene.model_dump(exclude_unset=True)['nodes'][at]
        self.assertEqual((kept['deform'], kept['modifiers']), (lattice, [divide, collapse, planar, back]))
        wrong = [{'deform': {**lattice, 'points': [0.5] * 27}}, {'deform': {**lattice, 'max': [1, 0, 1]}}, {'deform': {**lattice, 'kind': 'ffd3'}}, {'modifiers': []}, {'modifiers': [divide, divide]},
                 {'modifiers': [{**planar, 'render': 1}]}, {'modifiers': [{**divide, 'render': 7}]}, {'modifiers': [{**divide, 'other': 1}]}, {'modifiers': [{**collapse, 'options': {**collapse['options'], 'ratio': 0}}]},
                 {'modifiers': [{**planar, 'options': {**planar['options'], 'angle': 90}}]}, {'modifiers': [{**planar, 'id': f'm{i}'} for i in range(9)]}]
        for fields in wrong:
            with self.subTest(fields=fields), self.assertRaises(ValidationError):
                Scene.model_validate(changed(lambda s, fields=fields: s['nodes'][at].update(fields)))
        with self.assertRaises(ValidationError):
            Scene.model_validate(changed(lambda s: s['nodes'][bare].update(modifiers=[divide])))

    def test_polygons_of_a_mesh_are_checked_as_in_the_editor(self):
        def pack(kind, *values):
            return base64.b64encode(struct.pack(f'<{len(values)}{kind}', *values)).decode()
        square = {'points': pack('f', 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0), 'sizes': pack('I', 4), 'corners': pack('I', 0, 1, 2, 3), 'edges': ''}
        scene = Scene.model_validate(changed(lambda s: s['meshes'][0].update(polygons=square)))
        self.assertEqual(scene.meshes[0].polygons.model_dump(), square)
        point = {'points': pack('f', 1, 2, 3), 'sizes': '', 'corners': '', 'edges': ''}
        Scene.model_validate(changed(lambda s: s['meshes'].append({'id': 'g-point', 'positions': '', 'indices': '', 'polygons': point})))
        with self.assertRaises(ValidationError):
            Scene.model_validate(changed(lambda s: s['meshes'].append({'id': 'g-empty', 'positions': '', 'indices': ''})))
        with self.assertRaises(ValidationError):
            Scene.model_validate(changed(lambda s: s['meshes'].append({'id': 'g-undrawn', 'positions': '', 'indices': '', 'polygons': square})))
        wrong = {
            'a point that is not there': {'corners': pack('I', 0, 1, 2, 9)},
            'a face of two points': {'sizes': pack('I', 2, 2)},
            'a face through one point twice': {'corners': pack('I', 0, 1, 1, 3)},
            'corners left over': {'sizes': pack('I', 3)},
            'corners missing': {'sizes': pack('I', 5)},
            'an edge from a point to itself': {'edges': pack('I', 1, 1)},
            'half an edge': {'edges': pack('I', 1)},
            'an edge to nowhere': {'edges': pack('I', 0, 4)},
            'a place that is not a number': {'points': pack('f', *[float('nan')] * 12)},
            'no point': {'points': ''},
            'a size beyond the list': {'sizes': pack('I', 4294967295)},
            'an unknown field': {'colors': ''},
        }
        for name, part in wrong.items():
            with self.subTest(name), self.assertRaises(ValidationError):
                Scene.model_validate(changed(lambda s, part=part: s['meshes'][0].update(polygons={**square, **part})))

    def test_a_history_keeps_the_polygons_of_a_mesh_as_files_too(self):
        big = base64.b64encode(struct.pack('<300f', *range(300))).decode()
        document = {'layers': [layer(changed(lambda s: s['meshes'][0].update(polygons={'points': big, 'sizes': '', 'corners': '', 'edges': ''})))]}
        resources = {}
        stored = extract_resources(document, resources)
        self.assertRegex(stored['layers'][0]['scene3d']['meshes'][0]['polygons']['points'], r'^xds-resource:[0-9a-f]{64}\.bin$')
        self.assertEqual(restore_resources(stored, lambda name: resources[name]), document)

    def test_only_mesh_numbers_become_binary_files(self):
        text = 'A' * 400
        stored = extract_resources({'layers': [{'name': text, 'positions': 1}]}, {})
        self.assertEqual(stored['layers'][0]['name'], text)


if __name__ == '__main__':
    unittest.main()
