"""Contract of the provider port over real HTTP against fake hosts (FEAT-0029, SC-0154, SC-0159).

The three adapters answer to the same suite. The fake host speaks each provider's documented
format; nothing here reaches a real provider.
"""
import base64
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import socket
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
import uvicorn
from src import external_tokens, providers
from src.external_tokens import CHECKERS, TokenVault, check_anthropic, check_openrouter
from src.identity import IdentityError, TokenVerifier
from src.main import FileDocumentRepository, create_app
from src.providers import PROVIDERS, AnthropicProvider, OpenAiProvider, OpenRouterProvider
from tests.support import CONFIG, NOW, USER, FakeKeycloak, admin_token, jwks, licensed, token

PNG = b'\x89PNG\r\n\x1a\n' + b'pixels'
DATA_URL = 'data:image/png;base64,' + base64.b64encode(PNG).decode()
SVG = '<svg viewBox="0 0 10 10"><path d="M0 0L10 10"/></svg>'
TOKENS = {'openai': 'sk-proj-' + 'a' * 40, 'anthropic': 'sk-ant-api03-' + 'b' * 40, 'openrouter': 'sk-or-v1-' + 'c' * 40}



class FakeHost:
    """One HTTP server whose answers a test scripts, in order; it keeps every request."""

    def __init__(self):
        self.requests, self.answers = [], []
        host = self

        class Handler(BaseHTTPRequestHandler):
            def handle_any(self):
                body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
                host.requests.append({'path': self.path, 'headers': {k.lower(): v for k, v in self.headers.items()}, 'body': body})
                status, answer, headers = host.answers.pop(0) if host.answers else (500, b'{}', {})
                if callable(answer):
                    answer = answer()
                try:
                    self.send_response(status)
                    for name, value in {'Content-Length': str(len(answer)), **headers}.items():
                        self.send_header(name, value)
                    self.end_headers()
                    self.wfile.write(answer)
                except OSError:
                    pass
            do_GET = do_POST = handle_any

            def log_message(self, *_):
                pass
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.server.daemon_threads = True
        self.url = f'http://127.0.0.1:{self.server.server_address[1]}'
        threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': 0.02}, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()

    def then(self, status, body, headers=None):
        raw = body if callable(body) or isinstance(body, bytes) else json.dumps(body).encode()
        self.answers.append((status, raw, headers or {}))
        return self


