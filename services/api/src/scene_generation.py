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
SKILL_VERSION = 6
FORMAT_VERSION = 4
SKILL_PATH = Path(__file__).resolve().parent / 'skills' / f'scene3d-from-drawing.v{SKILL_VERSION}.md'
STUDY_PATH = SKILL_PATH.with_name('scene3d-study.v2.md')
VIEWS_PATH = SKILL_PATH.with_name('scene3d-views.v2.md')
CLOSE_PATH = SKILL_PATH.with_name('scene3d-close.v1.md')
REVIEW_PATH = SKILL_PATH.with_name('scene3d-review.v3.md')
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
MAX_PARTS = 24
MAX_SCULPTS = 40
MAX_FORMS = 160
MAX_LIMB_POINTS = 40
MAX_JOINTS = 24
MAX_PAINT = 60
MAX_SIDES = 10
MAX_EYE_LIGHTS = 6
MAX_STROKES = 200
MAX_STROKE_POINTS = 40
MAX_LETTERS = 60
MAX_LETTERINGS = 40
MAX_STUDY_PARTS = 9
MAX_FEATURES = 40
MAX_SECTIONS = 20
MAX_PICKED = 200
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


def spoken_words(value: str) -> str:
    text = plain_text(value)
    if not 1 <= len(text) <= MAX_LETTERS:
        raise ValueError(f'A text of 1 to {MAX_LETTERS} characters is expected')
    return text


class Lettering(Strict):
    """Words the editor makes as real letters (format version 4, SC-0198), in place of outlines."""
    text: Annotated[str, Field(strict=True), AfterValidator(spoken_words)]
    height: Size
    width: Size | None = None
    font: Literal['sans', 'serif', 'mono'] = 'sans'
    bold: Flag = True
    italic: Flag = False


class Extrude(Strict):
    type: Literal['extrude']
    outlines: Annotated[list[Outline], Field(min_length=1, max_length=MAX_OUTLINES)] | Lettering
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


class Band(Strict):
    """A flat strap that lies on what it goes round (format version 4, SC-0198)."""
    type: Literal['band']
    path: points(3, 3, MAX_PATH_POINTS)
    width: Size
    thickness: Size
    closed: Flag = False
    round: Unit = 0.6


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


def length(vector: list[float]) -> float:
    return math.sqrt(sum(part * part for part in vector))


class PlaneSpec(Strict):
    """An origin and a normal, with an x axis the editor makes square to the normal; see planeOf in the editor."""
    origin: Vector
    normal: Vector
    xAxis: Vector | None = None

    @model_validator(mode='after')
    def square(self):
        size = length(self.normal)
        if size < 1e-6:
            raise ValueError('A plane needs a normal')
        normal = [part / size for part in self.normal]
        given = self.xAxis if self.xAxis is not None else ([0, 0, -math.copysign(1, normal[0])] if abs(normal[0]) > 0.9 else [1, 0, 0])
        along = sum(a * b for a, b in zip(given, normal))
        if length([a - along * b for a, b in zip(given, normal)]) < 1e-6:
            raise ValueError('The x axis of a plane cannot lie along its normal')
        return self


SketchPlaneRef = Literal['front', 'top', 'right'] | PlaneSpec
Operation = Literal['new', 'add', 'remove', 'intersect']
Outlines = Annotated[list[Outline], Field(min_length=1, max_length=MAX_OUTLINES)]


class AllEdges(Strict):
    kind: Literal['all']


class FeatureEdges(Strict):
    kind: Literal['feature']
    feature: Ident


class PickedEdges(Strict):
    kind: Literal['picked']
    points: points(3, 1, MAX_PICKED)


Edges = Annotated[AllEdges | FeatureEdges | PickedEdges, Field(discriminator='kind')]


class FeatureBase(Strict):
    id: Ident
    name: Name | None = None


class ExtrudeStep(FeatureBase):
    type: Literal['extrude']
    plane: SketchPlaneRef
    outlines: Outlines | Lettering
    depth: Size
    back: Extent = 0
    symmetric: Flag = False
    draft: Annotated[Real, Field(ge=-89, le=89)] = 0
    operation: Operation | None = None


class RevolveStep(FeatureBase):
    type: Literal['revolve']
    plane: SketchPlaneRef
    outlines: Outlines
    axis: Literal['x', 'y']
    angle: Annotated[Real, Field(ge=0.01, le=360)] = 360
    operation: Operation | None = None


