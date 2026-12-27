"""The scene of a 3D object, mirrored from packages/domain/src/scene3d.ts (ADR-0043).

A scene is untrusted data: known fields only, bounded numbers, textures that are embedded
pictures, and no identity that leads nowhere. Nothing in it is ever run.
"""
import base64
import binascii
import math
import re
import struct
from typing import Annotated, Any, Literal

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field, field_validator, model_validator

from .material_graph import valid_graph

MAX_VERTICES = 2_000_000


def finite(value: float) -> float:
    if isinstance(value, bool) or not math.isfinite(value):
        raise ValueError('A number must be finite')
    return value


Real = Annotated[float, Field(strict=True), AfterValidator(finite)]
Identity = Annotated[str, Field(min_length=1, max_length=100)]
Label = Annotated[str, Field(max_length=150)]
Coordinate = Annotated[Real, Field(ge=-1e6, le=1e6)]
Size = Annotated[Real, Field(ge=1e-6, le=1e6)]
Extent = Annotated[Real, Field(ge=0, le=1e6)]
Unit = Annotated[Real, Field(ge=0, le=1)]
Flag = Annotated[bool, Field(strict=True)]
Color = Annotated[str, Field(pattern=r'^#[0-9a-fA-F]{6}$')]
Vector = Annotated[list[Coordinate], Field(min_length=3, max_length=3)]


def whole(low: int, high: int):
    return Annotated[int, Field(strict=True, ge=low, le=high)]


def in_groups(length: int):
    def check(values: list[float]) -> list[float]:
        if len(values) % length:
            raise ValueError('The numbers do not form whole points')
        return values
    return AfterValidator(check)


Pairs = Annotated[list[Coordinate], Field(min_length=6, max_length=40000), in_groups(2)]


def unit_length(values: list[float]) -> list[float]:
    if abs(math.sqrt(sum(value * value for value in values)) - 1) > 1e-3:
        raise ValueError('A direction must have length one')
    return values


Direction = Annotated[Vector, AfterValidator(unit_length)]


class Strict(BaseModel):
    model_config = ConfigDict(extra='forbid')

    @model_validator(mode='before')
    @classmethod
    def optional_is_absent(cls, value):
        """The editor leaves an optional field out; it never writes null for it."""
        if isinstance(value, dict):
            for name, field in cls.model_fields.items():
                if name in value and value[name] is None and not field.is_required():
                    raise ValueError('An optional field cannot be null')
        return value


class Box(Strict):
    type: Literal['box']
    size: Annotated[list[Size], Field(min_length=3, max_length=3)]
    segments: Annotated[list[whole(1, 200)], Field(min_length=3, max_length=3)]


class Sphere(Strict):
    type: Literal['sphere']
    radius: Size
    segments: whole(3, 512)
    rings: whole(2, 256)


class QuadSphere(Strict):
    type: Literal['quadSphere']
    radius: Size
    segments: whole(1, 200)


class IcoSphere(Strict):
    """Triangles subdivided from an icosahedron."""
    type: Literal['icoSphere']
    radius: Size
    detail: whole(0, 6)


class Cylinder(Strict):
    type: Literal['cylinder']
    top: Extent
    bottom: Extent
    height: Size
    segments: whole(3, 512)
    open: Flag


class Torus(Strict):
    type: Literal['torus']
    radius: Size
    tube: Size
    segments: whole(3, 512)
    sides: whole(3, 256)


class Capsule(Strict):
    type: Literal['capsule']
    radius: Size
    length: Extent
    segments: whole(3, 256)


class Plane(Strict):
    type: Literal['plane']
    width: Size
    height: Size
    segments: whole(1, 500)


class Outline(Strict):
    points: Pairs
    holes: Annotated[list[Pairs], Field(max_length=500)]


class Extrude(Strict):
    type: Literal['extrude']
    outlines: Annotated[list[Outline], Field(min_length=1, max_length=500)]
    depth: Size
    bevel: Extent
    bevelSegments: whole(0, 32)