def stream(*events):
    return ''.join(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n" for event in events).encode()


def claude_says(text, reason='end_turn'):
    half = len(text) // 2
    return stream({'type': 'message_start', 'message': {}}, {'type': 'content_block_start', 'index': 0, 'content_block': {'type': 'thinking', 'thinking': ''}},
                  {'type': 'ping'}, {'type': 'content_block_delta', 'index': 1, 'delta': {'type': 'text_delta', 'text': text[:half]}},
                  {'type': 'content_block_delta', 'index': 1, 'delta': {'type': 'text_delta', 'text': text[half:]}},
                  {'type': 'message_delta', 'delta': {'stop_reason': reason}}, {'type': 'message_stop'})


# Each adapter, how its provider says a text, and how it says that a model is not for this token.
ADAPTERS = {
    'openai': (OpenAiProvider, lambda text: json.dumps({'output_text': text}).encode(),
               (403, {'error': {'message': 'Project p does not have access to model one'}})),
    'anthropic': (AnthropicProvider, claude_says, (404, {'type': 'error', 'error': {'type': 'not_found_error', 'message': 'model: one'}})),
    'openrouter': (OpenRouterProvider, lambda text: json.dumps({'choices': [{'message': {'content': text}, 'finish_reason': 'stop'}]}).encode(),
                   (404, {'error': {'code': 404, 'message': 'No endpoints found for one.'}})),
}


class HostCase(unittest.TestCase):
    def setUp(self):
        self.host = FakeHost()
        self.addCleanup(self.host.close)
        for module, names in ((providers, ('OPENAI', 'ANTHROPIC', 'OPENROUTER')), (external_tokens, ('ANTHROPIC', 'OPENROUTER'))):
            for name in names:
                patcher = mock.patch.object(module, name, self.host.url + '/' + name.lower())
                patcher.start()
                self.addCleanup(patcher.stop)


class ContractTests(HostCase):
    """What every provider must do, whatever its format."""

    def each(self, **settings):
        for name, (adapter, says, missing) in ADAPTERS.items():
            self.host.requests.clear()
            self.host.answers.clear()
            made = adapter(**{'text_model': 'one,two', 'timeout': 5, **settings})
            yield name, made.under('account') if name == 'openrouter' else made, says, missing

    def refused(self, provider, name):
        with self.assertRaises(IdentityError, msg=name) as caught:
            provider.vectorize(TOKENS[name], PNG, 'Draw', 0.5)
        self.assertNotIn(TOKENS[name], caught.exception.reason)
        return caught.exception

    def test_a_drawing_is_asked_for_with_the_image_and_the_token_in_a_header_only(self):
        for name, provider, says, _ in self.each():
            self.host.then(200, says('Here it is: ' + SVG))
            self.assertEqual(SVG, provider.vectorize(TOKENS[name], PNG, 'Draw it', 0.5))
            [request] = self.host.requests
            self.assertIn(base64.b64encode(PNG), request['body'])
            self.assertIn(b'Draw it', request['body'])
            self.assertNotIn(TOKENS[name].encode(), request['body'])
            self.assertNotIn(TOKENS[name], request['path'])
            self.assertIn(TOKENS[name], ' '.join(request['headers'].values()))

    def test_a_plan_is_asked_for_with_every_image_and_read_within_bounds(self):
        listed = {'mode': 'create', 'style': 'ink', 'objects': [
            {'name': ' Big\n sun ', 'description': 'round', 'box': [900, -50, 400, 500]}, {'name': 'Nothing', 'box': [10, 10, 0, 5]}, {'name': 'x' * 200, 'box': [0, 0, 10, 10]}]}
        for name, provider, says, _ in self.each():
            self.host.then(200, says('Sure:\n```json\n' + json.dumps(listed) + '\n```'))
            plan = provider.plan(TOKENS[name], [PNG, PNG + b'second'], 'List them')
            self.assertEqual(('create', 'ink', ['Big sun', 'x' * 80]), (plan['mode'], plan['style'], [item['name'] for item in plan['objects']]))
            self.assertEqual([0.9, 0.0, 0.1, 0.5], plan['objects'][0]['box'])
            self.assertIn(base64.b64encode(PNG + b'second'), self.host.requests[0]['body'])
            self.assertNotIn(b'"temperature"', self.host.requests[0]['body'])

    def test_a_plan_that_cannot_be_read_is_refused(self):
        wrong = ['no list', '{"mode": "other", "objects": []}', '{"mode": "split", "objects": []}', '{"mode": "split", "objects": [{"name": "a"}]}',
                 '{"mode": "split", "objects": [{"name": "a", "box": [0, 0, NaN, NaN]}]}', '{"mode": "split", "objects": ["a"]}', '[1]']
        for text in wrong:
            with self.assertRaises(IdentityError, msg=text) as caught:
                providers.plan_from(text)
            self.assertEqual(502, caught.exception.status)
        self.assertEqual({'mode': 'single', 'style': '', 'objects': []}, providers.plan_from('{"mode": "single"}'))
        many = {'mode': 'split', 'objects': [{'name': 'a', 'box': [0, 0, 10, 10]}] * 90}
        self.assertEqual(providers.MAX_PLANNED, len(providers.plan_from(json.dumps(many))['objects']))

    def test_only_a_refusal_for_pace_can_be_tried_again(self):
        pace = {'openai': (429, {'error': {'code': 'rate_limit_exceeded'}}), 'anthropic': (429, {'error': {'type': 'rate_limit_error'}}), 'openrouter': (429, {'error': {'code': 429}})}
        for name, provider, _, _ in self.each():
            self.host.then(*pace[name])
            self.assertTrue(self.refused(provider, name).retry)
            self.host.then(401, {'error': {'message': 'no'}})
            self.assertFalse(self.refused(provider, name).retry)
        self.assertFalse(providers.provider_refusal(mock.Mock(code=429, read=lambda _: b'{"error": {"code": "insufficient_quota"}}')).retry)

    def test_the_surface_is_asked_for_as_each_model_takes_it(self):
        answer = {'data': [{'b64_json': base64.b64encode(PNG).decode()}]}
        self.host.then(200, answer).then(200, answer).then(200, answer).then(200, answer)
        OpenAiProvider(image_model='one').edit_image(TOKENS['openai'], [PNG], 'Paint', True, size='1536x1024')
        OpenAiProvider(image_model='one').edit_image(TOKENS['openai'], [PNG], 'Paint', True)
        for model in ('openai/one', 'google/one'):
            OpenRouterProvider(image_model=model).edit_image(TOKENS['openrouter'], [PNG], 'Paint', True, size='1536x1024')
        bodies = [request['body'] for request in self.host.requests]
        self.assertIn(b'name="size"\r\n\r\n1536x1024', bodies[0])
        self.assertIn(b'name="size"\r\n\r\nauto', bodies[1])
        self.assertEqual('1536x1024', json.loads(bodies[2])['size'])
        google = json.loads(bodies[3])
        self.assertEqual(('3:2', '1K', False), (google['aspect_ratio'], google['resolution'], 'size' in google))

    def test_the_quality_chooses_the_model_and_what_it_is_asked(self):
        answer = {'data': [{'b64_json': base64.b64encode(PNG).decode()}]}
        with mock.patch.dict(os.environ):
            for setting in ('XDS_OPENAI_IMAGE_MODEL', 'XDS_OPENROUTER_IMAGE_MODEL'):
                os.environ.pop(setting, None)
            openai, router = OpenAiProvider(), OpenRouterProvider().under('account')
        for quality, model, level in (('fast', 'gpt-image-2.6-flare', 'low'), ('balanced', 'gpt-image-2.6-sunburst', 'medium'), ('best', 'gpt-image-2.6-sunburst', 'high')):
            self.host.then(200, answer).then(200, answer)
            openai.edit_image(TOKENS['openai'], [PNG], 'Paint', True, quality=quality)
            router.edit_image(TOKENS['openrouter'], [PNG], 'Paint', True, quality=quality)
            form, body = (request['body'] for request in self.host.requests[-2:])
            self.assertIn(f'name="model"\r\n\r\n{model}\r\n'.encode(), form)
            self.assertIn(f'name="quality"\r\n\r\n{level}\r\n'.encode(), form)
            self.assertEqual(('openai/' + model, level), (json.loads(body)['model'], json.loads(body)['quality']))

    def test_the_model_that_worked_for_one_quality_is_not_taken_for_another(self):
        answer = {'data': [{'b64_json': base64.b64encode(PNG).decode()}]}
        provider = OpenAiProvider(image_model='precise,other')
        provider.fast_image_models = ('quick', 'precise')
        tried = []
        self.host.then(404, {'error': {'message': 'The model `precise` does not exist or you do not have access to it.'}}).then(200, answer).then(200, answer).then(200, answer)
        for quality in ('best', 'fast', 'balanced'):
            provider.edit_image(TOKENS['openai'], [PNG], 'Paint', True, on_model=tried.append, quality=quality)
        self.assertEqual(['precise', 'other', 'quick', 'other'], tried)

    def test_the_next_model_is_tried_and_remembered(self):
        for name, provider, says, missing in self.each():
            tried = []
            self.host.then(*missing).then(200, says(SVG)).then(200, says(SVG))
            provider.vectorize(TOKENS[name], PNG, 'Draw', 0.5, on_model=tried.append)
            self.assertEqual(['one', 'two'], tried)
            provider.vectorize(TOKENS[name], PNG, 'Draw', 0.5, on_model=tried.append)
            self.assertEqual(['one', 'two', 'two'], tried)

    def test_no_model_left_is_explained(self):
        for name, provider, _, missing in self.each():
            self.host.then(*missing).then(*missing)
            self.assertIn('one, two', self.refused(provider, name).reason)

    def test_a_wrong_token_stops_at_once_and_is_not_repeated_back(self):
        for name, provider, _, _ in self.each():
            self.host.then(401, {'error': {'message': 'Incorrect API key provided: ' + TOKENS[name]}})
            self.assertEqual(PROVIDERS[name].name + ' refused the token', self.refused(provider, name).reason)
            self.assertEqual(1, len(self.host.requests))
            self.host.then(400, {'error': {'message': 'Bad key ' + TOKENS[name]}})
            self.assertTrue(self.refused(provider, name).reason.endswith('Bad key …'))

    def test_a_redirect_never_carries_the_token_away(self):
        thief = FakeHost()
        self.addCleanup(thief.close)
        for name, provider, _, _ in self.each():
            for status in (301, 302, 307, 308):
                self.host.then(status, b'', {'Location': thief.url + '/steal'})
                self.assertEqual(502, self.refused(provider, name).status)
        self.assertEqual([], thief.requests)

    def test_silence_and_a_closed_door_end_in_a_reason(self):
        for name, provider, _, _ in self.each(timeout=0.3):
            self.host.then(200, lambda: time.sleep(0.8) or b'{}')
            self.assertEqual(504, self.refused(provider, name).status)
        with socket.socket() as unused:
            unused.bind(('127.0.0.1', 0))
            closed = f'http://127.0.0.1:{unused.getsockname()[1]}'
            with mock.patch.multiple(providers, OPENAI=closed, ANTHROPIC=closed, OPENROUTER=closed):
                for name, provider, _, _ in self.each(timeout=0.5):
                    self.assertEqual(504, self.refused(provider, name).status)

    def test_oversized_and_malformed_answers_are_refused(self):
        for name, provider, says, _ in self.each():
            with mock.patch.object(providers, 'MAX_TEXT_ANSWER', 1000):
                self.host.then(200, says('<svg>' + 'x' * 2000 + '</svg>'))
                self.assertIn('too large', self.refused(provider, name).reason)
            for body in (b'not json', b'[]', b'{}', b'data: {broken', b'data: []\n\n', b''):
                self.host.then(200, body)
                self.assertEqual(502, self.refused(provider, name).status, (name, body))

    def test_active_content_in_a_drawing_is_refused(self):
        for name, provider, says, _ in self.each():
            for bad in ('<svg><script>x</script></svg>', '<svg onload="x()"></svg>', '<svg><foreignObject/></svg>', '<svg><a href="javascript:x"/></svg>'):
                self.host.then(200, says(bad))
                self.assertIn('active content', self.refused(provider, name).reason)
            self.host.then(200, says('I cannot draw that.'))
            self.assertIn('did not answer with an SVG', self.refused(provider, name).reason)

    def test_pictures_come_back_from_those_that_make_them(self):
        answer = {'data': [{'b64_json': base64.b64encode(PNG + b'new').decode(), 'media_type': 'image/png'}]}
        for name, provider, _, _ in self.each():
            self.host.then(200, answer)
            if PROVIDERS[name].no_bitmap:
                with self.assertRaises(IdentityError) as caught:
                    provider.edit_image(TOKENS[name], [PNG], 'Paint', True)
                self.assertEqual((422, PROVIDERS[name].no_bitmap, []), (caught.exception.status, caught.exception.reason, self.host.requests))
            else:
                self.assertEqual(PNG + b'new', provider.edit_image(TOKENS[name], [PNG], 'Paint', True))
                self.host.then(200, {'data': []})
                with self.assertRaises(IdentityError):
                    provider.edit_image(TOKENS[name], [PNG], 'Paint', True)


class FormatTests(HostCase):
    """What each provider's documentation fixes."""

    def reasons(self, provider, name, cases):
        for status, body, words in cases:
            with self.subTest(words=words, status=status):
                self.host.then(status, body)
                with self.assertRaises(IdentityError) as caught:
                    provider.vectorize(TOKENS[name], PNG, 'Draw', 0.5)
                self.assertIn(words, caught.exception.reason)

    def test_claude_gets_a_streamed_message_without_sampling_settings(self):
        self.host.then(200, claude_says(SVG))
        AnthropicProvider(text_model='claude-opus-5-5').vectorize(TOKENS['anthropic'], PNG, 'Draw', 0.9)
        [request] = self.host.requests
        body, headers = json.loads(request['body']), request['headers']
        self.assertEqual(('/anthropic/messages', '2026-10-21', TOKENS['anthropic']), (request['path'], headers['anthropic-version'], headers['x-api-key']))
        self.assertNotIn('authorization', headers)
        self.assertEqual({'model', 'max_tokens', 'stream', 'messages'}, set(body))
        image, text = body['messages'][0]['content']
        self.assertEqual({'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/png', 'data': base64.b64encode(PNG).decode()}}, image)
        self.assertEqual({'type': 'text', 'text': 'Draw'}, text)

    def test_claude_endings_are_explained(self):
        provider = AnthropicProvider(text_model='one')
        cut = claude_says(SVG).replace(b'event: message_stop\ndata: {"type": "message_stop"}\n\n', b'')
        self.reasons(provider, 'anthropic', [
            (200, claude_says(SVG, 'refusal'), 'declined'), (200, claude_says(SVG, 'max_tokens'), 'longer than one answer'), (200, cut, 'closed the connection'),
            (200, stream({'type': 'error', 'error': {'type': 'overloaded_error'}}), 'overloaded'),
            (200, stream({'type': 'error', 'error': {'type': 'api_error'}}), 'stopped with an error'),
            (402, {'error': {'type': 'billing_error'}}, 'no API credit'), (413, {}, 'too large'), (429, {}, 'limits how many'),
            (529, {}, 'overloaded'), (500, b'', 'answered 500'),
            (429, {'error': {'type': 'rate_limit_error', 'details': {'error_code': 'enforced_spend_limit_reached'}}}, 'spend limit')])
        sent = len(self.host.requests)
        with self.assertRaises(IdentityError) as caught:
            provider.vectorize(TOKENS['anthropic'], PNG + b'0' * 8_000_000, 'Draw', 0.5)
        self.assertEqual((422, sent), (caught.exception.status, len(self.host.requests)))

    def test_a_model_has_ten_minutes_unless_the_server_says_otherwise(self):
        for value, seconds in ((None, 600), ('', 600), ('900', 900), ('30', 30), ('1800', 1800), ('29', 600), ('1801', 600), ('soon', 600)):
            with mock.patch.dict(os.environ, {} if value is None else {'XDS_MODEL_TIMEOUT_SECONDS': value}):
                if value is None:
                    os.environ.pop('XDS_MODEL_TIMEOUT_SECONDS', None)
                self.assertEqual({seconds}, {provider.timeout for provider in providers.default_providers().values()}, value)

    def test_a_3d_object_has_twenty_minutes_unless_the_server_says_otherwise(self):
        for value, seconds in ((None, 1200), ('', 1200), ('1500', 1500), ('30', 30), ('3600', 3600), ('29', 1200), ('3601', 1200), ('soon', 1200)):
            with mock.patch.dict(os.environ, {} if value is None else {'XDS_MODEL_3D_TIMEOUT_SECONDS': value}):
                if value is None:
                    os.environ.pop('XDS_MODEL_3D_TIMEOUT_SECONDS', None)
                self.assertEqual({seconds}, {provider.timeout_3d for provider in providers.default_providers().values()}, value)

    def test_only_3d_requests_wait_longer_for_the_model(self):
        waits: list[float] = []

        def silent(_request, timeout):
            waits.append(timeout)
            raise TimeoutError
        with mock.patch.dict(os.environ, {'XDS_MODEL_TIMEOUT_SECONDS': '600', 'XDS_MODEL_3D_TIMEOUT_SECONDS': '1500'}), mock.patch.object(providers, 'open_url', side_effect=silent):
            for name, (adapter, _, _) in ADAPTERS.items():
                provider = adapter(text_model='one')
                for ask, wait in ((lambda: provider.build3d(TOKENS[name], [PNG], 'Build'), 1500), (lambda: provider.plan(TOKENS[name], [PNG], 'Plan'), 600)):
                    waits.clear()
                    with self.subTest(provider=name, wait=wait), self.assertRaises(IdentityError) as caught:
                        ask()
                    self.assertEqual((504, [wait]), (caught.exception.status, waits), name)
                self.assertEqual(600, provider.patience())

    def test_a_claude_stream_that_never_ends_meets_its_deadline(self):
        class Dripping:
            def readline(self, _):
                time.sleep(0.02)
                return b': keep-alive\n'
        with self.assertRaises(TimeoutError):
            AnthropicProvider(text_model='one', timeout=0.1)._message(Dripping())

    def test_openrouter_gets_its_image_and_chat_formats(self):
        provider = OpenRouterProvider(image_model='maker/image', text_model='maker/text').under('account')
        self.host.then(200, {'data': [{'b64_json': base64.b64encode(PNG).decode()}]}).then(200, ADAPTERS['openrouter'][1](SVG))
        provider.edit_image(TOKENS['openrouter'], [PNG, PNG], 'Paint', True)
        provider.vectorize(TOKENS['openrouter'], PNG, 'Draw', 0.5)
        image, chat = self.host.requests
        self.assertEqual(('/openrouter/images', '/openrouter/chat/completions'), (image['path'], chat['path']))
        reference = {'type': 'image_url', 'image_url': {'url': DATA_URL}}
        self.assertEqual({'model': 'maker/image', 'prompt': 'Paint', 'output_format': 'png', 'quality': 'medium', 'background': 'transparent',
                          'input_references': [reference, reference]}, json.loads(image['body']))
        self.assertEqual({'model': 'maker/text', 'messages': [{'role': 'user', 'content': [{'type': 'text', 'text': 'Draw'}, reference]}]}, json.loads(chat['body']))

    def test_the_private_option_travels_in_every_openrouter_request(self):
        provider = OpenRouterProvider(image_model='google/image', text_model='maker/text')
        self.assertEqual('private', provider.policy)
        self.host.then(200, {'data': [{'b64_json': base64.b64encode(PNG).decode()}]}).then(200, ADAPTERS['openrouter'][1](SVG))
        provider.edit_image(TOKENS['openrouter'], [PNG], 'Paint', False)
        provider.vectorize(TOKENS['openrouter'], PNG, 'Draw', 0.5)
        image, chat = (json.loads(request['body']) for request in self.host.requests)
        reference, routing = {'type': 'image_url', 'image_url': {'url': DATA_URL}}, {'zdr': True, 'data_collection': 'deny'}
        self.assertEqual({'model': 'google/image', 'prompt': 'Paint', 'background': 'auto', 'input_references': [reference], 'provider': routing}, image)
        self.assertEqual({'model': 'maker/text', 'messages': [{'role': 'user', 'content': [{'type': 'text', 'text': 'Draw'}, reference]}], 'provider': routing}, chat)

    def test_without_a_company_the_private_option_is_never_relaxed(self):
        private = OpenRouterProvider(text_model='one,two')
        for status, body in [(404, {'error': {'code': 404, 'message': 'No endpoints found'}}), (503, {'error': {'code': 503}}),
                             (400, {'error': {'message': 'No endpoints match your data policy'}}), (200, {'error': {'code': 503}})]:
            self.host.requests.clear()
            self.host.then(status, body).then(status, body)
            with self.assertRaises(IdentityError) as caught:
                private.vectorize(TOKENS['openrouter'], PNG, 'Draw', 0.5)
            self.assertEqual(providers.NO_PRIVATE_MODEL, caught.exception.reason)
            sent = [json.loads(request['body']) for request in self.host.requests]
            self.assertEqual([('one', True, 'deny'), ('two', True, 'deny')], [(body['model'], body['provider']['zdr'], body['provider']['data_collection']) for body in sent])

    def test_each_option_remembers_its_own_model(self):
        shared = OpenRouterProvider(text_model='one,two')
        status, missing = ADAPTERS['openrouter'][2]
        self.host.then(status, missing).then(200, ADAPTERS['openrouter'][1](SVG)).then(200, ADAPTERS['openrouter'][1](SVG))
        tried = []
        shared.under('private').vectorize(TOKENS['openrouter'], PNG, 'Draw', 0.5, on_model=tried.append)
        shared.under('account').vectorize(TOKENS['openrouter'], PNG, 'Draw', 0.5, on_model=tried.append)
        self.assertEqual(['one', 'two', 'one'], tried)

    def test_openrouter_errors_are_found_also_inside_a_good_answer(self):
        self.reasons(OpenRouterProvider(text_model='one').under('account'), 'openrouter', [
            (200, {'error': {'code': 402, 'message': 'x'}}, 'no credit'), (200, {'choices': [{'error': {'code': 429}, 'message': {'content': ''}}]}, 'limits how many'),
            (200, {'error': 'odd'}, 'not answering'), (503, {'error': {'code': 503}}, 'not answering'), (402, {}, 'no credit'),
            (403, {'error': {'message': 'Flagged'}}, 'Flagged'), (200, {'choices': [None]}, 'without a drawing'), (418, {}, 'answered 418'),
            (200, {'choices': [{'message': {'content': SVG}, 'finish_reason': 'length'}]}, 'longer than one answer')])

    def test_models_are_configurable(self):
        with mock.patch.dict('os.environ', {'XDS_ANTHROPIC_TEXT_MODEL': 'a, b', 'XDS_OPENROUTER_IMAGE_MODEL': 'i', 'XDS_OPENROUTER_TEXT_MODEL': ''}):
            self.assertEqual((('a', 'b'), ()), (AnthropicProvider().text_models, AnthropicProvider().image_models))
            self.assertEqual((('i',), providers.OPENROUTER_TEXT_MODELS), (OpenRouterProvider().image_models, OpenRouterProvider().text_models))


