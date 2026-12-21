"""Bearer-protected local artifact service; transactional persistence remains a separate port."""
from __future__ import annotations
from datetime import datetime, timezone
import hmac
import json
import math
import os
from pathlib import Path
import re
import tempfile
import threading
from threading import Lock
import time
from typing import Annotated, Literal, Protocol
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from .administration import TIERS, administration_router, lift_expired_bans
from .external_tokens import CHECKERS, TokenVault, tokens_router
from .agent_tools import PromptStore, agent_router
from .providers import Provider, default_providers
from .scene3d import Scene
from .vcs import ProjectStore, VcsError, vcs_router
from .identity import (PERMISSIONS, AuditLog, IdentityConfig, IdentityError, KeycloakAdmin, KeycloakAdminClient,
                       TokenVerifier, require_free_space, require_permission, session_from_claims)
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

MAX_DOCUMENT = 35_000_000
MAX_STORAGE = 512_000_000
# What one signed-in user may keep, so that nobody fills the store of everyone.
MAX_OWNER_DOCUMENTS = 50
MAX_OWNER_STORAGE = 250_000_000
Color = Annotated[str, Field(pattern=r'^#[0-9a-fA-F]{6}$')]
Paint = Annotated[str, Field(pattern=r'^(#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?|none)$')]
Number = Annotated[float, Field(allow_inf_nan=False, strict=True)]


class Point(BaseModel):
    model_config = ConfigDict(extra='forbid')
    x: Annotated[Number, Field(ge=-100000, le=100000)]
    y: Annotated[Number, Field(ge=-100000, le=100000)]


class Anchor(BaseModel):
    model_config = ConfigDict(extra='forbid')
    point: Point
    incoming: Point
    outgoing: Point
    smooth: Annotated[bool, Field(strict=True)]


class CurvePath(BaseModel):
    model_config = ConfigDict(extra='forbid')
    nodes: Annotated[list[Anchor], Field(max_length=20000)]
    closed: Annotated[bool, Field(strict=True)]


class Adjustments(BaseModel):
    model_config = ConfigDict(extra='forbid')
    brightness: Annotated[Number, Field(ge=0, le=200)]
    contrast: Annotated[Number, Field(ge=0, le=200)]
    saturation: Annotated[Number, Field(ge=0, le=200)]
    blur: Annotated[Number, Field(ge=0, le=30)]


class TextLayout(BaseModel):
    model_config = ConfigDict(extra='forbid')
    sizing: Literal['fixed', 'content', 'width', 'height']
    wrap: Annotated[bool, Field(strict=True)]
    hyphenate: Annotated[bool, Field(strict=True)]
    fit: Annotated[bool, Field(strict=True)]

    @model_validator(mode='after')
    def fixed_fit(self):
        if self.fit and self.sizing != 'fixed':
            raise ValueError('Text fit requires fixed sizing')
        return self


class Typography(BaseModel):
    model_config = ConfigDict(extra='forbid')
    fontFamily: Literal['sans-serif', 'serif', 'monospace', 'Arial', 'Georgia', 'Times New Roman',
                        'Courier New', 'Verdana', 'Trebuchet MS']
    fontWeight: Annotated[Number, Field(ge=100, le=900, multiple_of=100)]
    fontStyle: Literal['normal', 'italic']
    lineHeight: Annotated[Number, Field(ge=0, le=2000)]
    letterSpacing: Annotated[Number, Field(ge=-100, le=500)]
    wordSpacing: Annotated[Number, Field(ge=-100, le=1000)]
    paragraphSpacing: Annotated[Number, Field(ge=0, le=2000)]
    horizontalScale: Annotated[Number, Field(ge=0.1, le=10)]
    verticalScale: Annotated[Number, Field(ge=0.1, le=10)]
    baselineShift: Annotated[Number, Field(ge=-1000, le=1000)]
    align: Literal['left', 'center', 'right', 'justify']
    decoration: Literal['none', 'underline', 'line-through']
    language: Literal['en', 'es']


class StrokeStyle(BaseModel):
    model_config = ConfigDict(extra='forbid')
    alignment: Literal['center', 'inside', 'outside']
    join: Literal['round', 'bevel', 'miter']
    cap: Literal['butt', 'square', 'round']
    dash: Annotated[list[Annotated[Number, Field(ge=0, le=1000)]], Field(min_length=1, max_length=6)] | None = None

    @model_validator(mode='after')
    def dash_contract(self):
        if 'dash' in self.model_fields_set and self.dash is None:
            raise ValueError('Dash pattern cannot be null')
        if self.dash is not None and not any(value > 0 for index, value in enumerate(self.dash) if index % 2 == 0):
            raise ValueError('Dash pattern needs at least one dash longer than zero')
        return self


class LineEnd(BaseModel):
    model_config = ConfigDict(extra='forbid')
    kind: Literal['none', 'arrow', 'openArrow', 'triangle', 'dot', 'slash', 'cross']
    placement: Literal['tip', 'base']
    size: Annotated[Number, Field(gt=0, le=1000)]


class LineEnds(BaseModel):
    model_config = ConfigDict(extra='forbid')
    start: LineEnd
    end: LineEnd
    linked: Annotated[bool, Field(strict=True)]


HexColor = Annotated[str, Field(pattern=r'^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$')]


class GradientStop(BaseModel):
    model_config = ConfigDict(extra='forbid')
    color: HexColor
    location: Annotated[Number, Field(ge=0, le=100)]
    midpoint: Annotated[Number, Field(ge=13, le=87)]


class FractionPoint(BaseModel):
    model_config = ConfigDict(extra='forbid')
    x: Annotated[Number, Field(ge=-100, le=100)]
    y: Annotated[Number, Field(ge=-100, le=100)]


class GradientVector(BaseModel):
    model_config = ConfigDict(extra='forbid')
    start: FractionPoint
    end: FractionPoint