class Lathe(Strict):
    type: Literal['lathe']
    profile: Annotated[list[Coordinate], Field(min_length=4, max_length=10000), in_groups(2)]
    segments: whole(3, 512)
    angle: Annotated[Real, Field(ge=1, le=360)]


class Sweep(Strict):
    type: Literal['sweep']
    path: Annotated[list[Coordinate], Field(min_length=6, max_length=15000), in_groups(3)]
    radius: Size
    section: Annotated[list[Coordinate], Field(max_length=4000), in_groups(2)]
    segments: whole(1, 5000)
    sides: whole(3, 256)
    closed: Flag


class MeshShape(Strict):
    type: Literal['mesh']
    mesh: Identity


# ---- Parametric parts (FEAT-0014, ADR-0044), as packages/domain/src/part3d.ts describes them ----
FeatureName = Annotated[str, Field(min_length=1, max_length=150)]
Operation = Literal['new', 'add', 'remove', 'intersect']


class SketchPlane(Strict):
    origin: Vector
    normal: Direction
    xAxis: Direction

    @model_validator(mode='after')
    def square(self):
        if abs(sum(a * b for a, b in zip(self.normal, self.xAxis))) > 1e-3:
            raise ValueError('The x axis of a sketch lies in its plane')
        return self


Profile = Annotated[list[Outline], Field(min_length=1, max_length=500)]


class AllEdges(Strict):
    kind: Literal['all']


class FeatureEdges(Strict):
    kind: Literal['feature']
    feature: Identity


class PickedEdges(Strict):
    kind: Literal['picked']
    points: Annotated[list[Coordinate], Field(min_length=3, max_length=6000), in_groups(3)]


EdgeQuery = Annotated[AllEdges | FeatureEdges | PickedEdges, Field(discriminator='kind')]


class FaceQuery(Strict):
    points: Annotated[list[Coordinate], Field(max_length=6000), in_groups(3)]


class BoxBody(Strict):
    type: Literal['box']
    size: Annotated[list[Size], Field(min_length=3, max_length=3)]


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


class TorusBody(Strict):
    type: Literal['torus']
    radius: Size
    tube: Size


class MeshBody(Strict):
    type: Literal['mesh']
    mesh: Identity


class PartBody(Strict):
    """The exact solid of a list of features of its own, built apart and then placed."""
    type: Literal['part']
    features: Annotated[list['Feature'], Field(min_length=1, max_length=200)]

    @model_validator(mode='after')
    def in_order(self):
        check_features(self.features)
        return self


BodyShape = Annotated[BoxBody | SphereBody | CylinderBody | ConeBody | TorusBody | MeshBody | PartBody, Field(discriminator='type')]


class FeatureBase(Strict):
    id: Identity
    name: FeatureName
    suppressed: Flag


class ExtrudeFeature(FeatureBase):
    type: Literal['extrude']
    plane: SketchPlane
    profile: Profile
    depth: Extent
    back: Extent
    symmetric: Flag
    draft: Annotated[Real, Field(ge=-89, le=89)]
    operation: Operation


class RevolveFeature(FeatureBase):
    type: Literal['revolve']
    plane: SketchPlane
    profile: Profile
    axis: Literal['x', 'y']
    angle: Annotated[Real, Field(ge=0.01, le=360)]
    operation: Operation


class FilletFeature(FeatureBase):
    type: Literal['fillet']
    edges: EdgeQuery
    radius: Size


class ChamferFeature(FeatureBase):
    type: Literal['chamfer']
    edges: EdgeQuery
    distance: Size


class ShellFeature(FeatureBase):
    type: Literal['shell']
    faces: FaceQuery
    thickness: Annotated[Real, Field(ge=-1e6, le=1e6)]


class BodyFeature(FeatureBase):
    type: Literal['body']
    shape: BodyShape
    matrix: Annotated[list[Coordinate], Field(min_length=16, max_length=16)]
    operation: Operation


class MirrorFeature(FeatureBase):
    type: Literal['mirror']
    plane: SketchPlane


class PatternFeature(FeatureBase):
    type: Literal['pattern']
    mode: Literal['linear', 'circular']
    direction: Direction
    point: Vector
    count: whole(2, 500)
    step: Annotated[Real, Field(ge=-1e6, le=1e6)]