class FilletStep(FeatureBase):
    type: Literal['fillet']
    edges: Edges
    radius: Size


class ChamferStep(FeatureBase):
    type: Literal['chamfer']
    edges: Edges
    distance: Size


class ShellStep(FeatureBase):
    type: Literal['shell']
    faces: points(3, 0, MAX_PICKED)
    thickness: Coordinate

    @model_validator(mode='after')
    def thick(self):
        if abs(self.thickness) < LEAST:
            raise ValueError('A shell needs a thickness')
        return self


class BoxBody(Strict):
    type: Literal['box']
    size: Scale


class SphereBody(Strict):
    type: Literal['sphere']
    radius: Size


class CylinderBody(Strict):
    type: Literal['cylinder']
    radius: Size
    height: Size


class ConeBody(Strict):
    type: Literal['cone']
    bottom: Extent
    top: Extent
    height: Size

    @model_validator(mode='after')
    def has_width(self):
        if self.top < LEAST and self.bottom < LEAST:
            raise ValueError('A cone needs a radius at one end at least')
        return self


class TorusBody(Strict):
    type: Literal['torus']
    radius: Size
    tube: Size


class BodyStep(FeatureBase):
    type: Literal['body']
    shape: Annotated[BoxBody | SphereBody | CylinderBody | ConeBody | TorusBody, Field(discriminator='type')]
    position: Vector = [0, 0, 0]
    rotation: Turn = [0, 0, 0]
    operation: Operation | None = None


class MirrorStep(FeatureBase):
    type: Literal['mirror']
    plane: SketchPlaneRef


class PatternStep(FeatureBase):
    type: Literal['pattern']
    mode: Literal['linear', 'circular']
    direction: Vector
    point: Vector = [0, 0, 0]
    count: Annotated[int, Field(strict=True, ge=2, le=100)]
    step: Coordinate

    @model_validator(mode='after')
    def has_direction(self):
        if length(self.direction) < 1e-6:
            raise ValueError('A direction cannot be zero')
        return self


class ThreadStep(FeatureBase):
    type: Literal['thread']
    point: Vector
    pitch: Size
    length: Size
    depth: Size | None = None
    external: Flag
    turn: Literal['right', 'left'] = 'right'


class Section(Strict):
    plane: SketchPlaneRef
    points: points(2, 3, MAX_OUTLINE_POINTS)


class LoftStep(FeatureBase):
    type: Literal['loft']
    sections: Annotated[list[Section], Field(min_length=2, max_length=MAX_SECTIONS)]
    ruled: Flag = False
    operation: Operation | None = None


Step = Annotated[ExtrudeStep | RevolveStep | FilletStep | ChamferStep | ShellStep | BodyStep | MirrorStep | PatternStep | ThreadStep | LoftStep, Field(discriminator='type')]


class Part(Strict):
    """A parametric part (format version 2): features the solid kernel of the editor builds in order."""
    type: Literal['part']
    features: Annotated[list[Step], Field(min_length=1, max_length=MAX_FEATURES)]

    @model_validator(mode='after')
    def ordered(self):
        earlier: set[str] = set()
        for step in self.features:
            if step.id in earlier:
                raise ValueError('Two features of a part have the same id')
            edges = getattr(step, 'edges', None)
            if isinstance(edges, FeatureEdges) and edges.feature not in earlier:
                raise ValueError('An edge query names a feature that does not come before')
            earlier.add(step.id)
        return self


