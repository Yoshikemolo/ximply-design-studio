"""3D objects a model builds from an illustration (SC-0174), mirrored from packages/domain/src/scene3d-generation.ts.

The model answers in the constrained format of the versioned skill beside this module. The
answer is untrusted data: it is parsed as JSON only, every field is known and bounded, names
are plain text, and no reference leads nowhere or round in a circle. Nothing in it is run or
fetched, and words inside it are never read as instructions (SEC-0012).
"""
import json
import logging
import math
from pathlib import Path
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field, ValidationError, model_validator

from .identity import IdentityError
from .scene3d import Real

LOG = logging.getLogger('xds.agent_tools')
SKILL_VERSION = 2
SKILL_PATH = Path(__file__).resolve().parent / 'skills' / f'scene3d-from-drawing.v{SKILL_VERSION}.md'
FORMAT = 'xds-scene3d-generation'

MAX_ANSWER_CHARS = 2_000_000
MAX_PIECES = 200
MAX_MATERIALS = 64
MAX_TEXTURES = 16
MAX_DEPTH = 16
MAX_OUTLINES = 16
MAX_HOLES = 16
MAX_OUTLINE_POINTS = 500
MAX_PATH_POINTS = 500
MAX_MESH_CORNERS = 5000
MAX_MESH_TRIANGLES = 10000
MAX_TOTAL_POINTS = 50000
MAX_NAME = 80
REACH = 1000.0
LEAST = 0.0001


def skill_text() -> str:
    """The instructions the model receives, read from the versioned file."""
    return SKILL_PATH.read_text(encoding='utf-8')


def plain_text(value: str) -> str:
    """Text on one line: whitespace and control characters become one space between words, as the editor does."""
    spaced = ''.join(' ' if char.isspace() or ord(char) < 0x20 or char in '\x7f\x85\ufeff' else char for char in value)
    return ' '.join(part for part in spaced.split(' ') if part)


def plain_name(value: str) -> str:
    name = plain_text(value)
    if not name or len(name) > MAX_NAME:
        raise ValueError(f'A name must have 1 to {MAX_NAME} characters')
    return name


Name = Annotated[str, Field(strict=True), AfterValidator(plain_name)]
Ident = Annotated[str, Field(strict=True, pattern=r'^[A-Za-z0-9_-]{1,40}$')]
Coordinate = Annotated[Real, Field(ge=-REACH, le=REACH)]
Size = Annotated[Real, Field(ge=LEAST, le=REACH)]
Extent = Annotated[Real, Field(ge=0, le=REACH)]
Unit = Annotated[Real, Field(ge=0, le=1)]
Flag = Annotated[bool, Field(strict=True)]
Color = Annotated[str, Field(strict=True, pattern=r'^#[0-9a-fA-F]{6}$')]
Vector = Annotated[list[Coordinate], Field(min_length=3, max_length=3)]
Scale = Annotated[list[Size], Field(min_length=3, max_length=3)]
Turn = Annotated[list[Annotated[Real, Field(ge=-360, le=360)]], Field(min_length=3, max_length=3)]


def flatten(width: int):
    """Reads a list of whole points, such as [[x, y], [x, y]], as one flat list; mixed lists are left to fail."""
    def read(value):
        if isinstance(value, list) and value and all(isinstance(item, list) for item in value):
            if any(len(item) != width for item in value):
                raise ValueError(f'A point has {width} numbers')
            return [number for item in value for number in item]
        return value
    return BeforeValidator(read)


def points(width: int, least: int, most: int):
    """A flat list of whole points of `width` numbers, from least to most of them, or a list of those points."""
    def check(values: list[float]) -> list[float]:
        if len(values) % width:
            raise ValueError('The numbers do not form whole points')
        return values
    return Annotated[list[Coordinate], Field(min_length=least * width, max_length=most * width), flatten(width), AfterValidator(check)]


class Strict(BaseModel):
    model_config = ConfigDict(extra='forbid')


class Box(Strict):
    type: Literal['box']
    size: Scale


class Sphere(Strict):
    type: Literal['sphere']
    radius: Size


class Cylinder(Strict):
    type: Literal['cylinder']
    top: Extent
    bottom: Extent
    height: Size

    @model_validator(mode='after')
    def has_width(self):
        if self.top < LEAST and self.bottom < LEAST:
            raise ValueError('A cylinder needs a radius')
        return self


class Torus(Strict):
    type: Literal['torus']
    radius: Size
    tube: Size


class Capsule(Strict):
    type: Literal['capsule']
    radius: Size
    length: Extent


class Plane(Strict):
    type: Literal['plane']
    width: Size
    height: Size


class Outline(Strict):
    points: points(2, 3, MAX_OUTLINE_POINTS)
    holes: Annotated[list[points(2, 3, MAX_OUTLINE_POINTS)], Field(max_length=MAX_HOLES)] = []


class Extrude(Strict):
    type: Literal['extrude']
    outlines: Annotated[list[Outline], Field(min_length=1, max_length=MAX_OUTLINES)]
    depth: Size
    bevel: Extent = 0


class Lathe(Strict):
    type: Literal['lathe']
    profile: points(2, 2, MAX_OUTLINE_POINTS)
    angle: Annotated[Real, Field(ge=1, le=360)] = 360

    @model_validator(mode='after')
    def outward(self):
        if any(radius < 0 for radius in self.profile[0::2]):
            raise ValueError('A lathe radius cannot be negative')
        return self


class Sweep(Strict):
    type: Literal['sweep']
    path: points(3, 2, MAX_PATH_POINTS)
    radius: Size
    closed: Flag = False


