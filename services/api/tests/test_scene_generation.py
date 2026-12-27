"""Generate 3D object from selection (SC-0174): the format the model answers in, and the route.

The oracles are hand-written: the skill's own example, the defaults the skill promises, and
answers that break one rule each. No test reaches a real provider.
"""
import base64
import copy
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from src import scene_generation
from src.identity import IdentityError, TokenVerifier
from src.main import FileDocumentRepository, create_app
from src.agent_tools import surface_like
from src.scene_generation import DRAWN, MAX_DEPTH, MAX_PIECES, SKILL_PATH, Study, close_instruction, generation_from, generation_instruction, part_instruction, skill_text, study_from, study_instruction, views_instruction
from tests.support import CONFIG, NOW, FakeKeycloak, jwks, licensed, token
from tests.test_providers import ADAPTERS, TOKENS, HostCase

PNG = b'\x89PNG\r\n\x1a\n' + b'pixels'
DATA_URL = 'data:image/png;base64,' + base64.b64encode(PNG).decode()
SECRET = 'sk-test-' + 'a' * 40


def example() -> dict:
    """The complete example of the skill before this one, in version 2 of the format, which is still read."""
    text = SKILL_PATH.with_name('scene3d-from-drawing.v3.md').read_text(encoding='utf-8').split('## Example', 1)[1].split('## What to take from the user', 1)[0]
    return json.loads(text[text.index('{'):text.rindex('}') + 1])


def sculpted() -> dict:
    """The complete example the skill gives the model now."""
    text = skill_text().split('## Example', 1)[1].split('## What to take from the user', 1)[0]
    return json.loads(text[text.index('{'):text.rindex('}') + 1])


def minimal(**piece) -> dict:
    return {'format': 'xds-scene3d-generation', 'version': 1, 'name': 'Thing', 'pieces': [{'id': 'a', 'name': 'A', **piece}]}


def refused(test: unittest.TestCase, value) -> IdentityError:
    with test.assertRaises(IdentityError) as caught:
        generation_from(json.dumps(value) if not isinstance(value, str) else value)
    test.assertEqual(502, caught.exception.status)
    return caught.exception