class ThreadEdge(Strict):
    """The one picked point on the rim a thread starts from."""
    kind: Literal['picked']
    points: Annotated[list[Coordinate], Field(min_length=3, max_length=3)]


class ThreadFeature(FeatureBase):
    """A 60 degree metric thread; without a depth the kernel takes the ISO metric one of the pitch."""
    type: Literal['thread']
    edges: ThreadEdge
    pitch: Size
    length: Size
    depth: Size | None = None
    external: Flag
    turn: Literal['right', 'left']


class LoftSection(Strict):
    plane: SketchPlane
    points: Pairs


class LoftFeature(FeatureBase):
    """A solid through closed outlines in order, smooth or ruled."""
    type: Literal['loft']
    sections: Annotated[list[LoftSection], Field(min_length=2, max_length=50)]
    ruled: Flag
    operation: Operation


Feature = Annotated[
    ExtrudeFeature | RevolveFeature | FilletFeature | ChamferFeature | ShellFeature | BodyFeature | MirrorFeature | PatternFeature | ThreadFeature | LoftFeature,
    Field(discriminator='type'),
]
MAX_FEATURES = 200
# How deep parts may be used inside parts, and how many features a part may hold with all of those.
MAX_PART_DEPTH = 8
MAX_PART_FEATURES = 1000
PartBody.model_rebuild()
BodyFeature.model_rebuild()


def check_features(features) -> None:
    """Distinct features, and an edge query that names an earlier one."""
    seen: set[str] = set()
    for feature in features:
        if feature.id in seen:
            raise ValueError('Identities of features must be unique')
        if isinstance(feature, (FilletFeature, ChamferFeature)) and isinstance(feature.edges, FeatureEdges) and feature.edges.feature not in seen:
            raise ValueError('An edge query names a feature that does not come before it')
        seen.add(feature.id)


def inner_parts(features) -> list[PartBody]:
    return [feature.shape for feature in features if isinstance(feature, BodyFeature) and isinstance(feature.shape, PartBody)]


def part_size(features) -> tuple[int, int]:
    """How many lists of features lie one inside another, and how many features they hold in all."""
    inner = [part_size(shape.features) for shape in inner_parts(features)]
    return 1 + max((depth for depth, _ in inner), default=0), len(features) + sum(count for _, count in inner)


def feature_meshes(features) -> list[str]:
    own = [feature.shape.mesh for feature in features if isinstance(feature, BodyFeature) and isinstance(feature.shape, MeshBody)]
    return own + [mesh for shape in inner_parts(features) for mesh in feature_meshes(shape.features)]


class Part(Strict):
    type: Literal['part']
    features: Annotated[list[Feature], Field(max_length=MAX_FEATURES)]
    rollback: whole(0, MAX_FEATURES)
    mesh: Identity

    @model_validator(mode='after')
    def in_order(self):
        """Distinct features, an edge query that names an earlier one, and a rollback inside the list."""
        if self.rollback > len(self.features):
            raise ValueError('The rollback mark is past the last feature')
        check_features(self.features)
        depth, count = part_size(self.features)
        if depth > MAX_PART_DEPTH or count > MAX_PART_FEATURES:
            raise ValueError('The part holds too many parts inside it')
        return self

    def meshes(self) -> list[str]:
        return [self.mesh, *feature_meshes(self.features)]


Shape = Annotated[Box | Sphere | QuadSphere | IcoSphere | Cylinder | Torus | Capsule | Plane | Extrude | Lathe | Sweep | MeshShape | Part, Field(discriminator='type')]


def shape_meshes(shape) -> list[str]:
    return [shape.mesh] if isinstance(shape, MeshShape) else shape.meshes() if isinstance(shape, Part) else []


class Light(Strict):
    type: Literal['sun', 'point', 'spot', 'area']
    color: Color
    intensity: Annotated[Real, Field(ge=0, le=100000)]
    distance: Extent
    angle: Annotated[Real, Field(ge=1, le=89)]
    softness: Unit
    width: Size
    height: Size
    shadow: Flag