class GradientPaint(BaseModel):
    """A linear or radial gradient painted inside a shape, mirrored from the editor."""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['gradient']
    type: Literal['linear', 'radial']
    angle: Annotated[Number, Field(ge=-180, le=180)]
    stops: Annotated[list[GradientStop], Field(min_length=2, max_length=32)]
    vector: GradientVector | None = None

    @model_validator(mode='after')
    def ordered_stops(self):
        locations = [stop.location for stop in self.stops]
        if locations != sorted(locations):
            raise ValueError('Gradient stops must be in order')
        return self


class PatternPaint(BaseModel):
    model_config = ConfigDict(extra='forbid')
    kind: Literal['pattern']
    patternId: Annotated[str, Field(min_length=1, max_length=100)]


FillPaint = Annotated[GradientPaint | PatternPaint, Field(discriminator='kind')]


class ColorSwatch(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: Annotated[str, Field(min_length=1, max_length=100)]
    name: Annotated[str, Field(max_length=150)]
    kind: Literal['color']
    color: HexColor


class GradientSwatch(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: Annotated[str, Field(min_length=1, max_length=100)]
    name: Annotated[str, Field(max_length=150)]
    kind: Literal['gradient']
    gradient: GradientPaint


class PatternSwatch(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: Annotated[str, Field(min_length=1, max_length=100)]
    name: Annotated[str, Field(max_length=150)]
    kind: Literal['pattern']
    patternId: Annotated[str, Field(min_length=1, max_length=100)]


Swatch = Annotated[ColorSwatch | GradientSwatch | PatternSwatch, Field(discriminator='kind')]


class BrushStroke(BaseModel):
    """A calligraphic brush painted along a vector path, mirrored from the editor."""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['calligraphic']
    angle: Annotated[Number, Field(ge=-180, le=180)]
    roundness: Annotated[Number, Field(ge=0, le=100)]
    diameter: Annotated[Number, Field(ge=0.1, le=1296)]


class DimensionPoint(BaseModel):
    model_config = ConfigDict(extra='forbid')
    x: Annotated[Number, Field(ge=-10000000, le=10000000)]
    y: Annotated[Number, Field(ge=-10000000, le=10000000)]


class DimensionFormat(BaseModel):
    model_config = ConfigDict(extra='forbid')
    scale: Annotated[Number, Field(gt=0, le=1000000)]
    unit: Literal['px', 'pt', 'mm', 'cm', 'm', 'in', 'ft']
    decimals: Annotated[Number, Field(ge=0, le=8, multiple_of=1)]
    separator: Literal['.', ',']


class DimensionExtension(BaseModel):
    model_config = ConfigDict(extra='forbid')
    stroke: Paint
    strokeWidth: Annotated[Number, Field(ge=0, le=1000)]
    gap: Annotated[Number, Field(ge=0, le=1000)]
    overshoot: Annotated[Number, Field(ge=0, le=1000)]


class DimensionLabelSize(BaseModel):
    model_config = ConfigDict(extra='forbid')
    width: Annotated[Number, Field(ge=1, le=1000000)]
    height: Annotated[Number, Field(ge=1, le=1000000)]


class Dimension(BaseModel):
    model_config = ConfigDict(extra='forbid')
    kind: Literal['linear', 'angular', 'radius', 'diameter']
    anchors: Annotated[list[DimensionPoint], Field(min_length=2, max_length=3)]
    labelPosition: DimensionPoint
    labelSize: DimensionLabelSize | None = None
    labelPlacement: Literal['start', 'center', 'end'] | None = None
    centerMark: bool | None = None
    text: Annotated[str, Field(max_length=10000)]
    format: DimensionFormat
    extension: DimensionExtension

    @model_validator(mode='after')
    def anchor_cardinality(self):
        if 'centerMark' in self.model_fields_set and self.centerMark is None:
            raise ValueError('Dimension centre mark cannot be null')
        if 'labelPlacement' in self.model_fields_set and self.labelPlacement is None:
            raise ValueError('Dimension label placement cannot be null')
        if 'labelSize' in self.model_fields_set and self.labelSize is None:
            raise ValueError('Dimension label size cannot be null')
        if len(self.anchors) != (3 if self.kind == 'angular' else 2):
            raise ValueError('Dimension anchors must match its kind')
        return self


ProceduralLength = Annotated[Number, Field(ge=1, le=16384)]


class ProceduralHost(BaseModel):
    model_config = ConfigDict(extra='forbid')
    wallId: Annotated[str, Field(min_length=1, max_length=100)]
    offset: Annotated[Number, Field(ge=0, le=1)]


class ProceduralWall(BaseModel):
    model_config = ConfigDict(extra='forbid')
    type: Literal['wall']
    start: DimensionPoint
    end: DimensionPoint
    thickness: ProceduralLength
    align: Literal['center', 'left', 'right'] | None = None

    @model_validator(mode='after')
    def nonzero_wall(self):
        if 'align' in self.model_fields_set and self.align is None:
            raise ValueError('Wall alignment cannot be null')
        if not 1 <= math.hypot(self.end.x - self.start.x, self.end.y - self.start.y) <= 16384:
            raise ValueError('Wall length must be between 1 and 16384')
        return self


LeafType = Literal['swing', 'sliding', 'folding', 'pocket', 'fixed']


class ProceduralOpening(BaseModel):
    model_config = ConfigDict(extra='forbid')
    width: ProceduralLength
    depth: ProceduralLength
    leafWidths: Annotated[list[ProceduralLength], Field(min_length=1, max_length=8)]
    leafTypes: Annotated[list[LeafType], Field(min_length=1, max_length=8)] | None = None
    side: Literal['front', 'back'] | None = None
    openingAngle: Annotated[Number, Field(ge=0, le=180)]
    host: ProceduralHost | None = None

    @model_validator(mode='after')
    def opening_contract(self):
        for optional in ('host', 'leafTypes', 'side'):
            if optional in self.model_fields_set and getattr(self, optional) is None:
                raise ValueError(f'Opening {optional} cannot be null')
        if self.leafTypes is not None and len(self.leafTypes) != len(self.leafWidths):
            raise ValueError('Leaf types must match the number of leaves')
        if abs(sum(self.leafWidths) - self.width) > 0.000001:
            raise ValueError('Opening leaves must sum to its width')
        return self


class ProceduralDoor(ProceduralOpening):
    type: Literal['door']
    leafWidths: Annotated[list[ProceduralLength], Field(min_length=1, max_length=4)]
    leafTypes: Annotated[list[LeafType], Field(min_length=1, max_length=4)] | None = None
    operation: Literal['swing', 'sliding', 'folding', 'pocket', 'opening']
    swing: Literal['left', 'right']


class ProceduralWindow(ProceduralOpening):
    type: Literal['window']
    operation: Literal['fixed', 'sliding', 'swing', 'opening']
    swing: Literal['left', 'right']


class ProceduralStair(BaseModel):
    model_config = ConfigDict(extra='forbid')
    type: Literal['stair']
    width: ProceduralLength
    length: ProceduralLength
    steps: Annotated[int, Field(ge=2, le=100)]
    direction: Literal['up', 'down']


class ProceduralPillar(BaseModel):
    model_config = ConfigDict(extra='forbid')
    type: Literal['pillar']
    shape: Literal['rectangle', 'circle']
    width: ProceduralLength
    depth: ProceduralLength

    @model_validator(mode='after')
    def circular_pillar(self):
        if self.shape == 'circle' and abs(self.width - self.depth) > 0.000001:
            raise ValueError('Circular pillars require equal width and depth')
        return self


Procedural = Annotated[ProceduralWall | ProceduralDoor | ProceduralWindow | ProceduralPillar | ProceduralStair,
                       Field(discriminator='type')]


class WarpSettings(BaseModel):
    model_config = ConfigDict(extra='forbid')
    style: Literal['arc', 'arcLower', 'arcUpper', 'arch', 'bulge', 'shellLower', 'shellUpper', 'flag', 'wave', 'fish', 'rise', 'fisheye', 'inflate', 'squeeze', 'twist']
    axis: Literal['horizontal', 'vertical']
    bend: Annotated[Number, Field(ge=-100, le=100)]
    horizontal: Annotated[Number, Field(ge=-100, le=100)]
    vertical: Annotated[Number, Field(ge=-100, le=100)]


class MeshNode(BaseModel):
    model_config = ConfigDict(extra='forbid')
    point: Point
    left: Point
    right: Point
    up: Point
    down: Point


Fraction = Annotated[Number, Field(ge=0, le=1)]


class EnvelopeMesh(BaseModel):
    """A grid of Coons patches: its lines across the source box and one node per crossing."""
    model_config = ConfigDict(extra='forbid')
    rows: Annotated[int, Field(ge=1, le=50, strict=True)]
    columns: Annotated[int, Field(ge=1, le=50, strict=True)]
    us: list[Fraction]
    vs: list[Fraction]
    nodes: list[MeshNode]

    @model_validator(mode='after')
    def grid(self):
        def lines(values, count):
            return len(values) == count + 1 and values[0] == 0 and values[-1] == 1 and all(b > a for a, b in zip(values, values[1:]))
        if not lines(self.us, self.columns) or not lines(self.vs, self.rows) or len(self.nodes) != (self.rows + 1) * (self.columns + 1):
            raise ValueError('Invalid envelope mesh')
        return self


class EnvelopeSource(BaseModel):
    model_config = ConfigDict(extra='forbid')
    x: Annotated[Number, Field(ge=-100000, le=100000)]
    y: Annotated[Number, Field(ge=-100000, le=100000)]
    width: Annotated[Number, Field(ge=0.001, le=100000)]
    height: Annotated[Number, Field(ge=0.001, le=100000)]


class Envelope(BaseModel):
    """Objects kept whole and drawn through a mesh, mirrored from the editor (ADR-0034)."""
    model_config = ConfigDict(extra='forbid')
    contents: Annotated[list['Layer'], Field(max_length=200)]
    source: EnvelopeSource
    mesh: EnvelopeMesh
    origin: Literal['warp', 'grid', 'object']
    warp: WarpSettings | None = None
    fidelity: Annotated[Number, Field(ge=0, le=100)]
    editing: Literal['envelope', 'contents']
    group: Annotated[str, Field(min_length=1, max_length=100)]

    @model_validator(mode='before')
    @classmethod
    def no_null_warp(cls, value):
        if isinstance(value, dict) and 'warp' in value and value['warp'] is None:
            raise ValueError('Envelope warp cannot be null')
        return value

    @model_validator(mode='after')
    def shape(self):
        if (self.origin == 'warp') != (self.warp is not None) or (self.editing == 'envelope') != bool(self.contents):
            raise ValueError('Invalid envelope')
        if any(layer.kind not in ('rectangle', 'ellipse', 'path') or layer.symbolId is not None or layer.guide is not None or layer.dimension is not None
               or layer.procedural is not None or layer.envelope is not None or layer.collapsed is not None or layer.groupPath is not None or layer.regroupPath is not None
               for layer in self.contents):
            raise ValueError('Invalid envelope contents')
        return self


class GradientMesh(BaseModel):
    """Colours that blend across a mesh of Coons patches, mirrored from the editor (ADR-0035)."""
    model_config = ConfigDict(extra='forbid')
    mesh: EnvelopeMesh
    colors: list[Paint]

    @model_validator(mode='after')
    def one_colour_per_point(self):
        if len(self.colors) != len(self.mesh.nodes) or 'none' in self.colors:
            raise ValueError('A gradient mesh has one colour per mesh point')
        return self


class LayerGroup(BaseModel):
    """What a group of layers has of its own, mirrored from the editor (ADR-0042)."""
    model_config = ConfigDict(extra='forbid')
    id: Annotated[str, Field(min_length=1, max_length=100)]
    name: Annotated[str, Field(max_length=150)]
    opacity: Annotated[Number, Field(ge=0, le=1)]
    blend: Literal['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten']
    visible: Annotated[bool, Field(strict=True)]
    locked: Annotated[bool, Field(strict=True)]


def unique_groups(groups: list[LayerGroup]) -> list[LayerGroup]:
    if len({group.id for group in groups}) != len(groups):
        raise ValueError('Group identities must be unique')
    return groups


LayerGroups = Annotated[list[LayerGroup], Field(max_length=16000), AfterValidator(unique_groups)]


class CollapsedSource(Point):
    width: Annotated[Number, Field(ge=0.01, le=16384)]
    height: Annotated[Number, Field(ge=0.01, le=16384)]


class CollapsedGroup(BaseModel):
    """A group kept whole inside one layer, mirrored from the editor (ADR-0042)."""
    model_config = ConfigDict(extra='forbid')
    layers: Annotated[list['Layer'], Field(min_length=1, max_length=1000)]
    groups: LayerGroups
    source: CollapsedSource

    @model_validator(mode='after')
    def plain_contents(self):
        if any(layer.collapsed is not None or layer.symbolId is not None or layer.traceSourceId is not None or layer.guide is not None
               or layer.dimension is not None or layer.procedural is not None or layer.regroupPath is not None
               or (layer.envelope is not None and layer.envelope.editing == 'contents') for layer in self.layers):
            raise ValueError('Invalid collapsed group contents')
        return self


class Layer(Point):
    id: Annotated[str, Field(min_length=1, max_length=100)]
    name: Annotated[str, Field(max_length=150)]
    kind: Literal['rectangle', 'ellipse', 'path', 'text', 'image']
    width: Annotated[Number, Field(ge=0.01, le=16384)]
    height: Annotated[Number, Field(ge=0.01, le=16384)]
    rotation: Annotated[Number, Field(ge=-100000, le=100000)]
    opacity: Annotated[Number, Field(ge=0, le=1)]
    visible: bool
    locked: bool
    blend: Literal['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten']
    fill: Paint
    stroke: Paint
    strokeWidth: Annotated[Number, Field(ge=0, le=200)]
    points: Annotated[list[Point], Field(max_length=20000)]
    text: Annotated[str, Field(max_length=2000)]
    fontSize: Annotated[Number, Field(ge=1, le=500)]
    source: str
    paintLayer: Literal[True] | None = None
    adjustments: Adjustments
    strokeStyle: StrokeStyle | None = None
    lineEnds: LineEnds | None = None
    brushStroke: BrushStroke | None = None
    fillPaint: FillPaint | None = None
    envelope: Envelope | None = None
    gradientMesh: GradientMesh | None = None
    collapsed: CollapsedGroup | None = None
    scene3d: Scene | None = None
    dimension: Dimension | None = None
    procedural: Procedural | None = None
    regroupPath: Annotated[list[Annotated[str, Field(min_length=1, max_length=100)]], Field(max_length=16)] | None = None
    textLayout: TextLayout | None = None
    typography: Typography | None = None
    guide: Literal['vertical', 'horizontal'] | None = None
    curves: Annotated[list[CurvePath], Field(max_length=4096)] | None = None
    symbolId: Annotated[str, Field(min_length=1, max_length=100)] | None = None
    traceSourceId: Annotated[str, Field(min_length=1, max_length=100)] | None = None
    groupPath: Annotated[list[Annotated[str, Field(min_length=1, max_length=100)]], Field(max_length=16)] | None = None
    skewX: Annotated[Number, Field(ge=-89.9999, le=89.9999)] | None = None
    flipX: Annotated[bool, Field(strict=True)] | None = None
    flipY: Annotated[bool, Field(strict=True)] | None = None

    @model_validator(mode='before')
    @classmethod
    def non_nullable_extensions(cls, value):
        if isinstance(value, dict) and any(key in value and value[key] is None for key in ('curves', 'symbolId', 'traceSourceId', 'groupPath', 'flipX', 'flipY', 'skewX', 'guide', 'textLayout', 'typography', 'strokeStyle', 'lineEnds', 'brushStroke', 'fillPaint', 'envelope', 'gradientMesh', 'collapsed', 'scene3d', 'dimension', 'regroupPath', 'procedural', 'paintLayer')):
            raise ValueError('Drawing extensions cannot be null')
        if isinstance(value, dict) and 'paintLayer' in value and (value['paintLayer'] is not True or value.get('kind') != 'image'):
            raise ValueError('Paint marker requires an image and true')
        return value

    @model_validator(mode='after')
    def curve_budget(self):
        if self.curves is not None and (self.kind != 'path' or sum(len(p.nodes) for p in self.curves) > 20000):
            raise ValueError('Invalid curve layer or node budget')
        if self.groupPath is not None and len(set(self.groupPath)) != len(self.groupPath):
            raise ValueError('Group path identities must be unique')
        if self.regroupPath is not None and len(set(self.regroupPath)) != len(self.regroupPath):
            raise ValueError('Regroup path identities must be unique')
        if self.procedural is not None and (self.kind != 'path' or self.dimension is not None or self.guide is not None or self.symbolId is not None):
            raise ValueError('Procedural objects must be standalone paths')
        if self.dimension is not None and (self.kind != 'path' or self.guide is not None or self.symbolId is not None):
            raise ValueError('Dimensions must be paths without guides or symbol references')
        if self.kind != 'text' and self.dimension is None and (self.textLayout is not None or self.typography is not None):
            raise ValueError('Text layout and typography require a text layer')
        if self.guide is not None and (self.kind != 'path' or self.symbolId is not None or self.groupPath):
            raise ValueError('Guides must be ungrouped paths without symbol references')
        if self.brushStroke is not None and (self.kind != 'path' or self.dimension is not None or self.procedural is not None):
            raise ValueError('A brush stroke belongs to a plain path')
        if self.fillPaint is not None and self.kind not in ('rectangle', 'ellipse', 'path', 'text'):
            raise ValueError('Only shapes and text take a gradient or a pattern')
        if self.envelope is not None and (self.kind != 'path' or self.curves is not None or self.points or any(
                value is not None for value in (self.brushStroke, self.dimension, self.procedural, self.guide, self.symbolId, self.fillPaint, self.lineEnds))):
            raise ValueError('An envelope is a path layer without an outline of its own')
        if self.gradientMesh is not None and (self.kind != 'path' or self.curves is not None or self.points or any(
                value is not None for value in (self.envelope, self.brushStroke, self.dimension, self.procedural, self.guide, self.symbolId, self.fillPaint, self.lineEnds))):
            raise ValueError('A gradient mesh is a path layer whose mesh is its outline')
        if self.collapsed is not None and (self.kind != 'path' or self.curves is not None or self.points or any(
                value is not None for value in (self.envelope, self.gradientMesh, self.brushStroke, self.dimension, self.procedural, self.guide, self.symbolId, self.fillPaint, self.lineEnds))):
            raise ValueError('A collapsed group is a path layer without an outline of its own')
        if self.scene3d is not None and (self.kind != 'image' or self.paintLayer is not None):
            raise ValueError('A 3D object is a picture layer')
        return self

    @field_validator('source')
    @classmethod
    def safe_image(cls, value: str) -> str:
        if value and not re.fullmatch(r'data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+', value):
            raise ValueError('Only embedded raster images are supported')
        return value


CollapsedGroup.model_rebuild()
Envelope.model_rebuild()


class SymbolDefinition(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: Annotated[str, Field(min_length=1, max_length=100)]
    name: Annotated[str, Field(max_length=150)]
    layer: Layer


BlendIdentity = Annotated[str, Field(min_length=1, max_length=100)]
BlendLayerIds = Annotated[list[BlendIdentity], Field(min_length=1, max_length=150)]


class ObjectBlend(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: BlendIdentity
    groupId: BlendIdentity
    backIds: BlendLayerIds
    frontIds: BlendLayerIds
    stepIds: Annotated[list[BlendLayerIds], Field(min_length=1, max_length=100)]
    steps: Annotated[Number, Field(ge=1, le=100, multiple_of=1)]
    easing: Literal['linear', 'ease-in', 'ease-out', 'ease-in-out']


class PatternDefinition(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: Annotated[str, Field(min_length=1, max_length=100)]
    name: Annotated[str, Field(max_length=150)]
    width: Annotated[Number, Field(ge=1, le=2048)]
    height: Annotated[Number, Field(ge=1, le=2048)]
    layers: Annotated[list[Layer], Field(min_length=1, max_length=200)]

    @model_validator(mode='after')
    def vector_tile(self):
        # A tile is vector artwork only: no pictures, text, symbols, guides or patterns inside patterns.
        if any(layer.kind not in ('rectangle', 'ellipse', 'path') or layer.fillPaint is not None or layer.symbolId is not None
               or layer.guide is not None or layer.dimension is not None or layer.procedural is not None for layer in self.layers):
            raise ValueError('Invalid pattern tile')
        return self


class Document(BaseModel):
    model_config = ConfigDict(extra='forbid')
    format: Literal['ximply-document']
    version: Literal[1, 2]
    name: Annotated[str, Field(max_length=150)]
    width: Annotated[int, Field(ge=16, le=8192)]
    height: Annotated[int, Field(ge=16, le=8192)]
    background: Paint
    layers: Annotated[list[Layer], Field(max_length=1000)]
    blends: Annotated[list[ObjectBlend], Field(max_length=150)] | None = None
    groups: LayerGroups | None = None
    symbols: Annotated[list[SymbolDefinition], Field(max_length=100)] | None = None
    patterns: Annotated[list[PatternDefinition], Field(max_length=50)] | None = None
    swatches: Annotated[list[Swatch], Field(max_length=500)] | None = None

    @model_validator(mode='after')
    def paint_contract(self):
        patterns = self.patterns or []
        pattern_ids = {pattern.id for pattern in patterns}
        if len(pattern_ids) != len(patterns):
            raise ValueError('Pattern identities must be unique')
        swatches = self.swatches or []
        if len({swatch.id for swatch in swatches}) != len(swatches):
            raise ValueError('Swatch identities must be unique')
        painted = self.layers + [content for layer in self.layers if layer.collapsed for content in layer.collapsed.layers]
        painted += [content for layer in painted if layer.envelope for content in layer.envelope.contents]
        referenced = [layer.fillPaint.patternId for layer in painted if isinstance(layer.fillPaint, PatternPaint)]
        referenced += [swatch.patternId for swatch in swatches if isinstance(swatch, PatternSwatch)]
        if any(pattern_id not in pattern_ids for pattern_id in referenced):
            raise ValueError('Unknown pattern reference')
        if self.version == 1 and (patterns or swatches or 'patterns' in self.model_fields_set or 'swatches' in self.model_fields_set
                                  or any(layer.fillPaint is not None for layer in self.layers)):
            raise ValueError('Gradients, patterns and swatches require native format 2')
        for layer in self.layers:
            if layer.envelope is None:
                continue
            if self.version == 1:
                raise ValueError('Envelopes require native format 2')
        if self.version == 1 and ('groups' in self.model_fields_set or any(layer.collapsed is not None for layer in self.layers)):
            raise ValueError('Group properties and collapsed groups require native format 2')
        library = [symbol.layer for symbol in self.symbols or []] + [layer for pattern in patterns for layer in pattern.layers]
        library += [content for layer in painted + library if layer.envelope for content in layer.envelope.contents]
        if any(layer.collapsed is not None for layer in library):
            raise ValueError('Only a layer of the document may hold a collapsed group')
        if self.version == 1 and any(layer.scene3d is not None for layer in painted + library):
            raise ValueError('3D objects require native format 2')
        if self.version == 1 and any(layer.gradientMesh is not None for layer in self.layers):
            raise ValueError('Gradient meshes require native format 2')
        for layer in self.layers:
            if layer.envelope is None:
                continue
            group = layer.envelope.group
            if layer.envelope.editing == 'contents' and not any(
                    other.envelope is None and other.groupPath and other.groupPath[0] == group for other in self.layers):
                raise ValueError('The contents of an envelope being edited are missing')
        return self

    @model_validator(mode='before')
    @classmethod
    def non_nullable_symbols(cls, value):
        if isinstance(value, dict) and any(key in value and value[key] is None for key in ('symbols', 'blends', 'groups', 'patterns', 'swatches')):
            raise ValueError('Document extensions cannot be null')
        return value

    @model_validator(mode='after')
    def symbol_and_version_contract(self):
        symbols = self.symbols or []
        ids = {symbol.id for symbol in symbols}
        if len(ids) != len(symbols) or any(symbol.layer.symbolId is not None or symbol.layer.guide is not None or symbol.layer.dimension is not None or symbol.layer.procedural is not None for symbol in symbols):
            raise ValueError('Invalid symbol definitions')
        if any(layer.symbolId is not None and layer.symbolId not in ids for layer in self.layers):
            raise ValueError('Unknown symbol reference')
        if self.version == 1 and ('symbols' in self.model_fields_set or 'blends' in self.model_fields_set or any(
                layer.curves is not None or layer.symbolId is not None or layer.traceSourceId is not None
                or layer.guide is not None or layer.fill == 'none' or layer.stroke == 'none'
                or layer.strokeStyle is not None or layer.lineEnds is not None or layer.brushStroke is not None
                or layer.dimension is not None or layer.regroupPath is not None or layer.procedural is not None or layer.paintLayer is not None
                or layer.textLayout is not None or layer.typography is not None
                or len(layer.fill) == 9 or len(layer.stroke) == 9
                or layer.skewX is not None or layer.groupPath is not None or layer.flipX is not None or layer.flipY is not None
                for layer in self.layers)):
            raise ValueError('Drawing extensions require native format 2')
        return self

    @model_validator(mode='after')
    def procedural_reference_contract(self):
        layers = {layer.id: layer for layer in self.layers}
        for layer in self.layers:
            item = layer.procedural
            if not isinstance(item, (ProceduralDoor, ProceduralWindow)) or item.host is None:
                continue
            wall = layers.get(item.host.wallId)
            if wall is None or wall.id == layer.id or not isinstance(wall.procedural, ProceduralWall):
                raise ValueError('Opening hosts must reference a wall in the document')
            dx = (wall.procedural.end.x - wall.procedural.start.x) * (-1 if wall.flipX else 1)
            dy = (wall.procedural.end.y - wall.procedural.start.y) * (-1 if wall.flipY else 1)
            length = math.hypot(dx + math.tan(math.radians(wall.skewX or 0)) * dy, dy)
            center = item.host.offset * length
            if center - item.width / 2 < -0.000001 or center + item.width / 2 > length + 0.000001:
                raise ValueError('Hosted openings must fit inside their wall segment')
        return self

    @model_validator(mode='after')
    def blend_reference_contract(self):
        blends = self.blends or []
        if len({blend.id for blend in blends}) != len(blends) or len({blend.groupId for blend in blends}) != len(blends):
            raise ValueError('Blend and blend group identities must be unique')
        layer_map = {layer.id: layer for layer in self.layers}
        layer_order = [layer.id for layer in self.layers]
        used = set()
        for blend in blends:
            count = len(blend.backIds)
            if len(blend.frontIds) != count or len(blend.stepIds) != blend.steps or any(len(row) != count for row in blend.stepIds):
                raise ValueError('Blend steps must match endpoint cardinality')
            ordered = blend.backIds + [identifier for row in blend.stepIds for identifier in row] + blend.frontIds
            references = set(ordered)
            if len(references) != len(ordered) or references & used or not references.issubset(layer_map):
                raise ValueError('Blend references must exist and be globally unique')
            used.update(references)
            start = layer_order.index(ordered[0])
            if layer_order[start:start + len(ordered)] != ordered:
                raise ValueError('Blend layers must form an ordered contiguous block')
            back_path = layer_map[blend.backIds[0]].groupPath or []
            if blend.groupId not in back_path:
                raise ValueError('Blend group must contain its endpoint layers')
            prefix = back_path[:back_path.index(blend.groupId) + 1]
            members = {layer.id for layer in self.layers if blend.groupId in (layer.groupPath or [])}
            if members != references or any((layer_map[identifier].groupPath or [])[:len(prefix)] != prefix for identifier in ordered):
                raise ValueError('Blend group must contain exactly its referenced layers under a shared parent')
            for identifier in ordered:
                layer = layer_map[identifier]
                if layer.kind not in ('rectangle', 'ellipse', 'path') or layer.guide is not None or layer.symbolId is not None or layer.dimension is not None or layer.procedural is not None:
                    raise ValueError('Blend layers must be standalone vectors')
            for row in blend.stepIds:
                if any(layer_map[identifier].groupPath != prefix + [row[0]] for identifier in row):
                    raise ValueError('Blend step layers must share their row subgroup')
            rows = [blend.backIds, *blend.stepIds, blend.frontIds]
            for index in range(count):
                topology = [self.blend_contours(layer_map[row[index]]) for row in rows]
                if any(value != topology[0] for value in topology[1:]):
                    raise ValueError('Blend contour count and closure must match')
        return self

    @staticmethod
    def blend_contours(layer: Layer) -> list[bool]:
        if layer.kind in ('rectangle', 'ellipse'):
            return [True]
        contours = [(curve.closed, len(curve.nodes)) for curve in layer.curves] if layer.curves is not None else [(False, len(layer.points))]
        if not contours or any(count < (3 if closed else 2) or count > 256 for closed, count in contours):
            raise ValueError('Blend contours require supported node counts')
        return [closed for closed, _ in contours]

    @field_validator('layers')
    @classmethod
    def unique_layers(cls, layers: list[Layer]) -> list[Layer]:
        if len({layer.id for layer in layers}) != len(layers):
            raise ValueError('Layer identities must be unique')
        return layers


class DocumentRepository(Protocol):
    def create(self, document: Document, owner: str | None = None) -> str: ...
    def read(self, identifier: str) -> Document: ...
    def owner(self, identifier: str) -> str | None: ...
    def list(self, owner: str | None = None) -> list[dict]: ...
    def describe(self) -> list[dict]: ...
    def delete(self, identifier: str) -> None: ...


class FileDocumentRepository:
    """Single-user artifact adapter; does not implement PostgreSQL transactions."""
    def __init__(self, directory: Path):
        self.directory = directory
        self.lock = Lock()
        # A host with many users gives the whole store more room; each user keeps the limit above.
        self.max_storage = int(os.environ.get('XDS_MAX_STORAGE_MB', '0')) * 1_000_000
        self.max_documents = int(os.environ.get('XDS_MAX_DOCUMENTS', '0')) or 500

    def create(self, document: Document, owner: str | None = None) -> str:
        payload = document.model_dump_json(exclude_none=True)
        size = len(payload.encode())
        with self.lock:
            self.directory.mkdir(parents=True, exist_ok=True)
            require_free_space(self.directory)
            files = list(self.directory.glob('*.json'))
            if len(files) >= self.max_documents or sum(path.stat().st_size for path in files) + size > (self.max_storage or MAX_STORAGE):
                raise HTTPException(507, 'Local artifact storage limit reached')
            if owner:
                own = [path for path in files if self.owner(path.stem) == owner]
                if len(own) >= MAX_OWNER_DOCUMENTS or sum(path.stat().st_size for path in own) + size > MAX_OWNER_STORAGE:
                    raise HTTPException(507, 'You have reached the space of your account; delete a saved project first')
            identifier = str(uuid4())
            temporary = None
            try:
                with tempfile.NamedTemporaryFile('w', dir=self.directory, encoding='utf-8', delete=False) as stream:
                    temporary = Path(stream.name)
                    stream.write(payload)
                    stream.flush()
                    os.fsync(stream.fileno())
                temporary.replace(self.directory / f'{identifier}.json')
            finally:
                if temporary is not None:
                    temporary.unlink(missing_ok=True)
            if owner:
                # The owner is the verified subject that saved it, kept beside the document.
                meta = self.directory / 'meta'
                meta.mkdir(exist_ok=True)
                (meta / f'{identifier}.json').write_text(json.dumps({'owner': owner}), encoding='utf-8')
            return identifier

    def owner(self, identifier: str) -> str | None:
        if not re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', identifier):
            return None
        try:
            return json.loads((self.directory / 'meta' / f'{identifier}.json').read_text(encoding='utf-8')).get('owner')
        except (OSError, ValueError):
            return None

    def describe(self) -> list[dict]:
        """Every stored document with its name, owner, size and last change, for administration."""
        result = []
        for entry in self.list():
            path = self.directory / f"{entry['id']}.json"
            try:
                size = path.stat().st_size
            except OSError:
                continue
            result.append({**entry, 'owner': self.owner(entry['id']), 'size': size})
        return result

    def delete(self, identifier: str) -> None:
        if not re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', identifier):
            raise HTTPException(404, 'Project not found')
        with self.lock:
            try:
                (self.directory / f'{identifier}.json').unlink()
            except FileNotFoundError:
                raise HTTPException(404, 'Project not found') from None
            (self.directory / 'meta' / f'{identifier}.json').unlink(missing_ok=True)

    def read(self, identifier: str) -> Document:
        if not re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', identifier):
            raise HTTPException(404, 'Project not found')
        try:
            return Document.model_validate_json((self.directory / f'{identifier}.json').read_bytes())
        except FileNotFoundError:
            raise HTTPException(404, 'Project not found') from None
        except ValidationError:
            raise HTTPException(500, 'Stored project is invalid') from None

    def list(self, owner: str | None = None) -> list[dict]:
        """The newest documents: those of one owner, or of everyone for the operator and administration."""
        result = []
        paths = [path for path in self.directory.glob('*.json') if owner is None or self.owner(path.stem) == owner]
        for path in sorted(paths, key=lambda p: p.stat().st_mtime, reverse=True)[:self.max_documents]:
            try:
                document = self.read(path.stem)
                result.append({'id': path.stem, 'name': document.name,
                               'updatedAt': datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).isoformat()})
            except HTTPException:
                continue
        return result


def inline_document_schema() -> dict:
    schema = Document.model_json_schema()
    definitions = schema.pop('$defs', {})
    def expand(value, trail=()):
        if isinstance(value, dict):
            if '$ref' in value:
                name = value['$ref'].split('/')[-1]
                # The layers inside an envelope are layers again: the schema stops there.
                if name in trail:
                    return {'type': 'object', 'description': f'A {name}, as defined above'}
                return expand(definitions[name], trail + (name,))
            return {key: expand(child, trail) for key, child in value.items()}
        if isinstance(value, list):
            return [expand(child, trail) for child in value]
        return value
    return expand(schema)


def create_app(repository: DocumentRepository | None = None, token: str | None = None, *,
               identity: IdentityConfig | None | Literal['environment'] = 'environment',
               verifier: TokenVerifier | None = None, admin: KeycloakAdmin | None = None,
               clock=lambda: datetime.now(timezone.utc), lift_bans_every: float | None = 60,
               token_checkers=CHECKERS, providers: dict[str, Provider] | None = None) -> FastAPI:
    configured_version = os.environ.get('XDS_VERSION_FILE')
    version_file = Path(configured_version) if configured_version else Path(__file__).resolve().parents[3]/'release/version.json'
    version = json.loads(version_file.read_text())['version']
    app = FastAPI(title='Ximply Design Studio local artifact API', version=version, docs_url='/api/docs', openapi_url='/api/openapi.json')
    store = repository or FileDocumentRepository(Path(os.environ.get('XDS_DATA_DIR', './data')))
    secret = token if token is not None else os.environ.get('XDS_API_TOKEN', '')
    bearer = HTTPBearer(auto_error=False)

    # Sign-in, licences and administration (FEAT-0032). Without an issuer the service runs
    # in demo mode: nothing advanced is available and nothing falls back to a local licence.
    oidc = IdentityConfig.from_environment() if identity == 'environment' else identity
    tokens = verifier or (TokenVerifier(oidc) if oidc else None)
    audit = AuditLog(Path(os.environ.get('XDS_DATA_DIR', './data')) / 'audit' / 'admin.jsonl')
    administration: list[KeycloakAdmin | None] = [admin]

    @app.exception_handler(IdentityError)
    async def refused(_: Request, error: IdentityError):
        headers = {'WWW-Authenticate': 'Bearer'} if error.status == 401 else None
        return JSONResponse({'detail': error.reason}, status_code=error.status, headers=headers)

    async def storage_owner(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)) -> str | None:
        """The local API token stores without an owner; a signed-in user stores as the owner (SC-0146)."""
        if credentials is not None and len(secret) >= 32 and hmac.compare_digest(credentials.credentials, secret):
            return None
        if credentials is not None and tokens is not None:
            claims = await run_in_threadpool(tokens.verify, credentials.credentials)
            return claims['sub']
        if len(secret) < 32 and tokens is None:
            raise HTTPException(503, 'Local API token is not configured')
        raise HTTPException(401, 'Invalid bearer token', headers={'WWW-Authenticate': 'Bearer'})

    @app.get('/api/health', tags=['health'])
    def health():
        return {'status': 'ok', 'mode': 'single-user-local-preview', 'storageConfigured': len(secret) >= 32 or oidc is not None, 'version': version}

    async def owned(identifier: str, owner: str | None = Depends(storage_owner)) -> str:
        """A signed-in user reaches only their own documents; those of others do not exist for them."""
        if owner is not None and await run_in_threadpool(store.owner, identifier) != owner:
            raise HTTPException(404, 'Project not found')
        return identifier

    @app.get('/api/projects', tags=['projects'])
    async def projects(owner: str | None = Depends(storage_owner)):
        return await run_in_threadpool(store.list, owner)

    @app.post('/api/projects', status_code=201, tags=['projects'],
              openapi_extra={'requestBody': {'required': True, 'content': {'application/json': {'schema': inline_document_schema()}}}})
    async def save(request: Request, owner: str | None = Depends(storage_owner)):
        chunks, size = [], 0
        async for chunk in request.stream():
            size += len(chunk)
            if size > MAX_DOCUMENT:
                raise HTTPException(413, 'Project exceeds the 35 MB preview limit')
            chunks.append(chunk)
        try:
            document = Document.model_validate_json(b''.join(chunks))
        except ValidationError:
            raise HTTPException(422, 'Invalid native project document') from None
        identifier = await run_in_threadpool(store.create, document, owner)
        return {'id': identifier, 'name': document.name}

    @app.get('/api/projects/{identifier}', response_model=Document, response_model_exclude_none=True, tags=['projects'])
    async def read(identifier: str = Depends(owned)):
        return await run_in_threadpool(store.read, identifier)

    @app.delete('/api/projects/{identifier}', status_code=204, tags=['projects'])
    async def remove(identifier: str = Depends(owned)):
        await run_in_threadpool(store.delete, identifier)

    async def session(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)) -> dict:
        if oidc is None or tokens is None:
            raise IdentityError(503, 'Advanced mode is not configured on this server')
        if credentials is None:
            raise IdentityError(401, 'Sign in to use advanced capabilities')
        claims = await run_in_threadpool(tokens.verify, credentials.credentials)
        return session_from_claims(claims, oidc.audience, clock())

    async def administrator(current: dict = Depends(session)) -> dict:
        if not current['admin']:
            raise IdentityError(403, 'Only administrators can manage users and licences')
        return current

    def keycloak() -> KeycloakAdmin:
        if administration[0] is None:
            administration[0] = KeycloakAdminClient(oidc)
        return administration[0]

    @app.get('/api/identity', tags=['identity'])
    def identity_configuration():
        if oidc is None:
            return {'configured': False, 'mode': 'demo'}
        return {'configured': True, 'mode': 'advanced-available', 'issuer': oidc.issuer, 'clientId': oidc.client_id,
                'permissions': list(PERMISSIONS), 'tiers': list(TIERS)}

    @app.get('/api/session', tags=['identity'])
    def current_session(current: dict = Depends(session)):
        return current

    @app.get('/api/licence/{permission}', tags=['identity'])
    def check_licence(permission: Literal['ai-tools', 'change-control'], current: dict = Depends(session)):
        require_permission(current, permission)
        return {'permission': permission, 'allowed': True, 'expires': current['licence']['expires']}

    app.include_router(administration_router(administrator, keycloak, store, audit, clock))
    vault = TokenVault(Path(os.environ.get('XDS_DATA_DIR', './data')) / 'tokens', os.environ.get('XDS_TOKEN_KEY', ''))
    app.include_router(tokens_router(session, vault, audit, clock, token_checkers))
    prompt_store = PromptStore(Path(os.environ.get('XDS_DATA_DIR', './data')) / 'prompts')
    app.include_router(agent_router(session, vault, prompt_store, audit, clock, providers or default_providers()))

    def validate_document(raw: bytes) -> None:
        try:
            Document.model_validate_json(raw)
        except ValidationError:
            raise VcsError(422, 'Invalid native project document') from None
    change_control = ProjectStore(Path(os.environ.get('XDS_DATA_DIR', './data')))
    app.include_router(vcs_router(session, change_control, validate_document, audit, clock))

    # Temporary bans end on their own: a background check lifts them once a minute (SC-0143).
    if lift_bans_every and oidc is not None and oidc.admin_client_id and oidc.admin_client_secret:
        def lift_forever():
            while True:
                time.sleep(lift_bans_every)
                try:
                    lift_expired_bans(keycloak(), audit, clock())
                except Exception:  # noqa: BLE001 - Keycloak may be down; the next round retries
                    continue
        threading.Thread(target=lift_forever, name='ban-lifter', daemon=True).start()

    return app


app = create_app()