def step_points(step: BaseModel) -> int:
    if isinstance(step, ExtrudeStep) and isinstance(step.outlines, Lettering):
        return len(step.outlines.text)
    if isinstance(step, (ExtrudeStep, RevolveStep)):
        return sum(len(outline.points) // 2 + sum(len(hole) // 2 for hole in outline.holes) for outline in step.outlines)
    if isinstance(step, LoftStep):
        return sum(len(section.points) // 2 for section in step.sections)
    if isinstance(step, (FilletStep, ChamferStep)):
        return len(step.edges.points) // 3 if isinstance(step.edges, PickedEdges) else 0
    if isinstance(step, ShellStep):
        return len(step.faces) // 3
    return 1


class FormBase(Strict):
    joint: Ident | None = None
    op: Literal['add', 'carve'] = 'add'
    blend: Extent = 0
    mirror: Flag = False
    color: Color | None = None


class BallForm(FormBase):
    kind: Literal['ball']
    at: Vector
    radii: Scale
    rotation: Turn = [0, 0, 0]


class BoxForm(FormBase):
    kind: Literal['box']
    at: Vector
    size: Scale
    round: Extent = 0
    rotation: Turn = [0, 0, 0]


class LimbForm(FormBase):
    kind: Literal['limb']
    path: points(3, 2, MAX_LIMB_POINTS)
    radii: Annotated[list[Size], Field(min_length=2, max_length=MAX_LIMB_POINTS)]
    flat: Annotated[Real, Field(ge=0.05, le=1)] = 1
    facing: Vector = [0, 0, 1]

    @model_validator(mode='after')
    def measured(self):
        if len(self.radii) != len(self.path) // 3:
            raise ValueError('A limb needs one radius for each point of its path')
        if length(self.facing) < 1e-6:
            raise ValueError('A direction cannot be zero')
        return self


class Joint(Strict):
    """Where a part of a body turns (SC-0198): its forms are written straight, in the axes of the joint."""
    id: Ident
    at: Vector
    rotation: Turn = [0, 0, 0]
    on: Ident | None = None


class Paint(Strict):
    joint: Ident | None = None
    at: Vector
    radii: Scale
    color: Color
    rotation: Turn = [0, 0, 0]
    soft: Extent = 0.02
    mirror: Flag = False


class Sculpt(Strict):
    """An organic body (format version 3, SC-0197): forms that melt into one skin, and the tones painted on it."""
    type: Literal['sculpt']
    color: Color
    detail: Annotated[Real, Field(ge=24, le=160)] = 100
    forms: Annotated[list[Annotated[BallForm | BoxForm | LimbForm, Field(discriminator='kind')]], Field(min_length=1, max_length=MAX_FORMS)]
    paint: Annotated[list[Paint], Field(max_length=MAX_PAINT)] = []
    joints: Annotated[list[Joint], Field(max_length=MAX_JOINTS)] | None = None

    @model_validator(mode='after')
    def solid(self):
        if all(form.op == 'carve' for form in self.forms):
            raise ValueError('A body needs a form that adds')
        known: set[str] = set()
        for joint in self.joints or []:
            if joint.id in known or (joint.on is not None and joint.on not in known):
                raise ValueError('A joint needs its own name and hangs from an earlier one')
            known.add(joint.id)
        if any(item.joint is not None and item.joint not in known for item in [*self.forms, *self.paint]):
            raise ValueError('This joint does not exist')
        return self


EyePart = Annotated[Real, Field(ge=0.05, le=0.98)]


class Iris(Strict):
    color: Color
    size: EyePart = 0.55
    inner: Color | None = None
    ring: Color = '#1a1210'


class Pupil(Strict):
    size: EyePart = 0.45
    color: Color = '#050404'
    shape: Literal['round', 'slit', 'bar'] = 'round'


class EyeLight(Strict):
    at: Annotated[list[Annotated[Real, Field(ge=-3, le=3)]], Field(min_length=2, max_length=2)]
    size: Annotated[Real, Field(ge=0.01, le=1)]


class Eye(Strict):
    """An eye of one piece (format version 4, SC-0198): iris, pupil and lights are painted on it."""
    type: Literal['eye']
    radius: Size
    white: Color = '#f4f1ec'
    iris: Iris
    pupil: Pupil = Pupil()
    lights: Annotated[list[EyeLight], Field(max_length=MAX_EYE_LIGHTS)] = []
    gaze: Annotated[list[Annotated[Real, Field(ge=-60, le=60)]], Field(min_length=2, max_length=2)] = [0, 0]
    threads: Unit = 0.5
    shade: Unit = 0.4


Shape = Annotated[Box | Sphere | Cylinder | Torus | Capsule | Plane | Extrude | Lathe | Sweep | Mesh | Part | Sculpt | Eye | Band, Field(discriminator='type')]


class Grain(Strict):
    """The fine surface of a material (format version 4, SC-0198)."""
    kind: Literal['fur', 'weave', 'pebble', 'rough']
    size: Size
    depth: Unit = 0.5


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
    projected: Flag | None = None
    relief: Unit | None = None
    ready: Ident | None = None
    grain: Grain | None = None


class Cropped(Strict):
    crop: Annotated[list[Real], Field(min_length=4, max_length=4)]

    @model_validator(mode='after')
    def inside(self):
        x, y, width, height = self.crop
        if not (0 <= x <= 1000 and 0 <= y <= 1000 and width >= 1 and height >= 1 and x + width <= 1000 and y + height <= 1000):
            raise ValueError('A crop box must lie inside the picture')
        return self


class Texture(Cropped):
    id: Ident
    name: Name


SideName = Literal['front', 'right', 'back', 'left', 'top', 'view']


class Side(Cropped):
    """Where one of the pictures sent shows the object straight from a side."""
    side: SideName
    picture: Literal['selection', 'views', 'close']
    mirrored: Flag = False
    turn: Annotated[list[Annotated[Real, Field(ge=-180, le=180)]], Field(min_length=2, max_length=2)] | None = None

    @model_validator(mode='after')
    def view_has_turn(self) -> 'Side':
        if (self.side == 'view') != (self.turn is not None) or (self.turn and abs(self.turn[1]) > 80):
            raise ValueError('A view says from where it is seen, and a straight side does not')
        return self


class Seat(Strict):
    """The sculpted body a piece lies on, and how deep below its skin."""
    on: Ident
    sink: Coordinate = 0


class Seen(Strict):
    """Where the middle of a piece, or the visible run of a strap, is seen in the picture of a side, in thousandths of it."""
    side: SideName
    picture: Literal['selection', 'views', 'close']
    at: Annotated[list[Annotated[Real, Field(ge=0, le=1000)]], Field(min_length=2, max_length=MAX_STROKE_POINTS * 2)]


class Stroke(Strict):
    """A fold, a hollow or a swelling traced on a picture (format version 4, SC-0198)."""
    side: SideName
    picture: Literal['selection', 'views', 'close']
    path: Annotated[list[Annotated[Real, Field(ge=0, le=1000)]], Field(min_length=2, max_length=MAX_STROKE_POINTS * 2)]
    width: Size
    depth: Coordinate

    @model_validator(mode='after')
    def pairs(self) -> 'Stroke':
        if len(self.path) % 2:
            raise ValueError('A path has two numbers for each point')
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
    seat: Seat | None = None
    seen: Seen | None = None

    @model_validator(mode='after')
    def seen_as_it_is(self) -> 'Piece':
        if self.seen and (len(self.seen.at) % 2 or (len(self.seen.at) > 2) != isinstance(self.shape, Band)):
            raise ValueError('A strap is seen along a run of points, and anything else at one')
        return self


def shape_points(shape: BaseModel | None) -> int:
    """How many points a shape carries, which bounds the work of building it."""
    if isinstance(shape, Extrude) and isinstance(shape.outlines, Lettering):
        return len(shape.outlines.text)
    if isinstance(shape, Extrude):
        return sum(len(outline.points) // 2 + sum(len(hole) // 2 for hole in outline.holes) for outline in shape.outlines)
    if isinstance(shape, Lathe):
        return len(shape.profile) // 2
    if isinstance(shape, (Sweep, Band)):
        return len(shape.path) // 3
    if isinstance(shape, Mesh):
        return len(shape.positions) // 3 + len(shape.indices) // 3
    if isinstance(shape, Part):
        return sum(step_points(step) for step in shape.features)
    if isinstance(shape, Sculpt):
        return sum(len(form.radii) if isinstance(form, LimbForm) else 1 for form in shape.forms) + len(shape.paint)
    return 0


def unique(items: list, kind: str) -> set[str]:
    names = {item.id for item in items}
    if len(names) != len(items):
        raise ValueError(f'Two {kind} have the same id')
    return names


class Generation(Strict):
    format: Literal['xds-scene3d-generation']
    version: Annotated[int, Field(strict=True, ge=1, le=FORMAT_VERSION)]
    name: Name
    materials: Annotated[list[Material], Field(max_length=MAX_MATERIALS)] = []
    textures: Annotated[list[Texture], Field(max_length=MAX_TEXTURES)] = []
    pieces: Annotated[list[Piece], Field(min_length=1, max_length=MAX_PIECES)]
    sides: Annotated[list[Side], Field(max_length=MAX_SIDES)] = []
    strokes: Annotated[list[Stroke], Field(max_length=MAX_STROKES)] = []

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
        bodies = {piece.id for piece in self.pieces if isinstance(piece.shape, Sculpt)}
        if any(piece.seat is not None and (piece.seat.on == piece.id or piece.seat.on not in bodies) for piece in self.pieces):
            raise ValueError('A piece can only lie on a sculpted body')
        for piece in self.pieces:
            depth, at = 0, piece.parent
            while at is not None:
                depth += 1
                if at == piece.id or depth > MAX_DEPTH:
                    raise ValueError('The links of the pieces go round in a circle or are too deep')
                at = parents[at]
        if sum(shape_points(piece.shape) for piece in self.pieces) > MAX_TOTAL_POINTS:
            raise ValueError('The shapes have too many points together')
        parts = sum(isinstance(piece.shape, Part) for piece in self.pieces)
        if parts > MAX_PARTS or (parts and self.version < 2):
            raise ValueError(f'At most {MAX_PARTS} pieces can be parts, and only in version 2 of the format')
        sculpts = sum(isinstance(piece.shape, Sculpt) for piece in self.pieces)
        newer = sculpts or self.sides or any(material.model_fields_set & {'projected', 'relief', 'ready'} for material in self.materials)
        if sculpts > MAX_SCULPTS or (newer and self.version < 3):
            raise ValueError(f'At most {MAX_SCULPTS} pieces can be sculpted bodies, and only in version 3 of the format')
        letterings = sum(isinstance(part.outlines, Lettering) for piece in self.pieces for part in ([piece.shape] if isinstance(piece.shape, Extrude) else [step for step in piece.shape.features if isinstance(step, ExtrudeStep)] if isinstance(piece.shape, Part) else []))
        if letterings > MAX_LETTERINGS:
            raise ValueError('There are too many texts')
        latest = letterings or self.strokes or any(material.grain is not None for material in self.materials) or any(isinstance(piece.shape, (Eye, Band)) or piece.seen or (isinstance(piece.shape, Sculpt) and piece.shape.joints is not None) for piece in self.pieces) or any(side.picture == 'close' or side.side == 'view' for side in self.sides)
        if sum(side.side == 'view' for side in self.sides) > 1:
            raise ValueError('Only one picture can be a view from another angle')
        if latest and self.version < 4:
            raise ValueError('Eyes, straps, lettering, places seen and close pictures are part of version 4 of the format')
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
    if value == {'done': True}:
        # Only a review may say this: that nothing is left to correct (SC-0198).
        return {'done': True}
    try:
        generation = Generation.model_validate(value)
    except ValidationError as error:
        # The log names where the first problem is, without echoing what the model wrote.
        found = error.errors(include_url=False, include_input=False)[:3]
        LOG.warning('A generated 3D object was refused at %s', '; '.join(f"{'.'.join(str(part) for part in item.get('loc', ())) or 'root'}: {item.get('type', '')}" for item in found))
        raise IdentityError(502, 'The 3D object the model answered with does not follow the format') from None
    return generation.model_dump(exclude_none=True)


def spoken(prompt: str) -> list[str]:
    return ['Instruction of the user: ' + prompt.strip()] if prompt.strip() else []


class StudyPart(Cropped):
    """A region of the picture worth seeing larger."""
    name: Annotated[str, Field(min_length=1, max_length=80)]


class Study(BaseModel):
    """What the model wrote about the picture before building (SC-0198). It comes back from the editor, so it is bounded again."""
    model_config = ConfigDict(extra='forbid')
    subject: Annotated[str, Field(max_length=300)] = ''
    style: Annotated[str, Field(max_length=2000)] = ''
    notes: Annotated[str, Field(max_length=10000)] = ''
    close: Annotated[str, Field(max_length=120)] = ''
    parts: Annotated[list[StudyPart], Field(max_length=MAX_STUDY_PARTS)] = []


def study_from(text: str) -> dict:
    """The study of a picture, reduced to bounded texts."""
    value = json_object(text)
    if not isinstance(value, dict):
        raise IdentityError(502, 'The model did not describe the picture')

    def words(name: str, most: int) -> str:
        said = value.get(name)
        # Notes may come as a list or by parts; they are only words for the next steps.
        said = said if isinstance(said, str) else '' if said is None or isinstance(said, bool) else json.dumps(said, ensure_ascii=False)
        return ''.join(char for char in said if char in '\n\t' or char.isprintable()).strip()[:most]
    study = {'subject': words('subject', 300), 'style': words('style', 2000), 'notes': words('notes', 10000), 'close': words('close', 120)}
    if not study['notes']:
        raise IdentityError(502, 'The model did not describe the picture')
    study['parts'] = []
    for item in value['parts'] if isinstance(value.get('parts'), list) else []:
        # A region that cannot be read is only one picture less.
        try:
            part = StudyPart.model_validate({'name': plain_text(str(item['name']))[:80], 'crop': item['crop']})
        except (ValidationError, KeyError, TypeError):
            continue
        if len(study['parts']) < MAX_STUDY_PARTS:
            study['parts'].append(part.model_dump())
    return study


def studied(study: Study | None) -> list[str]:
    if study is None or not (study.subject or study.style or study.notes):
        return []
    return [f'Your own study of image 1, made before this step. Keep to it, and trust the image where they differ.\n\nSubject: {study.subject}\n\nStyle: {study.style}\n\n{study.notes}']


def detailed(image: int, study: Study | None) -> str:
    """What the sheet of details of the picture shows, cell by cell."""
    names = '; '.join(f'{index + 1}, {plain_text(part.name)}' for index, part in enumerate(study.parts if study else []))
    return (f'Image {image} ("details") shows parts of image 1 larger, in cells from left to right and from top to bottom: {names or "its finest parts"}. '
            'Look at each one before you make that part: its true form, thickness, edges, material and every letter are there.')


FOCUS = {
    'whole': 'THE WHOLE: silhouette from every side, pose, weight on the ground, and the form and volume of the trunk or main mass: its bulges, waist, muscles or panels, and how each part grows out of it.',
    'main': 'THE MAIN PART (the head and face, or what the eye goes to first): each feature by itself, with its form, size, tilt, thickness, folds and rims.',
    'ends': 'THE ENDS: every limb with its joints, every hand, foot, paw or hoof with each of its fingers or toes, nails and pads, tail, wings, handles, legs of furniture, tips. None may be a plain lump or tube.',
    'fittings': 'WHAT IT WEARS, CARRIES OR IS FITTED WITH: straps, buckles, rings, tags, clothes, seams, screws, buttons, and every lettering. Each one built as the real thing is, with its thickness and fastening, and every letter right.',
}


def study_instruction(prompt: str) -> str:
    """How to look at the picture before anything is drawn or built (SC-0198)."""
    return '\n\n'.join([STUDY_PATH.read_text(encoding='utf-8'), *spoken(prompt)])


def views_instruction(prompt: str, study: Study | None = None, details: bool = False) -> str:
    """How to draw the sides of the object, before it is modelled (SC-0197)."""
    return '\n\n'.join([VIEWS_PATH.read_text(encoding='utf-8'), *([detailed(2, study)] if details else []), *studied(study), *spoken(prompt)])


def close_instruction(prompt: str, study: Study, details: bool = False) -> str:
    """How to draw the part that needs the most detail, larger (SC-0198)."""
    return '\n\n'.join([CLOSE_PATH.read_text(encoding='utf-8').replace('{part}', plain_text(study.close) or 'the head'), *([detailed(3, study)] if details else []), *studied(study), *spoken(prompt)])


def generation_instruction(prompt: str, views: bool = False, previous: str | None = None, study: Study | None = None, close: bool = False, render_close: bool = False, details: bool = False, focus: list[str] | None = None) -> str:
    """The skill, then which pictures go with it and the user's words, which only say what to build."""
    parts, image = [skill_text(), 'Image 1 ("selection") is the illustration the user selected.'], 2
    if views:
        parts.append('Image 2 ("views") shows the same object straight from its sides, drawn for you to measure from.')
        image = 3
    else:
        parts.append('There is no picture of the sides: infer them from image 1.')
    if close:
        parts.append(f'Image {image} ("close") shows its finest part larger, from its front, its right and its left, for its shapes and its details.')
        image += 1
    if details:
        parts.append(detailed(image, study))
        image += 1
    parts += [*studied(study), *spoken(prompt)]
    if previous is not None:
        parts.append(REVIEW_PATH.read_text(encoding='utf-8').replace('{image}', f'Image {image}'))
        if render_close:
            parts.append(f'Image {image + 1} shows the same result from close, where this review looks: its part from its sides, and each fitted piece by itself, facing it. Compare it with the reference feature by feature.')
        if focus:
            parts.append('This review looks at one thing above all; the others have their own. Take each part of it in turn, compare it with the reference, and rebuild it with more forms if it is too simple:\n- ' + '\n- '.join(FOCUS[name] for name in focus))
        parts.append('Your previous answer:\n' + previous)
    return '\n\n'.join(parts)