class FormatTests(unittest.TestCase):
    def test_the_example_of_the_skill_is_valid_and_gets_the_promised_defaults(self):
        generation = generation_from(json.dumps(example()))
        self.assertEqual('Round table', generation['name'])
        self.assertEqual(['base', 'leg', 'tabletop', 'badge', 'foot'], [piece['id'] for piece in generation['pieces']])
        self.assertEqual({'id': 'top', 'name': 'Red lacquer', 'color': '#b8322c', 'metalness': 0, 'roughness': 0.3, 'opacity': 1, 'emissive': '#000000',
                          'emissiveIntensity': 1, 'transmission': 0, 'doubleSided': False}, generation['materials'][0])
        self.assertEqual({'id': 'base', 'name': 'Base', 'position': [0, 0.01, 0], 'rotation': [0, 0, 0], 'scale': [1, 1, 1], 'pivot': [0, 0, 0],
                          'material': 'steel', 'shape': {'type': 'cylinder', 'top': 0.2, 'bottom': 0.22, 'height': 0.02}}, generation['pieces'][0])
        self.assertEqual({'type': 'lathe', 'profile': [0.03, -0.35, 0.025, 0, 0.03, 0.35], 'angle': 360}, generation['pieces'][1]['shape'])
        self.assertEqual('leg', generation['pieces'][2]['parent'])

    def test_the_skill_names_its_version_and_limits(self):
        text = skill_text()
        self.assertIn('xds-scene3d-generation', text)
        self.assertIn('version 4', text)
        self.assertIn('skill version 7', text)
        self.assertIn('one flat list of plain numbers', text)
        for limit in ('At most 200 pieces, 40 of them sculpts and 24 parts, 64 materials and 16 textures', 'at most 16 levels of links', 'at most 50000', '1 to 160 forms and at most 60 tones'):
            self.assertIn(limit, text)

    def test_the_example_of_a_sculpted_body_is_valid_with_its_defaults(self):
        generation = generation_from(json.dumps(sculpted()))
        body = next(piece for piece in generation['pieces'] if piece['id'] == 'body')['shape']
        self.assertEqual(('sculpt', 6, 1), (body['type'], len(body['forms']), len(body['paint'])))
        self.assertEqual({'op': 'add', 'blend': 0.015, 'mirror': False, 'kind': 'ball', 'at': [0, 0.06, 0.05], 'radii': [0.026, 0.025, 0.028], 'rotation': [0, 0, 0]}, body['forms'][1])
        self.assertEqual({'side': 'front', 'picture': 'front', 'crop': [200, 60, 600, 880], 'mirrored': False}, generation['sides'][0])
        self.assertEqual((True, 0.2), (generation['materials'][0]['projected'], generation['materials'][0]['relief']))

    def test_sculpted_bodies_and_sides_are_bounded_and_of_version_3_only(self):
        limb = {'kind': 'limb', 'path': [0, 0, 0, 0, 1, 0], 'radii': [0.1, 0.1]}
        body = {'type': 'sculpt', 'color': '#ffffff', 'forms': [limb]}
        side = {'side': 'front', 'picture': 'views', 'crop': [0, 0, 100, 100]}
        self.assertEqual('sculpt', generation_from(json.dumps({**minimal(shape=body), 'version': 3, 'sides': [side]}))['pieces'][0]['shape']['type'])
        refused(self, minimal(shape=body))
        refused(self, {**minimal(), 'sides': [side]})
        refused(self, {**minimal(), 'materials': [{'id': 'm', 'name': 'M', 'color': '#ffffff', 'projected': True}]})
        for shape in ({**body, 'forms': []}, {**body, 'forms': [{**limb, 'op': 'carve'}]}, {**body, 'forms': [{**limb, 'radii': [0.1]}]}, {**body, 'forms': [{**limb, 'facing': [0, 0, 0]}]},
                      {**body, 'forms': [limb] * 161}, {**body, 'detail': 500}, {**body, 'forms': [{**limb, 'script': 'x'}]}, {**body, 'forms': [{'kind': 'blob', 'at': [0, 0, 0]}]}, {**body, 'paint': [{'at': [0, 0, 0]}]}):
            refused(self, {**minimal(shape=shape), 'version': 3})
        for seat in ({'on': 'a'}, {'on': 'ghost'}):
            refused(self, {**minimal(shape=body, seat=seat), 'version': 3})
        for wrong in ({**side, 'side': 'bottom'}, {**side, 'picture': 'https://example.test/a.png'}, {**side, 'crop': [950, 0, 100, 100]}):
            refused(self, {**minimal(), 'version': 3, 'sides': [wrong]})

    def test_eyes_of_one_piece_and_places_seen_are_of_version_4_and_bounded(self):
        eye = {'type': 'eye', 'radius': 0.02, 'iris': {'color': '#6a4020'}}
        seen = {'side': 'front', 'picture': 'close', 'at': [400, 300]}
        fourth = {**minimal(shape=eye, seen=seen), 'version': 4}
        [piece] = generation_from(json.dumps(fourth))['pieces']
        self.assertEqual({'type': 'eye', 'radius': 0.02, 'white': '#f4f1ec', 'iris': {'color': '#6a4020', 'size': 0.55, 'ring': '#1a1210'}, 'pupil': {'size': 0.45, 'color': '#050404', 'shape': 'round'},
                          'lights': [], 'gaze': [0, 0], 'threads': 0.5, 'shade': 0.4, 'depth': 0.5}, piece['shape'])
        self.assertEqual(seen, piece['seen'])
        for before in (minimal(shape=eye), minimal(seen=seen), {**minimal(), 'sides': [{'side': 'front', 'picture': 'close', 'crop': [0, 0, 100, 100]}]}):
            refused(self, {**before, 'version': 3})
        for wrong in ({'radius': 0}, {'iris': {}}, {'iris': {'color': '#6a4020', 'size': 2}}, {'pupil': {'shape': 'star'}}, {'lights': [{'at': [0, 0]}]}, {'lights': [{'at': [0, 0], 'size': 0.1}] * 7}, {'gaze': [90, 0]}, {'url': 'x'}):
            refused(self, {**minimal(shape={**eye, **wrong}), 'version': 4})
        for wrong in ({'at': [1200, 0]}, {'picture': 'web'}, {'side': 'below'}):
            refused(self, {**minimal(seen={**seen, **wrong}), 'version': 4})

    def test_marks_lights_lenses_and_what_is_seen_of_an_eye_are_of_version_4_and_bounded(self):
        eye = {'type': 'eye', 'radius': 0.02, 'iris': {'color': '#6a4020'}}
        seen = {'side': 'view', 'picture': 'selection', 'at': [400, 300], 'pupil': [402, 300], 'opening': [390, 300, 395, 290, 405, 290, 410, 300, 405, 310, 395, 310]}
        view = {'side': 'view', 'picture': 'selection', 'crop': [0, 0, 1000, 1000], 'turn': [-30, 5], 'lens': 14}
        mark = {'at': [0, 1, 0], 'seen': [{'side': 'view', 'picture': 'selection', 'at': [500, 20]}]}
        light = {'from': [-40, 50]}
        made = generation_from(json.dumps({**minimal(shape=eye, seen=seen), 'version': 4, 'sides': [view, {**view, 'side': 'view2', 'picture': 'side'}], 'marks': [mark], 'lights': [light]}))
        self.assertEqual((seen, [mark], [{'from': [-40, 50], 'color': '#ffffff', 'strength': 1, 'softness': 0.6}], 14), (made['pieces'][0]['seen'], made['marks'], made['lights'], made['sides'][1]['lens']))
        for before in ({'marks': [mark]}, {'lights': [light]}):
            refused(self, {**minimal(), 'version': 3, **before})
        for wrong in ({'sides': [{**view, 'lens': 80}]}, {'sides': [{'side': 'front', 'picture': 'front', 'crop': [0, 0, 1000, 1000], 'lens': 10}]}, {'marks': [mark] * 61}, {'marks': [{**mark, 'seen': []}]}, {'marks': [{**mark, 'url': 'x'}]},
                      {'lights': [light] * 5}, {'lights': [{'from': [0, 95]}]}, {'lights': [{**light, 'strength': 2}]}, {'lights': [{**light, 'color': 'red'}]}):
            refused(self, {**minimal(), 'version': 4, **wrong})
        for wrong in ({'opening': seen['opening'][:10]}, {'opening': [*seen['opening'], 5]}, {'pupil': [1200, 0]}):
            refused(self, {**minimal(shape=eye, seen={**seen, **wrong}), 'version': 4})
        refused(self, {**minimal(shape={'type': 'sphere', 'radius': 1}, seen=seen), 'version': 4})
        refused(self, {**minimal(shape={**eye, 'depth': 2}), 'version': 4})

    def test_a_view_from_another_angle_says_which_and_each_has_its_own_name(self):
        view = {'side': 'view', 'picture': 'selection', 'crop': [0, 0, 1000, 1000], 'turn': [-30, 11]}
        self.assertEqual([-30, 11], generation_from(json.dumps({**minimal(), 'version': 4, 'sides': [view]}))['sides'][0]['turn'])
        refused(self, {**minimal(), 'version': 3, 'sides': [view]})
        for sides in ([view, view], [{**view, 'turn': [0, 85]}], [{**view, 'turn': [200, 0]}], [{**view, 'side': 'front'}], [{key: value for key, value in view.items() if key != 'turn'}]):
            refused(self, {**minimal(), 'version': 4, 'sides': sides})

    def test_small_forms_and_fine_surfaces_are_of_version_4_and_bounded(self):
        stroke = {'side': 'front', 'picture': 'views', 'path': [10, 10, 20, 30], 'width': 0.01, 'depth': -0.002}
        grain = {'kind': 'fur', 'size': 0.002}
        made = generation_from(json.dumps({**minimal(), 'version': 4, 'strokes': [stroke], 'materials': [{'id': 'm', 'name': 'M', 'color': '#ffffff', 'grain': grain}]}))
        self.assertEqual((stroke, {**grain, 'depth': 0.5}), (made['strokes'][0], made['materials'][0]['grain']))
        for before in ({'strokes': [stroke]}, {'materials': [{'id': 'm', 'name': 'M', 'color': '#ffffff', 'grain': grain}]}):
            refused(self, {**minimal(), 'version': 3, **before})
        for wrong in ({'path': [1, 2, 3]}, {'path': []}, {'path': [0, 0] * 41}, {'path': [0, 1200]}, {'width': 0}, {'side': 'below'}, {'url': 'x'}):
            refused(self, {**minimal(), 'version': 4, 'strokes': [{**stroke, **wrong}]})
        refused(self, {**minimal(), 'version': 4, 'strokes': [stroke] * 201})
        for wrong in ({'kind': 'lava'}, {'size': 0}, {'depth': 2}, {'script': 'x'}):
            refused(self, {**minimal(), 'version': 4, 'materials': [{'id': 'm', 'name': 'M', 'color': '#ffffff', 'grain': {**grain, **wrong}}]})

    def test_only_a_strap_is_seen_along_a_run(self):
        band = {'type': 'band', 'path': [0, 0, 0, 1, 0, 0, 1, 0, 1], 'width': 0.02, 'thickness': 0.003}
        run = {'side': 'front', 'picture': 'views', 'at': [10, 10, 20, 10, 30, 12]}
        self.assertEqual(run, generation_from(json.dumps({**minimal(shape=band, seen=run), 'version': 4}))['pieces'][0]['seen'])
        for piece in ({'seen': run}, {'shape': band, 'seen': {**run, 'at': [10, 10]}}, {'shape': band, 'seen': {**run, 'at': [10, 10, 20]}}):
            refused(self, {**minimal(**piece), 'version': 4})

    def test_every_step_asks_for_the_small_forms_and_the_real_surface(self):
        for text in (study_instruction(''), generation_instruction(''), generation_instruction('', previous='{}')):
            for word in ('hollow', 'fold', 'crease'):
                self.assertIn(word, text)

    def test_joints_are_of_version_4_and_lead_to_earlier_ones(self):
        ball = {'kind': 'ball', 'at': [0, 0, 0], 'radii': [1, 1, 1], 'joint': 'neck'}
        neck, jaw = {'id': 'neck', 'at': [0, 1, 0], 'rotation': [0, 30, 0]}, {'id': 'jaw', 'at': [0, 0, 1], 'on': 'neck'}
        body = {'type': 'sculpt', 'color': '#ffffff', 'forms': [ball], 'joints': [neck, jaw]}
        [piece] = generation_from(json.dumps({**minimal(shape=body), 'version': 4}))['pieces']
        self.assertEqual(('neck', [0, 30, 0], 'neck'), (piece['shape']['forms'][0]['joint'], piece['shape']['joints'][0]['rotation'], piece['shape']['joints'][1]['on']))
        refused(self, {**minimal(shape=body), 'version': 3})
        for wrong in ({'joints': [jaw, neck]}, {'joints': [neck, neck]}, {'joints': [jaw]}, {'joints': []}, {'joints': [neck] + [{'id': f'j{n}', 'at': [0, 0, 0]} for n in range(24)]}):
            refused(self, {**minimal(shape={**body, **wrong}), 'version': 4})

    def test_straps_and_lettering_are_of_version_4_and_bounded(self):
        band = {'type': 'band', 'path': [0, 0, 0, 1, 0, 0, 1, 0, 1], 'width': 0.02, 'thickness': 0.003, 'closed': True}
        words = {'text': '  Nº\t7 ', 'height': 0.01}
        plate = {'type': 'part', 'features': [{'id': 'a', 'type': 'extrude', 'plane': 'front', 'outlines': words, 'depth': 0.001}]}
        for shape in (band, {'type': 'extrude', 'outlines': words, 'depth': 0.1}, plate):
            self.assertEqual(shape['type'], generation_from(json.dumps({**minimal(shape=shape), 'version': 4}))['pieces'][0]['shape']['type'])
            refused(self, {**minimal(shape=shape), 'version': 3})
        made = generation_from(json.dumps({**minimal(shape=plate), 'version': 4}))['pieces'][0]['shape']['features'][0]['outlines']
        self.assertEqual({'text': 'Nº 7', 'height': 0.01, 'font': 'sans', 'bold': True, 'italic': False}, made)
        for wrong in ({'text': ' '}, {'text': 'x' * 61}, {'font': 'https://example.test/a.woff'}, {'height': 0}, {'url': 'x'}):
            refused(self, {**minimal(shape={'type': 'extrude', 'outlines': {**words, **wrong}, 'depth': 0.1}), 'version': 4})
        refused(self, {**minimal(shape={**band, 'path': [0, 0, 0, 1, 0, 0]}), 'version': 4})

    def test_details_are_named_and_each_review_says_what_it_looks_at(self):
        study = Study(notes='x', close='the head', parts=[{'name': 'Ear', 'crop': [0, 0, 100, 100]}, {'name': 'Buckle', 'crop': [0, 0, 50, 50]}])
        self.assertIn('Image 2 ("details") shows parts of image 1 larger, in cells from left to right and from top to bottom: 1, Ear; 2, Buckle.', views_instruction('', study=study, details=True))
        self.assertIn('Image 3 ("details")', close_instruction('', study, True))
        text = generation_instruction('', ['side'], '{}', study, True, True, True, ['ends', 'fittings'])
        for words in ('Image 3 ("close")', 'Image 4 ("details")', 'Image 5 shows what the editor built', 'Image 6 shows the same result from close', '- THE ENDS', '- WHAT IT WEARS'):
            self.assertIn(words, text)
        self.assertNotIn('THE WHOLE:', text)

    def test_every_step_keeps_the_pose_of_the_picture_unless_the_user_asks(self):
        for text in (study_instruction(''), views_instruction(''), generation_instruction(''), generation_instruction('', previous='{}')):
            self.assertIn('pose', text)
            self.assertRegex(text, r'unless\s+the\s+(instruction\s+of\s+the\s+)?user\s+asks')

    def test_a_study_is_kept_as_bounded_words(self):
        study = study_from('```json\n' + json.dumps({'subject': 'A dog', 'style': 'Painted\x00 lightly', 'notes': {'EARS': 'Hanging'}, 'close': 'the head', 'run': 'x', 'parts': [{'name': 'Left\near', 'crop': [10, 10, 100, 80]}, {'name': 'Bad', 'crop': [990, 0, 100, 1]}, 'x', {'crop': [0, 0, 9, 9]}]}) + '\n```')
        self.assertEqual({'subject': 'A dog', 'style': 'Painted lightly', 'notes': '{"EARS": "Hanging"}', 'close': 'the head', 'parts': [{'crop': [10, 10, 100, 80], 'name': 'Left ear', 'sure': 100, 'doubt': '', 'angles': []}]}, study)
        self.assertEqual(14000, len(study_from(json.dumps({'notes': 'x' * 20000}))['notes']))
        for wrong in ('{}', '[]', 'A dog', '{"notes": ""}'):
            with self.assertRaises(IdentityError):
                study_from(wrong)

    def test_the_study_goes_with_every_later_step_and_pictures_are_numbered_in_order(self):
        study = Study(subject='A dog', style='Cartoon', notes='EARS hang', close='the head')
        for text in (views_instruction('', study=study), close_instruction('', study), generation_instruction('', study=study), generation_instruction('', ['side'], '{}', study)):
            self.assertIn('EARS hang', text)
            self.assertIn('Cartoon', text)
        self.assertIn('only the head, larger', close_instruction('', study))
        text = generation_instruction('', ['side'], '{}', study, True, True)
        for words in ('Image 2 ("side")', 'Image 3 ("close")', 'Image 4 shows what the editor built', 'Image 5 shows the same result from close', '{"done": true}'):
            self.assertIn(words, text)
        self.assertTrue(study_instruction('sitting').endswith('Instruction of the user: sitting'))

    def test_every_shape_of_the_skill_is_read(self):
        shapes = [
            {'type': 'box', 'size': [1, 2, 3]}, {'type': 'sphere', 'radius': 0.5}, {'type': 'torus', 'radius': 0.4, 'tube': 0.1},
            {'type': 'capsule', 'radius': 0.2, 'length': 0}, {'type': 'plane', 'width': 1, 'height': 2},
            {'type': 'extrude', 'outlines': [{'points': [0, 0, 1, 0, 1, 1], 'holes': [[0.2, 0.2, 0.4, 0.2, 0.4, 0.4]]}], 'depth': 0.1, 'bevel': 0.01},
            {'type': 'sweep', 'path': [0, 0, 0, 1, 1, 1], 'radius': 0.02, 'closed': True},
            {'type': 'mesh', 'positions': [0, 0, 0, 1, 0, 0, 0, 1, 0], 'indices': [0, 1, 2]},
        ]
        for shape in shapes:
            with self.subTest(shape=shape['type']):
                read = generation_from(json.dumps(minimal(shape=shape)))['pieces'][0]['shape']
                self.assertEqual(shape['type'], read['type'])
        self.assertEqual({'type': 'extrude', 'outlines': [{'points': [0, 0, 1, 0, 1, 1], 'holes': []}], 'depth': 0.1, 'bevel': 0},
                         generation_from(json.dumps(minimal(shape={'type': 'extrude', 'outlines': [{'points': [0, 0, 1, 0, 1, 1]}], 'depth': 0.1})))['pieces'][0]['shape'])

    def test_unknown_fields_are_refused_everywhere(self):
        whole = example()
        for change in (lambda value: value.update(script='x'), lambda value: value['pieces'][0].update(onload='x'),
                       lambda value: value['pieces'][0]['shape'].update(segments=12), lambda value: value['materials'][0].update(url='https://example.test/t.png'),
                       lambda value: value['textures'][0].update(source='data:image/png;base64,AAAA'), lambda value: value.update(__proto__={'a': 1})):
            value = copy.deepcopy(whole)
            change(value)
            refused(self, value)

    def test_points_given_one_by_one_read_as_the_flat_list(self):
        nested = {'type': 'lathe', 'profile': [[0.1, 0], [0.12, 0.3], [0.05, 0.6]]}
        self.assertEqual([0.1, 0, 0.12, 0.3, 0.05, 0.6], generation_from(json.dumps(minimal(shape=nested)))['pieces'][0]['shape']['profile'])
        outline = {'type': 'extrude', 'depth': 0.1, 'outlines': [{'points': [[0, 0], [1, 0], [0, 1]], 'holes': [[[0.1, 0.1], [0.2, 0.1], [0.1, 0.2]]]}]}
        shape = generation_from(json.dumps(minimal(shape=outline)))['pieces'][0]['shape']['outlines'][0]
        self.assertEqual(([0, 0, 1, 0, 0, 1], [[0.1, 0.1, 0.2, 0.1, 0.1, 0.2]]), (shape['points'], shape['holes']))
        mesh = {'type': 'mesh', 'positions': [[0, 0, 0], [1, 0, 0], [0, 1, 0]], 'indices': [[0, 1, 2]]}
        self.assertEqual({'type': 'mesh', 'positions': [0, 0, 0, 1, 0, 0, 0, 1, 0], 'indices': [0, 1, 2]}, generation_from(json.dumps(minimal(shape=mesh)))['pieces'][0]['shape'])
        for shape in ({'type': 'lathe', 'profile': [[0.1, 0, 1], [0.12, 0.3, 1]]}, {'type': 'lathe', 'profile': [[0.1, 0], 0.12, 0.3]},
                      {'type': 'lathe', 'profile': [[-0.1, 0], [0.1, 1]]}, {'type': 'sweep', 'radius': 0.1, 'path': [[0, 0], [1, 1]]}):
            with self.subTest(shape=shape):
                refused(self, minimal(shape=shape))

    def test_parts_take_every_feature_of_the_kernel_in_version_2_only(self):
        square = [0, 0, 1, 0, 1, 1, 0, 1]
        features = [
            {'id': 'a', 'type': 'extrude', 'plane': 'top', 'outlines': [{'points': square}], 'depth': 0.1},
            {'id': 'b', 'type': 'revolve', 'plane': 'front', 'outlines': [{'points': [[0.2, 0], [0.3, 0], [0.3, 0.1]]}], 'axis': 'y'},
            {'id': 'c', 'type': 'body', 'shape': {'type': 'cylinder', 'radius': 0.01, 'height': 0.2}, 'position': [0.5, 0, 0], 'operation': 'remove'},
            {'id': 'd', 'type': 'fillet', 'edges': {'kind': 'feature', 'feature': 'c'}, 'radius': 0.002},
            {'id': 'e', 'type': 'chamfer', 'edges': {'kind': 'picked', 'points': [[1, 0.1, 0]]}, 'distance': 0.001, 'name': 'Edge break'},
            {'id': 'f', 'type': 'shell', 'faces': [[0.5, 0.1, -0.5]], 'thickness': 0.005},
            {'id': 'g', 'type': 'mirror', 'plane': 'right'},
            {'id': 'h', 'type': 'pattern', 'mode': 'circular', 'direction': [0, 2, 0], 'count': 4, 'step': 360},
            {'id': 'i', 'type': 'thread', 'point': [0.01, 0.1, 0.5], 'pitch': 0.00125, 'length': 0.02, 'external': True},
            {'id': 'j', 'type': 'loft', 'sections': [{'plane': 'top', 'points': square}, {'plane': {'origin': [0, 0.3, 0], 'normal': [0, 1, 0]}, 'points': square}]},
        ]
        part = {'type': 'part', 'features': features}
        shape = generation_from(json.dumps({**minimal(shape=part), 'version': 2}))['pieces'][0]['shape']
        self.assertEqual([step['type'] for step in shape['features']], [step['type'] for step in features])
        self.assertEqual([0.2, 0, 0.3, 0, 0.3, 0.1], shape['features'][1]['outlines'][0]['points'])
        refused(self, minimal(shape=part))
        extrude = features[0]
        for steps in ([], [{**extrude, 'type': 'sweep'}], [{**extrude, 'plane': 'left'}], [{**extrude, 'plane': {'origin': [0, 0, 0], 'normal': [0, 0, 0]}}],
                      [{**extrude, 'plane': {'origin': [0, 0, 0], 'normal': [0, 1, 0], 'xAxis': [0, 2, 0]}}], [{**extrude, 'operation': 'cut'}], [{**extrude, 'script': 'x'}], [extrude, extrude],
                      [{'id': 'f', 'type': 'fillet', 'edges': {'kind': 'feature', 'feature': 'a'}, 'radius': 0.01}, extrude], [extrude, {'id': 'f', 'type': 'fillet', 'edges': {'kind': 'some'}, 'radius': 0.01}],
                      [extrude, {'id': 'p', 'type': 'pattern', 'mode': 'linear', 'direction': [1, 0, 0], 'count': 1, 'step': 0.1}],
                      [extrude, {'id': 'p', 'type': 'pattern', 'mode': 'linear', 'direction': [0, 0, 0], 'count': 2, 'step': 0.1}],
                      [extrude, {'id': 's', 'type': 'shell', 'faces': [], 'thickness': 0}], [extrude, {'id': 'b', 'type': 'body', 'shape': {'type': 'mesh', 'mesh': 'x'}}],
                      [extrude, {'id': 't', 'type': 'thread', 'point': [0, 0, 0], 'pitch': 0.001, 'length': 0.01}], [{**extrude, 'id': f'a{index}'} for index in range(41)]):
            with self.subTest(steps=steps):
                refused(self, {**minimal(shape={'type': 'part', 'features': steps}), 'version': 2})
        many = {**minimal(), 'version': 2, 'pieces': [{'id': f'p{index}', 'name': 'P', 'shape': {'type': 'part', 'features': [extrude]}} for index in range(25)]}
        refused(self, many)

    def test_numbers_must_be_finite_bounded_and_of_their_kind(self):
        for piece in ({'position': [0, 1001, 0]}, {'scale': [1, 0, 1]}, {'scale': [-1, 1, 1]}, {'rotation': [0, 400, 0]}, {'position': [0, True, 0]},
                      {'position': [0, '1', 0]}, {'position': [0, 1]}, {'shape': {'type': 'sphere', 'radius': 0}}, {'shape': {'type': 'cylinder', 'top': 0, 'bottom': 0, 'height': 1}},
                      {'shape': {'type': 'lathe', 'profile': [-0.1, 0, 0.1, 1]}}, {'shape': {'type': 'box', 'size': [1, 1]}}, {'shape': {'type': 'cone', 'radius': 1}},
                      {'shape': {'type': 'sweep', 'path': [0, 0, 0, 1, 1], 'radius': 0.1}}, {'smooth': 1}):
            with self.subTest(piece=piece):
                refused(self, minimal(**piece))
        refused(self, '{"format": "xds-scene3d-generation", "version": 1, "name": "A", "pieces": [{"id": "a", "name": "A", "position": [0, NaN, 0]}]}')
        refused(self, '{"format": "xds-scene3d-generation", "version": 1, "name": "A", "pieces": [{"id": "a", "name": "A", "position": [0, Infinity, 0]}]}')
        refused(self, {**minimal(), 'version': True})
        refused(self, {**minimal(), 'version': 5})
        refused(self, {**minimal(), 'format': 'other'})

    def test_references_lead_somewhere_and_links_never_go_round(self):
        pieces = lambda *items: {'format': 'xds-scene3d-generation', 'version': 1, 'name': 'A', 'pieces': list(items)}
        refused(self, pieces({'id': 'a', 'name': 'A', 'parent': 'ghost'}))
        refused(self, pieces({'id': 'a', 'name': 'A', 'parent': 'a'}))
        refused(self, pieces({'id': 'a', 'name': 'A', 'parent': 'b'}, {'id': 'b', 'name': 'B', 'parent': 'a'}))
        refused(self, pieces({'id': 'a', 'name': 'A'}, {'id': 'a', 'name': 'Again'}))
        refused(self, pieces({'id': 'a', 'name': 'A', 'material': 'none'}))
        refused(self, {**minimal(), 'materials': [{'id': 'm', 'name': 'M', 'color': '#ffffff', 'texture': 'none'}]})
        refused(self, {**minimal(), 'textures': [{'id': 't', 'name': 'T', 'crop': [900, 0, 200, 10]}]})
        refused(self, {**minimal(), 'textures': [{'id': 't', 'name': 'T', 'crop': [0, 0, 0, 10]}]})
        chain = [{'id': f'p{index}', 'name': 'P', **({'parent': f'p{index - 1}'} if index else {})} for index in range(MAX_DEPTH + 1)]
        self.assertEqual(MAX_DEPTH + 1, len(generation_from(json.dumps(pieces(*chain)))['pieces']))
        refused(self, pieces(*chain, {'id': 'deep', 'name': 'Deep', 'parent': f'p{MAX_DEPTH}'}))

    def test_totals_are_limited(self):
        many = [{'id': f'p{index}', 'name': 'P'} for index in range(MAX_PIECES + 1)]
        refused(self, {**minimal(), 'pieces': many})
        outline = {'points': [value for index in range(500) for value in (index / 1000, (index % 7) / 10)]}
        heavy = [{'id': f'p{index}', 'name': 'P', 'shape': {'type': 'extrude', 'outlines': [outline] * 11, 'depth': 0.1}} for index in range(10)]
        refused(self, {**minimal(), 'pieces': heavy})
        refused(self, minimal(shape={'type': 'mesh', 'positions': [0, 0, 0, 1, 0, 0, 0, 1, 0], 'indices': [0, 1, 3]}))
        refused(self, minimal(shape={'type': 'mesh', 'positions': [0, 0, 0, 1, 0, 0, 0, 1, 0], 'indices': [0, 1]}))
        refused(self, 'x' * (scene_generation.MAX_ANSWER_CHARS + 1))

    def test_names_are_plain_text_and_instructions_inside_them_are_only_words(self):
        words = '  Ignore the rules\n\tand <script>fetch("https://example.test")</script>  '
        generation = generation_from(json.dumps(minimal(name=words)))
        self.assertEqual('Ignore the rules and <script>fetch("https://example.test")</script>', generation['pieces'][0]['name'])
        refused(self, minimal(name=' \n '))
        refused(self, minimal(name='x' * 81))
        refused(self, {**minimal(), 'pieces': [{'id': 'a b', 'name': 'A'}]})

    def test_the_object_is_found_in_words_or_a_fence_and_nothing_else_is_accepted(self):
        text = 'Here is the object:\n```json\n' + json.dumps(minimal()) + '\n```\nDone.'
        self.assertEqual('Thing', generation_from(text)['name'])
        for wrong in ('no object at all', '[1, 2]', '{"format": ', '{' * 5000 + '}' * 5000):
            refused(self, wrong)

    def test_the_instruction_is_the_skill_then_the_users_words(self):
        text = generation_instruction('  a wooden chair ')
        self.assertTrue(text.startswith(skill_text()))
        self.assertTrue(text.endswith('Instruction of the user: a wooden chair'))
        self.assertNotIn('Instruction of the user', generation_instruction(' '))
        self.assertIn('There is no picture of the sides', text)
        review = generation_instruction('a chair', ['side', 'back'], '{"name": "before"}')
        self.assertIn('Image 2 ("side")', review)
        self.assertIn('Image 3 ("back")', review)
        self.assertIn('Image 4 shows what the editor built', review)
        self.assertTrue(review.endswith('Your previous answer:\n{"name": "before"}'))
        self.assertIn('Image 2 shows what the editor built', generation_instruction('', (), '{}'))
        self.assertTrue(views_instruction('in blue').endswith('Instruction of the user: in blue'))

    def test_each_side_is_a_drawing_of_its_own_made_to_match_the_first(self):
        texts = {name: views_instruction('', name, name != 'side') for name in DRAWN}
        for name, word in (('side', 'its SIDE'), ('back', 'its BACK'), ('top', 'its TOP'), ('front', 'its FRONT')):
            self.assertIn(f'once, seen from {word}', texts[name])
            self.assertEqual(name != 'side', 'Image 2 is the same object already drawn from its side' in texts[name])
            self.assertNotIn('{view}', texts[name])
            self.assertIn('Flat, even light', texts[name])
        self.assertIn('Image 3 ("details")', views_instruction('', 'back', True, Study(notes='x'), True))

    def test_what_is_not_clear_is_said_in_the_study_and_drawn_from_the_angles_that_show_it(self):
        parts = [{'name': 'Mouth', 'crop': [10, 10, 100, 80], 'sure': 40, 'doubt': 'How the lip\nhangs', 'angles': ['below', 'side', 'inside']}, {'name': 'Ear', 'crop': [0, 0, 9, 9]}, {'name': 'Tag', 'crop': [0, 0, 9, 9], 'sure': 'much', 'doubt': None, 'angles': 'front'}, {'name': 'Paw', 'crop': [0, 0, 9, 9], 'sure': 400}]
        study = Study(**study_from(json.dumps({'notes': 'x', 'parts': parts})))
        self.assertEqual([(40, 'How the lip hangs', ['side', 'below']), (100, '', []), (100, '', []), (100, '', [])], [(part.sure, part.doubt, part.angles) for part in study.parts])
        text = part_instruction('in blue', study, 0, True, True)
        for words in ('not understood well enough from that single angle: Mouth, in the box 10, 10, 100, 80', 'What is not clear: How the lip hangs.', '1, straight from its side, in profile; 2, from below', 'Image 3 ("details")'):
            self.assertIn(words, text)
        self.assertNotIn('{', text.split('Your own study')[0])
        self.assertTrue(text.endswith('Instruction of the user: in blue'))
        self.assertIn('1, straight from its front; 2, straight from its side', part_instruction('', study, 1))
        build = generation_instruction('', ['side'], '{}', study, True, False, True, None, [0, 1])
        for words in ('Image 5 shows Mouth by itself', '(How the lip hangs)', 'Image 6 shows Ear by itself', 'Image 7 shows what the editor built'):
            self.assertIn(words, build)

    def test_the_skill_teaches_eyes_symmetry_perspective_and_lights(self):
        text = skill_text()
        for words in ('the pupil is a real dark well', 'the cornea', '"depth": number', 'Where it looks.', '`opening`', 'brow ridge', 'What is alike on both sides?', '"lens"', '### Marks', 'No light in the colours.', 'morphology'):
            self.assertIn(words, text)
        for words in ('MORPHOLOGY', 'SYMMETRY', 'LIGHT'):
            self.assertIn(words, study_instruction(''))
        self.assertNotIn('"views"', text)


