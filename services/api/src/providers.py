"""The external model providers behind one port (FEAT-0029, ADR-0037).

Each adapter calls one fixed HTTPS host with the token of the user who asks. What a provider
cannot do is declared here and refused; a request is never passed on to another provider.
Everything a provider answers is untrusted: sizes and times are bounded, redirects are not
followed, so a token never reaches another host, and drawings are screened (SEC-0012).
"""
import base64
import binascii
import contextvars
import copy
import hashlib
import http.client
import json
import logging
import os
import re
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass
from typing import Any, Callable, Literal, Protocol

from .identity import IdentityError
from .scene_generation import generation_from, study_from

LOG = logging.getLogger('xds.agent_tools')

# A large picture or a long drawing can take a model several minutes without sending anything.
MODEL_TIMEOUT_SECONDS = 600


def model_timeout() -> float:
    """Seconds without news from a model before giving up, as XDS_MODEL_TIMEOUT_SECONDS says, from 30 to 1800."""
    try:
        seconds = int(os.environ.get('XDS_MODEL_TIMEOUT_SECONDS') or MODEL_TIMEOUT_SECONDS)
    except ValueError:
        seconds = 0
    if 30 <= seconds <= 1800:
        return seconds
    LOG.warning('XDS_MODEL_TIMEOUT_SECONDS must be a whole number from 30 to 1800; using %s', MODEL_TIMEOUT_SECONDS)
    return MODEL_TIMEOUT_SECONDS


# Building a 3D object from a drawing is one long answer that a reasoning model thinks over before
# it sends anything, so it is given longer than other requests (SC-0174).
MODEL_3D_TIMEOUT_SECONDS = 1200
# The wait of the request being served, when it differs from that of the provider.
WAIT: contextvars.ContextVar[float | None] = contextvars.ContextVar('model_wait', default=None)


def model_3d_timeout() -> float:
    """Seconds a 3D request waits for a model, as XDS_MODEL_3D_TIMEOUT_SECONDS says, from 30 to 3600."""
    try:
        seconds = int(os.environ.get('XDS_MODEL_3D_TIMEOUT_SECONDS') or MODEL_3D_TIMEOUT_SECONDS)
    except ValueError:
        seconds = 0
    if 30 <= seconds <= 3600:
        return seconds
    LOG.warning('XDS_MODEL_3D_TIMEOUT_SECONDS must be a whole number from 30 to 3600; using %s', MODEL_3D_TIMEOUT_SECONDS)
    return MODEL_3D_TIMEOUT_SECONDS


ProviderId = Literal['openai', 'anthropic', 'openrouter']
# Which companies OpenRouter may pass a request on to: only those that neither train on it nor
# store it routinely, or any that the account of the token allows.
DataPolicy = Literal['private', 'account']
OPENAI = 'https://api.openai.com/v1'
ANTHROPIC = 'https://api.anthropic.com/v1'
ANTHROPIC_VERSION = '2026-10-21'
OPENROUTER = 'https://openrouter.ai/api/v1'

MAX_SVG_CHARS = 2_000_000
# A picture of 20 MB as base64, with room for the JSON around it.
MAX_IMAGE_ANSWER = 30 * 1024 * 1024
MAX_TEXT_ANSWER = 8 * 1024 * 1024
# The Claude API accepts images up to 10 MB once encoded.
ANTHROPIC_IMAGE_CHARS = 10 * 1024 * 1024
ANTHROPIC_MAX_TOKENS = 64_000

# The pools tried in order when an account cannot use a model (owner request of 2026-09-24): the
# current models first, then others that most accounts can use. Each has a setting that replaces it.
# Sunburst edits with more precision and Flare answers sooner, as OpenAI describes them (SC-0168).
IMAGE_MODELS = ('gpt-image-2.6-sunburst', 'gpt-image-2.5-sunburst', 'gpt-image-2.6-flare', 'gpt-image-2.5-flare', 'gpt-image-2')
FAST_IMAGE_MODELS = ('gpt-image-2.6-flare', 'gpt-image-2.5-flare', 'gpt-image-2.6-sunburst', 'gpt-image-2.5-sunburst', 'gpt-image-2')
TEXT_MODELS = ('gpt-6-sol', 'gpt-6-luna', 'gpt-6-astra', 'gpt-4.1')
ANTHROPIC_TEXT_MODELS = ('claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5')
# The last one is there for the private policy, under which OpenRouter lists no endpoint of the others.
OPENROUTER_IMAGE_MODELS = (*('openai/' + model for model in IMAGE_MODELS[:4]), 'google/gemini-nano-banana-3')
FAST_OPENROUTER_IMAGE_MODELS = (*('openai/' + model for model in FAST_IMAGE_MODELS[:4]), 'google/gemini-nano-banana-3')
OPENROUTER_TEXT_MODELS = ('openai/gpt-6-sol', 'anthropic/claude-opus-5.5', 'anthropic/claude-sonnet-5.5')
UNAVAILABLE = ('does not have access to model', 'must be verified', 'does not exist or you do not have access', 'model_not_found')