class Mesh(Strict):
    type: Literal['mesh']
    positions: points(3, 3, MAX_MESH_CORNERS)
    indices: Annotated[list[Annotated[int, Field(strict=True, ge=0)]], Field(min_length=3, max_length=3 * MAX_MESH_TRIANGLES), flatten(3)]

    @model_validator(mode='after')
    def whole_triangles(self):
        corners = len(self.positions) // 3
        if len(self.indices) % 3 or any(index >= corners for index in self.indices):
            raise ValueError('A mesh must have whole triangles of corners it has')
        return self


Shape = Annotated[Box | Sphere | Cylinder | Torus | Capsule | Plane | Extrude | Lathe | Sweep | Mesh, Field(discriminator='type')]


class Material(Strict):
    id: Ident
    name: Name
    color: Color
    metalness: Unit = 0
    roughness: Unit = 0.5
    opacity: Unit = 1
    emissive: Color = '#000000'
    emissiveIntensity: Annotated[Real, Field(ge=0, le=10)] = 1
    transmission: Unit = 0
    doubleSided: Flag = False
    texture: Ident | None = None


class Texture(Strict):
    id: Ident
    name: Name
    crop: Annotated[list[Real], Field(min_length=4, max_length=4)]

    @model_validator(mode='after')
    def inside(self):
        x, y, width, height = self.crop
        if not (0 <= x <= 1000 and 0 <= y <= 1000 and width >= 1 and height >= 1 and x + width <= 1000 and y + height <= 1000):
            raise ValueError('A crop box must lie inside the picture')
        return self


class Piece(Strict):
    id: Ident
    name: Name
    parent: Ident | None = None
    position: Vector = [0, 0, 0]
    rotation: Turn = [0, 0, 0]
    scale: Scale = [1, 1, 1]
    pivot: Vector = [0, 0, 0]
    material: Ident | None = None
    smooth: Flag | None = None
    shape: Shape | None = None


def shape_points(shape: BaseModel | None) -> int:
    """How many points a shape carries, which bounds the work of building it."""
    if isinstance(shape, Extrude):
        return sum(len(outline.points) // 2 + sum(len(hole) // 2 for hole in outline.holes) for outline in shape.outlines)
    if isinstance(shape, Lathe):
        return len(shape.profile) // 2
    if isinstance(shape, Sweep):
        return len(shape.path) // 3
    if isinstance(shape, Mesh):
        return len(shape.positions) // 3 + len(shape.indices) // 3
    return 0


def unique(items: list, kind: str) -> set[str]:
    names = {item.id for item in items}
    if len(names) != len(items):
        raise ValueError(f'Two {kind} have the same id')
    return names


class Generation(Strict):
    format: Literal['xds-scene3d-generation']
    version: Annotated[int, Field(strict=True, ge=1, le=1)]
    name: Name
    materials: Annotated[list[Material], Field(max_length=MAX_MATERIALS)] = []
    textures: Annotated[list[Texture], Field(max_length=MAX_TEXTURES)] = []
    pieces: Annotated[list[Piece], Field(min_length=1, max_length=MAX_PIECES)]

    @model_validator(mode='after')
    def linked(self):
        """References lead somewhere, links never go round, and the whole stays within its totals."""
        textures, materials = unique(self.textures, 'textures'), unique(self.materials, 'materials')
        pieces = unique(self.pieces, 'pieces')
        if any(material.texture is not None and material.texture not in textures for material in self.materials):
            raise ValueError('A material names a texture that does not exist')
        parents = {piece.id: piece.parent for piece in self.pieces}
        for piece in self.pieces:
            if piece.material is not None and piece.material not in materials:
                raise ValueError('A piece names a material that does not exist')
            if piece.parent is not None and piece.parent not in pieces:
                raise ValueError('A piece hangs from a piece that does not exist')
        for piece in self.pieces:
            depth, at = 0, piece.parent
            while at is not None:
                depth += 1
                if at == piece.id or depth > MAX_DEPTH:
                    raise ValueError('The links of the pieces go round in a circle or are too deep')
                at = parents[at]
        if sum(shape_points(piece.shape) for piece in self.pieces) > MAX_TOTAL_POINTS:
            raise ValueError('The shapes have too many points together')
        return self


def json_object(text: str) -> object:
    """The one JSON object of a model answer, maybe wrapped in words or a fence, never run."""
    if len(text) > MAX_ANSWER_CHARS:
        raise IdentityError(502, 'The 3D object the model answered with is too large')
    start, end = text.find('{'), text.rfind('}')
    if start < 0 or end < start:
        raise IdentityError(502, 'The model did not answer with a 3D object')
    try:
        return json.loads(text[start:end + 1], parse_constant=lambda _: math.nan)
    except (ValueError, RecursionError):
        raise IdentityError(502, 'The 3D object the model answered with is not valid JSON') from None


def generation_from(text: str) -> dict:
    """A validated generation from the text of a model, as plain data for the editor."""
    value = json_object(text)
    try:
        generation = Generation.model_validate(value)
    except ValidationError as error:
        # The log names where the first problem is, without echoing what the model wrote.
        first = error.errors(include_url=False, include_input=False)[0]
        LOG.warning('A generated 3D object was refused at %s: %s', '.'.join(str(part) for part in first.get('loc', ())) or 'root', first.get('type', ''))
        raise IdentityError(502, 'The 3D object the model answered with does not follow the format') from None
    return generation.model_dump(exclude_none=True)


def generation_instruction(prompt: str) -> str:
    """The skill, then the user's words, which only say what to build."""
    parts = [skill_text(), 'Image 1 is the illustration the user selected.']
    if prompt.strip():
        parts.append('Instruction of the user: ' + prompt.strip())
    return '\n\n'.join(parts)
