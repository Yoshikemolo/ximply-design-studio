"""Agent tools: requests to an external model with the context the user chose (FEAT-0029, ADR-0037).

The browser sends a prompt, a quick action, the scope and the attachments it shows (the selected
objects as data and as a PNG, and the whole document as a PNG). The service calls the provider the
request names, OpenAI, Claude or OpenRouter, with the token of the user who asks, validates what comes back and returns one new object for the editor
to insert: a PNG picture, or an SVG drawing the editor imports as editable paths and groups.
Model output is untrusted data (SEC-0012); prompts and pixels are never logged or audited.
"""
import asyncio
import base64
import binascii
import hashlib
import json
import logging
import os
import threading
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any, Callable, Literal, Mapping

from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from .external_tokens import TokenVault
from .identity import AuditLog, IdentityError, require_permission
# The adapters live in providers; the names below stay importable from here.
from .providers import (PROVIDERS, DataPolicy, OpenAiProvider, Provider, ProviderId, model_pool, provider_refusal, required_models,  # noqa: F401
                        svg_from)

MAX_IMAGE_BYTES = 20 * 1024 * 1024
LOG = logging.getLogger('xds.agent_tools')
PNG_SIGNATURE = b'\x89PNG\r\n\x1a\n'
# Seconds of silence after which a streamed request sends a heartbeat line.
HEARTBEAT_SECONDS = 15.0

Action = Literal['free', 'style', 'reinterpret', 'upscale', 'enhance', 'remove-watermark', 'remove-background', 'remove-object', 'vectorize']
ACTIONS: dict[str, str] = {
    'free': 'Apply the instruction of the user.',
    'style': 'Change the visual style of the artwork as the user describes, keeping its composition and what it depicts.',
    'reinterpret': 'Reinterpret the artwork in the style the user names, keeping what it depicts and its composition.',
    'upscale': 'Rescale the image to a higher resolution, keeping every detail and adding no new content.',
    'enhance': 'Improve the quality of the image: sharpen it, remove noise and correct colour, without changing its content.',
    'remove-watermark': 'Remove every watermark, logo overlay or stamped text and restore what lies beneath it.',
    'remove-background': 'Remove the background completely and keep only the main subject on a transparent background.',
    'remove-object': 'Remove the object the user names and fill its area so that it blends with its surroundings.',
    'vectorize': 'Redraw the image as a clean vector drawing.',
}


class GenerationRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    # The provider the panel showed as the receiver; without it, the one the user has active.
    provider: ProviderId | None = None
    # The data option the panel showed beside it, for the provider that has one.
    dataPolicy: DataPolicy | None = None
    prompt: Annotated[str, Field(max_length=4000)] = ''
    action: Action = 'free'
    scope: Literal['selection', 'document'] = 'selection'
    creativity: Annotated[float, Field(ge=0, le=1)] = 0.5
    selectionPng: Annotated[str, Field(max_length=30_000_000)] | None = None
    documentPng: Annotated[str, Field(max_length=30_000_000)] | None = None
    selectionData: Annotated[str, Field(max_length=400_000)] | None = None
    # What the user wants back: pixels from the image model, or an editable drawing (FEAT-0029, SC-0157).
    output: Literal['bitmap', 'vector'] = 'bitmap'
    selectionSvg: Annotated[str, Field(max_length=600_000)] | None = None
    # The context holds pictures: a vector result redraws them as shapes (owner decision of 2026-09-24).
    pictures: bool = False


