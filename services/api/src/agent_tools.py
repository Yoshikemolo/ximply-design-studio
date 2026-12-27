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
from typing import Annotated, Any, Awaitable, Callable, Literal, Mapping

from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator

from .external_tokens import TokenVault
from .identity import AuditLog, IdentityError, require_permission
from .scene_generation import DRAWN, LAYERS, MAX_STUDY_PARTS, SKILL_VERSION, Drawn, Layer, Study, close_instruction, generation_instruction, layer_instruction, part_instruction, study_instruction, views_instruction
# The adapters live in providers; the names below stay importable from here.
from .providers import (PROVIDERS, DataPolicy, OpenAiProvider, Provider, ProviderId, Quality, Surface, model_pool, provider_refusal, required_models,  # noqa: F401
                        svg_from)

MAX_IMAGE_BYTES = 20 * 1024 * 1024
LOG = logging.getLogger('xds.agent_tools')
PNG_SIGNATURE = b'\x89PNG\r\n\x1a\n'
# Seconds of silence after which a streamed request sends a heartbeat line.
HEARTBEAT_SECONDS = 15.0

Action = Literal['free', 'style', 'reinterpret', 'upscale', 'enhance', 'remove-watermark', 'remove-background', 'remove-object', 'vectorize', 'split']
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
    'split': 'Find every separate illustration of the image, so that each one becomes an object of its own.',
}


class TilePart(BaseModel):
    """One piece of a picture larger than a surface of the model (SC-0162)."""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['tile']
    column: Annotated[int, Field(ge=1, le=64)]
    row: Annotated[int, Field(ge=1, le=64)]
    columns: Annotated[int, Field(ge=1, le=64)]
    rows: Annotated[int, Field(ge=1, le=64)]
    # Image 1 already shows the finished change, enlarged, and only needs its detail.
    guided: bool
    transparent: bool


class ObjectPart(BaseModel):
    """One object of several, painted alone on its own surface (SC-0163)."""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['object']
    name: Annotated[str, Field(min_length=1, max_length=80)]
    description: Annotated[str, Field(max_length=1500)] = ''
    style: Annotated[str, Field(max_length=1500)] = ''


class WholePart(BaseModel):
    """The whole picture at the size of one surface, which the pieces then follow (SC-0162)."""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['whole']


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
    # A plan lists the objects of a request and paints nothing (SC-0163).
    output: Literal['bitmap', 'vector', 'plan'] = 'bitmap'
    # The exact surface to paint; without it the model chooses.
    size: Surface | None = None
    # How much time and cost a picture may take (SC-0168).
    quality: Quality = 'balanced'
    part: Annotated[TilePart | ObjectPart | WholePart, Field(discriminator='kind')] | None = None
    # The same region before the change, for the pieces of a large picture.
    originalPng: Annotated[str, Field(max_length=30_000_000)] | None = None
    selectionSvg: Annotated[str, Field(max_length=600_000)] | None = None
    # The context holds pictures: a vector result redraws them as shapes (owner decision of 2026-09-24).
    pictures: bool = False


class DrawnPart(BaseModel):
    """The drawing of a part of the study that the picture did not make clear (SC-0200)."""
    model_config = ConfigDict(extra='forbid')
    part: Annotated[int, Field(ge=0, lt=MAX_STUDY_PARTS)]
    png: Annotated[str, Field(max_length=30_000_000)]