class CheckTests(HostCase):
    def test_claude_tokens_are_checked_against_the_pool(self):
        pools = {'text': ('one', 'two')}
        self.host.then(404, {}).then(200, {'id': 'two'})
        self.assertEqual({'ok': True, 'detail': 'Claude accepted the token; it will use two'}, check_anthropic(TOKENS['anthropic'], pools))
        self.assertEqual(['/anthropic/models/one', '/anthropic/models/two'], [request['path'] for request in self.host.requests])
        for status, words in ((401, 'refused the token'), (403, 'no access'), (429, 'limits'), (500, 'answered 500'), (302, 'answered 302')):
            self.host.then(status, {})
            answer = check_anthropic(TOKENS['anthropic'], pools)
            self.assertEqual((False, True), (answer['ok'], words in answer['detail']), answer)
        self.host.then(404, {}).then(404, {})
        self.assertIn('one, two', check_anthropic(TOKENS['anthropic'], pools)['detail'])

    def test_openrouter_tokens_are_checked_for_kind_and_credit(self):
        for status, body, ok, words in [
                (200, {'data': {'limit_remaining': None}}, True, 'will use openai/gpt-image-2.6-sunburst and openai/gpt-6-sol'),
                (200, {'data': {'limit_remaining': 0}}, False, 'no credit'), (200, {'data': {'is_management_key': True}}, False, 'management key'),
                (200, b'nonsense', False, 'cannot be read'), (401, {}, False, 'refused the token'), (500, {}, False, 'answered 500')]:
            self.host.then(status, body)
            answer = check_openrouter(TOKENS['openrouter'], 'account')
            self.assertEqual((ok, True), (answer['ok'], words in answer['detail']), answer)

    def test_the_test_of_a_private_token_names_the_models_that_option_leaves(self):
        pools = {'image': ('a/open', 'b/private'), 'text': ('c/private',)}
        good = {'data': {'limit_remaining': None}}
        self.host.then(200, good).then(200, {'data': [{'model_id': 'b/private'}, {'model_id': 'c/private'}, None]})
        self.assertEqual({'ok': True, 'detail': 'OpenRouter accepted the token; it will use b/private and c/private'}, check_openrouter(TOKENS['openrouter'], 'private', pools))
        self.assertEqual(['/openrouter/key', '/openrouter/endpoints/zdr'], [request['path'] for request in self.host.requests])
        # The list is public, so the token is not sent for it.
        self.assertNotIn(TOKENS['openrouter'], str(self.host.requests[1]))
        self.host.then(200, good).then(200, {'data': [{'model_id': 'c/private'}]})
        self.assertEqual({'ok': False, 'detail': providers.NO_PRIVATE_MODEL}, check_openrouter(TOKENS['openrouter'], 'private', pools))

    def test_an_unreachable_provider_is_named(self):
        with mock.patch.object(external_tokens, 'open_url', side_effect=TimeoutError):
            self.assertEqual(['Claude is unreachable from the server', 'OpenRouter is unreachable from the server'],
                             [CHECKERS[name](TOKENS[name])['detail'] for name in ('anthropic', 'openrouter')])