class SavedPrompt(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: Annotated[str, Field(min_length=1, max_length=64, pattern=r'^[A-Za-z0-9_-]+$')]
    title: Annotated[str, Field(min_length=1, max_length=80)]
    prompt: Annotated[str, Field(max_length=4000)]
    action: Action = 'free'
    creativity: Annotated[float, Field(ge=0, le=1)] = 0.5
    favorite: bool = False
    output: Literal['bitmap', 'vector'] = 'bitmap'
    hidden: bool = False


class PromptList(BaseModel):
    model_config = ConfigDict(extra='forbid')
    prompts: Annotated[list[SavedPrompt], Field(max_length=200)]


def png_bytes(data_url: str | None, name: str) -> bytes | None:
    """The bytes of a PNG data URL, refused when it is not a bounded PNG."""
    if data_url is None:
        return None
    prefix = 'data:image/png;base64,'
    if not data_url.startswith(prefix):
        raise IdentityError(422, f'The {name} must be a PNG image')
    try:
        data = base64.b64decode(data_url[len(prefix):], validate=True)
    except (binascii.Error, ValueError):
        raise IdentityError(422, f'The {name} is not valid base64') from None
    if len(data) > MAX_IMAGE_BYTES or not data.startswith(PNG_SIGNATURE):
        raise IdentityError(422, f'The {name} is not a PNG under 20 MB')
    return data


def instruction(request: GenerationRequest, has_selection: bool) -> str:
    """The text sent with the images: the action, the user's words and what each image is."""
    parts = [ACTIONS[request.action]]
    if request.prompt.strip():
        parts.append('Instruction of the user: ' + request.prompt.strip())
    if request.scope == 'selection' and has_selection:
        parts.append('Image 1 is the selected objects of a design document, rendered as a PNG with transparency; '
                     'change only them. Image 2, when present, is the whole document, for context only.')
    else:
        parts.append('Image 1 is the whole design document rendered as a PNG; apply the change to it.')
    if request.selectionData and request.scope == 'selection':
        parts.append('Structured data of the selected objects, as the editor stores them (JSON): ' + request.selectionData[:20000])
    if request.creativity < 0.34:
        parts.append('Follow the instruction strictly and change nothing else.')
    elif request.creativity > 0.66:
        parts.append('You may take creative liberties while keeping the intent.')
    return '\n\n'.join(parts)


# The drawing rules a vector answer must follow, given to the model as a skill: the editor
# imports the SVG as paths and groups, so the answer must be plain, structured geometry.
VECTOR_RULES = """You are a vector illustrator working inside a design editor. Answer with exactly one standalone SVG document and nothing else: no explanation and no Markdown fence.
Rules for the SVG:
- The root <svg> has xmlns="http://www.w3.org/2000/svg" and a viewBox: the viewBox of the source SVG when one is given, otherwise 0 0 and the pixel size of Image 1.
- Organise the drawing in <g> groups, one per logical part (for example a face, a leaf, a letter shape, a background), nested where parts belong together, each with a short descriptive id.
- Draw with <path>, <rect>, <circle>, <ellipse>, <polygon>, <polyline> and <line> only. Prefer few clean shapes with smooth cubic Bezier curves over many tiny segments.
- Paint with solid fill and stroke colours written as #rrggbb, and stroke-width where there is a stroke. Use <linearGradient> or <radialGradient> in <defs> only where a gradient is essential.
- Never use <image>, <text>, <foreignObject>, <script>, <style>, CSS classes, filters, masks, clip paths, patterns or external references.
- Order the elements from back to front, and keep every coordinate inside the viewBox.
- When a source SVG is given, edit it: keep the elements, ids and colours the instruction does not concern, and change only what it asks."""


def vector_instruction(request: GenerationRequest, has_selection: bool) -> str:
    """The text for an editable drawing: the rules, the action, the user's words and the source geometry."""
    parts = [VECTOR_RULES, 'Task: ' + ACTIONS[request.action]]
    if request.prompt.strip():
        parts.append('Instruction of the user: ' + request.prompt.strip())
    if request.scope == 'selection' and has_selection:
        parts.append('Image 1 is the selected objects rendered as a PNG; the SVG below is their source, when given. Draw only them.')
    else:
        parts.append('Image 1 is the whole design document rendered as a PNG; the SVG below is its source, when given.')
    if request.selectionSvg:
        parts.append('Source SVG:\n' + request.selectionSvg[:300_000])
    if request.pictures or (request.selectionData and '[picture sent as an image]' in request.selectionData):
        # Pixels become shapes: the pictures are only in Image 1, never in the source SVG.
        parts.append('The context holds bitmap pictures, which appear in Image 1 but not in the source SVG. Trace them: redraw each '
                     'picture as vector shapes that reproduce it, with one group per picture and nested groups per region or '
                     'object, flat colours sampled from the picture for each region, smooth outlines, and enough shapes to keep '
                     'its recognisable forms and main colour areas without imitating every pixel. Place the traced shapes where '
                     'the picture sits in Image 1, and keep the vector objects of the source SVG as they are unless the '
                     'instruction concerns them.')
    if request.creativity < 0.34:
        parts.append('Follow the instruction strictly and keep the drawing as close to the source as possible.')
    elif request.creativity > 0.66:
        parts.append('You may take creative liberties with shapes and colours while keeping the intent.')
    return '\n\n'.join(parts)


def provider_name(provider: Any, vector: bool) -> str:
    """The models a request could go to, for the log."""
    pool = getattr(provider, 'text_models' if vector else 'image_models', None)
    return '|'.join(pool) if pool else type(provider).__name__


class RequestCancelled(Exception):
    """The person cancelled while the models of a pool were still being tried."""


class PromptStore:
    """Each user's saved prompts, one file per user named by a digest of the subject."""

    def __init__(self, directory: Path):
        self.directory = directory
        self.lock = threading.Lock()

    def _path(self, subject: str) -> Path:
        return self.directory / f'{hashlib.sha256(subject.encode()).hexdigest()}.json'

    def read(self, subject: str) -> list[dict]:
        try:
            return PromptList.model_validate_json(self._path(subject).read_text(encoding='utf-8')).model_dump()['prompts']
        except (OSError, ValueError):
            return []

    def write(self, subject: str, prompts: PromptList) -> None:
        with self.lock:
            self.directory.mkdir(parents=True, exist_ok=True)
            path = self._path(subject)
            temporary = path.with_suffix('.tmp')
            temporary.write_text(prompts.model_dump_json(), encoding='utf-8')
            temporary.replace(path)


def agent_router(session: Callable, vault: TokenVault, prompts: PromptStore, audit: AuditLog, clock: Callable[[], datetime],
                 providers: Mapping[str, Provider]) -> APIRouter:
    router = APIRouter(tags=['agent tools'])
    running = threading.BoundedSemaphore(4)

    async def allowed(current: dict = Depends(session)) -> dict:
        require_permission(current, 'ai-tools')
        return current

    Current = Annotated[dict, Depends(allowed)]

    @router.post('/api/ai/generate')
    async def generate(body: GenerationRequest, current: Current, request: Request):
        selection = png_bytes(body.selectionPng, 'selection image')
        document = png_bytes(body.documentPng, 'document image')
        if body.scope == 'selection' and selection is None:
            raise IdentityError(422, 'Select objects, or choose the whole document as the context')
        if body.scope == 'document' and document is None:
            raise IdentityError(422, 'The document image is missing')
        if body.action in ('free', 'style', 'reinterpret', 'remove-object') and not body.prompt.strip():
            raise IdentityError(422, 'Write what the model should do')
        chosen = await run_in_threadpool(vault.active, current['subject'])
        if not chosen:
            raise IdentityError(409, 'Connect an AI provider first: OpenAI, Claude or OpenRouter')
        info, provider = PROVIDERS[chosen], providers[chosen]
        policy = await run_in_threadpool(vault.policy, current['subject'], chosen)
        # Only the provider in use receives requests, and only as the panel said it would.
        if (body.provider or chosen) != chosen or (body.dataPolicy or policy) != policy:
            raise IdentityError(409, 'The provider in use or its data option changed; check it in AI Tools and try again. Nothing was sent')
        if policy:
            provider = provider.under(policy)
        vector = body.output == 'vector' or body.action == 'vectorize'
        if not vector and info.no_bitmap:
            raise IdentityError(422, info.no_bitmap)
        token = await run_in_threadpool(vault.get, current['subject'], chosen)
        if not token:
            raise IdentityError(409, f'Save your {info.name} API token first; nothing was sent')
        images = [selection, document] if body.scope == 'selection' else [document]
        images = [image for image in images if image is not None]
        text = vector_instruction(body, selection is not None) if vector else instruction(body, selection is not None)
        if not running.acquire(blocking=False):
            raise IdentityError(429, 'Too many requests are running; wait for one to finish')
        cancelled = threading.Event()

        def work(on_model: Callable[[str], None] | None = None) -> dict[str, Any]:
            used: list[str] = []

            def announce(model: str) -> None:
                if cancelled.is_set():
                    raise RequestCancelled
                used.append(model)
                if on_model:
                    on_model(model)
            if vector:
                result: dict[str, Any] = {'kind': 'svg', 'svg': provider.vectorize(token, images[0], text, round(0.2 + body.creativity * 0.8, 2), on_model=announce)}
            else:
                data = provider.edit_image(token, images, text, body.action == 'remove-background' or body.scope == 'selection', on_model=announce)
                if not data.startswith(PNG_SIGNATURE) or len(data) > MAX_IMAGE_BYTES:
                    raise IdentityError(502, f'{info.name} answered with an image that is not a PNG under 20 MB')
                result = {'kind': 'image', 'png': 'data:image/png;base64,' + base64.b64encode(data).decode()}
            result['provider'] = chosen
            if used:
                result['model'] = used[-1]
            return result

        def record(outcome: str) -> None:
            # The audit keeps what was asked of whom, never the prompt or the pixels.
            audit.record(current['subject'], current['subject'], 'agent-request',
                         {'provider': chosen, **({'dataPolicy': policy} if policy else {}), 'action': body.action, 'scope': body.scope, 'output': 'vector' if vector else 'bitmap', 'images': len(images),
                          'bytes': sum(len(image) for image in images), 'outcome': outcome}, clock())

        async def finish(outcome: str, refused: IdentityError | None = None) -> None:
            running.release()
            if refused is not None:
                # The provider's own reason goes to the server log for diagnosis: never the prompt,
                # the pictures or the token, which the reason does not carry.
                LOG.warning('Agent request refused (%s, %s, %s, %s): %s', chosen, body.action, 'vector' if vector else 'bitmap',
                            provider_name(provider, vector), refused.reason)
            await run_in_threadpool(record, outcome)

        if 'application/x-ndjson' not in request.headers.get('accept', ''):
            try:
                result = await run_in_threadpool(work)
            except IdentityError as refused:
                await finish('failed', refused)
                raise
            except BaseException:
                await finish('failed')
                raise
            await finish('answered')
            return result

        async def events():
            # One JSON object per line: each model tried, a heartbeat while the model works, so
            # that no proxy closes a request that takes minutes, and then the result or the refusal.
            loop = asyncio.get_running_loop()
            queue: asyncio.Queue = asyncio.Queue()
            task = loop.run_in_executor(None, work, lambda model: loop.call_soon_threadsafe(queue.put_nowait, {'type': 'trying', 'model': model}))
            settled = False
            try:
                quiet = 0.0
                while True:
                    while not queue.empty():
                        quiet = 0.0
                        yield json.dumps(queue.get_nowait()) + '\n'
                    if task.done():
                        break
                    await asyncio.sleep(0.25)
                    quiet += 0.25
                    if quiet >= HEARTBEAT_SECONDS:
                        quiet = 0.0
                        yield json.dumps({'type': 'waiting'}) + '\n'
                try:
                    result = task.result()
                except IdentityError as refused:
                    settled = True
                    await finish('failed', refused)
                    yield json.dumps({'type': 'error', 'status': refused.status, 'detail': refused.reason}) + '\n'
                    return
                except Exception:  # noqa: BLE001 - reported to the panel as a failure, never as a trace
                    settled = True
                    await finish('failed')
                    yield json.dumps({'type': 'error', 'status': 500, 'detail': 'The request failed on the server'}) + '\n'
                    return
                settled = True
                await finish('answered')
                yield json.dumps({'type': 'result', **result}) + '\n'
            finally:
                if not settled:
                    # The person left: the place is free once the call under way ends, and no
                    # further model is tried. The provider may still charge for that call.
                    cancelled.set()

                    def ended(done) -> None:
                        done.cancelled() or done.exception()
                        running.release()
                        loop.run_in_executor(None, record, 'cancelled')
                    task.add_done_callback(ended)
        return StreamingResponse(events(), media_type='application/x-ndjson', headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})

    @router.get('/api/me/prompts')
    async def saved(current: Current):
        return {'prompts': await run_in_threadpool(prompts.read, current['subject'])}

    @router.put('/api/me/prompts')
    async def save(body: PromptList, current: Current):
        await run_in_threadpool(prompts.write, current['subject'], body)
        return {'prompts': await run_in_threadpool(prompts.read, current['subject'])}

    return router