class Generation3dRequest(BaseModel):
    """Generate 3D object from selection (SC-0174): the selected illustration as a PNG, and the user's words."""
    model_config = ConfigDict(extra='forbid')
    provider: ProviderId | None = None
    dataPolicy: DataPolicy | None = None
    prompt: Annotated[str, Field(max_length=4000)] = ''
    selectionPng: Annotated[str, Field(max_length=30_000_000)]
    # Studying the picture, drawing the sides and the finest part, building, or correcting what was built (SC-0197, SC-0198).
    stage: Literal['study', 'views', 'close', 'part', 'build', 'review'] = 'build'
    quality: Quality = 'balanced'
    # Which side to draw: each is a picture of its own, and the others are drawn to match the first (SC-0200).
    draw: Drawn | Layer | None = None
    normalsPng: Annotated[str, Field(max_length=30_000_000)] | None = None
    depthPng: Annotated[str, Field(max_length=30_000_000)] | None = None
    sidePng: Annotated[str, Field(max_length=30_000_000)] | None = None
    backPng: Annotated[str, Field(max_length=30_000_000)] | None = None
    topPng: Annotated[str, Field(max_length=30_000_000)] | None = None
    frontPng: Annotated[str, Field(max_length=30_000_000)] | None = None
    detailsPng: Annotated[str, Field(max_length=30_000_000)] | None = None
    focus: Annotated[list[Literal['whole', 'main', 'ends', 'fittings']], Field(max_length=4)] | None = None
    closePng: Annotated[str, Field(max_length=30_000_000)] | None = None
    renderClosePng: Annotated[str, Field(max_length=30_000_000)] | None = None
    study: Study | None = None
    # The part of the study to draw, and those already drawn.
    part: Annotated[int, Field(ge=0, lt=MAX_STUDY_PARTS)] | None = None
    partsPng: Annotated[list[DrawnPart], Field(min_length=1, max_length=4)] | None = None
    renderPng: Annotated[str, Field(max_length=30_000_000)] | None = None
    # The answer being corrected, as the model wrote it.
    previous: Annotated[str, Field(max_length=2_000_000)] | None = None

    @model_validator(mode='after')
    def fits_its_stage(self):
        sides = {f'{name}Png' for name in (*DRAWN, *LAYERS)}
        given = {name for name in ('study', 'detailsPng', 'focus', 'draw', *sides, 'closePng', 'part', 'partsPng', 'renderPng', 'renderClosePng', 'previous') if getattr(self, name) is not None}
        allowed = {'study': set(), 'views': {'study', 'detailsPng', 'draw', 'sidePng'}, 'close': {'study', 'detailsPng', 'sidePng'}, 'part': {'study', 'detailsPng', 'sidePng', 'part'}, 'build': {'study', 'detailsPng', 'closePng', 'partsPng', *sides},
                   'review': {'study', 'detailsPng', 'focus', 'closePng', 'partsPng', 'renderPng', 'renderClosePng', 'previous', *sides}}[self.stage]
        needed = {'review': {'renderPng', 'previous'}, 'close': {'study', 'sidePng'}, 'views': {'draw'}, 'part': {'study', 'part'}}.get(self.stage, set())
        if given - allowed or not needed <= given or (self.draw in ('side', *LAYERS) and self.sidePng is not None):
            raise ValueError('This stage takes other pictures')
        named = [item.part for item in self.partsPng or []] + ([self.part] if self.part is not None else [])
        if named and (len(set(named)) < len(named) or max(named) >= len(self.study.parts if self.study else [])):
            raise ValueError('A drawing is of a part of the study')
        return self