class AppCase(HostCase):
    def setUp(self):
        super().setUp()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)
        patcher = mock.patch.dict('os.environ', {'XDS_DATA_DIR': folder.name, 'XDS_TOKEN_KEY': Fernet.generate_key().decode()})
        patcher.start()
        self.addCleanup(patcher.stop)
        adapters = {name: adapter(text_model='one,two', timeout=5) for name, (adapter, _, _) in ADAPTERS.items()}
        self.app = create_app(FileDocumentRepository(self.data / 'p'), 'x' * 40, identity=CONFIG, verifier=TokenVerifier(CONFIG, keys=lambda: jwks()),
                              admin=FakeKeycloak(), clock=lambda: NOW, lift_bans_every=None, providers=adapters)
        self.client = TestClient(self.app)
        self.user = licensed()

    def call(self, method, path, body=None, bearer=None):
        return self.client.request(method, path, headers={'Authorization': 'Bearer ' + (bearer or self.user)}, json=body)

    def save(self, *names):
        for name in names:
            self.assertEqual(200, self.call('PUT', '/api/me/tokens/' + name, {'token': TOKENS[name]}).status_code)

    def active(self, bearer=None):
        return self.call('GET', '/api/me/providers', bearer=bearer).json()['active']

    def audit(self):
        return (self.data / 'audit' / 'admin.jsonl').read_text()