OnModel = Callable[[str], None]
# The surfaces every image model of the pools paints: a larger picture is made of several, so that
# it does not depend on which model the account may use (SC-0162).
Surface = Literal['1024x1024', '1536x1024', '1024x1536']
# What the panel offers, and the quality each choice asks the model for.
Quality = Literal['fast', 'balanced', 'best']
QUALITIES: dict[str, str] = {'fast': 'low', 'balanced': 'medium', 'best': 'high'}
MAX_PLANNED = 60
ASPECTS = {'1024x1024': '1:1', '1536x1024': '3:2', '1024x1536': '2:3'}


@dataclass(frozen=True)
class ProviderInfo:
    """What the panel shows of a provider, and the form of its tokens."""
    id: str
    name: str
    company: str
    token: re.Pattern
    token_help: str
    # Why the provider offers no bitmap results; empty when it does.
    no_bitmap: str = ''
    # Whether the user chooses a data policy for it, because it passes requests on to other companies.
    data_policy: bool = False


# OpenAI tokens keep the form accepted before other providers existed, minus the others' prefixes,
# so that a token pasted into the wrong provider is refused instead of sent to it.
PROVIDERS: dict[str, ProviderInfo] = {
    'openai': ProviderInfo('openai', 'OpenAI', 'OpenAI', re.compile(r'sk-(?!ant-|or-)[A-Za-z0-9_\-]+'), 'An OpenAI API token starts with sk-'),
    'anthropic': ProviderInfo('anthropic', 'Claude', 'Anthropic', re.compile(r'sk-ant-(?!admin)[A-Za-z0-9_\-]+'),
                              'A Claude API token starts with sk-ant- and is not an administration key',
                              'Claude reads images but does not create or edit them, so it only offers vector results'),
    'openrouter': ProviderInfo('openrouter', 'OpenRouter', 'OpenRouter', re.compile(r'sk-or-[A-Za-z0-9_\-]+'), 'An OpenRouter API token starts with sk-or-', data_policy=True),
}


NO_PRIVATE_MODEL = ('OpenRouter has no company for this result under the private option, so it was not passed on. '
                    'You can change the option in Settings > External tokens.')


class ModelUnavailable(IdentityError):
    """The account cannot use this model, so another one of the pool may work."""


class Provider(Protocol):
    def edit_image(self, token: str, images: list[bytes], prompt: str, transparent: bool, on_model: OnModel | None = None, size: Surface | None = None, quality: Quality = 'balanced') -> bytes: ...
    def vectorize(self, token: str, image: bytes, prompt: str, temperature: float, on_model: OnModel | None = None) -> str: ...
    def plan(self, token: str, images: list[bytes], prompt: str, on_model: OnModel | None = None) -> dict: ...
    def study(self, token: str, images: list[bytes], prompt: str, on_model: OnModel | None = None) -> dict: ...
    def build3d(self, token: str, images: list[bytes], prompt: str, on_model: OnModel | None = None, thorough: bool = False) -> dict: ...