class Camera(Strict):
    type: Literal['perspective', 'orthographic']
    fov: Annotated[Real, Field(ge=1, le=170)]
    size: Size
    near: Annotated[Real, Field(ge=1e-4, le=1e6)]
    far: Annotated[Real, Field(ge=1e-3, le=1e7)]


class Lattice(Strict):
    """A free-form deformation kept apart from the shape (SC-0186), mirrored from packages/domain/src/ffd3d.ts."""
    kind: Literal['ffd2', 'ffd3', 'ffd4', 'box']
    count: Annotated[list[whole(2, 10)], Field(min_length=3, max_length=3)]
    min: Vector
    max: Vector
    points: Annotated[list[Coordinate], Field(min_length=24, max_length=3000)]
    subdivide: whole(0, 3)
    on: Flag

    @model_validator(mode='after')
    def holds_together(self):
        if any(high <= low for low, high in zip(self.min, self.max)) or len(self.points) != math.prod(self.count) * 3:
            raise ValueError('A deformation needs a box with room and one point for each of its counts')
        if self.kind != 'box' and any(count != int(self.kind[3:]) for count in self.count):
            raise ValueError('The counts are not those of the kind of deformation')
        return self


class Subdivide(Strict):
    how: Literal['subdivide']
    levels: whole(0, 6)
    smooth: Flag
    angle: Annotated[Real, Field(ge=0, le=180)] | None = Field(...)
    corners: Flag
    limit: Flag


class Collapse(Strict):
    how: Literal['simplify']
    by: Literal['collapse']
    ratio: Annotated[Real, Field(gt=0, le=1)]
    symmetry: Literal['x', 'y', 'z'] | None = Field(...)
    triangulate: Flag


class Unsubdivide(Strict):
    how: Literal['simplify']
    by: Literal['unsubdivide']
    iterations: whole(1, 20)


class Planar(Strict):
    how: Literal['simplify']
    by: Literal['planar']
    angle: Annotated[Real, Field(ge=0, lt=90)]
    all: Flag


class Modifier(Strict):
    """A change of the mesh kept apart from the shape (SC-0193), mirrored from packages/domain/src/modifiers3d.ts."""
    id: Identity
    on: Flag
    options: Subdivide | Annotated[Collapse | Unsubdivide | Planar, Field(discriminator='by')]
    render: whole(0, 6) | None = None

    @model_validator(mode='after')
    def only_a_subdivision_has_levels(self):
        if self.render is not None and not isinstance(self.options, Subdivide):
            raise ValueError('Only a subdivision has levels for the render')
        return self


class Node(Strict):
    id: Identity
    name: Label
    parent: Identity | None = Field(...)
    position: Vector
    rotation: Annotated[list[Annotated[Real, Field(ge=-1.0001, le=1.0001)]], Field(min_length=4, max_length=4)]
    scale: Vector
    pivot: Vector
    visible: Flag
    locked: Flag
    shape: Shape | None = None
    material: Identity | None = None
    smooth: Flag | None = None
    light: Light | None = None
    camera: Camera | None = None
    deform: Lattice | None = None
    modifiers: Annotated[list[Modifier], Field(min_length=1, max_length=8)] | None = None

    @field_validator('modifiers')
    @classmethod
    def one_name_each(cls, value: list[Modifier] | None) -> list[Modifier] | None:
        if value and len({item.id for item in value}) != len(value):
            raise ValueError('Two modifiers have the same name')
        return value

    @model_validator(mode='after')
    def modifiers_need_a_shape(self):
        if self.modifiers and self.shape is None:
            raise ValueError('Only a piece with a shape has modifiers')
        return self

    @field_validator('rotation')
    @classmethod
    def unit_rotation(cls, value: list[float]) -> list[float]:
        """A rotation is a quaternion of length one, give or take what a file of other programs rounds."""
        if abs(math.sqrt(sum(part * part for part in value)) - 1) > 1e-3:
            raise ValueError('A rotation must be a unit quaternion')
        return value