class ProviderChoiceTests(AppCase):
    def test_the_providers_are_described_without_any_token(self):
        self.save('anthropic')
        answer = self.call('GET', '/api/me/providers')
        self.assertEqual([('openai', False, False), ('anthropic', True, True), ('openrouter', False, False)],
                         [(item['provider'], item['configured'], bool(item['noBitmap'])) for item in answer.json()['providers']])
        self.assertNotIn(TOKENS['anthropic'][8:-4], answer.text)

    def test_an_openai_token_saved_before_is_in_use_without_any_choice(self):
        TokenVault(self.data / 'tokens', os.environ['XDS_TOKEN_KEY']).put(USER, 'openai', TOKENS['openai'], NOW)
        self.assertEqual('openai', self.active(licensed(sub=USER)))

    def test_with_several_tokens_the_user_chooses_and_nothing_is_guessed(self):
        self.assertIsNone(self.active())
        self.save('openai')
        self.assertEqual('openai', self.active())
        self.save('anthropic')
        self.assertIsNone(self.active())
        self.assertEqual('anthropic', self.call('PUT', '/api/me/providers/active', {'provider': 'anthropic'}).json()['active'])
        self.save('openrouter')
        self.assertEqual('anthropic', self.active())
        self.call('DELETE', '/api/me/tokens/anthropic')
        self.assertIsNone(self.active())
        self.assertEqual(409, self.call('PUT', '/api/me/providers/active', {'provider': 'anthropic'}).status_code)

    def test_one_provider_is_in_use_also_after_simultaneous_changes(self):
        self.save(*TOKENS)
        names = list(TOKENS) * 8
        with ThreadPoolExecutor(8) as pool:
            answers = list(pool.map(lambda name: self.call('PUT', '/api/me/providers/active', {'provider': name}), names))
        self.assertEqual({200}, {answer.status_code for answer in answers})
        # Every answer names one provider in use, never none and never two.
        self.assertLessEqual({answer.json()['active'] for answer in answers}, set(TOKENS))
        active = self.active()
        self.assertIn(active, TOKENS)
        for name in TOKENS:
            answer = self.call('POST', '/api/ai/generate', {'provider': name, 'action': 'vectorize', 'selectionPng': DATA_URL})
            self.assertEqual(502 if name == active else 409, answer.status_code, name)
        self.assertEqual(1, len(self.host.requests))
        self.assertEqual([], [path.name for path in (self.data / 'tokens').glob('*.tmp')])

    def test_the_data_option_is_kept_beside_the_token_and_changed_without_it(self):
        listed = lambda bearer=None: {item['provider']: item.get('dataPolicy') for item in self.call('GET', '/api/me/providers', bearer=bearer).json()['providers']}
        self.assertEqual({'openai': None, 'anthropic': None, 'openrouter': 'private'}, listed())
        url = '/api/me/tokens/openrouter/data-policy'
        self.assertEqual(409, self.call('PUT', url, {'dataPolicy': 'account'}).status_code)
        saved = self.call('PUT', '/api/me/tokens/openrouter', {'token': TOKENS['openrouter'], 'dataPolicy': 'account'}).json()
        self.assertEqual(('account', True), (saved['dataPolicy'], saved['configured']))
        vault = TokenVault(self.data / 'tokens', os.environ['XDS_TOKEN_KEY'])
        before = vault.get(USER, 'openrouter')
        self.assertEqual(200, self.call('PUT', url, {'dataPolicy': 'private'}).status_code)
        self.assertEqual(('private', TOKENS['openrouter'], before), (listed()['openrouter'], before, vault.get(USER, 'openrouter')))
        self.assertEqual('private', listed(admin_token())['openrouter'])
        # A new token without a choice is private, whatever the one before was.
        self.call('PUT', url, {'dataPolicy': 'account'})
        self.save('openrouter')
        self.assertEqual('private', listed()['openrouter'])
        self.assertEqual(422, self.call('PUT', url, {'dataPolicy': 'anything'}).status_code)
        self.assertEqual(422, self.call('PUT', '/api/me/tokens/openai/data-policy', {'dataPolicy': 'private'}).status_code)
        self.assertEqual(422, self.call('PUT', '/api/me/tokens/openai', {'token': TOKENS['openai'], 'dataPolicy': 'private'}).status_code)
        for bearer in (token(), licensed(roles=('change-control',))):
            self.assertEqual(403, self.call('PUT', url, {'dataPolicy': 'account'}, bearer).status_code)
        self.assertIn('"change": "set-data-policy", "dataPolicy": "account"', self.audit())
        self.assertEqual(422, self.call('PUT', '/api/me/providers/active', {'provider': '../x'}).status_code)

    def test_tokens_and_choices_are_not_shared_between_users(self):
        owner = admin_token()
        self.save('anthropic', 'openrouter')
        self.call('PUT', '/api/me/providers/active', {'provider': 'openrouter'})
        self.assertFalse(any(item['configured'] for item in self.call('GET', '/api/me/providers', bearer=owner).json()['providers']))
        self.assertIsNone(self.active(owner))
        answer = self.call('POST', '/api/ai/generate', {'provider': 'openrouter', 'action': 'vectorize', 'selectionPng': DATA_URL}, owner)
        self.assertEqual((409, []), (answer.status_code, self.host.requests))

    def test_every_route_needs_the_agent_tools_licence(self):
        for method, path, body in (('GET', '/api/me/providers', None), ('PUT', '/api/me/providers/active', {'provider': 'openai'}),
                                   ('PUT', '/api/me/tokens/anthropic', {'token': TOKENS['anthropic']})):
            self.assertEqual(401, self.client.request(method, path, json=body).status_code)
            for bearer in (token(), licensed(roles=('change-control',)), licensed(expires='2026-09-22T00:00:00Z')):
                self.assertEqual(403, self.call(method, path, body, bearer).status_code)

    def test_a_token_is_refused_by_a_provider_it_does_not_belong_to(self):
        for name in TOKENS:
            for other, value in TOKENS.items():
                if other != name:
                    answer = self.call('PUT', '/api/me/tokens/' + name, {'token': value})
                    self.assertEqual((422, PROVIDERS[name].token_help), (answer.status_code, answer.json()['detail']))
        self.assertEqual(422, self.call('PUT', '/api/me/tokens/anthropic', {'token': 'sk-ant-admin01-' + 'x' * 40}).status_code)

    def test_each_token_is_replaced_tested_and_removed(self):
        for name in TOKENS:
            self.save(name)
            other = TOKENS[name][:-4] + 'zzzz'
            self.assertTrue(self.call('PUT', '/api/me/tokens/' + name, {'token': other}).json()['hint'].endswith('zzzz'))
            self.assertEqual(204, self.call('DELETE', '/api/me/tokens/' + name).status_code)
            self.assertFalse(self.call('GET', '/api/me/tokens/' + name).json()['configured'])
            self.assertEqual(409, self.call('POST', f'/api/me/tokens/{name}/test').status_code)
        self.save('anthropic')
        self.host.then(401, {})
        self.assertEqual({'provider': 'anthropic', 'ok': False, 'detail': 'Claude refused the token'}, self.call('POST', '/api/me/tokens/anthropic/test').json())
        kept = ''.join(path.read_text() for path in self.data.rglob('*') if path.is_file())
        for value in TOKENS.values():
            self.assertNotIn(value, kept)