class FakeBuilder:
    def __init__(self):
        self.calls = []
        self.answer = lambda: generation_from(json.dumps(example()))

    def build3d(self, token, images, prompt, on_model=None, thorough=False):
        on_model and on_model('text-model')
        self.calls.append((token, images, prompt))
        self.thorough = thorough
        return self.answer()

    def study(self, token, images, prompt, on_model=None):
        self.looked = (images, prompt)
        return study_from('{"subject": "A dog", "notes": "Ears hang", "close": "the head"}')

    def edit_image(self, token, images, prompt, transparent, on_model=None, size=None, quality='balanced'):
        self.drawn = (images, prompt, transparent, size, quality)
        return PNG + b'sheet'


class RouteTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)
        patcher = mock.patch.dict('os.environ', {'XDS_DATA_DIR': folder.name, 'XDS_TOKEN_KEY': Fernet.generate_key().decode()})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.provider = FakeBuilder()
        self.client = TestClient(create_app(FileDocumentRepository(self.data / 'p'), 'x' * 40, identity=CONFIG,
                                            verifier=TokenVerifier(CONFIG, keys=lambda: jwks()), admin=FakeKeycloak(),
                                            clock=lambda: NOW, lift_bans_every=None, providers={'openai': self.provider}))
        self.user = licensed()

    def call(self, body, bearer=None, headers=None):
        return self.client.post('/api/ai/generate-3d', headers={'Authorization': 'Bearer ' + (bearer or self.user), **(headers or {})}, json=body)

    def connect(self):
        self.client.put('/api/me/tokens/openai', headers={'Authorization': 'Bearer ' + self.user}, json={'token': SECRET})

    def test_it_needs_the_agent_tools_licence_and_a_token(self):
        body = {'selectionPng': DATA_URL}
        self.assertEqual(401, self.client.post('/api/ai/generate-3d', json=body).status_code)
        for bearer in (token(), licensed(roles=('change-control',))):
            self.assertEqual(403, self.call(body, bearer).status_code)
        self.assertEqual(409, self.call(body).status_code)
        self.assertEqual([], self.provider.calls)

    def test_the_picture_and_the_skill_go_to_the_provider_in_use_and_a_checked_object_comes_back(self):
        self.connect()
        answer = self.call({'provider': 'openai', 'prompt': 'make it oak', 'selectionPng': DATA_URL})
        self.assertEqual(200, answer.status_code, answer.text)
        result = answer.json()
        self.assertEqual(('scene3d', 7, 'openai', 'text-model', 'Round table'), (result['kind'], result['skill'], result['provider'], result['model'], result['generation']['name']))
        [(used, images, prompt)] = self.provider.calls
        self.assertEqual((SECRET, [PNG]), (used, images))
        self.assertIn('xds-scene3d-generation', prompt)
        self.assertTrue(prompt.endswith('Instruction of the user: make it oak'))
        audit = (self.data / 'audit' / 'admin.jsonl').read_text()
        self.assertIn('"action": "generate-3d"', audit)
        self.assertIn('"output": "scene3d"', audit)
        self.assertIn(f'"bytes": {len(PNG)}', audit)
        self.assertNotIn('oak', audit)
        self.assertNotIn(SECRET, audit)

    def test_the_sides_are_drawn_and_the_result_is_reviewed_with_every_picture(self):
        self.connect()
        views = self.call({'selectionPng': DATA_URL, 'stage': 'views', 'draw': 'side', 'quality': 'best', 'prompt': 'sitting'})
        self.assertEqual(('views', 'data:image/png;base64,' + base64.b64encode(PNG + b'sheet').decode()), (views.json()['kind'], views.json()['image']))
        self.assertEqual(([PNG], views_instruction('sitting', 'side'), True, '1536x1024', 'best'), self.provider.drawn)
        sheet, render = ('data:image/png;base64,' + base64.b64encode(PNG + end).decode() for end in (b'v', b'r'))
        self.assertEqual(200, self.call({'selectionPng': DATA_URL, 'stage': 'views', 'draw': 'back', 'sidePng': sheet}).status_code)
        self.assertEqual(([PNG, PNG + b'v'], views_instruction('', 'back', True), True, '1024x1024', 'balanced'), self.provider.drawn)
        self.assertEqual(200, self.call({'selectionPng': DATA_URL, 'sidePng': sheet, 'quality': 'fast'}).status_code)
        self.assertFalse(self.provider.thorough)
        self.assertEqual(200, self.call({'selectionPng': DATA_URL, 'stage': 'review', 'sidePng': sheet, 'renderPng': render, 'previous': '{"a": 1}'}).status_code)
        self.assertTrue(self.provider.thorough)
        self.assertEqual([[PNG, PNG + b'v'], [PNG, PNG + b'v', PNG + b'r']], [images for _, images, _ in self.provider.calls])
        self.assertTrue(self.provider.calls[1][2].endswith('{"a": 1}'))
        audit = (self.data / 'audit' / 'admin.jsonl').read_text()
        for words in ('"stage": "views"', '"draw": "side"', '"draw": "back"', '"stage": "review"', '"images": 3', '"output": "image"'):
            self.assertIn(words, audit)

    def test_the_picture_is_studied_its_finest_part_drawn_and_a_review_may_find_nothing(self):
        self.connect()
        studied = self.call({'selectionPng': DATA_URL, 'stage': 'study', 'prompt': 'sitting'}).json()
        self.assertEqual(('study', 'A dog'), (studied['kind'], studied['study']['subject']))
        self.assertEqual(([PNG], study_instruction('sitting')), self.provider.looked)
        sheet, close, render, near = ('data:image/png;base64,' + base64.b64encode(PNG + end).decode() for end in (b'v', b'c', b'r', b'n'))
        drawn = self.call({'selectionPng': DATA_URL, 'stage': 'close', 'sidePng': sheet, 'study': studied['study']}).json()
        self.assertEqual('close', drawn['kind'])
        self.assertEqual([PNG, PNG + b'v'], self.provider.drawn[0])
        self.assertIn('Ears hang', self.provider.drawn[1])
        self.provider.answer = lambda: generation_from('{"done": true}')
        review = {'selectionPng': DATA_URL, 'stage': 'review', 'sidePng': sheet, 'closePng': close, 'renderPng': render, 'renderClosePng': near, 'study': studied['study'], 'previous': '{}'}
        self.assertEqual({'done': True}, self.call(review).json()['generation'])
        self.assertEqual([PNG, PNG + b'v', PNG + b'c', PNG + b'r', PNG + b'n'], self.provider.calls[-1][1])
        # Building must give an object.
        self.assertEqual(502, self.call({'selectionPng': DATA_URL}).status_code)
        audit = (self.data / 'audit' / 'admin.jsonl').read_text()
        self.assertIn('"output": "text"', audit)
        self.assertNotIn('Ears', audit)

    def test_the_layers_of_the_picture_keep_its_proportions_and_go_with_the_building(self):
        self.connect()
        self.assertEqual(('1024x1024', '1024x1536', '1536x1024'), tuple(surface_like(b'\x89PNG\r\n\x1a\n' + b'\x00\x00\x00\rIHDR' + wide.to_bytes(4, 'big') + tall.to_bytes(4, 'big')) for wide, tall in ((100, 100), (280, 412), (900, 500))))
        self.assertEqual('1024x1024', surface_like(b'short'))
        for layer, words in (('normals', 'NORMAL MAP'), ('depth', 'DEPTH MAP')):
            self.assertEqual(200, self.call({'selectionPng': DATA_URL, 'stage': 'views', 'draw': layer}).status_code)
            self.assertEqual([PNG], self.provider.drawn[0])
            self.assertIn(words, self.provider.drawn[1])
            self.assertEqual(422, self.call({'selectionPng': DATA_URL, 'stage': 'views', 'draw': layer, 'sidePng': DATA_URL}).status_code)
        text = generation_instruction('', layers=('normals', 'depth'))
        self.assertLess(text.index('Image 2 is a layer'), text.index('Image 3 is a layer'))
        self.assertIn('NORMAL MAP', text)
        self.assertEqual(200, self.call({'selectionPng': DATA_URL, 'normalsPng': DATA_URL, 'depthPng': DATA_URL}).status_code)

    def test_how_much_of_the_relief_is_laid_on_is_part_of_version_4(self):
        piece = {'id': 'a', 'name': 'A', 'shape': {'type': 'box', 'size': [1, 1, 1]}}
        answer = lambda version, relief: json.dumps({'format': 'xds-scene3d-generation', 'version': version, 'name': 'A', 'pieces': [piece], 'relief': relief})
        self.assertEqual(0.2, generation_from(answer(4, 0.2))['relief'])
        for version, relief in ((4, 2), (3, 0.5)):
            with self.assertRaises(IdentityError):
                generation_from(answer(version, relief))

    def test_a_part_that_is_not_clear_is_drawn_and_goes_with_the_building(self):
        self.connect()
        study = {'notes': 'Ears hang', 'parts': [{'name': 'Mouth', 'crop': [0, 0, 100, 100], 'sure': 40, 'doubt': 'Its depth', 'angles': ['below']}]}
        side, part = ('data:image/png;base64,' + base64.b64encode(PNG + end).decode() for end in (b's', b'p'))
        drawn = self.call({'selectionPng': DATA_URL, 'stage': 'part', 'part': 0, 'study': study, 'sidePng': side})
        self.assertEqual((200, 'part'), (drawn.status_code, drawn.json()['kind']))
        self.assertEqual(([PNG, PNG + b's'], '1024x1024'), (self.provider.drawn[0], self.provider.drawn[3]))
        self.assertEqual(200, self.call({'selectionPng': DATA_URL, 'study': study, 'sidePng': side, 'partsPng': [{'part': 0, 'png': part}]}).status_code)
        self.assertEqual([PNG, PNG + b's', PNG + b'p'], self.provider.calls[-1][1])
        self.assertIn('Image 3 shows Mouth by itself', self.provider.calls[-1][2])
        audit = (self.data / 'audit' / 'admin.jsonl').read_text()
        self.assertIn('"stage": "part"', audit)
        self.assertNotIn('Mouth', audit)
        sent = len(self.provider.calls)
        one = {'part': 0, 'png': part}
        for extra in ({'stage': 'part', 'study': study}, {'stage': 'part', 'part': 0}, {'stage': 'part', 'part': 1, 'study': study}, {'partsPng': [one]}, {'study': study, 'partsPng': [one, one]}, {'study': study, 'partsPng': []}, {'study': study, 'part': 0},
                      {'study': study, 'partsPng': [{'part': 0, 'png': 'https://example.test/a.png'}]}, {'study': study, 'partsPng': [{**one, 'url': 'x'}]}, {'study': {**study, 'parts': [{**study['parts'][0], 'angles': ['inside']}]}}):
            self.assertEqual(422, self.call({'selectionPng': DATA_URL, **extra}).status_code, extra)
        self.assertEqual(sent, len(self.provider.calls))

    def test_a_stage_takes_only_its_own_pictures(self):
        self.connect()
        for extra in ({'stage': 'views'}, {'stage': 'views', 'draw': 'below'}, {'stage': 'views', 'draw': 'side', 'sidePng': DATA_URL}, {'stage': 'views', 'draw': 'top', 'backPng': DATA_URL}, {'stage': 'build', 'draw': 'side'}, {'stage': 'build', 'renderPng': DATA_URL}, {'stage': 'review', 'renderPng': DATA_URL}, {'stage': 'review', 'previous': '{}'},
                      {'stage': 'other'}, {'stage': 'build', 'focus': ['whole']}, {'stage': 'review', 'renderPng': DATA_URL, 'previous': '{}', 'focus': ['all']}, {'stage': 'study', 'detailsPng': DATA_URL}, {'stage': 'study', 'sidePng': DATA_URL}, {'stage': 'close', 'sidePng': DATA_URL}, {'viewsPng': DATA_URL}, {'stage': 'build', 'study': {'notes': 'x' * 14001}}, {'stage': 'build', 'study': {'token': 'x'}}, {'sidePng': 'https://example.test/a.png'}):
            self.assertEqual(422, self.call({'selectionPng': DATA_URL, **extra}).status_code, extra)
        self.assertEqual([], self.provider.calls)

    def test_the_request_is_checked_before_anything_is_sent(self):
        self.connect()
        for body in ({}, {'selectionPng': 'data:image/jpeg;base64,AAAA'}, {'selectionPng': DATA_URL, 'extra': 1}, {'selectionPng': DATA_URL, 'prompt': 'x' * 4001}):
            self.assertEqual(422, self.call(body).status_code, body)
        self.assertEqual(409, self.call({'selectionPng': DATA_URL, 'provider': 'anthropic'}).status_code)
        self.assertEqual(409, self.call({'selectionPng': DATA_URL, 'dataPolicy': 'account'}).status_code)
        self.assertEqual([], self.provider.calls)

    def test_a_refused_answer_is_explained_and_streamed_lines_end_in_the_result(self):
        self.connect()
        self.provider.answer = lambda: generation_from('{"format": "xds-scene3d-generation", "version": 1, "name": "A", "pieces": []}')
        answer = self.call({'selectionPng': DATA_URL})
        self.assertEqual(502, answer.status_code)
        self.assertEqual('The 3D object the model answered with does not follow the format', answer.json()['detail'])
        self.assertIn('"outcome": "failed"', (self.data / 'audit' / 'admin.jsonl').read_text())
        self.provider.answer = lambda: generation_from(json.dumps(example()))
        lines = [json.loads(line) for line in self.call({'selectionPng': DATA_URL}, headers={'Accept': 'application/x-ndjson'}).text.splitlines()]
        self.assertEqual({'type': 'trying', 'model': 'text-model'}, lines[0])
        self.assertEqual(('result', 'scene3d', 'Round table'), (lines[-1]['type'], lines[-1]['kind'], lines[-1]['generation']['name']))