class Maps(Strict):
    color: Identity | None = None
    normal: Identity | None = None
    roughness: Identity | None = None
    metalness: Identity | None = None
    occlusion: Identity | None = None
    emissive: Identity | None = None
    displacement: Identity | None = None
    opacity: Identity | None = None

    def used(self) -> list[str]:
        return [value for value in self.model_dump(exclude_none=True).values()]


class Material(Strict):
    id: Identity
    name: Label
    color: Color
    metalness: Unit
    roughness: Unit
    emissive: Color
    emissiveIntensity: Annotated[Real, Field(ge=0, le=1000)]
    opacity: Unit
    transmission: Unit
    ior: Annotated[Real, Field(ge=1, le=2.5)]
    clearcoat: Unit
    doubleSided: Flag
    normalScale: Annotated[Real, Field(ge=0, le=10)]
    displacementScale: Annotated[Real, Field(ge=-1000, le=1000)]
    maps: Maps
    repeat: Annotated[list[Annotated[Real, Field(ge=0.001, le=1000)]], Field(min_length=2, max_length=2)]
    offset: Annotated[list[Annotated[Real, Field(ge=-1000, le=1000)]], Field(min_length=2, max_length=2)]
    turn: Annotated[Real, Field(ge=-360, le=360)]
    thickness: Annotated[Real, Field(ge=0, le=100)] | None = None
    unlit: Flag = False
    graph: Annotated[dict[str, Any], BeforeValidator(valid_graph)] | None = None


class Texture(Strict):
    id: Identity
    name: Label
    source: str

    @field_validator('source')
    @classmethod
    def embedded_picture(cls, value: str) -> str:
        if not re.fullmatch(r'data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+', value):
            raise ValueError('A texture is an embedded raster picture')
        return value


def packed(text: str) -> bytes:
    try:
        data = base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError):
        raise ValueError('Invalid stored geometry') from None
    if len(data) % 4:
        raise ValueError('Invalid stored geometry')
    return data


def numbers(text: str) -> tuple[int, ...]:
    data = packed(text)
    return struct.unpack(f'<{len(data) // 4}I', data)


class Polygons(Strict):
    """The faces a person edits, beside the triangles that draw them (ADR-0045)."""
    points: str
    sizes: str
    corners: str
    edges: str

    @model_validator(mode='after')
    def holds_together(self):
        points = packed(self.points)
        count, rest = divmod(len(points), 12)
        if rest or count < 1 or count > MAX_VERTICES or not all(math.isfinite(value) for value, in struct.iter_unpack('<f', points)):
            raise ValueError('Invalid points of a mesh')
        sizes, corners, edges = (numbers(values) for values in (self.sizes, self.corners, self.edges))
        if len(corners) > MAX_VERTICES * 6 or sum(sizes) != len(corners) or len(edges) % 2 or len(edges) // 2 > MAX_VERTICES:
            raise ValueError('The faces and edges of a mesh do not form whole lists')
        if max(corners, default=0) >= count or max(edges, default=0) >= count:
            raise ValueError('A face or an edge names a point the mesh does not have')
        start = 0
        for size in sizes:
            if size < 3 or len(set(corners[start:start + size])) != size:
                raise ValueError('A face needs three different points or more')
            start += size
        if any(first == second for first, second in zip(edges[::2], edges[1::2])):
            raise ValueError('An edge needs two different points')
        return self


class Mesh(Strict):
    id: Identity
    positions: str
    indices: str
    normals: str | None = None
    uvs: str | None = None
    colors: str | None = None
    lines: str | None = None
    polygons: Polygons | None = None

    @model_validator(mode='after')
    def holds_together(self):
        corners, rest = divmod(len(packed(self.positions)), 12)
        faces = packed(self.indices)
        # Only a mesh of loose points or edges has nothing to draw as a surface.
        bare = self.polygons is not None and not self.polygons.sizes and not rest and not corners and not faces
        if not bare and (rest or corners < 3 or corners > MAX_VERTICES or not faces or len(faces) % 12):
            raise ValueError('Invalid stored geometry')
        if faces and max(index for index, in struct.iter_unpack('<I', faces)) >= corners:
            raise ValueError('A face names a corner the mesh does not have')
        for values, width in ((self.positions, 3), (self.normals, 3), (self.uvs, 2), (self.colors, 3)):
            if values is None:
                continue
            data = packed(values)
            if len(data) != corners * width * 4 or not all(math.isfinite(value) for value, in struct.iter_unpack('<f', data)):
                raise ValueError('Invalid stored geometry')
        if self.lines is not None:
            # The drawn edges of a part: pairs of x, y, z ends.
            data = packed(self.lines)
            count = len(data) // 4
            if count % 6 or count / 2 > MAX_VERTICES or not all(math.isfinite(value) for value, in struct.iter_unpack('<f', data)):
                raise ValueError('Invalid stored geometry')
        return self


