"""The scene of a 3D object, mirrored from packages/domain/src/scene3d.ts (ADR-0043).

A scene is untrusted data: known fields only, bounded numbers, textures that are embedded
pictures, and no identity that leads nowhere. Nothing in it is ever run.
"""
import base64
import binascii
import math
import re
import struct
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, field_validator, model_validator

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


Shape = Annotated[Box | Sphere | QuadSphere | Cylinder | Torus | Capsule | Plane | Extrude | Lathe | Sweep | MeshShape, Field(discriminator='type')]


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


class Mesh(Strict):
    id: Identity
    positions: str
    indices: str
    normals: str | None = None
    uvs: str | None = None
    colors: str | None = None

    @model_validator(mode='after')
    def holds_together(self):
        corners, rest = divmod(len(packed(self.positions)), 12)
        faces = packed(self.indices)
        if rest or corners < 3 or corners > MAX_VERTICES or not faces or len(faces) % 12:
            raise ValueError('Invalid stored geometry')
        if max(index for index, in struct.iter_unpack('<I', faces)) >= corners:
            raise ValueError('A face names a corner the mesh does not have')
        for values, width in ((self.positions, 3), (self.normals, 3), (self.uvs, 2), (self.colors, 3)):
            if values is None:
                continue
            data = packed(values)
            if len(data) != corners * width * 4 or not all(math.isfinite(value) for value, in struct.iter_unpack('<f', data)):
                raise ValueError('Invalid stored geometry')
        return self


class View(Strict):
    position: Vector
    target: Vector
    fov: Annotated[Real, Field(ge=1, le=170)]
    orthographic: Flag
    camera: Identity | None = Field(...)


class World(Strict):
    environment: Literal['studio', 'soft', 'none']
    intensity: Annotated[Real, Field(ge=0, le=20)]
    background: Color | None = Field(...)
    exposure: Annotated[Real, Field(ge=0.01, le=20)]


class Scene(Strict):
    version: Literal[1]
    nodes: Annotated[list[Node], Field(max_length=2000)]
    materials: Annotated[list[Material], Field(max_length=500)]
    textures: Annotated[list[Texture], Field(max_length=200)]
    meshes: Annotated[list[Mesh], Field(max_length=1000)]
    view: View
    world: World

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
            if node.material is not None and node.material not in materials or isinstance(node.shape, MeshShape) and node.shape.mesh not in meshes:
                raise ValueError('A piece names something the scene does not have')
            if sum(part is not None for part in (node.shape, node.light, node.camera)) > 1:
                raise ValueError('A piece is a body, a light or a camera')
            seen.add(node.id)
        if any(texture not in textures for material in self.materials for texture in material.maps.used()):
            raise ValueError('A material names a texture the scene does not have')
        if self.view.camera is not None and not any(node.id == self.view.camera and node.camera for node in self.nodes):
            raise ValueError('The view looks through something that is not a camera')
        return self