class SavedPrompt(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: Annotated[str, Field(min_length=1, max_length=64, pattern=r'^[A-Za-z0-9_-]+$')]
    title: Annotated[str, Field(min_length=1, max_length=80)]
    prompt: Annotated[str, Field(max_length=4000)]
    action: Action = 'free'
    creativity: Annotated[float, Field(ge=0, le=1)] = 0.5
    favorite: bool = False
    output: Literal['bitmap', 'vector', 'scene3d'] = 'bitmap'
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


def surface_like(png: bytes) -> str:
    """The surface whose proportions are nearest to those of a picture, so that a layer drawn over it keeps them."""
    wide, tall = (int.from_bytes(png[start:start + 4], 'big') for start in (16, 20)) if len(png) >= 24 and png[12:16] == b'IHDR' else (1, 1)
    shape = wide / tall if wide and tall else 1
    return '1536x1024' if shape > 1.22 else '1024x1536' if shape < 0.82 else '1024x1024'


def instruction(request: GenerationRequest, has_selection: bool) -> str:
    """The text sent with the images: the action, the user's words and what each image is."""
    if isinstance(request.part, TilePart):
        return tile_instruction(request, request.part)
    if isinstance(request.part, ObjectPart):
        return object_instruction(request, request.part, has_selection)
    parts = [ACTIONS[request.action]]
    if request.prompt.strip():
        parts.append('Instruction of the user: ' + request.prompt.strip())
    if request.scope == 'selection' and has_selection:
        parts.append('Image 1 is the selected objects of a design document, rendered as a PNG with transparency; '
                     'change only them. Image 2, when present, is the whole document, for context only.')
    else:
        parts.append('Image 1 is the whole design document rendered as a PNG; apply the change to it.')
    if isinstance(request.part, WholePart):
        parts.append('Keep every part exactly where it is in Image 1, at the same size, and keep any empty margin empty: '
                     'the result is laid over the original.')
    if request.selectionData and request.scope == 'selection':
        parts.append('Structured data of the selected objects, as the editor stores them (JSON): ' + request.selectionData[:20000])
    if request.creativity < 0.34:
        parts.append('Follow the instruction strictly and change nothing else.')
    elif request.creativity > 0.66:
        parts.append('You may take creative liberties while keeping the intent.')
    return '\n\n'.join(parts)


def tile_instruction(request: GenerationRequest, part: TilePart) -> str:
    """One piece of a large picture: the same content as its draft, with its full detail."""
    where = f'This is the piece in column {part.column} of {part.columns} and row {part.row} of {part.rows} of one larger picture.'
    keep = ('Return the same piece, framed exactly as Image 1: every edge, shape and colour stays in its place, nothing is added, '
            'removed, moved, centred or completed, and shapes cut by the border stay cut there, because the pieces are joined afterwards.')
    if part.guided:
        others = ('Image 2 is the same region of the original before the change, only to recover details. ' if request.originalPng else '')
        parts = [where + ' Image 1 is that piece with the change already made, enlarged and therefore soft. Paint it again sharp, with full detail.', keep,
                 others + 'The last image is the whole finished picture, only so that you understand what the piece belongs to.',
                 'The change already made, for reference; do not apply it again: ' + ACTIONS[request.action]
                 + (' ' + request.prompt.strip() if request.prompt.strip() else '')]
    else:
        parts = [where + ' Image 1 is that piece, enlarged. ' + ACTIONS[request.action], keep,
                 'The last image is the whole picture, only so that you understand what the piece belongs to.']
        if request.prompt.strip():
            parts.append('Instruction of the user: ' + request.prompt.strip())
    if part.transparent:
        parts.append('Keep the transparent areas of Image 1 transparent.')
    return '\n\n'.join(parts)


def object_instruction(request: GenerationRequest, part: ObjectPart, has_selection: bool) -> str:
    """One object of several: alone, complete and on a transparent background."""
    parts = [f'Paint exactly one object: {part.name}.' + (' ' + part.description if part.description else ''),
             'Show it alone and complete, filling most of the surface without touching its borders, on a fully transparent background: '
             'no scene, frame, caption, shadow on the ground or any other object.']
    if part.style:
        parts.append('It belongs to a set that shares this style: ' + part.style)
    parts.append('The images are references of the design document it is for' + (': first the objects the user selected, then the whole document' if has_selection else '')
                 + '. Do not copy them into the result unless the description asks for it.')
    if request.prompt.strip():
        parts.append('The request of the user for the whole set, of which you paint only this object: ' + request.prompt.strip())
    return '\n\n'.join(parts)


def plan_instruction(request: GenerationRequest, has_selection: bool) -> str:
    """Asks which separate objects a request is about, so that each keeps its own layer."""
    first = 'the objects the user selected' if has_selection else 'the whole design document'
    page = 'Image 2, the whole document' if has_selection else 'Image 1'
    parts = ['You prepare the work of a design editor where every object is a layer of its own. Answer with exactly one JSON object and nothing else: '
             '{"mode": "single" | "create" | "split", "style": string, "objects": [{"name": string, "description": string, "box": [x, y, width, height]}]}. '
             f'Image 1 is {first}. Boxes are in thousandths of the width and height of the image they refer to, from its top left corner.']
    if request.action == 'split':
        parts.append('Use the mode "split".')
    else:
        parts.append('Choose the mode from the instruction. "split": it asks to separate, cut out or extract things that Image 1 already shows, as sprites, '
                     'stickers, icons or layers. "create": it asks for two or more new independent objects. "single": anything else, such as changing '
                     'Image 1 as a whole, or one scene or one object; then leave the objects empty.')
    parts.append('For "split", list every separate illustration of Image 1 once, with a tight box in Image 1 that holds all of it, including its detached '
                 'parts, and an empty description. Things that form one illustration together are one object. '
                 f'For "create", list at most 16 objects from back to front; each box says where it goes in {page}, at a sensible size and without '
                 'overlaps unless asked; the description tells a painter who sees nothing else what it looks like, and the style is shared by all of them. '
                 'Write short names in the language of the instruction.')
    if request.prompt.strip():
        parts.append('Instruction of the user: ' + request.prompt.strip())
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

    async def deliver(request: Request, work: Callable[..., dict[str, Any]], finish: Callable[..., Awaitable[None]],
                      record: Callable[[str], None], cancelled: threading.Event):
        """The answer of a request to a model: one JSON object, or a stream of lines while it works."""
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
                    yield json.dumps({'type': 'error', 'status': refused.status, 'detail': refused.reason, **({'retry': True} if refused.retry else {})}) + '\n'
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

    async def receiver(current: dict, named: str | None, data_policy: str | None) -> tuple[str, Any, Provider, str | None]:
        """The provider in use, bound to its data option, as the panel named them to the person."""
        chosen = await run_in_threadpool(vault.active, current['subject'])
        if not chosen:
            raise IdentityError(409, 'Connect an AI provider first: OpenAI, Claude or OpenRouter')
        info, provider = PROVIDERS[chosen], providers[chosen]
        policy = await run_in_threadpool(vault.policy, current['subject'], chosen)
        # Only the provider in use receives requests, and only as the panel said it would.
        if (named or chosen) != chosen or (data_policy or policy) != policy:
            raise IdentityError(409, 'The provider in use or its data option changed; check it in AI Tools and try again. Nothing was sent')
        if policy:
            provider = provider.under(policy)
        return chosen, info, provider, policy

    @router.post('/api/ai/generate')
    async def generate(body: GenerationRequest, current: Current, request: Request):
        selection = png_bytes(body.selectionPng, 'selection image')
        document = png_bytes(body.documentPng, 'document image')
        original = png_bytes(body.originalPng, 'original image')
        if body.scope == 'selection' and selection is None:
            raise IdentityError(422, 'Select objects, or choose the whole document as the context')
        if body.scope == 'document' and document is None:
            raise IdentityError(422, 'The document image is missing')
        if body.action in ('free', 'style', 'reinterpret', 'remove-object') and not body.prompt.strip():
            raise IdentityError(422, 'Write what the model should do')
        chosen, info, provider, policy = await receiver(current, body.provider, body.dataPolicy)
        planning = body.output == 'plan'
        if body.action == 'split' and not planning:
            raise IdentityError(422, 'Splitting into objects only asks for their list')
        vector = not planning and (body.output == 'vector' or body.action == 'vectorize')
        if not vector and not planning and info.no_bitmap:
            raise IdentityError(422, info.no_bitmap)
        token = await run_in_threadpool(vault.get, current['subject'], chosen)
        if not token:
            raise IdentityError(409, f'Save your {info.name} API token first; nothing was sent')
        images = [selection, original, document] if body.scope == 'selection' else [document]
        images = [image for image in images if image is not None]
        text = (plan_instruction if planning else vector_instruction if vector else instruction)(body, selection is not None)
        transparent = body.part.transparent if isinstance(body.part, TilePart) else (
            body.action == 'remove-background' or body.scope == 'selection' or isinstance(body.part, ObjectPart))
        if not running.acquire(blocking=False):
            raise IdentityError(429, 'Too many requests are running; wait for one to finish', retry=True)
        cancelled = threading.Event()
        kind = 'plan' if planning else 'vector' if vector else 'bitmap'

        def work(on_model: Callable[[str], None] | None = None) -> dict[str, Any]:
            used: list[str] = []

            def announce(model: str) -> None:
                if cancelled.is_set():
                    raise RequestCancelled
                used.append(model)
                if on_model:
                    on_model(model)
            result: dict[str, Any]
            if planning:
                result = {'kind': 'plan', **provider.plan(token, images, text, on_model=announce)}
            elif vector:
                result = {'kind': 'svg', 'svg': provider.vectorize(token, images[0], text, round(0.2 + body.creativity * 0.8, 2), on_model=announce)}
            else:
                data = provider.edit_image(token, images, text, transparent, on_model=announce, quality=body.quality, **({'size': body.size} if body.size else {}))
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
                         {'provider': chosen, **({'dataPolicy': policy} if policy else {}), 'action': body.action, 'scope': body.scope, 'output': kind, **({'quality': body.quality} if kind == 'bitmap' else {}), **({'part': body.part.kind} if body.part else {}), 'images': len(images),
                          'bytes': sum(len(image) for image in images), 'outcome': outcome}, clock())

        async def finish(outcome: str, refused: IdentityError | None = None) -> None:
            running.release()
            if refused is not None:
                # The provider's own reason goes to the server log for diagnosis: never the prompt,
                # the pictures or the token, which the reason does not carry.
                LOG.warning('Agent request refused (%s, %s, %s, %s): %s', chosen, body.action, kind,
                            provider_name(provider, vector or planning), refused.reason)
            await run_in_threadpool(record, outcome)

        return await deliver(request, work, finish, record, cancelled)

    @router.post('/api/ai/generate-3d')
    async def generate_3d(body: Generation3dRequest, current: Current, request: Request):
        """A 3D object built by the model from the selected illustration, checked before it is returned (SC-0174)."""
        selection = png_bytes(body.selectionPng, 'selection image')
        chosen, info, provider, policy = await receiver(current, body.provider, body.dataPolicy)
        token = await run_in_threadpool(vault.get, current['subject'], chosen)
        if not token:
            raise IdentityError(409, f'Save your {info.name} API token first; nothing was sent')
        images = [selection]
        sides = [name for name in DRAWN if getattr(body, f'{name}Png') is not None]
        images += [png_bytes(getattr(body, f'{name}Png'), f'picture of the {name}') for name in sides]
        if body.closePng is not None:
            images.append(png_bytes(body.closePng, 'close picture'))
        if body.detailsPng is not None:
            images.append(png_bytes(body.detailsPng, 'picture of the details'))
        unclear = [item.part for item in body.partsPng or []]
        images += [png_bytes(item.png, 'picture of a part') for item in body.partsPng or []]
        layers = [name for name in LAYERS if getattr(body, f'{name}Png') is not None]
        images += [png_bytes(getattr(body, f'{name}Png'), f'layer of {name}') for name in layers]
        if body.renderPng is not None:
            images.append(png_bytes(body.renderPng, 'picture of the result'))
        if body.renderClosePng is not None:
            images.append(png_bytes(body.renderClosePng, 'close picture of the result'))
        drawing = body.stage in ('views', 'close', 'part')
        if drawing:
            if info.no_bitmap:
                raise IdentityError(422, info.no_bitmap)
            text = part_instruction(body.prompt, body.study, body.part, bool(sides), body.detailsPng is not None) if body.stage == 'part' else close_instruction(body.prompt, body.study, body.detailsPng is not None) if body.stage == 'close' else layer_instruction(body.prompt, body.draw, body.study, body.detailsPng is not None) if body.draw in LAYERS else views_instruction(body.prompt, body.draw, bool(sides), body.study, body.detailsPng is not None)
        elif body.stage == 'study':
            text = study_instruction(body.prompt)
        else:
            text = generation_instruction(body.prompt, sides, body.previous, body.study, body.closePng is not None, body.renderClosePng is not None, body.detailsPng is not None, body.focus, unclear, layers)
        if not running.acquire(blocking=False):
            raise IdentityError(429, 'Too many requests are running; wait for one to finish', retry=True)
        cancelled = threading.Event()

        def work(on_model: Callable[[str], None] | None = None) -> dict[str, Any]:
            used: list[str] = []

            def announce(model: str) -> None:
                if cancelled.is_set():
                    raise RequestCancelled
                used.append(model)
                if on_model:
                    on_model(model)
            if drawing:
                drawn = provider.edit_image(token, images, text, True, on_model=announce, size=surface_like(selection) if body.draw in LAYERS else '1536x1024' if body.stage == 'close' or body.draw == 'side' else '1024x1024', quality=body.quality)
                result = {'kind': body.stage, 'image': 'data:image/png;base64,' + base64.b64encode(drawn).decode(), 'provider': chosen}
            elif body.stage == 'study':
                result = {'kind': 'study', 'study': provider.study(token, images, text, on_model=announce), 'provider': chosen}
            else:
                result = {'kind': 'scene3d', 'skill': SKILL_VERSION, 'generation': provider.build3d(token, images, text, on_model=announce, thorough=body.quality != 'fast'), 'provider': chosen}
                if body.stage != 'review' and result['generation'] == {'done': True}:
                    raise IdentityError(502, 'The model did not answer with a 3D object')
            if used:
                result['model'] = used[-1]
            return result

        def record(outcome: str) -> None:
            # As for every request: what was asked of whom, never the prompt or the pixels.
            audit.record(current['subject'], current['subject'], 'agent-request',
                         {'provider': chosen, **({'dataPolicy': policy} if policy else {}), 'action': 'generate-3d', 'stage': body.stage, **({'draw': body.draw} if body.draw else {}), 'scope': 'selection', 'output': 'image' if drawing else 'text' if body.stage == 'study' else 'scene3d',
                          'skill': SKILL_VERSION, 'images': len(images), 'bytes': sum(len(image) for image in images), 'outcome': outcome}, clock())

        async def finish(outcome: str, refused: IdentityError | None = None) -> None:
            running.release()
            if refused is not None:
                LOG.warning('Agent request refused (%s, generate-3d, scene3d, %s): %s', chosen, provider_name(provider, True), refused.reason)
            await run_in_threadpool(record, outcome)

        return await deliver(request, work, finish, record, cancelled)

    @router.get('/api/me/prompts')
    async def saved(current: Current):
        return {'prompts': await run_in_threadpool(prompts.read, current['subject'])}

    @router.put('/api/me/prompts')
    async def save(body: PromptList, current: Current):
        await run_in_threadpool(prompts.write, current['subject'], body)
        return {'prompts': await run_in_threadpool(prompts.read, current['subject'])}

    return router