class View(Strict):
    position: Vector
    target: Vector
    fov: Annotated[Real, Field(ge=1, le=170)]
    orthographic: Flag
    camera: Identity | None = Field(...)


class Effects(Strict):
    occlusion: Annotated[Real, Field(ge=0, le=1)]
    bloom: Annotated[Real, Field(ge=0, le=3)]
    focus: Annotated[Real, Field(ge=0, le=1e6)]
    blur: Annotated[Real, Field(ge=0, le=1)]
    ground: Flag


class World(Strict):
    environment: Literal['studio', 'soft', 'picture', 'none']
    intensity: Annotated[Real, Field(ge=0, le=20)]
    background: Color | None = Field(...)
    exposure: Annotated[Real, Field(ge=0.01, le=20)]
    effects: Effects | None = None
    picture: Identity | None = None


PANES = {'single': 1, 'columns': 2, 'rows': 2, 'quad': 4}


class Pane(Strict):
    name: Annotated[str, Field(min_length=1, max_length=60)]
    view: View
    shading: Literal['wire', 'outline', 'solid', 'material', 'rendered'] | None = None


class Layout(Strict):
    """How the 3D workspace divides the screen, and which of its views the page follows."""
    split: Literal['single', 'columns', 'rows', 'quad']
    panes: Annotated[list[Pane], Field(min_length=1, max_length=4)]
    main: whole(0, 3)

    @model_validator(mode='after')
    def fits(self):
        if len(self.panes) != PANES[self.split] or self.main >= len(self.panes):
            raise ValueError('A layout has one view for each part of the screen, and the main one among them')
        return self


class Scene(Strict):
    version: Literal[1]
    nodes: Annotated[list[Node], Field(max_length=2000)]
    materials: Annotated[list[Material], Field(max_length=500)]
    textures: Annotated[list[Texture], Field(max_length=200)]
    meshes: Annotated[list[Mesh], Field(max_length=1000)]
    view: View
    world: World
    layout: Layout | None = None

    @model_validator(mode='after')
    def leads_somewhere(self):
        def names(items) -> set[str]:
            found = {item.id for item in items}
            if len(found) != len(items):
                raise ValueError('Identities in a scene must be unique')
            return found
        names(self.nodes)
        materials, textures, meshes = names(self.materials), names(self.textures), names(self.meshes)
        seen: set[str] = set()
        for node in self.nodes:
            if node.parent is not None and node.parent not in seen:
                raise ValueError('A piece comes after the one it is linked to')
            if node.material is not None and node.material not in materials or any(mesh not in meshes for mesh in shape_meshes(node.shape)):
                raise ValueError('A piece names something the scene does not have')
            if sum(part is not None for part in (node.shape, node.light, node.camera)) > 1:
                raise ValueError('A piece is a body, a light or a camera')
            seen.add(node.id)
        if any(texture not in textures for material in self.materials for texture in material.maps.used()):
            raise ValueError('A material names a texture the scene does not have')
        if (self.world.picture is not None and self.world.picture not in textures) or (self.world.environment == 'picture' and self.world.picture is None):
            raise ValueError('The light around names a picture the scene does not have')
        cameras = {node.id for node in self.nodes if node.camera}
        views = [self.view, *(pane.view for pane in self.layout.panes)] if self.layout else [self.view]
        if any(view.camera is not None and view.camera not in cameras for view in views):
            raise ValueError('A view looks through something that is not a camera')
        return self