class GenerationTests(AppCase):
    BODY = {'action': 'vectorize', 'selectionPng': DATA_URL}

    def use(self, name):
        self.assertEqual(200, self.call('PUT', '/api/me/providers/active', {'provider': name}).status_code)

    def test_a_token_stored_without_a_data_option_is_private(self):
        self.save('openrouter')
        [path] = (self.data / 'tokens').glob('*-openrouter.json')
        saved = json.loads(path.read_text())
        for odd in (None, 'other'):
            saved.pop('dataPolicy', None)
            path.write_text(json.dumps({**saved, **({'dataPolicy': odd} if odd else {})}))
            self.host.requests.clear()
            self.host.then(200, ADAPTERS['openrouter'][1](SVG))
            self.assertEqual(200, self.call('POST', '/api/ai/generate', self.BODY).status_code)
            self.assertEqual({'zdr': True, 'data_collection': 'deny'}, json.loads(self.host.requests[0]['body'])['provider'])

    def test_the_data_option_is_applied_to_both_results_and_must_be_the_one_shown(self):
        self.save('openrouter')
        picture = {'data': [{'b64_json': base64.b64encode(PNG).decode()}]}
        for policy, routing in (('private', {'zdr': True, 'data_collection': 'deny'}), ('account', None)):
            self.call('PUT', '/api/me/tokens/openrouter/data-policy', {'dataPolicy': policy})
            for action, answer in (('vectorize', ADAPTERS['openrouter'][1](SVG)), ('enhance', picture)):
                self.host.requests.clear()
                self.host.then(200, answer)
                self.assertEqual(200, self.call('POST', '/api/ai/generate', {**self.BODY, 'action': action, 'dataPolicy': policy}).status_code)
                self.assertEqual(routing, json.loads(self.host.requests[0]['body']).get('provider'))
            self.host.requests.clear()
            other = 'account' if policy == 'private' else 'private'
            self.assertEqual((409, []), (self.call('POST', '/api/ai/generate', {**self.BODY, 'dataPolicy': other}).status_code, self.host.requests))
            self.assertIn(f'"dataPolicy": "{policy}", "images"', self.audit())

    def test_the_request_goes_to_the_provider_it_names_and_the_audit_says_which(self):
        self.save(*TOKENS)
        for name, (_, says, _) in ADAPTERS.items():
            self.use(name)
            self.host.requests.clear()
            self.host.then(200, says(SVG))
            answer = self.call('POST', '/api/ai/generate', {**self.BODY, 'provider': name})
            self.assertEqual({'kind': 'svg', 'svg': SVG, 'provider': name, 'model': 'one'}, answer.json())
            self.assertTrue(self.host.requests[0]['path'].startswith('/' + name))
        lines = [json.loads(line) for line in self.audit().splitlines()]
        self.assertEqual(list(ADAPTERS), [line['provider'] for line in lines if line['change'] == 'agent-request'])
        # Several tokens and no choice: the server asks instead of guessing.
        self.call('DELETE', '/api/me/tokens/openrouter')
        self.assertEqual(409, self.call('POST', '/api/ai/generate', self.BODY).status_code)

    def test_a_failure_is_never_passed_on_to_another_provider(self):
        self.save(*TOKENS)
        self.use('anthropic')
        self.host.then(401, {})
        with self.assertLogs('xds.agent_tools', 'WARNING'):
            self.assertEqual(502, self.call('POST', '/api/ai/generate', {**self.BODY, 'provider': 'anthropic'}).status_code)
        self.assertEqual(['/anthropic/messages'], [request['path'] for request in self.host.requests])

    def test_a_bitmap_is_refused_for_claude_before_anything_is_sent(self):
        self.save('anthropic', 'openai')
        self.use('anthropic')
        answer = self.call('POST', '/api/ai/generate', {'provider': 'anthropic', 'action': 'enhance', 'selectionPng': DATA_URL})
        self.assertEqual((422, PROVIDERS['anthropic'].no_bitmap, []), (answer.status_code, answer.json()['detail'], self.host.requests))

    def test_cancelling_frees_the_place_and_tries_no_further_model(self):
        self.save('openrouter')
        server = uvicorn.Server(uvicorn.Config(self.app, port=0, log_level='error', lifespan='off'))
        running = threading.Thread(target=server.run, daemon=True)
        running.start()
        while not server.started:
            time.sleep(0.02)
        port = server.servers[0].sockets[0].getsockname()[1]
        raw = json.dumps(self.BODY).encode()
        head = (f'POST /api/ai/generate HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer {self.user}\r\nAccept: application/x-ndjson\r\n'
                f'Content-Type: application/json\r\nContent-Length: {len(raw)}\r\n\r\n').encode()
        status, refusal = ADAPTERS['openrouter'][2]

        def slow_refusal():
            time.sleep(0.8)
            return json.dumps(refusal).encode()

        def cancelled(count):
            for _ in range(100):
                if self.audit().count('"cancelled"') >= count:
                    break
                time.sleep(0.05)
            return self.audit().count('"cancelled"')
        # There are four places. Four people leave, so a fifth only gets in if theirs came back.
        for _ in range(4):
            self.host.then(status, slow_refusal)
            with socket.create_connection(('127.0.0.1', port), timeout=5) as browser:
                browser.sendall(head + raw)
                received = b''
                while b'trying' not in received:
                    received += browser.recv(4096)
        self.assertEqual(4, cancelled(4))
        # The first model of each had refused by then, and nobody was waiting for the second.
        self.assertEqual(4, len(self.host.requests))
        self.host.then(200, ADAPTERS['openrouter'][1](SVG))
        self.assertEqual(200, self.call('POST', '/api/ai/generate', self.BODY).status_code)
        server.should_exit = True
        running.join(5)


if __name__ == '__main__':
    unittest.main()