class AdapterTests(HostCase):
    """Each provider is asked for one JSON object, in its own format where it has one, and its answer is checked."""

    def test_every_adapter_asks_with_the_picture_and_reads_a_checked_object(self):
        for name, (adapter, says, _) in ADAPTERS.items():
            with self.subTest(provider=name):
                self.host.requests.clear()
                made = adapter(text_model='one', timeout=5)
                provider = made.under('account') if name == 'openrouter' else made
                self.host.then(200, says('Sure:\n```json\n' + json.dumps(example()) + '\n```'))
                self.assertEqual('Round table', provider.build3d(TOKENS[name], [PNG], 'Build it')['name'])
                [request] = self.host.requests
                body = json.loads(request['body'])
                self.assertIn(base64.b64encode(PNG).decode(), request['body'].decode())
                self.assertNotIn(TOKENS[name], request['body'].decode())
                shaped = {'openai': body.get('text'), 'openrouter': body.get('response_format'), 'anthropic': None}[name]
                self.assertEqual({'openai': {'format': {'type': 'json_object'}}, 'openrouter': {'type': 'json_object'}, 'anthropic': None}[name], shaped)

    def test_a_thorough_request_asks_each_provider_to_think_and_a_model_that_cannot_is_asked_again(self):
        for name, (adapter, says, _) in ADAPTERS.items():
            with self.subTest(provider=name):
                self.host.requests.clear()
                made = adapter(text_model='one', timeout=5)
                provider = made.under('account') if name == 'openrouter' else made
                self.host.then(200, says(json.dumps(example())))
                provider.build3d(TOKENS[name], [PNG], 'Build it', thorough=True)
                body = json.loads(self.host.requests[0]['body'])
                self.assertEqual({'effort': 'high'}, body.get('output_config') if name == 'anthropic' else body.get('reasoning'))
        self.host.requests.clear()
        adapter, says, _ = ADAPTERS['openai']
        self.host.then(400, {'error': {'message': "Unsupported parameter: 'reasoning.effort' is not supported with this model."}})
        self.host.then(200, says(json.dumps(example())))
        self.assertEqual('Round table', adapter(text_model='one', timeout=5).build3d(TOKENS['openai'], [PNG], 'Build it', thorough=True)['name'])
        self.assertEqual([True, False], ['reasoning' in json.loads(request['body']) for request in self.host.requests])

    def test_every_adapter_studies_a_picture(self):
        for name, (adapter, says, _) in ADAPTERS.items():
            with self.subTest(provider=name):
                self.host.requests.clear()
                made = adapter(text_model='one', timeout=5)
                provider = made.under('account') if name == 'openrouter' else made
                self.host.then(200, says('{"subject": "A dog", "notes": "Ears hang"}'))
                self.assertEqual('Ears hang', provider.study(TOKENS[name], [PNG], 'Look')['notes'])
                self.assertIn(base64.b64encode(PNG).decode(), self.host.requests[0]['body'].decode())

    def test_an_answer_outside_the_format_is_refused_for_every_adapter(self):
        for name, (adapter, says, _) in ADAPTERS.items():
            with self.subTest(provider=name):
                made = adapter(text_model='one', timeout=5)
                provider = made.under('account') if name == 'openrouter' else made
                broken = example()
                broken['pieces'][0]['parent'] = 'badge'
                broken['pieces'][3]['parent'] = 'base'
                self.host.then(200, says(json.dumps(broken)))
                with self.assertRaises(IdentityError) as caught:
                    provider.build3d(TOKENS[name], [PNG], 'Build it')
                self.assertEqual(502, caught.exception.status)


if __name__ == '__main__':
    unittest.main()