class NoRedirects(urllib.request.HTTPRedirectHandler):
    """A redirect would carry the token to an address the code did not choose."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


OPENER = urllib.request.build_opener(NoRedirects)


def open_url(request: urllib.request.Request, timeout: float):
    return OPENER.open(request, timeout=timeout)  # noqa: S310 - the fixed provider hosts above


def model_pool(setting: str, pool: tuple[str, ...]) -> tuple[str, ...]:
    """The models to try, in order: a comma-separated setting when given, otherwise the pool."""
    chosen = tuple(model.strip() for model in os.environ.get(setting, '').split(',') if model.strip())
    return chosen or pool


def required_models(provider: str = 'openai') -> dict[str, tuple[str, ...]]:
    """The pools the agent tools call: image models for bitmaps and text models for vectors."""
    if provider == 'anthropic':
        return {'text': model_pool('XDS_ANTHROPIC_TEXT_MODEL', ANTHROPIC_TEXT_MODELS)}
    if provider == 'openrouter':
        return {'image': model_pool('XDS_OPENROUTER_IMAGE_MODEL', OPENROUTER_IMAGE_MODELS),
                'text': model_pool('XDS_OPENROUTER_TEXT_MODEL', OPENROUTER_TEXT_MODELS)}
    return {'image': model_pool('XDS_OPENAI_IMAGE_MODEL', IMAGE_MODELS), 'text': model_pool('XDS_OPENAI_TEXT_MODEL', TEXT_MODELS)}


def fast_image_models(provider: str) -> tuple[str, ...]:
    """The image models to try for a fast result. A pool set on the server serves every quality."""
    if provider == 'openrouter':
        return model_pool('XDS_OPENROUTER_IMAGE_MODEL', FAST_OPENROUTER_IMAGE_MODELS)
    return model_pool('XDS_OPENAI_IMAGE_MODEL', FAST_IMAGE_MODELS) if provider == 'openai' else ()


def model_unavailable(reason: str) -> bool:
    """Whether a refusal says the project cannot use the model, so that another model may work."""
    return any(marker in reason for marker in UNAVAILABLE)


def svg_from(text: str) -> str:
    """The SVG a vision model answered with, refused when it carries scripts or is too large."""
    match = re.search(r'<svg[\s\S]*?</svg>', text, re.IGNORECASE)
    if not match:
        raise IdentityError(502, 'The model did not answer with an SVG drawing')
    svg = match.group(0)
    if len(svg) > MAX_SVG_CHARS:
        raise IdentityError(502, 'The drawing the model answered with is too large')
    if re.search(r'<script|<foreignObject|\son[a-z]+\s*=|javascript:', svg, re.IGNORECASE):
        raise IdentityError(502, 'The drawing the model answered with carries active content and was refused')
    return svg


def plan_from(text: str) -> dict:
    """The list of objects a model answered with, reduced to bounded names, texts and boxes (SC-0163)."""
    start, end = text.find('{'), text.rfind('}')
    try:
        answer = json.loads(text[start:end + 1])
        mode, listed = answer.get('mode'), answer.get('objects') or []
        if mode not in ('single', 'create', 'split') or not isinstance(listed, list):
            raise ValueError('unknown plan')
        objects = []
        for item in listed[:MAX_PLANNED]:
            x, y, width, height = (min(1000.0, max(0.0, float(value))) for value in item['box'])
            width, height = min(width, 1000 - x), min(height, 1000 - y)
            # A comparison with NaN is false, so a box that is not a number is left out here too.
            if not (width >= 1 and height >= 1):
                continue
            objects.append({'name': ' '.join(str(item.get('name') or 'Object').split())[:80],
                            'description': str(item.get('description') or '')[:1500],
                            'box': [round(value / 1000, 5) for value in (x, y, width, height)]})
    except (ValueError, KeyError, TypeError, AttributeError):
        raise IdentityError(502, 'The model did not answer with a list of objects that can be read') from None
    if mode != 'single' and not objects:
        raise IdentityError(502, 'The model found no separate objects')
    return {'mode': mode, 'style': str(answer.get('style') or '')[:1500], 'objects': [] if mode == 'single' else objects}


def error_detail(error: urllib.error.HTTPError) -> dict:
    """The error object of a refusal, whatever shape the body has."""
    try:
        detail = json.loads(error.read(65536) or b'{}').get('error', {})
    except (ValueError, AttributeError, OSError):
        return {}
    return detail if isinstance(detail, dict) else {}


def provider_refusal(error: urllib.error.HTTPError) -> IdentityError:
    """What an OpenAI refusal means for the person who asked."""
    detail = error_detail(error)
    message = str(detail.get('message', ''))[:200]
    code = str(detail.get('code') or detail.get('type') or '')
    if error.code == 401:
        return IdentityError(502, 'OpenAI refused the token')
    if error.code == 429:
        # OpenAI answers 429 both for an account without API credit and for too many requests;
        # the size of the prompt has nothing to do with either.
        if code == 'insufficient_quota':
            return IdentityError(502, 'The OpenAI account of this token has no API credit left; add credit or raise its limit in the OpenAI billing settings')
        if code == 'rate_limit_exceeded':
            return IdentityError(502, 'OpenAI limits how many requests this token can make per minute; wait a moment and try again', retry=True)
        return IdentityError(502, 'OpenAI limits the rate or quota of this token' + (': ' + message if message else ''))
    if error.code in (400, 403, 404) and message:
        if 'does not have access to model' in message or 'must be verified' in message:
            return IdentityError(502, 'OpenAI refused the request: ' + message + '. Allow the model in the limits of the OpenAI project,'
                                 ' or verify the organization in its general settings')
        return IdentityError(502, 'OpenAI refused the request: ' + message)
    return IdentityError(502, f'OpenAI answered {error.code}')


def anthropic_refusal(error: urllib.error.HTTPError) -> IdentityError:
    detail = error_detail(error)
    message, kind = str(detail.get('message', ''))[:200], str(detail.get('type', ''))
    reason = detail.get('details') if isinstance(detail.get('details'), dict) else {}
    if error.code == 401:
        return IdentityError(502, 'Claude refused the token')
    if error.code == 402 or reason.get('error_code') == 'enforced_spend_limit_reached' or 'credit balance' in message:
        return IdentityError(502, 'The Claude account of this token has no API credit left, or has reached its spend limit; review billing in the Claude Console')
    if error.code == 404 and kind == 'not_found_error':
        return ModelUnavailable(502, 'Claude does not offer this model to the token')
    if error.code == 413:
        return IdentityError(502, 'The request is too large for Claude; choose a smaller selection')
    if error.code == 429:
        return IdentityError(502, 'Claude limits how many requests this token can make; wait a moment and try again', retry=True)
    if error.code == 529 or kind == 'overloaded_error':
        return IdentityError(502, 'Claude is overloaded at the moment; try again in a few minutes', retry=True)
    if error.code in (400, 403) and message:
        return IdentityError(502, 'Claude refused the request: ' + message)
    return IdentityError(502, f'Claude answered {error.code}')


def openrouter_refusal(code: int, detail: dict, private: bool = False) -> IdentityError:
    """OpenRouter answers errors as a status or, once a model has started, inside a 200 answer."""
    message = str(detail.get('message', ''))[:200]
    if code == 401:
        return IdentityError(502, 'OpenRouter refused the token')
    if code == 402:
        return IdentityError(502, 'The OpenRouter account or limit of this token has no credit left; add credit in OpenRouter')
    # 503 is how OpenRouter says that no company meets the routing asked for.
    if code == 404 or 'is not a valid model' in message or 'data policy' in message or (private and code == 503):
        return ModelUnavailable(502, 'OpenRouter does not offer this model to the token')
    if code == 429:
        return IdentityError(502, 'OpenRouter limits how many requests this token can make; wait a moment and try again', retry=True)
    if code in (400, 403) and message:
        return IdentityError(502, 'OpenRouter refused the request: ' + message)
    if code in (408, 502, 503):
        return IdentityError(502, 'The model OpenRouter chose is not answering at the moment; try again in a few minutes')
    return IdentityError(502, f'OpenRouter answered {code}')


class HttpProvider:
    """What the adapters share: the pool of models, bounded answers and explained failures."""
    id = ''
    name = ''

    def __init__(self, image_model: str | None = None, text_model: str | None = None, timeout: float | None = None):
        pools = required_models(self.id)
        self.image_models = tuple(model.strip() for model in image_model.split(',')) if image_model else pools.get('image', ())
        self.fast_image_models = self.image_models if image_model else fast_image_models(self.id)
        self.text_models = tuple(model.strip() for model in text_model.split(',')) if text_model else pools['text']
        self.timeout = model_timeout() if timeout is None else timeout
        # A provider made with its own wait keeps it for 3D requests too.
        self.timeout_3d = model_3d_timeout() if timeout is None else timeout
        # The model that last worked for each token, by digest, tried first next time.
        self.working: dict[tuple[str, str], str] = {}
        self.last_model = ''

    @property
    def image_model(self) -> str:
        return self.image_models[0]

    @property
    def text_model(self) -> str:
        return self.text_models[0]

    def _refusal(self, error: urllib.error.HTTPError) -> IdentityError:
        raise NotImplementedError

    def _no_model(self, refused: list[str]) -> str:
        return f'{self.name} offers this token none of these models: ' + ', '.join(refused)

    def _painted(self, kind: str, token: str, quality: Quality, call: Callable[[str], Any], on_model: OnModel | None) -> Any:
        """Calls the pool of a quality; the model that worked for one is not taken for the other."""
        fast = quality == 'fast'
        return self._pooled(kind + (':fast' if fast else ''), token, self.fast_image_models if fast else self.image_models, call, on_model)

    def _pooled(self, kind: str, token: str, models: tuple[str, ...], call: Callable[[str], Any], on_model: OnModel | None = None) -> Any:
        """Calls each model of the pool in turn while the account cannot use it, until one answers."""
        key = (kind, hashlib.sha256(token.encode()).hexdigest()[:16])
        known = self.working.get(key)
        order = ([known] if known in models else []) + [model for model in models if model != known]
        refused = []
        for model in order:
            if on_model:
                on_model(model)
            try:
                result = call(model)
            except IdentityError as error:
                if not isinstance(error, ModelUnavailable) and not model_unavailable(error.reason):
                    raise
                refused.append(model)
                LOG.warning('Model %s is not available to the account of a token; trying the next one', model)
                continue
            self.working[key] = model
            self.last_model = model
            return result
        raise IdentityError(502, self._no_model(refused))

    def patience(self) -> float:
        """How long the request being served waits for the model."""
        return WAIT.get() or self.timeout

    def longer(self, work: Callable[[], Any]) -> Any:
        """Runs a 3D request with the wait of 3D requests."""
        mark = WAIT.set(self.timeout_3d)
        try:
            return work()
        finally:
            WAIT.reset(mark)

    def _exchange(self, request: urllib.request.Request, read: Callable[[Any], Any]) -> Any:
        """Sends one request and reads its answer, turning every failure into a reason."""
        try:
            with open_url(request, self.patience()) as answer:
                return read(answer)
        except urllib.error.HTTPError as error:
            refusal = self._refusal(error)
            # A provider may repeat the token it was sent; a reason never carries it.
            for header in ('Authorization', 'X-api-key'):
                secret = (request.get_header(header) or '').removeprefix('Bearer ')
                if secret:
                    refusal.reason = refusal.reason.replace(secret, '…')
            raise refusal from None
        except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException):
            raise IdentityError(504, f'{self.name} did not answer in time or is unreachable') from None
        except (ValueError, AttributeError, TypeError):
            raise IdentityError(502, f'{self.name} answered with something that cannot be read') from None

    def _json(self, request: urllib.request.Request, limit: int) -> dict:
        def read(answer) -> dict:
            raw = answer.read(limit + 1)
            if len(raw) > limit:
                raise IdentityError(502, f'The answer of {self.name} is too large')
            body = json.loads(raw)
            if not isinstance(body, dict):
                raise ValueError('not an object')
            return body
        return self._exchange(request, read)

    def _picture(self, answer: dict) -> bytes:
        try:
            return base64.b64decode(answer['data'][0]['b64_json'])
        except (KeyError, IndexError, TypeError, binascii.Error, ValueError):
            raise IdentityError(502, f'{self.name} answered without an image') from None


def png_url(image: bytes) -> str:
    return 'data:image/png;base64,' + base64.b64encode(image).decode()


def post(url: str, body: dict, headers: dict[str, str]) -> urllib.request.Request:
    return urllib.request.Request(url, data=json.dumps(body).encode(), method='POST', headers={**headers, 'Content-Type': 'application/json'})


class OpenAiProvider(HttpProvider):
    """OpenAI over HTTPS: the image edit endpoint for pictures, the Responses API for drawings."""
    id = 'openai'
    name = 'OpenAI'

    def _refusal(self, error: urllib.error.HTTPError) -> IdentityError:
        return provider_refusal(error)

    def _no_model(self, refused: list[str]) -> str:
        return ('The OpenAI project of this token cannot use any of these models: ' + ', '.join(refused)
                + '. Allow one of them in the limits of the OpenAI project, or verify the organization')

    def edit_image(self, token: str, images: list[bytes], prompt: str, transparent: bool, on_model: OnModel | None = None, size: Surface | None = None, quality: Quality = 'balanced') -> bytes:
        return self._painted('image', token, quality, lambda model: self._edit_image(model, token, images, prompt, transparent, size, quality), on_model)

    def _edit_image(self, model: str, token: str, images: list[bytes], prompt: str, transparent: bool, size: Surface | None, quality: Quality) -> bytes:
        boundary = 'xds' + uuid.uuid4().hex
        fields = [('model', model), ('prompt', prompt), ('size', size or 'auto'), ('output_format', 'png'),
                  ('quality', QUALITIES[quality]), ('background', 'transparent' if transparent else 'auto')]
        body = b''
        for name, value in fields:
            body += f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
        for index, image in enumerate(images):
            body += (f'--{boundary}\r\nContent-Disposition: form-data; name="image[]"; filename="image-{index + 1}.png"\r\n'
                     'Content-Type: image/png\r\n\r\n').encode() + image + b'\r\n'
        body += f'--{boundary}--\r\n'.encode()
        return self._picture(self._json(urllib.request.Request(OPENAI + '/images/edits', data=body, method='POST', headers={
            'Authorization': 'Bearer ' + token, 'Content-Type': 'multipart/form-data; boundary=' + boundary}), MAX_IMAGE_ANSWER))

    def vectorize(self, token: str, image: bytes, prompt: str, temperature: float, on_model: OnModel | None = None) -> str:
        return self._pooled('text', token, self.text_models, lambda model: svg_from(self._write(model, token, [image], prompt, temperature)), on_model)

    def plan(self, token: str, images: list[bytes], prompt: str, on_model: OnModel | None = None) -> dict:
        return self._pooled('text', token, self.text_models, lambda model: plan_from(self._write(model, token, images, prompt)), on_model)

    def study(self, token: str, images: list[bytes], prompt: str, on_model: OnModel | None = None) -> dict:
        return self.longer(lambda: self._pooled('text', token, self.text_models, lambda model: study_from(
            self._write(model, token, images, prompt, shaped={'text': {'format': {'type': 'json_object'}}}, thorough=True)), on_model))

    def build3d(self, token: str, images: list[bytes], prompt: str, on_model: OnModel | None = None, thorough: bool = False) -> dict:
        # JSON mode makes the answer one object; its fields are still checked here (SC-0174).
        return self.longer(lambda: self._pooled('text', token, self.text_models, lambda model: generation_from(
            self._write(model, token, images, prompt, shaped={'text': {'format': {'type': 'json_object'}}}, thorough=thorough)), on_model))

    def _write(self, model: str, token: str, images: list[bytes], prompt: str, temperature: float | None = None, shaped: dict | None = None, thorough: bool = False) -> str:
        detail = {'detail': 'high'} if thorough else {}
        content = [{'type': 'input_text', 'text': prompt}, *({'type': 'input_image', 'image_url': png_url(image), **detail} for image in images)]

        def ask(settings: dict) -> dict:
            return self._json(post(OPENAI + '/responses', {'model': model, **settings, **(shaped or {}), 'input': [{'role': 'user', 'content': content}]},
                                   {'Authorization': 'Bearer ' + token}), MAX_TEXT_ANSWER)
        try:
            answer = ask({**({} if temperature is None else {'temperature': temperature}), **({'reasoning': {'effort': 'high'}} if thorough else {})})
        except IdentityError as refused:
            # Reasoning models refuse a temperature, whose instruction already carries the creativity, and the others refuse an effort.
            if 'temperature' not in refused.reason and not (thorough and 'reasoning' in refused.reason):
                raise
            answer = ask({})
        text = answer.get('output_text') or ''.join(part.get('text', '') for item in answer.get('output', []) if isinstance(item, dict)
                                                    for part in item.get('content', []) if isinstance(part, dict))
        return text


class AnthropicProvider(HttpProvider):
    """Claude over the Messages API. It reads images and writes drawings; it returns no pictures.

    The answer is streamed, as Anthropic asks for long requests, and no temperature is sent: API
    version 2026-10-21 refuses it, and the instruction already carries the creativity.
    """
    id = 'anthropic'
    name = 'Claude'

    def _refusal(self, error: urllib.error.HTTPError) -> IdentityError:
        return anthropic_refusal(error)

    def edit_image(self, token: str, images: list[bytes], prompt: str, transparent: bool, on_model: OnModel | None = None, size: Surface | None = None, quality: Quality = 'balanced') -> bytes:
        raise IdentityError(422, PROVIDERS['anthropic'].no_bitmap)

    def vectorize(self, token: str, image: bytes, prompt: str, temperature: float, on_model: OnModel | None = None) -> str:
        return self._written(token, [image], prompt, svg_from, on_model)

    def plan(self, token: str, images: list[bytes], prompt: str, on_model: OnModel | None = None) -> dict:
        return self._written(token, images, prompt, plan_from, on_model)

    def study(self, token: str, images: list[bytes], prompt: str, on_model: OnModel | None = None) -> dict:
        return self.longer(lambda: self._written(token, images, prompt, study_from, on_model, {'output_config': {'effort': 'high'}}))

    def build3d(self, token: str, images: list[bytes], prompt: str, on_model: OnModel | None = None, thorough: bool = False) -> dict:
        # The skill asks for one JSON object; what comes back is checked field by field (SC-0174).
        # Its models think at their middle effort unless asked, and thinking shares the room of the answer.
        return self.longer(lambda: self._written(token, images, prompt, generation_from, on_model, {'max_tokens': ANTHROPIC_MAX_TOKENS * 2, 'output_config': {'effort': 'high'}} if thorough else {}))

    def _written(self, token: str, images: list[bytes], prompt: str, read: Callable[[str], Any], on_model: OnModel | None, settings: dict | None = None) -> Any:
        encoded = [base64.b64encode(image).decode() for image in images]
        if any(len(data) > ANTHROPIC_IMAGE_CHARS for data in encoded):
            raise IdentityError(422, 'Claude accepts images of up to 10 MB; choose a smaller selection or another provider')
        content = [*({'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/png', 'data': data}} for data in encoded), {'type': 'text', 'text': prompt}]

        def call(model: str) -> Any:
            return read(self._exchange(post(ANTHROPIC + '/messages', {
                'model': model, 'max_tokens': ANTHROPIC_MAX_TOKENS, 'stream': True, **(settings or {}), 'messages': [{'role': 'user', 'content': content}]},
                {'x-api-key': token, 'anthropic-version': ANTHROPIC_VERSION}), self._message))
        return self._pooled('text', token, self.text_models, call, on_model)

    def _message(self, answer) -> str:
        """The text of a streamed message: complete, within its size and within its time."""
        deadline = time.monotonic() + self.patience() * 2
        text, size, reason, ended = [], 0, None, False
        while not ended:
            line = answer.readline(MAX_TEXT_ANSWER + 1)
            size += len(line)
            if size > MAX_TEXT_ANSWER:
                raise IdentityError(502, 'The answer of Claude is too large')
            if time.monotonic() > deadline:
                raise TimeoutError
            if not line:
                break
            if not line.startswith(b'data:'):
                continue
            event = json.loads(line[5:])
            kind, delta = event.get('type'), event.get('delta') or {}
            if kind == 'content_block_delta' and delta.get('type') == 'text_delta':
                text.append(str(delta.get('text', '')))
            elif kind == 'message_delta':
                reason = delta.get('stop_reason') or reason
            elif kind == 'error':
                overloaded = (event.get('error') or {}).get('type') == 'overloaded_error'
                raise IdentityError(502, 'Claude is overloaded at the moment; try again in a few minutes' if overloaded else 'Claude stopped with an error while it answered')
            ended = kind == 'message_stop'
        if reason == 'refusal':
            raise IdentityError(502, 'Claude declined this request')
        if reason == 'max_tokens':
            raise IdentityError(502, 'The drawing is longer than one answer of Claude; choose a smaller selection or a simpler result')
        if not ended:
            raise IdentityError(502, 'Claude closed the connection before it finished')
        return ''.join(text)


class OpenRouterProvider(HttpProvider):
    """OpenRouter over HTTPS: its Image API for pictures and chat completions for drawings."""
    id = 'openrouter'
    name = 'OpenRouter'
    policy: DataPolicy = 'private'

    def under(self, policy: DataPolicy) -> 'OpenRouterProvider':
        """The same provider bound to the data policy of one request."""
        bound = copy.copy(self)
        bound.policy = policy
        return bound

    def _refusal(self, error: urllib.error.HTTPError) -> IdentityError:
        return openrouter_refusal(error.code, error_detail(error), self.policy == 'private')

    def _no_model(self, refused: list[str]) -> str:
        if self.policy == 'private':
            return NO_PRIVATE_MODEL
        return super()._no_model(refused)

    def _ask(self, path: str, body: dict, token: str, limit: int) -> dict:
        if self.policy == 'private':
            # zdr leaves out the companies that store requests, and data_collection those that train on them.
            body = {**body, 'provider': {'zdr': True, 'data_collection': 'deny'}}
        answer = self._json(post(OPENROUTER + path, body, {'Authorization': 'Bearer ' + token}), limit)
        self._raise_inner(answer)
        return answer

    def _raise_inner(self, holder: dict) -> None:
        detail = holder.get('error')
        if detail:
            detail = detail if isinstance(detail, dict) else {}
            code = detail.get('code')
            raise openrouter_refusal(code if isinstance(code, int) else 502, detail, self.policy == 'private')

    def edit_image(self, token: str, images: list[bytes], prompt: str, transparent: bool, on_model: OnModel | None = None, size: Surface | None = None, quality: Quality = 'balanced') -> bytes:
        references = [{'type': 'image_url', 'image_url': {'url': png_url(image)}} for image in images]

        def call(model: str) -> bytes:
            # The models of Google do not list an output format or a quality among what they accept.
            google = model.startswith('google/')
            wanted = {} if google else {'output_format': 'png', 'quality': QUALITIES[quality]}
            if size:
                # They take a shape and a tier; the others take the pixels.
                wanted |= {'aspect_ratio': ASPECTS[size], 'resolution': '1K'} if google else {'size': size}
            return self._picture(self._ask('/images', {'model': model, 'prompt': prompt, 'input_references': references, **wanted,
                                                       'background': 'transparent' if transparent else 'auto'}, token, MAX_IMAGE_ANSWER))
        return self._painted('image:' + self.policy, token, quality, call, on_model)

    def vectorize(self, token: str, image: bytes, prompt: str, temperature: float, on_model: OnModel | None = None) -> str:
        return self._written(token, [image], prompt, svg_from, on_model)

    def plan(self, token: str, images: list[bytes], prompt: str, on_model: OnModel | None = None) -> dict:
        return self._written(token, images, prompt, plan_from, on_model)

    def study(self, token: str, images: list[bytes], prompt: str, on_model: OnModel | None = None) -> dict:
        return self.longer(lambda: self._written(token, images, prompt, study_from, on_model, {'response_format': {'type': 'json_object'}}))

    def build3d(self, token: str, images: list[bytes], prompt: str, on_model: OnModel | None = None, thorough: bool = False) -> dict:
        # A model that cannot keep to JSON is still checked field by field (SC-0174).
        return self.longer(lambda: self._written(token, images, prompt, generation_from, on_model, {'response_format': {'type': 'json_object'}, **({'reasoning': {'effort': 'high'}} if thorough else {})}))

    def _written(self, token: str, images: list[bytes], prompt: str, read: Callable[[str], Any], on_model: OnModel | None, shaped: dict | None = None) -> Any:
        content = [{'type': 'text', 'text': prompt}, *({'type': 'image_url', 'image_url': {'url': png_url(image)}} for image in images)]

        def call(model: str) -> Any:
            answer = self._ask('/chat/completions', {'model': model, 'messages': [{'role': 'user', 'content': content}], **(shaped or {})}, token, MAX_TEXT_ANSWER)
            try:
                choice = answer['choices'][0]
                self._raise_inner(choice)
                text, ended = choice['message']['content'], choice.get('finish_reason')
            except (KeyError, IndexError, TypeError, AttributeError):
                raise IdentityError(502, 'OpenRouter answered without a drawing') from None
            if ended == 'length':
                raise IdentityError(502, 'The drawing is longer than one answer of the model; choose a smaller selection or a simpler result')
            return read(text if isinstance(text, str) else '')
        return self._pooled('text:' + self.policy, token, self.text_models, call, on_model)


def default_providers() -> dict[str, Provider]:
    return {'openai': OpenAiProvider(), 'anthropic': AnthropicProvider(), 'openrouter': OpenRouterProvider()}
