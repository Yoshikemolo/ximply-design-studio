import { Procedural, ProceduralKind } from "../../../../packages/domain/src/procedural";
import { Dimension, DimensionFormat, dimensionGeometry } from "../../../../packages/domain/src/dimensions";
import { defaultLineEnds, lineEndGeometry, LineEnd, LineEnds } from "../../../../packages/domain/src/line-endings";
import { LeafType, LEAF_TYPES } from "../../../../packages/domain/src/procedural";
import { BrushSettings, BrushType, BRUSH_TYPES, brushStamps, previewStroke } from "../../../../packages/domain/src/brush";
import { ArraySettings, DEFAULT_ARRAY, validArraySettings } from "../../../../packages/domain/src/array-copy";
import { defaultMarginGuides, MarginGuides, PAGE_FORMATS, PAGE_RESOLUTIONS, PageCategory, PageOrientation, pageSize, pageSizeFits, RegistrationMarks, REGISTRATION_MARKS, registrationFits } from "../../../../packages/domain/src/page-setup";
import { BlendEasing } from "../../../../packages/domain/src/object-blend";
import { FONT_FAMILIES, defaultTypography, defaultTextLayout, TextTypography, TextLayoutOptions } from "../../../../packages/domain/src/text-layout";
import { AdminDocument, AdminLicence, AdminRole, AdminUser, Licence, Permission, SessionService, TIERS, Tier } from "./session.service";
import { RASTER_RESOLUTIONS, RasterAntialias, RasterOptions } from "../../../../packages/domain/src/rasterize";
import { measurementUnits, isUnit, snapPoint, fromPixels, toPixels, formatMeasurement, rulerTicks as makeRulerTicks, SnapConfig } from "../../../../packages/domain/src/measurements";
import { AUTOSAVE_MINUTES, PreferencesService } from "./preferences.service";
import { AutosaveService } from "./autosave.service";
import { AgentToolsService } from "./agent-tools.service";
import { AgentProvidersService } from "./agent-providers.service";
import { DATA_POLICIES, PROVIDER_TOKENS, ProviderId, providerTitle, receiverText } from "../../../../packages/domain/src/agent-providers";
import { ChangeControlService, HistoryRow } from "./change-control.service";
import { AGENT_OFFER, AgentAction, AgentQuality, LibraryPrompt, AgentSeparation } from "../../../../packages/domain/src/agent-prompts";
import type { AgentDetail } from "../../../../packages/domain/src/agent-surfaces";
import { DEFAULT_SIMPLIFY, FreehandToolOptions, PAINTBRUSH_DEFAULTS, PENCIL_DEFAULTS, SMOOTH_DEFAULTS, SimplifyOptions, validFreehandTool } from "../../../../packages/domain/src/path-fit";
import { BrushStroke, DEFAULT_BRUSH_STROKE } from "../../../../packages/domain/src/brush-stroke";
import {
  COMMANDS,
  eventChord,
  matchShortcut,
} from "../../../../packages/domain/src/shortcuts";
import {
  canvasWheelZoom,
  isCanvasZoomGesture,
} from "../../../../packages/domain/src/input";
import { EDGE_ZONE, LONG_PRESS_MS, LONG_PRESS_SLOP, edgeSwipe, pairOf, twoFingerChange, zoomAround } from "../../../../packages/domain/src/touch";
import { selectionBounds } from "../../../../packages/domain/src/arrange";
/** The width below which the studio lays itself out for a phone. */
const PHONE_QUERY = "(max-width: 720px)";
import { ShapeOptions } from "../../../../packages/domain/src/shapes";
import { TraceOptions } from "../../../../packages/domain/src/tracing";
import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewChild,
  effect,
  signal,
  computed,
  untracked,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { NgTemplateOutlet } from "@angular/common";
import type { SpatialPreview } from "./spatial";
/** The commands a text field keeps for itself, because they edit the text it holds. */
const FIELD_COMMANDS = ["undo", "redo", "copy", "cut", "paste", "pasteInFront", "pasteInBack", "selectAll", "remove", "finish", "cancel", "panHold"];
/** What the 3D workspace shares with the page. */
const SHARED_COMMANDS = ["undo", "redo", "save", "saveAs", "open", "new", "settings"];
import { erases, writes } from "./typing";
import { bringsFiles, clipboardPictures, filesOf, isPicture } from "./picture-files";
import { EditorService, ContextAction, ContextTarget } from "./editor.service";
import { groupTitle, inGroup, stackRows, type LayerGroup, type StackItem, type StackPlace, type StackRow } from "../../../../packages/domain/src/groups";
import { ContextMenuComponent, ContextMenuEntry } from "./context-menu.component";
import { canBecomeMesh } from "./modeling-menu";
import { ModelingComponent } from "./modeling.component";
import { ViewGizmoComponent } from "./view-gizmo.component";
import { ModelingService, Settings3D } from "./modeling.service";
import { Generate3dService } from "./generate3d.service";
import { SmartTableComponent } from "./smart-table.component";
import { TOOLS, ToolId, TOOL_FAMILIES, ToolFamily } from "./tools";
import { translate } from "./i18n";
import { GUIDE_PAGES, LEGAL_PAGES, READING_PAGES, ReadingDocument, ReadingPage, readingPage, readingParts } from "./reading";
import { BLENDS, Layer, MAX_PROJECT, StrokeStyle, blankDocument, defaultStrokeStyle, pick, svgExport } from "../../../../packages/domain/src/document";
import { LIQUIFY_DEFAULTS, LiquifyOptions, LiquifyTool } from "../../../../packages/domain/src/liquify";
import { ZOOM_MAX, ZOOM_MIN, detailRegion, stepZoom } from "../../../../packages/domain/src/zoom";
import type { CanvasRenderer } from "../../../../packages/renderer/src/canvas-renderer";
import type { StudioDocument } from "../../../../packages/domain/src/document";
/** How long the view stays still before the part in view is drawn sharp. */
const DETAIL_IDLE_MS = 120;
import { DEFAULT_WARP, WARP_LABELS, WARP_STYLES, WarpSettings } from "../../../../packages/domain/src/envelope";
import { COLOR_MODES, ColorMode, GradientPaint, PatternDefinition, PRESET_PATTERNS, PresetPattern, Swatch, cmykToRgb, gradientColorAt, grayToRgb, paperLuminance, presetPattern, renderedStops, rgbToCmyk, rgbToGray, validGradient } from "../../../../packages/domain/src/paint";
import { createSampleDocument } from "../../../../packages/domain/src/sample";
interface Release {
  version: string;
  date: string;
  summary: string;
  markdown: string;
  breakingChanges: string[];
}
/** Dash presets offered beside the six dash and gap fields; the last choice is a custom sequence. */
const DASH_PRESETS: { id: string; label: string; dash: number[] }[] = [
  { id: "solid", label: "Solid line", dash: [] },
  { id: "dashed", label: "Dashed line", dash: [12, 6] },
  { id: "dotted", label: "Dotted line", dash: [1, 4] },
  { id: "axis", label: "Axis line", dash: [24, 6, 4, 6] },
  { id: "custom", label: "Custom sequence", dash: [] },
];
const DASH_FIELDS = [0, 1, 2, 3, 4, 5];
const ARRAY_MODES = [
  { id: "linear", label: "Linear series" },
  { id: "circular", label: "Circular series" },
  { id: "grid", label: "Grid series" },
] as const;
const BLEND_LIMIT_TIP = "Endpoints are excluded from the step count.";
const BRUSH_TYPE_LABELS: Record<BrushType, string> = {
  round: "Round brush", flat: "Flat brush", calligraphy: "Calligraphy brush",
  marker: "Marker", airbrush: "Airbrush", pencil: "Pencil brush",
};
const BACKGROUND_SWATCHES = [
  { value: "#000000", label: "Black" },
  { value: "#ffffff", label: "White" },
  { value: "#1b4fa0", label: "Blueprint blue" },
  { value: "#00b140", label: "Chroma key" },
  { value: "none", label: "No color" },
];
const PAGE_EDGE_KEYS: ("top" | "right" | "bottom" | "left")[] = ["top", "right", "bottom", "left"];
const REGISTRATION_LABELS: Record<string, string> = {
  none: "No marks", file2: "Two filing holes", file4: "Four filing holes",
  file6: "Six filing holes", file8: "Eight filing holes", animation: "Animation peg bar",
};
const PAGE_CATEGORIES: { id: PageCategory; label: string }[] = [
  { id: "paper", label: "Paper sizes" },
  { id: "screen", label: "Screen sizes" },
  { id: "animation", label: "Animation templates" },
];
/** Command icons follow the shapes used by drawing programs for pathfinder, align and transform actions. */
const COMMAND_ICONS: Record<string, string> = {
  generate3d: "ai-tools", open3d: "cube", extrude3d: "extrude", place3d: "image",
  union: "union", subtract: "subtract", intersect: "intersect", exclude: "exclude",
  alignLeft: "alignLeft", alignCenterX: "alignCenterX", alignRight: "alignRight",
  alignTop: "alignTop", alignCenterY: "alignCenterY", alignBottom: "alignBottom",
  distributeX: "distributeX", distributeY: "distributeY",
  group: "group", ungroup: "ungroup",
  makeBlend: "object-blend", expandBlend: "blend-expand", releaseBlend: "blend-release",
  mirrorH: "mirror-h", mirrorV: "mirror-v", rotateCW: "rotate-cw", rotateCCW: "rotate-ccw",
  scaleUp: "scale-up", scaleDown: "scale-down",
  duplicate: "duplicate", transformAgain: "transform-again", remove: "delete", undo: "undo", redo: "redo",
  outlineStroke: "outline-stroke", outlineText: "outline-text",
  copy: "copy", cut: "cut", paste: "paste", pasteInFront: "paste-front", pasteInBack: "paste-back",
  duplicateSeries: "duplicate-series",
  importImage: "image", rasterize: "rasterize",
  layerUp: "layer-up", layerDown: "layer-down", fit: "fit-view", zoomIn: "zoom-in", zoomOut: "zoom-out",
};
const LEAF_TYPE_LABELS: Record<string, string> = { swing: "Hinged", sliding: "Sliding", folding: "Folding", pocket: "Pocket", fixed: "Fixed glazing", opening: "Passage without leaves" };

@Component({
  selector: "xds-root",
  standalone: true,
  imports: [FormsModule, NgTemplateOutlet, ContextMenuComponent, SmartTableComponent, ModelingComponent, ViewGizmoComponent],
  templateUrl: "./app.component.html",
})
export class AppComponent implements AfterViewInit, OnDestroy {
  private settingsNavShown?: HTMLElement;
  @ViewChild("settingsNav") set settingsNavHost(element: ElementRef<HTMLElement> | undefined) {
    // Angular sets this again whenever the form around it changes; only opening takes the focus.
    const opened = element?.nativeElement !== this.settingsNavShown;
    this.settingsNavShown = element?.nativeElement;
    if (element && opened && this.settings())
      element.nativeElement.querySelector<HTMLElement>("#settings-tab-" + this.settingsCategory())?.focus();
  }
  @ViewChild("canvas") canvas?: ElementRef<HTMLCanvasElement>;
  /** The visible part of the page drawn at the screen's resolution while the view is still. */
  @ViewChild("detail") detail?: ElementRef<HTMLCanvasElement>;
  @ViewChild("viewport") viewport?: ElementRef<HTMLDivElement>;
  @ViewChild("modelingView") modelingView?: ModelingComponent;
  readonly modelAccept = ".glb,.gltf,.stl,.obj,.ply,.fbx,.3mf,.dae,.usdz,.step,.stp";
  @ViewChild("spatialHost") spatialHost?: ElementRef<HTMLDivElement>;
  @ViewChild("imageFile") imageFile?: ElementRef<HTMLInputElement>;
  @ViewChild("projectFile") projectFile?: ElementRef<HTMLInputElement>;
  readonly blendSteps = signal(5);
  readonly blendEasing = signal<BlendEasing>("linear");
  readonly blendEasings = [
    { id: "linear", label: "Linear" },
    { id: "ease-in", label: "Ease in" },
    { id: "ease-out", label: "Ease out" },
    { id: "ease-in-out", label: "Ease in and out" },
  ] as const;
  readonly blendActions = [
    { id: "makeBlend", label: "Make blend", icon: "object-blend", hint: "Create intermediate objects from the back object to the front object." },
    { id: "expandBlend", label: "Expand blend", icon: "blend-expand", hint: "Convert the linked steps into independently editable objects." },
    { id: "releaseBlend", label: "Release blend", icon: "blend-release", hint: "Remove intermediate objects and retain the editable endpoints." },
  ] as const;
  readonly fontFamilies = FONT_FAMILIES;
  readonly fontWeights = [100, 200, 300, 400, 500, 600, 700, 800, 900];
  readonly textSizingActions = [
    { id: "content", icon: "text-fit-content", label: "Fit frame to content", hint: "Resize both frame dimensions to the text. Disables wrapping and fitting." },
    { id: "width", icon: "text-auto-width", label: "Automatic width", hint: "Resize frame width to the text and keep its height. Disables wrapping and fitting." },
    { id: "height", icon: "text-auto-height", label: "Automatic height", hint: "Resize frame height to the text and keep its width. Disables fitting." },
  ] as const;
  readonly textAlignments = ["left", "center", "right", "justify"] as const;
  readonly typographyFields = [
    { key: "lineHeight", label: "Leading", icon: "text-leading", min: 0, max: 2000, hint: "Baseline spacing; zero uses automatic leading." },
    { key: "letterSpacing", label: "Letter spacing", icon: "text-letter-spacing", min: -100, max: 500, hint: "Extra space between characters." },
    { key: "wordSpacing", label: "Word spacing", icon: "text-word-spacing", min: -100, max: 1000, hint: "Extra space between words." },
    { key: "paragraphSpacing", label: "Paragraph spacing", icon: "text-paragraph-spacing", min: 0, max: 2000, hint: "Extra space after an explicit line break." },
    { key: "baselineShift", label: "Baseline shift", icon: "text-baseline-shift", min: -1000, max: 1000, hint: "Positive values raise the text baseline." },
  ] as const;
  readonly contextMenu = signal<{ target: ContextTarget; x: number; y: number; row?: string } | null>(null);
  readonly units = measurementUnits;
  readonly fontUnits = measurementUnits;
  readonly styleScopes = [
    { id: "fill", label: "Fill only", icon: "style-fill" },
    { id: "stroke", label: "Stroke only", icon: "style-stroke" },
    { id: "both", label: "Fill and stroke", icon: "style-both" },
  ] as const;
  get pageEdgeKeys() { return PAGE_EDGE_KEYS; }
  get registrationLabels() { return REGISTRATION_LABELS; }
  get dashPresets() { return DASH_PRESETS; }
  get dashFields() { return DASH_FIELDS; }
  dashPattern() { return this.paintStrokeStyle().dash ?? []; }
  dashPreset() {
    const dash = this.dashPattern();
    if (!dash.length) return "solid";
    return this.dashPresets.find((preset) => preset.id !== "custom" && preset.dash.length === dash.length && preset.dash.every((value, index) => value === dash[index]))?.id ?? "custom";
  }
  /** Preset values are shown as placeholders so empty fields read as the pattern they produce. */
  dashPlaceholder(index: number) {
    const preset = this.dashPresets.find((item) => item.id === this.dashPreset());
    return preset && preset.id !== "custom" ? (preset.dash[index] ?? "") : "";
  }
  setDashPreset(id: string) {
    const preset = this.dashPresets.find((item) => item.id === id);
    if (!preset) return;
    this.editor.setStrokeStyle({ dash: preset.id === "custom" ? (this.dashPattern().length ? this.dashPattern() : [12, 6]) : preset.dash });
  }
  setDashValue(index: number, event: Event) {
    const raw = (event.target as HTMLInputElement).value.trim(), value = Number(raw);
    const dash = [...this.dashPattern()];
    while (dash.length <= index) dash.push(0);
    if (raw === "") dash.splice(index);
    else if (Number.isFinite(value) && value >= 0 && value <= 1000) dash[index] = value;
    else return;
    this.editor.setStrokeStyle({ dash: dash.some((n, i) => i % 2 === 0 && n > 0) ? dash : [] });
  }
  readonly strokeControls = [
    { key: "alignment", label: "Stroke alignment", choices: [
      { value: "center", label: "Centered stroke", hint: "Place half the stroke on each side of the path.", icon: "stroke-center" },
      { value: "inside", label: "Inside stroke", hint: "Place the stroke inside closed outlines.", icon: "stroke-inside" },
      { value: "outside", label: "Outside stroke", hint: "Place the stroke outside closed outlines.", icon: "stroke-outside" },
    ] },
    { key: "join", label: "Corner joins", choices: [
      { value: "round", label: "Round join", hint: "Round the corner between stroke segments.", icon: "join-round" },
      { value: "bevel", label: "Bevel join", hint: "Cut off the outer corner with a straight edge.", icon: "join-bevel" },
      { value: "miter", label: "Miter join", hint: "Extend the edges to an angular corner. Very sharp corners use a bevel.", icon: "join-miter" },
    ] },
    { key: "cap", label: "Line caps", choices: [
      { value: "butt", label: "Butt cap", hint: "End the stroke exactly at its endpoint.", icon: "cap-butt" },
      { value: "square", label: "Projecting square cap", hint: "Extend a square cap half the stroke width beyond the endpoint.", icon: "cap-square" },
      { value: "round", label: "Round cap", hint: "Extend a semicircular cap beyond the endpoint.", icon: "cap-round" },
    ] },
  ] as const;
  readonly paintTargets = ["fill", "stroke"] as const;
  /** The brush lays down fill only, so its appearance block hides the stroke. */
  readonly fillOnly = ["fill"] as const;
  readonly quickColors = [{ value: "#000000", label: "Black" }, { value: "#ffffff", label: "White" }, { value: "none", label: "No color" }];
  readonly paintTarget = signal<"fill" | "stroke">("fill");
  readonly paintPicker = signal<{ x: number; y: number } | null>(null);
  readonly contextBlocks = [{ id: "tools", label: "Tools" }, { id: "appearance", label: "Appearance" }, { id: "workspace", label: "Workspace" }, { id: "measurement", label: "Measurement" }, { id: "dimensions", label: "Dimensions" }, { id: "pivot", label: "Pivot" }, { id: "selection", label: "Selection" }, { id: "swatches", label: "Swatches" }, { id: "contextBar", label: "Context bar" }, { id: "documentTabs", label: "Document tabs" }] as const;
  readonly colorModes: { id: ColorMode; label: string }[] = COLOR_MODES.map((id) => ({ id, label: { quick: "Quick RGB", rgb: "RGB", cmyk: "CMYK", grayscale: "Grayscale", palette: "Custom palette" }[id] }));
  readonly fillKinds = [{ id: "color", label: "Color" }, { id: "gradient", label: "Gradient" }, { id: "pattern", label: "Pattern" }, { id: "none", label: "None" }] as const;
  readonly presetPatterns = PRESET_PATTERNS.map((kind) => ({ kind, pattern: presetPattern(kind, "preview-" + kind) }));
  readonly swatchKinds = [{ id: "all", label: "All swatches" }, { id: "color", label: "Color swatches" }, { id: "gradient", label: "Gradient swatches" }, { id: "pattern", label: "Pattern swatches" }] as const;
  readonly swatchKind = signal<"all" | "color" | "gradient" | "pattern">("all");
  readonly rgbKeys = ["r", "g", "b"] as const;
  readonly cmykKeys = ["c", "m", "y", "k"] as const;
  readonly swatchTarget = signal<"fill" | "stroke">("fill");
  readonly chosenSwatch = signal<string | null>(null);
  readonly measurementAids = [{ id: "rulers", label: "Rulers" }, { id: "guides", label: "Guides" }, { id: "grid", label: "Grid" }] as const;
  readonly draggingGuideId = signal<string | null>(null);
  private guideDrag?: { axis: "vertical" | "horizontal"; pointerId: number; element: HTMLElement };
  readonly families = TOOL_FAMILIES;
  readonly toolbarSections = [
    {
      id: "selection",
      label: "Selection tools",
      families: ["selection", "direct"],
    },
    {
      id: "drawing",
      label: "Drawing and paths",
      families: ["pen", "pencil", "shape", "line", "text", "scissors", "dimensions", "architecture"],
    },
    {
      id: "paint",
      label: "Painting and symbols",
      families: ["paint", "eraser", "gradient", "mesh", "style", "symbols"],
    },
    {
      id: "transform",
      label: "Transform and arrange",
      families: ["rotate", "mirror", "scale", "liquify", "freeTransform"],
    },
    {
      id: "navigation",
      label: "Canvas navigation",
      families: ["hand", "zoom"],
    },
  ].map((section) => ({
    ...section,
    families: section.families.map(
      (id) => TOOL_FAMILIES.find((family) => family.id === id)!,
    ),
  }));
  readonly flyout = signal<string | null>(null);
  readonly flyoutPosition = signal({ x: 52, y: 120 });
  readonly familyChoices = signal<Record<string, ToolId>>({});
  readonly alignToArtboard = signal(false);
  readonly transformAngle = signal(90);
  readonly transformScale = signal(100);
  /** The clipboard beside the import action, since both bring artwork into the document. */
  readonly clipboardGroup = {
    id: "clipboard",
    label: "Copy and paste",
    icon: "copy",
    commands: ["copy", "cut", "paste", "pasteInFront", "pasteInBack", "duplicate", "duplicateSeries", "transformAgain"],
  };
  /** Import, and Convert to pixel image, which turns artwork already in the document into a picture. */
  readonly imageGroup = {
    id: "image",
    label: "Import",
    icon: "image",
    commands: ["importImage", "rasterize"],
  };
  readonly actionGroups = [
    {
      id: "spatial3d",
      label: "3D tools",
      icon: "cube",
      commands: ["open3d", "place3d", "extrude3d", "lathe3d", "sweep3d", "generate3d"],
    },
    {
      id: "objectBlend",
      label: "Blend objects",
      icon: "object-blend",
      commands: ["makeBlend", "expandBlend", "releaseBlend"],
    },
    {
      id: "organize",
      label: "Organize",
      icon: "group",
      commands: ["group", "ungroup"],
    },
    {
      id: "boolean",
      label: "Boolean operations",
      icon: "boolean",
      commands: ["union", "subtract", "intersect", "exclude"],
    },
    {
      id: "document",
      label: "Document dimensions",
      icon: "document",
      commands: ["documentFormat", "expandDocument", "cropDocument"],
    },
    {
      id: "align",
      label: "Align",
      icon: "align",
      commands: [
        "alignLeft",
        "alignCenterX",
        "alignRight",
        "alignTop",
        "alignCenterY",
        "alignBottom",
        "distributeX",
        "distributeY",
      ],
    },
  ];
  readonly settings = signal(false);
  readonly autosaveMinutes = AUTOSAVE_MINUTES;
  readonly settingsCategories = [
    { id: "cursor", label: "Cursor", icon: "select" },
    { id: "selection", label: "Selection and transforms", icon: "direct" },
    { id: "anchors", label: "Selection and anchor display", icon: "addAnchor" },
    { id: "measurement", label: "Units and snapping", icon: "rulers" },
    { id: "appearance", label: "Appearance", icon: "theme" },
    { id: "modeling3d", label: "3D modeling", icon: "cube" },
    { id: "files", label: "Files", icon: "save" },
    { id: "shortcuts", label: "Keyboard shortcuts", icon: "keyboard" },
    { id: "tokens", label: "External tokens", icon: "ai-tools" },
  ] as const;
  /** The categories this user can open: External tokens needs the agent tools (SC-0148). */
  visibleSettingsCategories() {
    return this.settingsCategories.filter((category) => category.id !== "tokens" || this.session.capability("ai-tools").allowed);
  }
  readonly settingsCategory = signal<"cursor" | "selection" | "anchors" | "measurement" | "appearance" | "modeling3d" | "files" | "shortcuts" | "tokens">("cursor");
  /** The commands of Object > Path, and those the path panel offers, in Illustrator's order. */
  readonly pathMenuCommands = ["joinPaths", "averageAnchors", "simplifyPath", "outlineStroke", "selectStray"] as const;
  /** Object > Lock and Object > Hide, with their companions, in the order Illustrator gives them. */
  readonly lockMenuCommands = ["lockSelection", "lockAbove", "lockOthers", "unlockAll"] as const;
  /** Object > Transform, in the order Illustrator gives it. */
  readonly transformMenuCommands = ["transformAgain", "displacement", "rotation", "scaleDialog", "shearDialog", "transformEach"] as const;
  readonly hideMenuCommands = ["hideSelection", "hideAbove", "hideOthers", "showAll"] as const;
  readonly pathPanelCommands = ["convertCorner", "convertSmooth", "removeAnchors", "joinPaths", "cutAtAnchors", "averageAnchors", "simplifyPath"] as const;
  readonly averageAxes = [
    { id: "horizontal", label: "Horizontal" },
    { id: "vertical", label: "Vertical" },
    { id: "both", label: "Both" },
  ] as const;
  readonly commandList = COMMANDS;
  readonly recording = signal<string | null>(null);
  readonly toolGroup = signal("Draw");
  readonly cursorPoint = signal<{ x: number; y: number } | null>(null);
  readonly temporaryPan = signal(false);
  readonly temporarySelect = signal(false);
  /** Alt changes what several path tools do, and the icon beside the cursor says so. */
  readonly altHeld = signal(false);
  /** Where a mouse or a pen rests on the page with no button down; null during a press and outside. */
  readonly hoverPoint = signal<{ x: number; y: number } | null>(null);
  /** What a press would select there, with the tool that Ctrl or Alt give while they are held (SC-0189). */
  readonly selectionPreview = computed(() => {
    const point = this.hoverPoint();
    // Ctrl on a handle of the Free Transform box distorts instead of selecting.
    if (point && this.temporarySelect() && this.editor.tool() === "freeTransform" && this.editor.freeTransformHandleAt(point)) return null;
    return point && !this.temporaryPan() && !this.textEditing() ? this.editor.selectionPreview(point, this.activeTool() as ToolId, this.altHeld()) : null;
  }, { equal: (a, b) => a === b || (!!a && !!b && a.outline === b.outline && a.dots.join() === b.dots.join() && JSON.stringify(a.dots) === JSON.stringify(b.dots)) });
  /** Keeps the place of the pointer; a finger never rests on the page. */
  private rest(event?: PointerEvent) { this.hoverPoint?.set(event && !this.pointerActive && !this.pan && event.pointerType !== "touch" ? this.point(event) : null); }
  readonly textEditing = signal<string | null>(null);
  readonly textDraft = signal("");
  readonly traceOptions = signal<TraceOptions>({
    mode: "mono",
    threshold: 128,
    levels: 3,
    ignoreWhite: true,
  });
  readonly symbolName = signal("");
  private spaceHeld = false;
  private panKey = "";
  private contextOpenedAt = 0;
  private readonly contextScrollHandler = (event: Event) => {
    // Opening a menu selects what it is about, and the properties that then show move the panel under it.
    if (event.timeStamp - this.contextOpenedAt < 250) return;
    if (!(event.target instanceof Element) || !event.target.closest("xds-context-menu")) this.dismissContext();
  };
  private readonly wheelHandler = (event: WheelEvent) =>
    this.canvasWheel(event);
  readonly tools = TOOLS;
  readonly blends = BLENDS;
  readonly theme = signal(localStorage.getItem("xds-theme") ?? "dark");
  /** Some browsers, such as those of the iPhone, show no page in full screen; the button is hidden there. */
  readonly fullscreenAvailable = !!window.document.fullscreenEnabled;
  readonly fullscreen = signal(false);
  readonly locale = signal(localStorage.getItem("xds-locale") ?? "en");
  readonly panels = signal(true);
  readonly workspace = signal("Drawing");
  readonly modelingOpen = computed(() => this.workspace() === "3D Modeling");
  /** The gizmo that turns a chosen 3D object on the page, beside the top right corner of its box. */
  readonly viewGizmo = computed(() => {
    const layer = this.editor.selected();
    if (this.modelingOpen() || this.activeTool() !== "select" || this.editor.selectedIds().length !== 1 || !layer?.scene3d || !this.editor.isShown(layer) || this.editor.isEffectivelyLocked(layer)) return null;
    const turn = (layer.rotation * Math.PI) / 180, zoom = this.editor.zoom(), half = { x: layer.width / 2, y: -layer.height / 2 };
    const corner = { x: layer.x + layer.width / 2 + half.x * Math.cos(turn) - half.y * Math.sin(turn), y: layer.y + layer.height / 2 + half.x * Math.sin(turn) + half.y * Math.cos(turn) };
    return { layer, x: corner.x * zoom + 10, y: corner.y * zoom - 4 };
  });
  chooseWorkspace(name: string) {
    this.finishTextEditing();
    this.editor.finishPath();
    this.workspace.set(name);
    this.editor.tool.set(name === "Retouching" ? "brush" : "select");
  }
  /** Takes a drawing, or the chosen 3D object, to the 3D workspace. */
  openModeling(kind?: "extrude" | "lathe" | "sweep") {
    if (kind) {
      this.modeling.open(null);
      if (!this.modeling.fromDrawing(kind, this.editor.selectedLayers().map((layer) => layer.id))) { this.editor.status.set(this.modeling.message()); return; }
    } else if (this.editor.selected()?.scene3d) this.modeling.open(this.editor.selectedId());
    this.chooseWorkspace("3D Modeling");
  }
  /** The 3D object chosen on the page, when it is the only thing chosen. */
  object3d(): Layer | null { const layer = this.editor.selected(); return this.editor.selectedIds().length === 1 && layer?.scene3d ? layer : null; }
  canConvert3d(): boolean { const layer = this.object3d(); return !!layer && !this.editor.isEffectivelyLocked(layer) && layer.scene3d!.nodes.some(canBecomeMesh); }
  /** Every piece of the chosen 3D object as a mesh, from the page (SC-0187). */
  convert3d() {
    const layer = this.object3d();
    if (layer && this.canConvert3d()) void this.modeling.convertObject(layer.id).then((done) => this.editor.status.set(this.t(done ? "The 3D object is now made of meshes." : this.modeling.message())));
  }
  /** AI Tools may answer with a 3D object instead of a picture or vectors, while a provider has a token (SC-0174). */
  readonly agent3d = signal(false);
  agentGenerate() {
    if (!this.agent3d() || !this.generate3d.available()) { void this.agent.generate(); return; }
    this.editor.status.set(this.t("Building the 3D object…"));
    void this.generate3d.generate({ prompt: this.agent.prompt().trim(), quality: this.agent.quality() }).then((id) => { const note = this.generate3d.message(); if (note) this.editor.status.set(this.t(note.text)); if (id) this.editor.selectLayer(id); });
  }
  /** File > Import a 3D file: into the chosen 3D object, or a new one, shown in the 3D workspace. */
  async modelInput(event: Event) {
    const input = event.target as HTMLInputElement, file = input.files?.[0];
    input.value = "";
    if (!file) return;
    this.modeling.open(this.editor.selected()?.scene3d ? this.editor.selectedId() : null);
    this.chooseWorkspace("3D Modeling");
    await this.modeling.importFile(file);
  }
  /** File > Export in 3D: the formats are chosen in the 3D workspace, where the object is seen. */
  exportModel() {
    if (!this.modeling.objects().length) return;
    if (!this.editor.selected()?.scene3d) this.modeling.open(this.modeling.objects().at(-1)!.id);
    if (this.modelingOpen()) this.modelingView?.openDialog("export");
    else { this.modeling.request.set("export"); this.openModeling(); }
  }
  /** What a 3D object on the page can be seen from: each view of its workspace, and each of its cameras. */
  pageViews(layer: Layer): { value: string; label: string; chosen: boolean }[] {
    const scene = layer.scene3d!, layout = scene.layout ?? { panes: [{ name: "Perspective" }], main: 0 };
    return [
      ...layout.panes.map((pane, index) => ({ value: "pane:" + index, label: this.t("3D view") + ": " + this.t(pane.name), chosen: !scene.view.camera && index === layout.main })),
      ...scene.nodes.filter((node) => node.camera).map((node) => ({ value: "camera:" + node.id, label: this.t("Camera") + ": " + node.name, chosen: scene.view.camera === node.id })),
    ];
  }
  pageView(layer: Layer, value: string) {
    const at = value.indexOf(":"), kind = value.slice(0, at), rest = value.slice(at + 1);
    this.modeling.showOnPage(layer.id, kind === "pane" ? { pane: Number(rest) } : { camera: rest });
  }
  /** The two initials of a person for a round avatar: of the first two words of the name, or the first two letters. */
  initials(name: string): string {
    const words = name.replace(/@.*$/, "").split(/[\s._-]+/).filter(Boolean);
    const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "").slice(0, 2);
    return letters.toLocaleUpperCase();
  }
  readonly lengthUnits: readonly { id: Settings3D["unit"]; label: string }[] = [{ id: "m", label: "Metres" }, { id: "cm", label: "Centimetres" }, { id: "mm", label: "Millimetres" }];
  readonly about = signal(false);
  readonly spatial = signal(false);
  readonly spatialParallax = signal(false);
  readonly dialog = signal(false);
  readonly projects = signal<{ id: string; name: string; updatedAt: string }[]>(
    [],
  );
  readonly apiToken = signal("");
  readonly releases = signal<Release[]>([]);
  /** Year of the copyright line in the footer. */
  readonly year = new Date().getFullYear();
  readonly currentVersion = signal("…");
  readonly chosenVersion = signal("");
  readonly noteGroups = signal<{ title: string; items: string[] }[]>([]);
  readonly aboutError = signal("");
  readonly panelOrder = signal(["properties", "layers"]);
  private frame = 0;
  private pan?: { x: number; y: number; left: number; top: number };
  private spatialView?: SpatialPreview;
  constructor(
    readonly editor: EditorService,
    readonly preferences: PreferencesService,
    readonly session: SessionService,
    readonly agent: AgentToolsService,
    readonly ai: AgentProvidersService,
    readonly vcs: ChangeControlService,
    readonly autosave: AutosaveService,
    readonly modeling: ModelingService,
    readonly generate3d: Generate3dService,
  ) {
    effect(() => {
      // The project list loads the first time the History tab is shown to a licensed user.
      if (this.inspectorTab() === "history" && session.capability("change-control").allowed && !this.vcsListed) {
        this.vcsListed = true;
        void vcs.loadProjects();
      }
    });
    effect(() => {
      // The prompt search reads titles in the language of the panel.
      const locale = this.locale();
      agent.label.set((text: string) => translate(text, locale));
    });
    effect(() => {
      // The prompt library loads the first time the AI Tools tab is shown to a licensed user.
      if (this.inspectorTab() === "ai" && session.capability("ai-tools").allowed) void agent.loadPrompts();
    });
    effect(() => {
      // The providers are read with the panel, and forgotten when the user or the licence goes.
      const allowed = session.capability("ai-tools").allowed, shown = this.inspectorTab() === "ai";
      untracked(() => { if (!allowed) ai.reset(); else { if (shown) void ai.load(); void this.generate3d.prepare(); } });
    });
    effect(() => {
      const config: SnapConfig = {
        zoom: editor.zoom(),
        rulers: { enabled: preferences.snapRulers(), visible: preferences.rulersVisible(), step: preferences.rulerStep(), radius: preferences.rulerSnapRadius(), minorStep: preferences.rulerMinorStep(), majorEnabled: preferences.snapRulerMajor(), minorEnabled: preferences.snapRulerMinor() },
        grid: { enabled: preferences.snapGrid(), visible: preferences.gridVisible(), step: preferences.gridSize(), radius: preferences.gridSnapRadius() },
        guides: { enabled: preferences.snapGuides(), visible: preferences.guidesVisible(), radius: preferences.guideSnapRadius(), items: editor.document().layers.filter(layer => layer.guide && layer.visible && layer.id !== this.draggingGuideId()).map(layer => ({ axis: layer.guide === "vertical" ? "x" as const : "y" as const, position: layer.guide === "vertical" ? layer.x : layer.y })) },
      };
      editor.snapConfig.set(config);
    });
    effect(() => { editor.lastAreaSelection.set(preferences.lastAreaSelection()); });
    effect(() => { editor.dimensionsVisible.set(preferences.dimensionsVisible()); editor.setDimensionsLocked(preferences.dimensionsLocked()); editor.dimensionsSnap.set(preferences.dimensionsSnap()); editor.dimensionSnapRadius.set(preferences.dimensionSnapRadius()); editor.pivotVisible.set(preferences.pivotVisible()); editor.pivotLocked.set(preferences.pivotLocked()); editor.pivotSnap.set(preferences.pivotSnap()); editor.areaSelectionMode.set(preferences.areaSelectionMode()); this.schedule(); });
    effect(() => { editor.setGuidesLocked(preferences.guidesLocked()); });
    effect(() => {
      editor.snapAngle.set(preferences.snapAngle());
    });
    effect(() => {
      // The path settings the preferences keep drive the tools and the anchor display.
      const settings = preferences.pathSettings();
      editor.pencilOptions.set(settings.pencil);
      editor.paintbrushOptions.set(settings.paintbrush);
      editor.smoothOptions.set(settings.smooth);
      editor.activeBrushStroke.set(settings.brush);
      editor.autoAddDelete.set(settings.autoAddDelete);
      editor.anchorDisplay.set(settings.anchorDisplay);
      editor.handleStyle.set(settings.handleStyle);
      editor.showHandlesMultiple.set(settings.showHandlesMultiple);
      editor.highlightAnchors.set(settings.highlightAnchors);
      editor.eraserShape.set(settings.eraser);
    });
    effect(() => {
      editor.document();
      editor.selectedId();
      editor.selectedIds();
      editor.revision();
      editor.areaSelection();
      editor.dimensionDraft();
      editor.dimensionSnapTarget();
      editor.zoom();
      editor.tool();
      this.temporarySelect();
      editor.showHandles();
      editor.boundingBoxVisible();
      editor.outlineView();
      editor.pixelPreview();
      editor.handleSize();
      editor.activeNodes();
      editor.activeSegments();
      editor.otherAnchors();
      editor.hoverAnchor();
      editor.anchorDisplay();
      editor.handleStyle();
      editor.showHandlesMultiple();
      editor.highlightAnchors();
      editor.reshapeFocal();
      editor.penId();
      this.textEditing();
      this.textDraft();
      this.schedule();
    });
    effect(() => {
      window.document.documentElement.dataset["theme"] = this.theme();
      localStorage.setItem("xds-theme", this.theme());
    });
    effect(() => {
      window.document.documentElement.lang = this.locale();
      localStorage.setItem("xds-locale", this.locale());
    });
  }
  openCanvasContext(event: MouseEvent) {
    if (this.nativeEditingTarget(event) || !this.canvas) return;
    event.preventDefault();
    event.stopPropagation();
    this.showContext(this.editor.contextAt(this.point(event)), event);
  }
  openLayerContext(event: MouseEvent, id: string) {
    if (this.nativeEditingTarget(event)) return;
    event.preventDefault();
    event.stopPropagation();
    this.showContext(this.editor.contextForLayer(id, false), event, id);
  }
  openGroupContext(event: MouseEvent, row: Extract<StackRow, { kind: "group" }>) {
    if (this.nativeEditingTarget(event)) return;
    event.preventDefault();
    event.stopPropagation();
    this.showContext(this.editor.contextForGroup(row.path), event, row.key);
  }
  private nativeEditingTarget(event: MouseEvent) {
    return event.target instanceof Element && !!event.target.closest('input,textarea,select,[contenteditable="true"]');
  }
  /** `row` is the row of the Layers panel the menu was opened from, where a name can be typed. */
  private showContext(target: ContextTarget | null, event: MouseEvent, row?: string) {
    this.dismissMenus();
    this.flyout.set(null);
    this.paintPicker.set(null);
    this.cursorPoint.set(null);
    this.contextOpenedAt = event.timeStamp;
    this.contextMenu.set(target ? { target, x: event.clientX, y: event.clientY, ...(row ? { row } : {}) } : null);
  }
  contextEntries(): ContextMenuEntry[] {
    const context = this.contextMenu();
    if (!context) return [];
    const definitions: Record<ContextAction, { label: string; section: string; command?: string }> = {
      copy: { label: "Copy", section: "clipboard", command: "copy" },
      cut: { label: "Cut", section: "clipboard", command: "cut" },
      paste: { label: "Paste", section: "clipboard", command: "paste" },
      pasteInFront: { label: "Paste in front", section: "clipboard", command: "pasteInFront" },
      pasteInBack: { label: "Paste in back", section: "clipboard", command: "pasteInBack" },
      duplicate: { label: "Duplicate", section: "clipboard", command: "duplicate" },
      duplicateSeries: { label: "Duplicate in series", section: "clipboard", command: "duplicateSeries" },
      toggleBoundingBox: { label: "Show or hide the bounding box", section: "view", command: "toggleBoundingBox" },
      displacement: { label: "Enter displacement", section: "transform", command: "displacement" },
      rotation: { label: "Enter rotation", section: "transform", command: "rotation" },
      group: { label: "Group", section: "group", command: "group" },
      ungroup: { label: "Ungroup", section: "group", command: "ungroup" },
      regroup: { label: "Regroup", section: "group", command: "regroup" },
      collapseObject: { label: "Collapse into a single object", section: "collapse" },
      collapseImage: { label: "Collapse into an image", section: "collapse" },
      restoreGroup: { label: "Turn back into a group", section: "collapse" },
      rename: { label: "Rename", section: "name" },
      hide: { label: "Hide", section: "visibility" },
      show: { label: "Show", section: "visibility" },
      backward: { label: "Send backward", section: "order" },
      forward: { label: "Bring forward", section: "order" },
      toBack: { label: "Send to back", section: "order" },
      toFront: { label: "Bring to front", section: "order" },
      delete: { label: "Delete", section: "edit", command: "remove" },
      corner: { label: "Convert to corner", section: "node" },
      smooth: { label: "Convert to smooth", section: "node" },
      collapseIncoming: { label: "Retract incoming handle", section: "handles" },
      collapseOutgoing: { label: "Retract outgoing handle", section: "handles" },
      expandIncoming: { label: "Extend incoming handle", section: "handles" },
      expandOutgoing: { label: "Extend outgoing handle", section: "handles" },
      deleteNode: { label: "Delete anchor", section: "edit" },
    };
    const layer = context.target.kind === "object" ? this.object3d() : null;
    const solid: ContextMenuEntry[] = layer ? [{ id: "edit3d", label: this.t("Edit in 3D"), section: "object3d" }, { id: "mesh3d", label: this.t("Convert to mesh"), section: "object3d", disabled: !this.canConvert3d() }] : [];
    return [...solid, ...this.editor.contextActions(context.target).filter(action => action.id !== "rename" || context.row).map(action => {
      const definition = definitions[action.id];
      return { id: action.id, label: this.t(definition.label), section: definition.section, disabled: !action.enabled && action.id !== "paste", shortcut: definition.command ? this.shortcut(definition.command) : undefined,
        destructive: action.id === "delete" || action.id === "deleteNode" };
    })];
  }
  executeContext(action: string) {
    const context = this.contextMenu();
    const enabled = context && this.contextEntries().some(entry => entry.id === action && !entry.disabled);
    this.dismissContext();
    if (enabled && action === "edit3d") { this.openModeling(); return; }
    if (enabled && action === "mesh3d") { this.convert3d(); return; }
    if (context?.row && enabled && action === "rename") { this.startRename(context.row); return; }
    if (context && enabled && action === "duplicateSeries") { this.openArrayDialog(); return; }
    if (context && enabled && (action === "displacement" || action === "rotation")) { this.openTransformDialog(action); return; }
    if (enabled && action === "paste") { void this.pasteAny(); return; }
    if (context && enabled) this.editor.runContextAction(context.target, action as ContextAction);
  }
  dismissContext() { this.contextMenu?.set(null); }
  typography(layer: Layer): TextTypography { return { ...defaultTypography, ...layer.typography }; }
  textLayout(layer: Layer): TextLayoutOptions { return { ...defaultTextLayout, ...layer.textLayout }; }
  setTextSizing(mode: TextLayoutOptions["sizing"]) {
    const layer = this.editor.selected();
    if (layer && (layer.kind === "text" || layer.dimension)) this.editor.updateTextLayout({ sizing: this.textLayout(layer).sizing === mode ? "fixed" : mode });
  }
  toggleTextOption(key: "wrap" | "hyphenate" | "fit") {
    const layer = this.editor.selected();
    if (!layer || (layer.kind !== "text" && !layer.dimension)) return;
    const layout = this.textLayout(layer), enabled = !layout[key];
    this.editor.updateTextLayout(key === "wrap" && enabled && ["width", "content"].includes(layout.sizing) ? { wrap: true, sizing: "fixed" } : { [key]: enabled });
  }
  setTypographyNumber(key: "lineHeight" | "letterSpacing" | "wordSpacing" | "paragraphSpacing" | "baselineShift", event: Event) {
    const value = this.number(event), field = this.typographyFields.find(field => field.key === key)!;
    if (Number.isFinite(value)) this.editor.updateTypography({ [key]: Math.max(field.min, Math.min(field.max, toPixels(value, this.preferences.fontUnit()))) });
  }
  setTextScale(key: "horizontalScale" | "verticalScale", event: Event) {
    const value = this.number(event);
    if (Number.isFinite(value)) this.editor.updateTypography({ [key]: Math.max(.1, Math.min(10, value / 100)) });
  }
  toggleTextStyle(key: "fontStyle" | "decoration", value: "italic" | "underline" | "line-through") {
    const layer = this.editor.selected();
    if (!layer || (layer.kind !== "text" && !layer.dimension)) return;
    const current = this.typography(layer);
    if (key === "fontStyle") this.editor.updateTypography({ fontStyle: current.fontStyle === "italic" ? "normal" : "italic" });
    else this.editor.updateTypography({ decoration: current.decoration === value ? "none" : value as "underline" | "line-through" });
  }
  inlineLayer() {
    const layer = this.editor.document().layers.find(layer => layer.id === this.textEditing());
    return layer ? this.editor.previewText(layer, this.textDraft()) : null;
  }
  inlineMetrics(layer: Layer) { return this.editor.textMetrics(layer); }
  usesStyleDefaults() { return ["eyedropper", "paintBucket"].includes(this.editor.tool()); }
  proceduralTool(): ProceduralKind | null { const tool = this.editor.tool(); return ["wall", "door", "window", "pillar", "stair"].includes(tool) ? tool as ProceduralKind : null; }
  proceduralProperties(): Procedural | undefined { const tool = this.proceduralTool(); return tool ? this.editor.proceduralDefaults()[tool] : this.editor.selected()?.procedural; }
  patchProcedural(patch: Record<string, unknown>) {
    const tool = this.proceduralTool();
    const applied = tool ? this.editor.updateProceduralDefaults(tool, patch) : this.editor.updateProcedural(patch);
    if (applied === false) this.notify(new Error("The floor plan parameters cannot be applied."));
  }
  setProceduralNumber(key: "width" | "depth" | "thickness" | "length" | "openingAngle", event: Event) {
    const p = this.proceduralProperties(); if (!p) return;
    const value = key === "openingAngle" ? this.number(event) : this.distanceInput(event);
    if (!Number.isFinite(value) || value < (key === "openingAngle" ? 0 : 1) || value > (key === "openingAngle" ? 180 : 16384)) return;
    const patch: Record<string, unknown> = { [key]: value };
    if (key === "width" && (p.type === "door" || p.type === "window")) patch['leafWidths'] = p.leafWidths.map(width => width * value / p.width);
    if (p.type === "pillar" && p.shape === "circle" && (key === "width" || key === "depth")) { patch['width'] = value; patch['depth'] = value; }
    this.patchProcedural(patch);
  }
  get leafTypeLabels() { return LEAF_TYPE_LABELS; }
  doorOperations = ["swing", "sliding", "folding", "pocket", "opening"];
  windowOperations = ["fixed", "swing", "sliding", "opening"];
  leafTypeChoices(type: "door" | "window") {
    return (type === "door" ? this.doorOperations : this.windowOperations).filter((operation) => operation !== "opening");
  }
  /** Per-leaf mechanism; an unset leaf follows the opening mechanism. */
  leafType(index: number) {
    const p = this.proceduralProperties();
    return p?.type === "door" || p?.type === "window" ? (p.leafTypes?.[index] ?? p.operation) : "";
  }
  setLeafType(index: number, event: Event) {
    const p = this.proceduralProperties();
    if (p?.type !== "door" && p?.type !== "window") return;
    const value = this.text(event);
    if (!(LEAF_TYPES as string[]).includes(value)) return;
    const leafTypes = p.leafWidths.map((_, position) => (position === index ? value : (p.leafTypes?.[position] ?? (p.operation === "opening" ? "fixed" : p.operation)))) as LeafType[];
    this.patchProcedural({ leafTypes: leafTypes.every((leaf) => leaf === leafTypes[0]) && leafTypes[0] === p.operation ? undefined : leafTypes });
  }
  setProceduralSteps(event: Event) {
    const steps = Math.round(this.number(event));
    if (Number.isFinite(steps) && steps >= 2 && steps <= 100) this.patchProcedural({ steps });
  }
  setProceduralLeafCount(event: Event) {
    const p = this.proceduralProperties(); if (!p || (p.type !== "door" && p.type !== "window")) return;
    const count = this.number(event); if (!Number.isInteger(count) || count < 1 || count > (p.type === "door" ? 4 : 8)) return;
    const previous = p.type === "door" || p.type === "window" ? p.leafTypes : undefined;
    this.patchProcedural({ leafWidths: Array.from({length: count}, () => p.width / count), ...(previous ? { leafTypes: Array.from({length: count}, (_, index) => previous[index] ?? previous[previous.length - 1]) } : {}) });
  }
  setProceduralLeafWidth(index: number, event: Event) {
    const p = this.proceduralProperties(); if (!p || (p.type !== "door" && p.type !== "window")) return;
    const width = this.distanceInput(event); if (!Number.isFinite(width) || width < 1 || width > 16384) return;
    const leafWidths = p.leafWidths.map((value, i) => i === index ? width : value);
    const total = leafWidths.reduce((a, b) => a + b, 0); if (total > 16384) return;
    this.patchProcedural({ leafWidths, width: total });
  }
  setPillarShape(event: Event) { const p = this.proceduralProperties(); if (p?.type !== "pillar") return; const shape = this.text(event); if (shape === "rectangle" || shape === "circle") this.patchProcedural({shape, ...(shape === "circle" ? {depth: p.width} : {})}); }
  proceduralHint() { const tool = this.proceduralTool(); return tool === "wall" ? "Click to continue the wall run; press Escape to end it." : tool === "pillar" ? "Drag to size the pillar footprint." : tool === "stair" ? "Drag to size the flight; the arrow follows the walking direction." : "Click near a wall to attach the opening, or click empty space for free placement."; }
  /** Page setup: format, rulers, margins, background, registration marks, expand and crop. */
  readonly pageDialog = signal<"format" | "expand" | "crop" | null>(null);
  get pageCategories(): { id: PageCategory; label: string }[] { return PAGE_CATEGORIES; }
  get pageResolutions() { return PAGE_RESOLUTIONS; }
  get registrationOptions() { return REGISTRATION_MARKS; }
  readonly pageCategory = signal<PageCategory>("paper");
  readonly pageFormatId = signal("a4");
  readonly pageResolution = signal(96);
  readonly pageOrientation = signal<PageOrientation>("portrait");
  readonly pageMargins = signal<MarginGuides>({ ...defaultMarginGuides });
  readonly pageMarks = signal<RegistrationMarks>("none");
  readonly pageBackground = signal("#ffffff");
  readonly pageEdges = signal({ top: 0, right: 0, bottom: 0, left: 0 });
  pageFormats() { return PAGE_FORMATS.filter((format) => format.category === this.pageCategory()); }
  pageFormat() { return PAGE_FORMATS.find((format) => format.id === this.pageFormatId()) ?? PAGE_FORMATS[0]; }
  pagePixels() { return pageSize(this.pageFormat(), this.pageResolution(), this.pageOrientation()); }
  pageFits() { return pageSizeFits(this.pagePixels()); }
  pageMarksFit() { return this.pageMarks() === "none" || registrationFits(this.pageMarks(), this.pagePixels()); }
  /** Guide distances are shown in the unit the rulers use. */
  marginDistance(value: number) { return this.displayDistance(value); }
  /** Page editing on the canvas: drag the corner handles to resize, or drag an area to crop. */
  startPageEditing(mode: "resize" | "crop") {
    this.dismissMenus();
    this.editor.setPageMode(mode);
  }
  openPageDialog(mode: "format" | "expand" | "crop") {
    this.dismissMenus();
    const document = this.editor.document();
    this.pageBackground.set(document.background);
    this.pageEdges.set({ top: 0, right: 0, bottom: 0, left: 0 });
    const match = PAGE_FORMATS.find((format) => { const size = pageSize(format, this.pageResolution(), this.pageOrientation()); return size.width === document.width && size.height === document.height; });
    if (match) { this.pageCategory.set(match.category); this.pageFormatId.set(match.id); }
    this.pageDialog.set(mode);
  }
  setPageCategory(event: Event) {
    const value = this.text(event) as PageCategory;
    if (!PAGE_CATEGORIES.some((category) => category.id === value)) return;
    this.pageCategory.set(value);
    this.pageFormatId.set(this.pageFormats()[0].id);
  }
  // Document properties, shown in Properties when nothing is selected. Each change is
  // applied at once and keeps the rest of the page setup as it was.
  activeTabName() { return this.editor.tabs().find((tab) => tab.active)?.name ?? ""; }
  edgeLabel(edge: "top" | "right" | "bottom" | "left") { return edge === "top" ? "Top" : edge === "right" ? "Right" : edge === "bottom" ? "Bottom" : "Left"; }
  edgeInitial(edge: "top" | "right" | "bottom" | "left") { return this.t(this.edgeLabel(edge)).slice(0, 1).toUpperCase(); }
  setDocumentSize(key: "width" | "height", event: Event) {
    const value = this.distanceInput(event);
    if (!Number.isFinite(value) || value <= 0) return;
    if (this.editor.updatePageSetup({ [key]: value })) this.fit();
  }
  setDocumentOrientation(orientation: "portrait" | "landscape") {
    const { width, height } = this.editor.document();
    if (width === height || (orientation === "portrait") === height > width) return;
    if (this.editor.updatePageSetup({ width: height, height: width })) this.fit();
  }
  setDocumentMargin(edge: "top" | "right" | "bottom" | "left", event: Event) {
    const value = this.distanceInput(event);
    if (!Number.isFinite(value) || value < 0) return;
    // A margin typed in is a margin wanted, so its guides are shown.
    const margins = { ...this.editor.pageSetup().margins, [edge]: value, edges: true };
    this.editor.updatePageSetup({ margins });
  }
  toggleDocumentMargin(key: "edges" | "centerX" | "centerY", enabled: boolean) {
    this.editor.updatePageSetup({ margins: { ...this.editor.pageSetup().margins, [key]: enabled } });
  }
  setDocumentMarks(event: Event) {
    const marks = this.text(event) as RegistrationMarks;
    if (!REGISTRATION_MARKS.includes(marks)) return;
    this.editor.updatePageSetup({ marks });
  }
  setPageMargin(key: "top" | "right" | "bottom" | "left", event: Event) {
    const value = this.distanceInput(event);
    if (!Number.isFinite(value) || value < 0 || value > 2048) return;
    this.pageMargins.update((margins) => ({ ...margins, [key]: value }));
  }
  togglePageMargin(key: "edges" | "centerX" | "centerY", enabled: boolean) {
    this.pageMargins.update((margins) => ({ ...margins, [key]: enabled }));
  }
  setPageEdge(key: "top" | "right" | "bottom" | "left", event: Event) {
    const value = this.distanceInput(event);
    if (!Number.isFinite(value) || value < 0 || value > 8192) return;
    this.pageEdges.update((edges) => ({ ...edges, [key]: value }));
  }
  applyPageDialog() {
    const mode = this.pageDialog();
    const applied = mode === "format"
      ? this.editor.applyPageSetup({ size: this.pagePixels(), background: this.pageBackground(), margins: this.pageMargins(), marks: this.pageMarks() })
      : mode === "expand" ? this.editor.expandPage(this.pageEdges()) : this.editor.cropPage(this.pageEdges());
    if (applied) { this.pageDialog.set(null); this.fit(); }
  }
  readonly transformDialog = signal<"displacement" | "rotation" | null>(null);
  /** The Scale, Shear and Transform Each dialogs of Object > Transform, and their values. */
  readonly affineDialog = signal<"scale" | "shear" | "each" | null>(null);
  readonly referencePoints = ["top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right"] as const;
  affineDraft = { uniform: true, scale: 100, horizontal: 100, vertical: 100, scaleStrokes: false, angle: 0, axis: "horizontal" as "horizontal" | "vertical" | "angle", axisAngle: 0,
    moveX: 0, moveY: 0, rotation: 0, reflectX: false, reflectY: false, reference: "center" };
  openAffineDialog(kind: "scale" | "shear" | "each") {
    if (!this.editor.selectedLayers().some((layer) => !layer.guide)) { this.editor.status.set("Select the objects to transform."); return; }
    this.flyout.set(null);
    this.affineDraft = { ...this.affineDraft, scaleStrokes: this.editor.scaleStrokes(), moveX: 0, moveY: 0 };
    this.affineDialog.set(kind);
    setTimeout(() => window.document.querySelector<HTMLInputElement>(".affine-dialog input[type=number]")?.focus());
  }
  /** OK or Copy in the Scale, Shear or Transform Each dialog. */
  applyAffineDialog(copy: boolean) {
    const d = this.affineDraft, kind = this.affineDialog();
    this.editor.setScaleStrokes(d.scaleStrokes);
    const unit = this.preferences.distanceUnit();
    const applied = kind === "scale"
      ? this.editor.scaleSelection(d.uniform ? d.scale : d.horizontal, d.uniform ? d.scale : d.vertical, { copy, scaleStrokes: d.scaleStrokes })
      : kind === "shear"
        ? this.editor.shearSelection(d.angle, d.axis === "horizontal" ? 0 : d.axis === "vertical" ? 90 : d.axisAngle, { copy })
        : this.editor.transformEach({ scaleX: d.horizontal, scaleY: d.vertical, moveX: toPixels(d.moveX, unit), moveY: toPixels(d.moveY, unit), rotation: d.rotation,
            reflectX: d.reflectX, reflectY: d.reflectY, reference: d.reference, copy, scaleStrokes: d.scaleStrokes });
    if (applied) this.affineDialog.set(null);
    else this.notify(new Error("The transformation cannot be applied to this selection."));
  }
  readonly freeTransformModes = [
    { id: "transform", label: "Free transform", icon: "free-transform", hint: "A corner scales; hold Ctrl to distort, Shift+Alt+Ctrl for perspective." },
    { id: "distort", label: "Free distort", icon: "free-distort", hint: "A corner moves alone." },
    { id: "perspective", label: "Perspective distort", icon: "perspective-distort", hint: "A corner moves with its neighbour, the other way." },
  ] as const;
  /** Save As: the browser's own dialog where it has one, otherwise a name asked for here. */
  readonly saveAsDialog = signal(false);
  saveAsName = "";
  saveAs() {
    this.dismissMenus();
    if (this.editor.canPickSaveFile()) { void this.editor.saveAs(); return; }
    this.saveAsName = this.editor.document().name;
    this.saveAsDialog.set(true);
    setTimeout(() => window.document.querySelector<HTMLInputElement>(".save-as-dialog input")?.select());
  }
  async confirmSaveAs() {
    if (await this.editor.saveAs(this.saveAsName)) this.saveAsDialog.set(false);
  }
  /** Object > Envelope Distort, in the order Illustrator gives it. */
  readonly meshMenuCommands = ["createGradientMesh"] as const;
  readonly envelopeMenuCommands = ["envelopeWarp", "envelopeMesh", "envelopeTop", "envelopeRelease", "envelopeOptions", "envelopeExpand", "envelopeEdit", "envelopeResetWarp", "envelopeResetMesh"] as const;
  readonly warpStyles = WARP_STYLES.map((id) => ({ id, label: WARP_LABELS[id] }));
  /** The envelope dialogs: Warp Options to make or reset, the mesh size to make or reset, and Envelope Options. */
  readonly envelopeDialog = signal<"warp" | "resetWarp" | "mesh" | "resetMesh" | "options" | null>(null);
  /** Object > Create Gradient Mesh and its values. */
  readonly gradientMeshDialog = signal(false);
  gradientMeshDraft: { rows: number; columns: number; appearance: "flat" | "toCenter" | "toEdge"; highlight: number } = { rows: 4, columns: 4, appearance: "flat", highlight: 100 };
  readonly meshAppearances = [{ id: "flat", label: "Flat" }, { id: "toCenter", label: "To center" }, { id: "toEdge", label: "To edge" }] as const;
  applyGradientMeshDialog() {
    const layer = this.editor.selectedLayers()[0], d = this.gradientMeshDraft;
    if (layer && this.editor.makeGradientMesh(layer.id, { rows: Math.round(d.rows), columns: Math.round(d.columns), appearance: d.appearance, highlight: Number(d.highlight) })) this.gradientMeshDialog.set(false);
    else this.notify(new Error(this.editor.status() || "The gradient mesh cannot be made from this selection."));
  }
  /** The advanced tools block of the tool rail; each entry is the root of its feature's tools. */
  readonly advancedTools: { id: string; label: string; icon: string; permission: Permission }[] = [
    { id: "ai-tools", label: "AI Tools", icon: "ai-tools", permission: "ai-tools" },
    { id: "change-control", label: "Change control", icon: "change-control", permission: "change-control" },
  ];
  advancedTitle(tool: { label: string; permission: Permission }) {
    const capability = this.session.capability(tool.permission);
    return this.t(tool.label) + " · " + this.t(capability.allowed ? "Its panel is under development." : capability.reason);
  }
  /** Until FEAT-0029 and FEAT-0031 deliver their panels, an entry says so rather than opening an empty one. */
  openAdvancedTool(tool: { label: string; permission: Permission }) {
    const capability = this.session.capability(tool.permission);
    this.showInspectorTab(tool.permission === "ai-tools" ? "ai" : "history");
    this.editor.status.set(this.t(tool.label) + ": " + this.t(capability.allowed ? "Its panel is under development." : capability.reason));
  }
  /**
   * The administration workspace (FEAT-0032, SC-0141 to SC-0146): categories on the left as in
   * Settings, one smart table per category and an auxiliary form beside it. Only the super
   * administrator sees it, and the API decides every call.
   */
  readonly adminOpen = signal(false);
  readonly adminCategories = [
    { id: "users", label: "Users", icon: "user" },
    { id: "roles", label: "Roles and permissions", icon: "lock" },
    { id: "licences", label: "Licences", icon: "document" },
    { id: "documents", label: "Documents", icon: "image" },
  ] as const;
  readonly adminCategory = signal<"users" | "roles" | "licences" | "documents">("users");
  readonly adminUserList = signal<AdminUser[]>([]);
  readonly adminRoleList = signal<AdminRole[]>([]);
  readonly adminLicenceList = signal<AdminLicence[]>([]);
  readonly adminDocumentList = signal<AdminDocument[]>([]);
  readonly adminSelectedId = signal<string | null>(null);
  readonly adminCreating = signal(false);
  readonly adminBusy = signal(false);
  readonly adminError = signal("");
  readonly adminNotice = signal("");
  readonly licencePermissions: { id: Permission; label: string }[] = [{ id: "ai-tools", label: "AI Tools" }, { id: "change-control", label: "Change control" }];
  readonly tiers = TIERS;
  newUserDraft = { username: "", email: "", firstName: "", lastName: "", password: "", temporary: true, admin: false };
  userDraft = { email: "", firstName: "", lastName: "" };
  passwordDraft = { password: "", temporary: true };
  banDraft = { mode: "temporary" as "temporary" | "permanent", until: "", reason: "" };
  licenceDraft = { userId: "", tier: "pro" as Tier, permissions: { "ai-tools": true, "change-control": false } as Record<Permission, boolean>, period: "days" as "days" | "until", days: 30, until: "" };
  extendDays = 30;
  roleMemberToAdd = "";

  readonly adminUsersById = computed(() => new Map(this.adminUserList().map((user) => [user.id, user])));
  readonly adminSelectedUser = computed(() => this.adminUsersById().get(this.adminSelectedId() ?? "") ?? null);
  readonly adminSelectedRole = computed(() => this.adminRoleList().find((role) => role.name === this.adminSelectedId()) ?? null);
  readonly adminSelectedLicence = computed(() => this.adminLicenceList().find((licence) => licence.userId === this.adminSelectedId()) ?? null);
  readonly adminSelectedDocument = computed(() => this.adminDocumentList().find((item) => item.id === this.adminSelectedId()) ?? null);
  readonly adminUserColumns = computed(() => [
    { key: "name", label: this.t("Name"), noteKey: "username", ellipsis: true, iconKey: "statusIcon", iconTitleKey: "state" },
    { key: "email", label: this.t("Email"), ellipsis: true },
    { key: "role", label: this.t("Role"), filter: "choice" as const }, { key: "state", label: this.t("State"), filter: "choice" as const, ellipsis: true },
    { key: "tier", label: this.t("Tier"), filter: "choice" as const, toneKey: "tierTone" },
    { key: "licence", label: this.t("Licence"), filter: "choice" as const, ellipsis: true },
    { key: "created", label: this.t("Registered"), sortKey: "createdAt", titleKey: "createdFull", filter: "period" as const },
    { key: "lastLogin", label: this.t("Last sign-in"), sortKey: "lastLoginAt", titleKey: "lastLoginFull", filter: "period" as const },
    { key: "documents", label: this.t("Documents"), align: "end" as const, filter: "minimum" as const },
  ]);
  readonly adminUserRows = computed(() => this.adminUserList().map((user) => ({
    id: user.id, name: user.name, username: user.username, email: user.email, role: this.t(user.admin ? "Administrator" : "User"),
    state: this.accountState(user), statusIcon: user.ban ? "status-banned" : user.enabled ? "status-active" : "status-disabled",
    tier: user.admin && user.licence.state === "none" ? this.t("Administrator") : user.licence.tier ? this.tierLabel(user.licence.tier) : this.t("Demo"),
    tierTone: user.admin && user.licence.state === "none" ? "admin" : user.licence.tier ?? "demo",
    licence: this.t(this.licenceStateLabel(user.licence.state)),
    created: this.shortDate(user.created), createdFull: this.fullDate(user.created), createdAt: user.created ?? "",
    lastLogin: this.shortDate(user.lastLogin, "Never"), lastLoginFull: this.fullDate(user.lastLogin), lastLoginAt: user.lastLogin ?? "", documents: user.documents,
  })));
  readonly adminRoleColumns = computed(() => [
    { key: "label", label: this.t("Role") }, { key: "kind", label: this.t("Kind"), filter: "choice" as const },
    { key: "description", label: this.t("Description"), ellipsis: true }, { key: "count", label: this.t("Members"), align: "end" as const, filter: "minimum" as const },
  ]);
  readonly adminRoleRows = computed(() => this.adminRoleList().map((role) => ({
    id: role.name, label: this.roleLabel(role.name), kind: this.t(role.kind === "role" ? "Role" : "Permission"),
    description: this.t(role.description), count: role.members.length,
  })));
  readonly adminLicenceColumns = computed(() => [
    { key: "holder", label: this.t("Holder"), noteKey: "email", ellipsis: true }, { key: "tier", label: this.t("Tier"), filter: "choice" as const, toneKey: "tierTone" },
    { key: "permissions", label: this.t("Permissions"), filter: "choice" as const, ellipsis: true }, { key: "state", label: this.t("State"), filter: "choice" as const },
    { key: "issued", label: this.t("Issued"), sortKey: "issuedAt", titleKey: "issuedFull", filter: "period" as const },
    { key: "expires", label: this.t("Expires"), sortKey: "expiresAt", titleKey: "expiresFull" },
  ]);
  readonly adminLicenceRows = computed(() => this.adminLicenceList().map((licence) => ({
    id: licence.userId, holder: licence.name, email: licence.email, tier: this.tierLabel(licence.tier), tierTone: licence.tier ?? "pro",
    permissions: this.permissionList(licence.permissions), state: this.t(this.licenceStateLabel(licence.state)),
    issued: this.shortDate(licence.issued), issuedFull: this.fullDate(licence.issued), issuedAt: licence.issued ?? "",
    expires: this.shortDate(licence.expires), expiresFull: this.fullDate(licence.expires), expiresAt: licence.expires ?? "",
  })));
  readonly adminDocumentColumns = computed(() => [
    { key: "name", label: this.t("Name"), ellipsis: true }, { key: "owner", label: this.t("Owner"), filter: "choice" as const, ellipsis: true },
    { key: "size", label: this.t("Size"), sortKey: "bytes", align: "end" as const },
    { key: "updated", label: this.t("Last change"), sortKey: "updatedAt", titleKey: "updatedFull", filter: "period" as const },
  ]);
  readonly adminDocumentRows = computed(() => this.adminDocumentList().map((item) => ({
    id: item.id, name: item.name, owner: item.owner ? (this.adminUsersById().get(item.owner)?.name ?? this.t("Deleted user")) : this.t("No owner"),
    size: this.formatSize(item.size), bytes: item.size, updated: this.shortDate(item.updatedAt), updatedFull: this.fullDate(item.updatedAt), updatedAt: item.updatedAt,
  })));
  readonly usersWithoutLicence = computed(() => this.adminUserList().filter((user) => user.licence.state === "none"));
  /** The rows ticked in the current table, for bulk actions. */
  readonly adminChecked = signal<string[]>([]);
  /** The side panel slides in from the right while a row is open or a new record is being made. */
  readonly adminDrawerOpen = computed(() => this.adminCreating() || !!this.adminSelectedId());
  readonly bulkActions = computed(() => ({
    users: [
      { id: "enable", label: "Activate" }, { id: "disable", label: "Deactivate" }, { id: "ban", label: "Ban permanently", destructive: true },
      { id: "unban", label: "Lift the ban" }, { id: "grant-admin", label: "Make administrator" }, { id: "revoke-admin", label: "Remove the administrator role" },
      { id: "delete", label: "Delete", destructive: true },
    ],
    roles: [],
    licences: [
      { id: "suspend", label: "Suspend" }, { id: "resume", label: "Resume" }, { id: "extend", label: "Extend by 30 days" },
      { id: "revoke", label: "Revoke", destructive: true },
    ],
    documents: [{ id: "delete-document", label: "Delete", destructive: true }],
  } as Record<string, { id: string; label: string; destructive?: boolean }[]>)[this.adminCategory()]);
  closeAdminDrawer() {
    this.adminSelectedId.set(null);
    this.adminCreating.set(false);
  }
  /** Applies a bulk action to every ticked row; destructive ones ask first. Rows the API refuses are counted. */
  runBulk(event: Event) {
    const select = event.target as HTMLSelectElement, action = this.bulkActions().find((item) => item.id === select.value);
    select.value = "";
    const ids = [...this.adminChecked()];
    if (!action || !ids.length) return;
    const own = this.session.session()?.subject;
    const run = async () => {
      let failed = 0;
      await this.adminTask(async () => {
        for (const id of ids) {
          if (id === own && ["ban", "delete", "disable", "revoke-admin"].includes(action.id)) { failed++; continue; }
          try { await this.bulkStep(action.id, id); } catch { failed++; }
        }
      });
      this.adminChecked.set([]);
      await this.loadAdmin();
      this.adminNotice.set(this.t("Applied to {done} of {total}.").replace("{done}", String(ids.length - failed)).replace("{total}", String(ids.length)));
    };
    if (action.destructive)
      this.askConfirmation(action.label, this.t("{action}: {count} selected. This cannot be undone from here.").replace("{action}", this.t(action.label)).replace("{count}", String(ids.length)), action.label, run);
    else void run();
  }
  private bulkStep(action: string, id: string): Promise<unknown> {
    switch (action) {
      case "enable": return this.session.updateUser(id, { enabled: true });
      case "disable": return this.session.updateUser(id, { enabled: false });
      case "ban": return this.session.banUser(id, null, "");
      case "unban": return this.session.liftBan(id);
      case "grant-admin": return this.session.setRole("xds-admin", id, true);
      case "revoke-admin": return this.session.setRole("xds-admin", id, false);
      case "delete": return this.session.deleteUser(id);
      case "suspend": return this.session.changeLicence(id, { status: "suspended" });
      case "resume": return this.session.changeLicence(id, { status: "active" });
      case "extend": return this.session.extendLicence(id, 30);
      case "revoke": return this.session.revokeLicence(id);
      case "delete-document": return this.session.deleteDocument(id);
      default: return Promise.reject(new Error("Unknown action"));
    }
  }

  /** Admin menu entries open the workspace directly on their category. */
  openAdmin(category: "users" | "roles" | "licences" | "documents" = this.adminCategory()) {
    this.dismissMenus();
    this.adminOpen.set(true);
    this.selectAdminCategory(category);
  }
  selectAdminCategory(id: "users" | "roles" | "licences" | "documents") {
    this.adminCategory.set(id);
    this.adminChecked.set([]);
    this.adminSelectedId.set(null);
    this.adminCreating.set(false);
    this.adminError.set("");
    this.adminNotice.set("");
    void this.loadAdmin();
  }
  adminNavKey(event: KeyboardEvent, index: number) {
    const count = this.adminCategories.length;
    const next = event.key === "ArrowDown" ? (index + 1) % count : event.key === "ArrowUp" ? (index + count - 1) % count
      : event.key === "Home" ? 0 : event.key === "End" ? count - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    this.selectAdminCategory(this.adminCategories[next].id);
    document.getElementById("admin-tab-" + this.adminCategories[next].id)?.focus();
  }
  /** Loads what the category shows; users are always loaded, since the others name them. */
  async loadAdmin() {
    await this.adminTask(async () => {
      this.adminUserList.set(await this.session.adminUsers());
      const category = this.adminCategory();
      if (category === "roles") this.adminRoleList.set(await this.session.adminRoles());
      if (category === "licences") this.adminLicenceList.set(await this.session.adminLicences());
      if (category === "documents") this.adminDocumentList.set(await this.session.adminDocuments());
    });
  }
  private async adminTask(work: () => Promise<unknown>, notice = "") {
    this.adminBusy.set(true);
    this.adminError.set("");
    try {
      await work();
      this.adminNotice.set(notice);
      return true;
    } catch (error) {
      this.adminError.set(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      this.adminBusy.set(false);
    }
  }
  /** Runs a change, then reloads the category so every table shows the new state. */
  private async adminChange(work: () => Promise<unknown>, notice: string) {
    if (await this.adminTask(work, notice)) {
      const kept = this.adminNotice();
      await this.loadAdmin();
      this.adminNotice.set(kept);
    }
  }
  /** Every destructive action asks through the in-app confirmation of the shell; never a browser dialog. */
  askConfirmation(title: string, message: string, confirm: string, run: () => Promise<unknown>) {
    this.confirmation.set({ title: this.t(title), message, action: this.t(confirm), run: () => { void run(); }, deletes: ["Delete", "Remove"].includes(confirm) });
  }
  selectAdminRow(id: string) {
    this.adminSelectedId.set(id);
    this.adminCreating.set(false);
    this.adminError.set("");
    this.adminNotice.set("");
    const user = this.adminUsersById().get(id);
    if (this.adminCategory() === "users" && user) {
      this.userDraft = { email: user.email, firstName: user.firstName, lastName: user.lastName };
      this.passwordDraft = { password: "", temporary: true };
      this.banDraft = { mode: "temporary", until: "", reason: "" };
    }
    const licence = this.adminLicenceList().find((item) => item.userId === id);
    if (this.adminCategory() === "licences" && licence) {
      this.licenceDraft = { userId: id, tier: licence.tier ?? "pro", permissions: { "ai-tools": licence.permissions.includes("ai-tools"), "change-control": licence.permissions.includes("change-control") },
        period: "until", days: 30, until: (licence.expires ?? "").slice(0, 10) };
    }
    this.roleMemberToAdd = "";
  }
  startCreating() {
    this.adminSelectedId.set(null);
    this.adminCreating.set(true);
    this.newUserDraft = { username: "", email: "", firstName: "", lastName: "", password: "", temporary: true, admin: false };
    if (this.adminCategory() === "licences")
      this.licenceDraft = { userId: "", tier: "pro", permissions: { "ai-tools": true, "change-control": false }, period: "days", days: 30, until: "" };
  }
  createUser() {
    const draft = { ...this.newUserDraft };
    void this.adminChange(async () => {
      const user = await this.session.createUser(draft);
      this.adminCreating.set(false);
      this.adminSelectedId.set(user.id);
    }, "The user was created.");
  }
  saveUser() {
    const user = this.adminSelectedUser();
    if (user) void this.adminChange(() => this.session.updateUser(user.id, { ...this.userDraft }), "The user was saved.");
  }
  toggleAdministrator(user: AdminUser) {
    void this.adminChange(() => this.session.setRole("xds-admin", user.id, !user.admin), user.admin ? "The administrator role was removed." : "The user is now an administrator.");
  }
  overwritePassword() {
    const user = this.adminSelectedUser(), draft = { ...this.passwordDraft };
    if (!user) return;
    this.askConfirmation("Overwrite the password", this.t("The password of {name} is replaced and their sessions end.").replace("{name}", user.name), "Overwrite",
      () => this.adminChange(() => this.session.setPassword(user.id, draft.password, draft.temporary), "The password was overwritten."));
  }
  banUser() {
    const user = this.adminSelectedUser(), draft = { ...this.banDraft };
    if (!user) return;
    if (draft.mode === "temporary" && !draft.until) { this.adminError.set("Choose when the ban ends."); return; }
    const until = draft.mode === "temporary" ? new Date(draft.until).toISOString() : null;
    this.askConfirmation("Ban the user", (draft.mode === "temporary" ? this.t("{name} cannot sign in until the chosen date; their sessions end.") : this.t("{name} cannot sign in until the ban is lifted; their sessions end.")).replace("{name}", user.name), "Ban",
      () => this.adminChange(() => this.session.banUser(user.id, until, draft.reason), "The user was banned."));
  }
  liftBan(user: AdminUser) {
    void this.adminChange(() => this.session.liftBan(user.id), "The ban was lifted.");
  }
  deleteUser() {
    const user = this.adminSelectedUser();
    if (!user) return;
    this.askConfirmation("Delete the user", this.t("{name} and their licence are deleted from Keycloak. Their documents stay on the server without an owner.").replace("{name}", user.name), "Delete",
      () => this.adminChange(async () => { await this.session.deleteUser(user.id); this.adminSelectedId.set(null); }, "The user was deleted."));
  }
  manageLicence(user: AdminUser) {
    this.selectAdminCategory("licences");
    if (user.licence.state === "none") {
      this.startCreating();
      this.licenceDraft.userId = user.id;
    } else this.adminSelectedId.set(user.id);
  }
  addRoleMember() {
    const role = this.adminSelectedRole(), id = this.roleMemberToAdd;
    if (role && id) void this.adminChange(() => this.session.setRole(role.name, id, true), "The member was added.");
  }
  removeRoleMember(user: AdminUser) {
    const role = this.adminSelectedRole();
    if (!role) return;
    this.askConfirmation("Remove from the role", this.t("{name} leaves {role}.").replace("{name}", user.name).replace("{role}", this.roleLabel(role.name)), "Remove",
      () => this.adminChange(() => this.session.setRole(role.name, user.id, false), "The member was removed."));
  }
  private draftPermissions(): Permission[] {
    return this.licencePermissions.map((item) => item.id).filter((id) => this.licenceDraft.permissions[id]);
  }
  private draftPeriod() {
    return this.licenceDraft.period === "days" ? { days: Math.round(Number(this.licenceDraft.days)) } : { until: this.licenceDraft.until };
  }
  issueLicence() {
    const draft = this.licenceDraft, permissions = this.draftPermissions();
    if (!draft.userId) { this.adminError.set("Choose the holder of the licence."); return; }
    if (!permissions.length) { this.adminError.set("Choose at least one permission."); return; }
    void this.adminChange(async () => {
      await this.session.issueLicence(draft.userId, draft.tier, permissions, this.draftPeriod());
      this.adminCreating.set(false);
      this.adminSelectedId.set(draft.userId);
    }, "The licence was issued.");
  }
  saveLicence() {
    const licence = this.adminSelectedLicence(), permissions = this.draftPermissions();
    if (!licence) return;
    if (!permissions.length) { this.adminError.set("Choose at least one permission."); return; }
    void this.adminChange(() => this.session.changeLicence(licence.userId, { tier: this.licenceDraft.tier, permissions, ...this.draftPeriod() }), "The licence was saved.");
  }
  setLicenceStatus(status: "active" | "suspended") {
    const licence = this.adminSelectedLicence();
    if (licence) void this.adminChange(() => this.session.changeLicence(licence.userId, { status }), status === "suspended" ? "The licence was suspended." : "The licence was resumed.");
  }
  extendLicence() {
    const licence = this.adminSelectedLicence();
    if (licence) void this.adminChange(() => this.session.extendLicence(licence.userId, Math.round(Number(this.extendDays))), "The licence was extended.");
  }
  revokeLicence() {
    const licence = this.adminSelectedLicence();
    if (!licence) return;
    this.askConfirmation("Revoke the licence", this.t("{name} loses the licence and its permissions.").replace("{name}", licence.name), "Revoke",
      () => this.adminChange(async () => { await this.session.revokeLicence(licence.userId); this.adminSelectedId.set(null); }, "The licence was revoked."));
  }
  deleteDocument() {
    const item = this.adminSelectedDocument();
    if (!item) return;
    this.askConfirmation("Delete the document", this.t("{name} is deleted from the server.").replace("{name}", item.name), "Delete",
      () => this.adminChange(async () => { await this.session.deleteDocument(item.id); this.adminSelectedId.set(null); }, "The document was deleted."));
  }
  accountState(user: AdminUser) {
    if (user.ban?.permanent) return this.t("Banned permanently");
    if (user.ban) return this.t("Banned until") + " " + this.formatDate(user.ban.until);
    return this.t(user.enabled ? "Active" : "Disabled");
  }
  roleLabel(role: string) {
    return role === "xds-admin" ? this.t("Administrator") : this.permissionLabel(role);
  }
  tierLabel(tier: string | null | undefined) {
    return this.t(TIERS.find((item) => item.id === tier)?.label ?? "Pro");
  }
  licenceStateLabel(state: string) {
    return ({ valid: "Valid", expired: "Expired", suspended: "Suspended", none: "No licence", unrestricted: "Unrestricted" } as Record<string, string>)[state] ?? state;
  }
  formatDate(value: string | null | undefined, empty = "—") {
    if (!value) return this.t(empty);
    return new Date(value).toLocaleString(this.locale() === "es" ? "es-ES" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
  }
  /** Dates in tables: short, with the full date, time and zone on hover. */
  shortDate(value: string | null | undefined, empty = "—") {
    if (!value) return this.t(empty);
    return new Date(value).toLocaleDateString(this.locale() === "es" ? "es-ES" : "en-GB", { day: "2-digit", month: "2-digit", year: "2-digit" });
  }
  fullDate(value: string | null | undefined) {
    if (!value) return "";
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return new Date(value).toLocaleString(this.locale() === "es" ? "es-ES" : "en-GB", { dateStyle: "full", timeStyle: "long" }) + " · " + zone;
  }
  translateText = (text: string) => this.t(text);
  formatSize(bytes: number) {
    return bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
  }
  licenceSummary(licence: Licence) {
    if (licence.state === "unrestricted") return this.t("Unrestricted as administrator");
    if (licence.state === "none" || !licence.expires) return this.t("No licence");
    return this.tierLabel(licence.tier) + " · " + this.licencePeriod(licence);
  }
  licencePeriod(licence: Licence) {
    return this.t(licence.state === "valid" ? "Valid until" : licence.state === "suspended" ? "Suspended, expires" : "Expired on") + " " + this.formatDate(licence.expires);
  }
  permissionList(permissions: string[]) {
    return permissions.length ? permissions.map((permission) => this.permissionLabel(permission)).join(", ") : "—";
  }
  permissionLabel(permission: string) {
    return this.t(this.licencePermissions.find((item) => item.id === permission)?.label ?? permission);
  }
  /** The colour of the badge after the logo, the same as the tier badges of administration. */
  modeTone() {
    if (!this.session.licensed()) return "demo";
    return this.session.session()?.licence.tier ?? "admin";
  }
  /** The badge after the logo: the tier of a valid licence, Admin for an administrator without one, or Demo. */
  modeBadge() {
    if (!this.session.licensed()) return this.t("Demo");
    const tier = this.session.session()?.licence.tier;
    return tier ? this.tierLabel(tier) : this.t("Admin");
  }
  readonly licenceMenuOpen = signal(false);
  licenceMenuToggled(open: boolean, popover: HTMLElement) {
    this.licenceMenuOpen.set(open);
    if (open) popover.focus();
  }
  /** What the badge opens (SC-0170): read from the session, since the types grant the same today. */
  licenceView() {
    const session = this.session.state(), licence = session === "signed-in" ? this.session.session()?.licence : undefined;
    const state = licence?.state ?? "demo", held = state === "valid" || state === "expired" || state === "suspended";
    // The API does not say what an expired or suspended licence included, only that nothing is active.
    const missing = state === "expired" || state === "suspended" ? "Inactive" : "Not included";
    const notes: Partial<Record<typeof state, string>> = {
      demo: session === "not-configured" ? "Advanced mode is not configured on this server."
        : session === "unavailable" ? "The sign-in service is unreachable; the editor keeps working as a demo."
        : session === "loading" ? "Loading…" : "Sign in to save online and to use the features of your licence.",
      none: "The licence types page explains how to get a licence.",
      expired: "You keep your account, your saved drawings and every drawing tool. To renew it, write to info@ximplicity.es.",
      suspended: "You keep your account, your saved drawings and every drawing tool. To resume it, write to info@ximplicity.es.",
      unrestricted: "Your administrator role enables every advanced feature without a licence.",
    };
    const feature = (label: string, included: boolean, otherwise: string) => ({ label: this.t(label), included, mark: this.t(included ? "Included" : otherwise) });
    return {
      type: held ? this.tierLabel(licence!.tier) : this.t(state === "unrestricted" ? "Administrator" : "Demo"),
      state: held ? this.licencePeriod(licence!) : this.t(state === "unrestricted" ? "Unrestricted" : state === "none" ? "Account without a licence" : "Without signing in"),
      groups: [
        { title: this.t("For everyone, without a licence"), features: [feature("Full drawing studio", true, ""),
          // A server without sign-in has no accounts to save to.
          ...(session === "not-configured" ? [] : [feature("Save online", !!licence, "Needs an account")])] },
        { title: this.t("Advanced features"), features: this.licencePermissions.map(({ id, label }) => feature(label, this.session.capability(id).allowed, missing)) },
      ],
      note: this.t(notes[state] ?? ""),
    };
  }

  /** The right column: Properties, AI Tools and History, each a set of panels (FEAT-0029, FEAT-0031). */
  readonly inspectorTab = signal<"properties" | "ai" | "history">("properties");
  readonly inspectorTabs = [
    { id: "properties", label: "Properties", permission: null },
    { id: "ai", label: "AI Tools", permission: "ai-tools" },
    { id: "history", label: "History", permission: "change-control" },
  ] as const;
  selectInspectorTab(id: "properties" | "ai" | "history") {
    this.inspectorTab.set(id);
  }
  inspectorTabKey(event: KeyboardEvent, index: number) {
    const count = this.inspectorTabs.length;
    const next = event.key === "ArrowRight" ? (index + 1) % count : event.key === "ArrowLeft" ? (index + count - 1) % count : -1;
    if (next < 0) return;
    event.preventDefault();
    this.selectInspectorTab(this.inspectorTabs[next].id);
    document.getElementById("inspector-tab-" + this.inspectorTabs[next].id)?.focus();
  }
  /** Shows the right column on a tab, or hides it when it already shows that tab. */
  showInspectorTab(id: "properties" | "ai" | "history") {
    const visible = this.mobile() ? this.panelsOpen() : this.panels();
    if (visible && this.inspectorTab() === id) {
      if (this.mobile()) this.panelsOpen.set(false);
      else this.panels.set(false);
      return;
    }
    this.inspectorTab.set(id);
    if (this.mobile()) this.openDrawer("panels");
    else this.panels.set(true);
  }

  /** History tab (FEAT-0031): the graph, its node menu, the inline forms and the thumbnails. */
  private vcsListed = false;
  readonly projectName = signal("");
  readonly commitMessage = signal("");
  readonly commentText = signal("");
  readonly vcsForm = signal<{ kind: "branch" | "rename" | "merge" | "checkout"; value: string; from?: string; at?: string } | null>(null);
  readonly vcsHover = signal<{ sha: string; x: number; y: number } | null>(null);
  readonly vcsMenu = signal<{ sha: string; x: number; y: number } | null>(null);
  private readonly laneColors = ["#3979ff", "#14a38b", "#8b5cf6", "#d9962b", "#e0569b", "#0ea5e9", "#84cc16", "#f97316"];
  laneColor(lane: number) { return this.laneColors[lane % this.laneColors.length]; }
  laneX(lane: number) { return 9 + lane * 14; }
  graphWidth() { return this.laneX(this.vcs.lanes() - 1) + 9; }
  /** The lines of one row of the graph: lanes passing, coming into the node and leaving it. */
  rowLines(row: HistoryRow): { d: string; color: string }[] {
    const x = (lane: number) => this.laneX(lane), node = x(row.lane);
    return [
      ...row.passes.map((lane) => ({ d: `M${x(lane)} 0V32`, color: this.laneColor(lane) })),
      ...row.incoming.map((lane) => ({ d: lane === row.lane ? `M${node} 0V16` : `M${x(lane)} 0C${x(lane)} 10 ${node} 8 ${node} 16`, color: this.laneColor(lane) })),
      ...row.outgoing.map((lane) => ({ d: lane === row.lane ? `M${node} 16V32` : `M${node} 16C${node} 24 ${x(lane)} 22 ${x(lane)} 32`, color: this.laneColor(lane) })),
    ];
  }
  hoverCommit(event: MouseEvent, sha: string) {
    // The column is at the right edge, so the picture opens to the left of the pointer.
    this.vcsHover.set({ sha, x: Math.max(8, event.clientX - 228), y: Math.max(8, event.clientY - 40) });
    void this.vcs.thumbnail(sha);
  }
  openVcsMenu(event: MouseEvent | KeyboardEvent, sha: string) {
    event.preventDefault();
    void this.vcs.select(sha);
    const box = (event.target as HTMLElement).getBoundingClientRect();
    const point = event instanceof MouseEvent && event.clientX ? { x: event.clientX, y: event.clientY } : { x: box.left + 24, y: box.bottom };
    this.vcsHover.set(null);
    this.vcsMenu.set({ sha, ...point });
  }
  vcsRowKey(event: KeyboardEvent, sha: string) {
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) this.openVcsMenu(event, sha);
    else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void this.vcs.select(sha); }
  }
  readonly vcsMenuEntries = computed<ContextMenuEntry[]>(() => {
    const menu = this.vcsMenu();
    const row = menu && this.vcs.rows().find((item) => item.commit.sha === menu.sha);
    if (!row) return [];
    const current = this.vcs.status()?.branch;
    const entries: ContextMenuEntry[] = [];
    for (const ref of row.refs) {
      if (ref.name !== current && ref.name !== `origin/${current}`) entries.push({ id: `checkout:${ref.name}`, label: this.t("Check out {name}").replace("{name}", ref.name), section: "move" });
    }
    entries.push({ id: `checkout:${row.commit.sha}`, label: this.t("Check out this commit"), section: "move", disabled: row.head });
    entries.push({ id: `branch-here:${row.commit.sha}`, label: this.t("Create a branch here"), section: "branch" });
    for (const ref of row.refs) {
      if (ref.name !== current && ref.name !== `origin/${current}`) entries.push({ id: `merge:${ref.name}`, label: this.t("Merge {name} into the current branch").replace("{name}", ref.name), section: "branch" });
    }
    for (const ref of row.refs.filter((item) => item.kind === "local")) {
      entries.push({ id: `rename:${ref.name}`, label: this.t("Rename {name}").replace("{name}", ref.name), section: "branch" });
      entries.push({ id: `delete:${ref.name}`, label: this.t("Delete {name}").replace("{name}", ref.name), section: "delete", destructive: true, disabled: ref.name === current });
    }
    entries.push({ id: `revert:${row.commit.sha}`, label: this.t("Revert this commit"), section: "commit", disabled: !row.commit.parents.length });
    entries.push({ id: `copy:${row.commit.sha}`, label: this.t("Copy the commit identifier"), section: "commit" });
    entries.push({ id: `details:${row.commit.sha}`, label: this.t("Show details"), section: "commit" });
    return entries;
  });
  runVcsMenu(id: string) {
    this.vcsMenu.set(null);
    const [action, ...rest] = id.split(":"), value = rest.join(":");
    switch (action) {
      case "checkout": return this.vcsReplacing("checkout", () => this.vcs.checkout(value));
      case "merge": return this.vcsReplacing("merge", () => this.vcs.merge(value));
      case "branch-here": return this.vcsForm.set({ kind: "branch", value: "", at: value });
      case "rename": return this.vcsForm.set({ kind: "rename", value, from: value });
      case "delete": return this.deleteVcsBranch(value);
      case "revert": return this.vcsReplacing("revert", () => this.vcs.revert(value));
      case "copy": return void this.vcs.copySha(value);
      case "details": return void this.vcs.select(value);
    }
  }
  /** Asks before an operation replaces a document with changes that are not committed. */
  vcsReplacing(operation: "checkout" | "merge" | "pull" | "undo" | "redo" | "revert", run: () => Promise<unknown>) {
    if (this.vcs.replacesDocument(operation)) this.askConfirmation("Discard the changes", this.t("The document has changes that are not committed. They are replaced by the result; commit first to keep them."), "Discard", run);
    else void run();
  }
  deleteVcsBranch(name: string) {
    this.askConfirmation("Delete branch", this.t("The branch {name} is deleted. Undo in the History tab recreates it.").replace("{name}", name), "Delete", async () => {
      if (await this.vcs.deleteBranch(name)) return;
      if (this.vcs.outcome()?.text === "The branch has commits that no other branch holds") {
        this.askConfirmation("Delete branch", this.t("The branch {name} has commits that no other branch holds. Delete it anyway?").replace("{name}", name), "Delete", () => this.vcs.deleteBranch(name, true));
      }
    });
  }
  openVcsForm(kind: "branch" | "rename" | "merge" | "checkout") {
    const current = this.vcs.status()?.branch ?? "";
    const others = this.vcs.otherBranches();
    this.vcsForm.set(kind === "rename" ? { kind, value: current, from: current } : kind === "branch" ? { kind, value: "" } : { kind, value: others[0] ?? "" });
  }
  async submitVcsForm() {
    const form = this.vcsForm();
    if (!form || !form.value.trim()) return;
    if (form.kind === "checkout" || form.kind === "merge") {
      this.vcsForm.set(null);
      this.vcsReplacing(form.kind, () => form.kind === "checkout" ? this.vcs.checkout(form.value) : this.vcs.merge(form.value));
      return;
    }
    const done = form.kind === "branch" ? await this.vcs.newBranch(form.value, form.at) : await this.vcs.renameBranch(form.from ?? "", form.value);
    if (done) this.vcsForm.set(null);
  }
  deleteCurrentSelection() {
    const row = this.vcs.rows().find((item) => item.commit.sha === this.vcs.selected());
    const branch = row?.refs.find((ref) => ref.kind === "local" && ref.name !== this.vcs.status()?.branch);
    if (branch) this.deleteVcsBranch(branch.name);
    else this.vcs.outcome.set({ ok: false, text: "Select a commit with a branch other than the current one." });
  }
  async commitVcs() { if (await this.vcs.commit(this.commitMessage())) this.commitMessage.set(""); }
  async createVcsProject() { if (await this.vcs.createProject(this.projectName() || this.editor.document().name)) this.projectName.set(""); }
  async sendComment() { if (await this.vcs.addComment(this.commentText())) this.commentText.set(""); }
  readonly vcsBusyLabels: Record<string, string> = {
    projects: "Loading projects…", create: "Creating the project…", open: "Opening the project…", commit: "Committing…", branch: "Creating the branch…",
    rename: "Renaming the branch…", delete: "Deleting the branch…", checkout: "Checking out…", merge: "Merging…", abort: "Aborting the merge…",
    resolve: "Resolving…", fetch: "Fetching…", pull: "Pulling…", push: "Pushing…", revert: "Reverting…", undo: "Undoing…", redo: "Redoing…", comment: "Saving the comment…",
  };

  /** AI Tools panel (FEAT-0029): labels and small helpers the template uses. */
  readonly promptTitle = signal("");
  readonly libraryOpen = signal(false);
  readonly agentPhases: Record<string, string> = {
    capturing: "Capturing the context…", sending: "Sending the context…", waiting: "Waiting for the model…", painting: "Working with the model…", inserting: "Inserting the result…",
  };
  readonly separations: readonly { value: AgentSeparation; title: string }[] = [
    { value: "auto", title: "Automatic" }, { value: "one", title: "One picture for all" }, { value: "each", title: "One picture each" },
  ];
  separation(event: Event): AgentSeparation { return (event.target as HTMLSelectElement).value as AgentSeparation; }
  agentQuality(event: Event): AgentQuality { return (event.target as HTMLSelectElement).value as AgentQuality; }
  agentDetail(event: Event): AgentDetail {
    const value = (event.target as HTMLSelectElement).value;
    return value === "auto" || value === "model" ? value : (Number(value) as AgentDetail);
  }
  /** What a bitmap request will take, before it is sent, since every request is paid by the user. */
  agentWorkNote(): string {
    if (this.agent.result() !== "bitmap" || this.agent.action() === "split") return "";
    const work = this.agent.work(), planned = this.agent.action() === "free" && this.agent.separate() !== "one";
    const parts: string[] = [];
    if (work && work.requests > 1) {
      parts.push(work.objects > 1
        ? this.t("{objects} objects, about {requests} requests to your provider.").replace("{objects}", String(work.objects)).replace("{requests}", String(work.requests))
        : this.t("Result of about {size} px, in about {requests} requests to your provider.").replace("{size}", `${work.width} × ${work.height}`).replace("{requests}", String(work.requests)));
    }
    if (planned) parts.push(this.t("If you ask for several objects, each one is a request and stays separate."));
    return parts.join(" ");
  }
  /** What a 3D request is doing (SC-0174), in the same footer as the other requests. */
  readonly generate3dPhases: Record<string, string> = {
    idle: "", capturing: "Capturing the context…", studying: "Studying the picture…", views: "Drawing the object from its sides…", detailing: "Drawing the parts that are not clear in the picture…", closing: "Drawing its finest part from close…", sending: "Modelling the object…", building: "Building the 3D object…", reviewing: "Comparing the result with the reference and correcting it…",
  };
  /** What each quality asks the provider for, since every request is paid by the user. */
  readonly generate3dNotes: Record<string, string> = {
    fast: "One request to your provider: the object is built at once from the picture.",
    balanced: "Up to 9 requests to your provider: it studies the picture, draws its relief, the object from its side and its back and up to 2 parts that are not clear in it, builds it, and compares it with the picture and corrects it up to 2 times.",
    best: "Up to 17 requests to your provider: it studies the picture, draws its relief and its depth, the object from its side, its back, above and its front, up to 4 parts that are not clear in it, and its finest part from close, builds it, and compares it with the picture and corrects it up to 4 times. It can take many minutes.",
    "plain-fast": "One request to your provider: the object is built at once from the picture.",
    "plain-balanced": "Up to 4 requests to your provider: it studies the picture, builds the object, and compares it with the picture and corrects it up to 2 times. It draws no pictures, so the sides that are not seen have plain tones.",
    "plain-best": "Up to 6 requests to your provider: it studies the picture, builds the object, and compares it with the picture and corrects it up to 4 times. It draws no pictures, so the sides that are not seen have plain tones.",
  };
  /** The name a drawing of the model is downloaded with. */
  drawingFile(name: string, index: number): string { return `reference-${index + 1}-${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40) || "part"}.png`; }
  /** Keeps what the model saw and answered in a file, only when the user asks for it. */
  saveGeneration(): void { this.editor.download(new Blob([JSON.stringify(this.generate3d.record())], { type: "application/json" }), "generation-3d.json"); }
  /** Which correction of how many at most is being made. */
  generate3dPassNote(): string {
    const pass = this.generate3d.pass();
    return pass ? " " + this.t("{done} of {total}").replace("{done}", String(pass.done)).replace("{total}", String(pass.total)) : "";
  }
  generate3dModelNote(): string {
    const tried = this.generate3d.tried();
    if (!tried.length) return "";
    const current = tried[tried.length - 1];
    if (tried.length === 1) return this.t("Trying the best model to do this: {model}").replace("{model}", current);
    return this.t("{previous} is not available; trying {model}").replace("{previous}", tried[tried.length - 2]).replace("{model}", current);
  }
  agentProgressNote(): string {
    const progress = this.agent.progress();
    return progress && progress.total > 1 ? " " + this.t("{done} of {total}").replace("{done}", String(progress.done)).replace("{total}", String(progress.total)) : "";
  }
  agentSelectionCount(): number { return this.editor.selectedLayers().filter((layer) => !layer.guide).length; }
  creativityLabel(value: number): string {
    return value < 0.25 ? "Precise" : value < 0.5 ? "Faithful" : value < 0.75 ? "Balanced" : "Creative";
  }
  agentActionTitle(action: AgentAction): string {
    return this.agent.actions.find((item) => item.action === action)?.title ?? "Free prompt";
  }
  async saveAgentPrompt() {
    if (await this.agent.savePrompt(this.promptTitle(), this.agent3d() ? "scene3d" : undefined)) this.promptTitle.set("");
  }
  /** Which model the request is trying, and which it left because the project cannot use it. */
  agentModelNote(): string {
    const tried = this.agent.tried();
    if (!tried.length) return "";
    const current = tried[tried.length - 1];
    if (tried.length === 1) return this.t("Trying the best model to do this: {model}").replace("{model}", current);
    return this.t("{previous} is not available; trying {model}").replace("{previous}", tried[tried.length - 2]).replace("{model}", current);
  }
  removeAgentPrompt(prompt: LibraryPrompt) {
    const title = prompt.builtIn ? this.t(prompt.title) : prompt.title;
    this.askConfirmation("Remove prompt", this.t(prompt.builtIn ? "The default prompt {name} leaves your list; Restore default prompts brings it back." : "The prompt {name} is removed.").replace("{name}", title),
      "Remove", () => this.agent.removePrompt(prompt.id));
  }
  useLibraryPrompt(prompt: LibraryPrompt) {
    this.agent.usePrompt(prompt);
    this.agent3d.set(prompt.output === "scene3d");
    this.libraryOpen.set(false);
  }
  agentKey(event: KeyboardEvent) {
    // Ctrl+Enter or Cmd+Enter in the prompt generates, as in chat inputs.
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); this.agentGenerate(); }
  }

  /** The token form, shown in Settings > External tokens and in the panel while no provider is connected. */
  readonly providerTokens = PROVIDER_TOKENS;
  readonly providerTitle = providerTitle;
  readonly receiverText = receiverText;
  readonly dataPolicies = DATA_POLICIES;
  /** What AI Tools does, told to whoever cannot use it yet. */
  readonly agentOffer = AGENT_OFFER;
  providerText(text: string, name: string | undefined) { return this.t(text).replaceAll("{provider}", name ?? ""); }
  providerId(event: Event): ProviderId { return (event.target as HTMLSelectElement).value as ProviderId; }
  removeToken() {
    const name = this.ai.edited()?.name;
    this.askConfirmation("Remove the token", this.providerText("The agent tools stop using your {provider} API token until you enter one again.", name), "Remove", () => this.ai.remove());
  }
  /** Opens Settings on the tokens, from the AI Tools panel. */
  manageProviders() {
    this.openSettings();
    this.selectSettingsCategory("tokens");
  }
  /** Convert to pixel image and its values, as Object > Rasterize offers them in Illustrator. */
  readonly rasterizeDialog = signal(false);
  readonly rasterResolutions = RASTER_RESOLUTIONS;
  rasterizeDraft: { resolution: string; ppi: number; antialias: RasterAntialias; margin: number } = { resolution: "150", ppi: 150, antialias: "art", margin: 0 };
  readonly rasterAntialiasing = [{ id: "art", label: "Art optimized" }, { id: "none", label: "None" }] as const;
  openRasterizeDialog() { this.rasterizeDialog.set(true); }
  /** Converts with the values of the dialog; the margin is entered in the distance unit. */
  async applyRasterizeDialog() {
    const d = this.rasterizeDraft;
    const ppi = d.resolution === "other" ? Number(d.ppi) : Number(d.resolution);
    const options: RasterOptions = { ppi, antialias: d.antialias, margin: toPixels(Number(d.margin) || 0, this.preferences.distanceUnit()) };
    if (await this.editor.rasterizeSelection(options)) this.rasterizeDialog.set(false);
    else this.notify(new Error(this.editor.status()));
  }
  warpDraft: WarpSettings = { ...DEFAULT_WARP };
  warpPreview = true;
  meshDraft = { rows: 4, columns: 4, maintainShape: true };
  fidelityDraft = 50;
  openEnvelopeDialog(kind: "warp" | "resetWarp" | "mesh" | "resetMesh" | "options") {
    const envelope = this.editor.selectedEnvelope()?.envelope;
    if (kind === "resetWarp" && envelope?.warp) this.warpDraft = { ...envelope.warp };
    if (kind === "resetMesh" && envelope) this.meshDraft = { rows: envelope.mesh.rows, columns: envelope.mesh.columns, maintainShape: true };
    if (kind === "options" && envelope) this.fidelityDraft = envelope.fidelity;
    this.envelopeDialog.set(kind);
    if (kind === "warp" && this.warpPreview) this.previewWarp();
  }
  /** Shows the warp on the canvas while the dialog is open, as Preview does in Illustrator. */
  previewWarp() {
    if (this.envelopeDialog() !== "warp") return;
    if (this.warpPreview) this.editor.makeEnvelope("warp", { warp: { ...this.warpDraft } }, true);
    else this.editor.cancelEnvelopePreview();
  }
  setWarp<K extends keyof WarpSettings>(key: K, value: WarpSettings[K]) {
    this.warpDraft = { ...this.warpDraft, [key]: value };
    this.previewWarp();
  }
  setWarpNumber(key: "bend" | "horizontal" | "vertical", event: Event) {
    const value = Math.round(this.number(event));
    if (Number.isFinite(value) && value >= -100 && value <= 100) this.setWarp(key, value);
  }
  applyEnvelopeDialog() {
    const kind = this.envelopeDialog(), d = this.meshDraft;
    const done = kind === "warp" ? this.editor.makeEnvelope("warp", { warp: { ...this.warpDraft } })
      : kind === "resetWarp" ? this.editor.resetEnvelopeWithWarp({ ...this.warpDraft })
        : kind === "mesh" ? this.editor.makeEnvelope("mesh", { rows: Math.round(d.rows), columns: Math.round(d.columns) })
          : kind === "resetMesh" ? this.editor.resetEnvelopeWithMesh(Math.round(d.rows), Math.round(d.columns), d.maintainShape)
            : this.editor.setEnvelopeFidelity(this.fidelityDraft);
    if (done) this.envelopeDialog.set(null);
    else this.notify(new Error(this.editor.status() || "The envelope cannot be changed that way."));
  }
  cancelEnvelopeDialog() { this.editor.cancelEnvelopePreview(); this.envelopeDialog.set(null); }
  /** The options dialog of a liquify tool, opened by double-clicking it, and its values. */
  readonly liquifyDialog = signal<LiquifyTool | null>(null);
  liquifyDraft: LiquifyOptions = { ...LIQUIFY_DEFAULTS.warp };
  openLiquifyOptions(tool: LiquifyTool) {
    this.flyout.set(null);
    this.liquifyDraft = { ...this.editor.liquifyOptions()[tool] };
    this.liquifyDialog.set(tool);
  }
  applyLiquifyOptions() {
    const tool = this.liquifyDialog();
    if (tool && this.editor.setLiquifyOptions(tool, { ...this.liquifyDraft })) this.liquifyDialog.set(null);
    else this.notify(new Error("Keep every option inside its range."));
  }
  resetLiquifyOptions() { const tool = this.liquifyDialog(); if (tool) this.liquifyDraft = { ...LIQUIFY_DEFAULTS[tool] }; }
  /** The brush of the liquify tool in use, in screen pixels, drawn at the cursor. */
  liquifyBrush(): { width: number; height: number; angle: number } | null {
    const tool = this.activeTool();
    if (!this.editor.isLiquifyTool(tool)) return null;
    const o = this.editor.liquifyOptions()[tool], zoom = this.editor.zoom();
    return { width: o.width * zoom, height: o.height * zoom, angle: o.angle };
  }
  /** While the button is held, Twirl, Pucker, Bloat and the detail tools keep acting in place. */
  private liquifyTimer?: ReturnType<typeof setInterval>;
  private stopLiquifyTimer() { if (this.liquifyTimer) { clearInterval(this.liquifyTimer); this.liquifyTimer = undefined; } }
  /** An Alt-click with the Scale or Shear tool sets the reference point and opens its dialog. */
  private altClick?: { tool: "scale" | "shear"; x: number; y: number };
  transformX = 0; transformY = 0; numericAngle = 0; transformCenterX = 0; transformCenterY = 0;
  openTransformDialog(kind: "displacement" | "rotation") {
    if (!this.editor.selectedLayers().length) return;
    const center = this.editor.transformationCenter();
    this.transformX = 0; this.transformY = 0; this.numericAngle = 0;
    this.transformCenterX = this.displayDistance(center.x); this.transformCenterY = this.displayDistance(center.y);
    this.transformDialog.set(kind);
    setTimeout(() => window.document.querySelector<HTMLInputElement>(".transform-dialog input")?.focus());
  }
  applyNumericTransform() {
    const unit = this.preferences.distanceUnit();
    const applied = this.transformDialog() === "displacement" ? this.editor.displaceSelection(toPixels(this.transformX, unit), toPixels(this.transformY, unit)) : this.editor.rotateSelection(this.numericAngle, { x: toPixels(this.transformCenterX, unit), y: toPixels(this.transformCenterY, unit) });
    if (applied) this.transformDialog.set(null);
    else this.notify(new Error("The transformation cannot be applied to this selection."));
  }
  commandIcon(id: string) { return COMMAND_ICONS[id] ?? ""; }
  setDimensionPlacement(event: Event) {
    const value = this.text(event);
    if (["start", "center", "end"].includes(value)) this.editor.updateDimension({ labelPlacement: value as "start" | "center" | "end" });
  }
  setDimensionLabelSize(key: "width" | "height", event: Event) {
    const layer = this.editor.selected(); if (!layer?.dimension) return;
    const value = this.distanceInput(event); if (!Number.isFinite(value) || value < 1 || value > 1000000) return;
    this.editor.updateDimension({labelSize: { width: layer.dimension.labelSize?.width ?? layer.width, height: layer.dimension.labelSize?.height ?? layer.height, [key]: value }});
  }
  readonly lineEndSides = ["start", "end"] as const;
  readonly lineEndKinds = ["none", "arrow", "openArrow", "triangle", "dot", "slash", "cross"] as const;
  readonly lineEndLabels = { none: "No ending", arrow: "Arrow", openArrow: "Open arrow", triangle: "Triangle", dot: "Round dot", slash: "Diagonal tick", cross: "Cross" };
  paintLineEnds(): LineEnds { const layer = this.editor.selected(); return !this.usesStyleDefaults() && layer ? layer.lineEnds ?? defaultLineEnds : this.editor.lineEnds(); }
  setLineEnd(side: "start" | "end", patch: Partial<LineEnd>) { this.editor.setLineEnds({ [side]: { ...this.paintLineEnds()[side], ...patch } }); }
  setLineEndSize(side: "start" | "end", event: Event) { const size = this.distanceInput(event); if (Number.isFinite(size) && size > 0 && size <= 1000) this.setLineEnd(side, { size }); }
  setDimensionFormat(key: keyof DimensionFormat, event: Event) {
    const dimension = this.editor.selected()?.dimension; if (!dimension) return;
    const value = key === "unit" || key === "separator" ? this.text(event) : this.number(event);
    this.editor.updateDimension({ format: { ...dimension.format, [key]: value } });
  }
  /** Hexadecimal value for a colour input; absent paint falls back to black without changing the stored value. */
  /** Page background swatches: print black and white, blueprint blue, chroma key green and no colour. */
  get backgroundSwatches() { return BACKGROUND_SWATCHES; }
  backgroundPaint() { return this.editor.document().background; }
  /** Light ink reads better than dark on the page. */
  darkPage() { return paperLuminance(this.backgroundPaint()) < 0.2; }
  /** The blue of the brand reads on the page itself (3:1); on any other the mark keeps its black disc. */
  lightPage() { return paperLuminance(this.backgroundPaint()) >= 0.6; }
  backgroundBase() { return this.colorValue(this.backgroundPaint()); }
  backgroundOpacity() {
    const paint = this.backgroundPaint();
    return paint === "none" ? 0 : paint.length === 9 ? Math.round((parseInt(paint.slice(7), 16) / 255) * 100) : 100;
  }
  setBackgroundPaint(paint: string) { this.editor.background(paint); }
  setBackgroundBase(color: string) {
    const paint = this.backgroundPaint();
    this.editor.background(color + (paint.length === 9 ? paint.slice(7) : ""));
  }
  setBackgroundOpacity(opacity: number) {
    if (!Number.isFinite(opacity)) return;
    const alpha = Math.round((Math.max(0, Math.min(100, opacity)) / 100) * 255).toString(16).padStart(2, "0");
    this.editor.background(alpha === "00" ? "none" : this.backgroundBase() + (alpha === "ff" ? "" : alpha));
  }
  // Brush and eraser controls shown in the top bar while either tool is active.
  get brushTypes() { return BRUSH_TYPES; }
  get brushTypeLabels() { return BRUSH_TYPE_LABELS; }
  paintingTool(): "brush" | "eraser" | null {
    const tool = this.editor.tool();
    return tool === "brush" || tool === "eraser" ? tool : null;
  }
  brush(): BrushSettings { return this.editor.brushFor(this.paintingTool() ?? "brush"); }
  setBrush(patch: Partial<BrushSettings>) {
    const tool = this.paintingTool();
    if (tool && !this.editor.updateBrush(tool, patch)) this.notify(new Error("The brush settings cannot be applied."));
  }
  setBrushNumber(key: "pressure" | "opacity" | "cadence" | "diffusion" | "angle" | "speedVariation", event: Event) {
    const value = this.number(event);
    if (Number.isFinite(value)) this.setBrush({ [key]: value });
  }
  /** Sample stroke drawn with the current settings, so the choice is visible before painting. */
  brushPreviewPath() {
    const settings = this.brush(), points = previewStroke(140, 34);
    const size = Math.max(2, Math.min(18, this.editor.size()));
    let path = "";
    for (let index = 1; index < points.length; index++) {
      // A gesture that starts slowly, speeds up in the middle and eases out, so the slider shows its effect.
      const progress = index / points.length;
      const speed = size * 4 * Math.sin(Math.PI * progress);
      for (const stamp of brushStamps(points[index - 1], points[index], size, settings, speed)) {
        const rx = stamp.radiusX.toFixed(2), ry = stamp.radiusY.toFixed(2);
        path += `M${(stamp.center.x - stamp.radiusX).toFixed(2)},${stamp.center.y.toFixed(2)}a${rx},${ry} ${((stamp.angle * 180) / Math.PI).toFixed(1)} 1 0 ${(stamp.radiusX * 2).toFixed(2)},0a${rx},${ry} ${((stamp.angle * 180) / Math.PI).toFixed(1)} 1 0 ${(-stamp.radiusX * 2).toFixed(2)},0`;
      }
    }
    return path;
  }
  brushPreviewPaint() { return this.paintingTool() === "eraser" ? "var(--muted)" : this.editor.fill(); }
  colorValue(paint: string) { return /^#[0-9a-fA-F]{6}/.test(paint) ? paint.slice(0, 7) : "#000000"; }
  setDimensionExtensionColor(event: Event) {
    const dimension = this.editor.selected()?.dimension; if (!dimension) return;
    const alpha = /^#[0-9a-fA-F]{8}$/.test(dimension.extension.stroke) ? dimension.extension.stroke.slice(7) : "";
    this.editor.updateDimension({ extension: { ...dimension.extension, stroke: this.text(event) + alpha } });
  }
  setDimensionExtension(key: "stroke" | "strokeWidth" | "gap" | "overshoot", event: Event) {
    const dimension = this.editor.selected()?.dimension; if (!dimension) return;
    this.editor.updateDimension({ extension: { ...dimension.extension, [key]: key === "stroke" ? this.text(event) : this.distanceInput(event) } });
  }
  setLabelText(event: Event) { if (this.editor.selected()?.dimension) this.editor.updateDimension({ text: this.text(event) }); else this.editor.updateLayer({ text: this.text(event) }); }
  dimensionLabelPosition(layer: Layer) { return dimensionGeometry(layer).labelPosition; }
  dimensionDraftPath() { const draft = this.editor.dimensionDraft(); return draft && !this.editor.dimensionPreview() ? [...draft.points, draft.cursor].map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ") : ""; }
  /** Screen overlay for the annotation being placed: the same geometry as the committed Canvas/SVG output. */
  dimensionPreviewShape() {
    const layer = this.editor.dimensionPreview();
    if (!layer) return null;
    const g = dimensionGeometry(layer, (text, size, type) => this.editor.renderer.measureText(text, size, type));
    const lines = g.lines.map((l) => `M${l.a.x},${l.a.y}L${l.b.x},${l.b.y}`).join("");
    const arc = g.arc ? (() => { const a = g.arc!, s = { x: a.center.x + a.radius * Math.cos(a.startAngle), y: a.center.y + a.radius * Math.sin(a.startAngle) }, e = { x: a.center.x + a.radius * Math.cos(a.endAngle), y: a.center.y + a.radius * Math.sin(a.endAngle) }; return `M${s.x},${s.y}A${a.radius},${a.radius} 0 0 ${a.endAngle > a.startAngle ? 1 : 0} ${e.x},${e.y}`; })() : "";
    const heads = g.ends.map((end) => lineEndGeometry(end.point, end.direction, end.style, end.spread).points.map((p) => `${p.x},${p.y}`).join(" "));
    return { path: lines + arc, heads, text: g.text, fontSize: layer.fontSize, transform: `translate(${g.labelPosition.x} ${g.labelPosition.y}) rotate(${(g.labelAngle * 180) / Math.PI})` };
  }
  paintStrokeStyle(): StrokeStyle {
    const layer = this.editor.selected();
    return !this.usesStyleDefaults() && layer && !layer.guide && layer.kind !== "image" ? { ...defaultStrokeStyle, ...layer.strokeStyle } : this.editor.strokeStyle();
  }
  strokeAlignmentAvailable() {
    if (this.usesStyleDefaults()) return true;
    const layers = this.editor.selectedLayers().filter(layer => !layer.guide && !this.editor.isEffectivelyLocked(layer));
    return !layers.length || layers.some(layer => layer.kind === "rectangle" || layer.kind === "ellipse" || layer.curves?.some(path => path.closed));
  }
  setStrokeOption(key: keyof StrokeStyle, value: string) {
    if (key === "alignment") {
      if (!["center", "inside", "outside"].includes(value) || (value !== "center" && !this.strokeAlignmentAvailable())) return;
      this.editor.setStrokeStyle({ alignment: value as StrokeStyle["alignment"] });
    } else if (key === "join" && ["round", "bevel", "miter"].includes(value)) this.editor.setStrokeStyle({ join: value as StrokeStyle["join"] });
    else if (key === "cap" && ["butt", "square", "round"].includes(value)) this.editor.setStrokeStyle({ cap: value as StrokeStyle["cap"] });
  }
  setStyleScope(scope: "fill" | "stroke" | "both") { this.editor.styleScope.set(scope); }
  paintColor(target: "fill" | "stroke") {
    const selected = this.editor.selected();
    return !this.usesStyleDefaults() && selected && !selected.guide ? selected[target] : this.editor[target]();
  }
  paintWidth() { const selected = this.editor.selected(); return !this.usesStyleDefaults() && selected && !selected.guide ? selected.strokeWidth : this.editor.size(); }
  openPaint(target: "fill" | "stroke", event: MouseEvent) {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.paintTarget.set(target);
    // The popover opens beside the square and is placed properly once it has been measured.
    this.paintPicker.set({ x: Math.max(8, Math.min(rect.right + 8, window.innerWidth - 260)), y: Math.max(8, rect.top) });
  }
  /**
   * Keeps the appearance popover on the screen: once it is rendered its own height says
   * where it fits, which the square alone cannot, since the two targets differ in height.
   */
  @ViewChild("paintPopover") set paintPopoverHost(element: ElementRef<HTMLElement> | undefined) {
    const picker = this.paintPicker();
    if (!element || !picker) return;
    const height = element.nativeElement.offsetHeight;
    const top = Math.max(8, Math.min(picker.y, window.innerHeight - height - 8));
    if (Math.abs(top - picker.y) > 0.5) this.paintPicker.set({ ...picker, y: top });
  }
  paintBaseColor() {
    const color = this.paintColor(this.paintTarget());
    return color === "none" ? "#000000" : color.slice(0, 7);
  }
  paintOpacity() {
    const color = this.paintColor(this.paintTarget());
    return color === "none" ? 0 : color.length === 9 ? Math.round(parseInt(color.slice(7), 16) / 255 * 100) : 100;
  }
  setPaintBaseColor(color: string) {
    const current = this.paintColor(this.paintTarget());
    this.editor.setPaint(this.paintTarget(), color + (current.length === 9 ? current.slice(7) : ""));
  }
  setPaintOpacity(opacity: number) {
    if (!Number.isFinite(opacity)) return;
    const alpha = Math.round(Math.max(0, Math.min(100, opacity)) / 100 * 255).toString(16).padStart(2, "0");
    this.editor.setPaint(this.paintTarget(), this.paintBaseColor() + (alpha === "ff" ? "" : alpha));
  }
  /** What the fill holds: a colour, a gradient, a pattern or nothing. */
  fillKind(): "color" | "gradient" | "pattern" | "none" {
    if (this.paintColor("fill") === "none") return "none";
    return this.editor.currentFillPaint()?.kind ?? "color";
  }
  setFillKind(kind: string) {
    if (kind === "none") { this.editor.setPaint("fill", "none"); return; }
    if (kind === "color") {
      const color = this.paintColor("fill");
      this.editor.setPaint("fill", color === "none" ? "#000000" : color);
      return;
    }
    if (kind === "gradient") { this.editor.setFillPaint(this.gradientPaint()); return; }
    if (kind === "pattern") {
      const id = this.editor.document().patterns?.[0]?.id ?? this.editor.usePresetPattern("dots");
      if (id) this.editor.setFillPaint({ kind: "pattern", patternId: id });
    }
  }
  /** The gradient being edited: the fill's own, or the one new gradients start from. */
  gradientPaint(): GradientPaint {
    const paint = this.editor.currentFillPaint();
    return structuredClone(paint?.kind === "gradient" ? paint : this.editor.gradient());
  }
  updateGradient(change: (gradient: GradientPaint) => void) {
    const gradient = this.gradientPaint();
    change(gradient);
    gradient.stops.sort((a, b) => a.location - b.location);
    if (validGradient(gradient)) this.editor.setFillPaint(gradient);
  }
  setGradientType(type: string) { if (type === "linear" || type === "radial") this.updateGradient((g) => { g.type = type; }); }
  setGradientAngle(event: Event) {
    const angle = this.number(event);
    if (Number.isFinite(angle) && angle >= -180 && angle <= 180) this.updateGradient((g) => { g.angle = angle; delete g.vector; });
  }
  setStop(index: number, key: "color" | "location" | "midpoint", event: Event) {
    const value = key === "color" ? this.text(event) : this.number(event);
    this.updateGradient((g) => {
      const stop = g.stops[index];
      if (!stop) return;
      if (key === "color" && typeof value === "string") stop.color = value;
      if (key === "location" && typeof value === "number" && value >= 0 && value <= 100) stop.location = value;
      if (key === "midpoint" && typeof value === "number" && value >= 13 && value <= 87) stop.midpoint = value;
    });
  }
  /** Adds a stop in the widest gap, in the colour the gradient already has there. */
  addStop() {
    this.updateGradient((g) => {
      if (g.stops.length >= 32) return;
      let at = 0;
      for (let i = 1; i < g.stops.length; i++) if (g.stops[i].location - g.stops[i - 1].location > g.stops[at + 1].location - g.stops[at].location) at = i - 1;
      const location = (g.stops[at].location + g.stops[at + 1].location) / 2;
      g.stops.splice(at + 1, 0, { color: gradientColorAt(g, location / 100).slice(0, 7), location, midpoint: 50 });
    });
  }
  removeStop(index: number) { this.updateGradient((g) => { if (g.stops.length > 2) g.stops.splice(index, 1); }); }
  /** Reverse Gradient: the stops change places, their midpoints with them. */
  reverseGradient() {
    this.updateGradient((g) => {
      const stops = g.stops.map((stop) => ({ ...stop }));
      g.stops = stops.reverse().map((stop, i, all) => ({ ...stop, location: 100 - stop.location, midpoint: all[i + 1] ? 100 - all[i + 1].midpoint : 50 }));
    });
  }
  /** A CSS picture of a gradient, for the previews of the panel and the swatches. */
  gradientCss(gradient: GradientPaint): string {
    const stops = renderedStops(gradient).map((stop) => `${stop.color} ${Math.round(stop.offset * 1000) / 10}%`).join(", ");
    return gradient.type === "radial" ? `radial-gradient(circle, ${stops})` : `linear-gradient(${90 - gradient.angle}deg, ${stops})`;
  }
  /** A CSS picture of a pattern: its tile drawn as SVG and repeated. */
  patternCss(pattern: PatternDefinition): string {
    const svg = svgExport({ ...blankDocument(), version: 2, width: pattern.width, height: pattern.height, background: "none", layers: pattern.layers });
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 0 0 / ${Math.max(6, Math.min(24, pattern.width))}px auto repeat`;
  }
  fillPatternId(): string | null { const paint = this.editor.currentFillPaint(); return paint?.kind === "pattern" ? paint.patternId : null; }
  choosePattern(id: string) { this.editor.setFillPaint({ kind: "pattern", patternId: id }); }
  choosePresetPattern(kind: PresetPattern) {
    const id = this.editor.usePresetPattern(kind);
    if (id) this.editor.setFillPaint({ kind: "pattern", patternId: id });
  }
  /** The channels of the colour being edited, in the model the colour mode shows. */
  rgbChannels() { const hex = this.paintBaseColor(); return { r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) }; }
  setRgbChannel(key: "r" | "g" | "b", event: Event) {
    const value = Math.round(this.number(event));
    if (!Number.isFinite(value) || value < 0 || value > 255) return;
    const c = { ...this.rgbChannels(), [key]: value };
    this.setPaintBaseColor("#" + [c.r, c.g, c.b].map((n) => n.toString(16).padStart(2, "0")).join(""));
  }
  cmykChannels() { return rgbToCmyk(this.paintBaseColor()); }
  setCmykChannel(key: "c" | "m" | "y" | "k", event: Event) {
    const value = this.number(event);
    if (!Number.isFinite(value) || value < 0 || value > 100) return;
    const c = { ...this.cmykChannels(), [key]: value };
    this.setPaintBaseColor(cmykToRgb(c.c, c.m, c.y, c.k));
  }
  grayLevel() { return rgbToGray(this.paintBaseColor()); }
  setGrayLevel(event: Event) {
    const value = this.number(event);
    if (Number.isFinite(value) && value >= 0 && value <= 100) this.setPaintBaseColor(grayToRgb(value));
  }
  /** The swatches the panel lists, filtered by kind as Show Swatch Kinds does. */
  visibleSwatches(): Swatch[] {
    const kind = this.swatchKind();
    return this.editor.documentSwatches().filter((swatch) => kind === "all" || swatch.kind === kind);
  }
  swatchBackground(swatch: Swatch): string {
    if (swatch.kind === "color") return swatch.color;
    if (swatch.kind === "gradient") return this.gradientCss(swatch.gradient);
    const pattern = this.editor.document().patterns?.find((p) => p.id === swatch.patternId);
    return pattern ? this.patternCss(pattern) : "";
  }
  pickSwatch(swatch: Swatch) {
    this.chosenSwatch.set(swatch.id);
    this.editor.applySwatch(swatch.id, this.swatchTarget());
  }
  newSwatch() { const id = this.editor.addSwatch(this.swatchTarget()); if (id) this.chosenSwatch.set(id); }
  deleteSwatch() { const id = this.chosenSwatch(); if (id && this.editor.removeSwatch(id)) this.chosenSwatch.set(null); }
  setSwatchKind(kind: string) { if (["all", "color", "gradient", "pattern"].includes(kind)) this.swatchKind.set(kind as "all" | "color" | "gradient" | "pattern"); }
  /**
   * True while the browser's own colour picker of a field in the popover is open: its
   * eyedropper takes colours from the page, and those presses must not close the popover.
   */
  nativeColorPicking = false;
  dismissPaint(event: PointerEvent) {
    if (this.nativeColorPicking) return;
    if (!(event.target instanceof Element) || !event.target.closest(".paint-popover,.paint-trigger")) this.paintPicker.set(null);
  }
  setUnit(key: "distanceUnit" | "fontUnit", event: Event) { const unit = this.text(event); if (isUnit(unit)) this.preferences.setMeasurement(key, unit); }
  /** Formatting only: measurements are shown with the configured decimal places, never stored rounded. */
  setCheckerSize(event: Event) {
    const size = Math.round(this.number(event));
    if (Number.isFinite(size) && size >= 2 && size <= 64) this.preferences.setMeasurement("transparencyCheckerSize", size);
  }
  setDisplayDecimals(event: Event) {
    const places = Math.round(this.number(event));
    if (Number.isFinite(places) && places >= 0 && places <= 8) this.preferences.setMeasurement("displayDecimals", places);
  }
  displayDistance(value: number) { return Number(fromPixels(value, this.preferences.distanceUnit()).toFixed(this.preferences.displayDecimals())); }
  /** Full precision, for comparisons and limits that must not be rounded. */
  exactDistance(value: number) { return Number(fromPixels(value, this.preferences.distanceUnit()).toFixed(8)); }
  displayFontSize(value: number) { return Number(fromPixels(value, this.preferences.fontUnit()).toFixed(8)); }
  distanceInput(event: Event) { const value = this.number(event); return Number.isFinite(value) ? toPixels(value, this.preferences.distanceUnit()) : NaN; }
  setSymbolRadius(event: Event) { const value = this.distanceInput(event); if (Number.isFinite(value)) this.editor.symbolRadius.set(Math.max(5, Math.min(500, value))); }
  setPaintWidth(event: Event) { this.editor.setStrokeWidth(this.distanceInput(event)); }
  setToolSize(event: Event) { this.editor.size.set(this.clampSize(this.distanceInput(event))); }
  aidVisible(id: "rulers" | "guides" | "grid") { return this.preferences[`${id}Visible`](); }
  toggleAid(id: "rulers" | "guides" | "grid") { this.preferences.setMeasurement(`${id}Visible`, !this.aidVisible(id)); }
  aidSnaps(id: "rulers" | "guides" | "grid") { return id === "rulers" ? this.preferences.snapRulers() : id === "guides" ? this.preferences.snapGuides() : this.preferences.snapGrid(); }
  toggleSnap(id: "rulers" | "guides" | "grid") { this.preferences.setMeasurement(id === "rulers" ? "snapRulers" : id === "guides" ? "snapGuides" : "snapGrid", !this.aidSnaps(id)); }
  snapRadius(id: "rulers" | "guides" | "grid") { return id === "rulers" ? this.preferences.rulerSnapRadius() : id === "guides" ? this.preferences.guideSnapRadius() : this.preferences.gridSnapRadius(); }
  setSnapRadius(id: "rulers" | "guides" | "grid", value: number) { this.preferences.setMeasurement(id === "rulers" ? "rulerSnapRadius" : id === "guides" ? "guideSnapRadius" : "gridSnapRadius", value); }
  rulerTicks(axis: "vertical" | "horizontal") { return makeRulerTicks(axis === "vertical" ? this.editor.document().height : this.editor.document().width, this.editor.zoom(), this.preferences.distanceUnit(), this.preferences.rulerStep(), this.preferences.rulerMinorStep()); }
  gridSpacing() { return this.preferences.gridSize() * this.editor.zoom(); }
  visibleGuides() { return this.editor.document().layers.filter((layer) => layer.guide && layer.visible); }
  startGuide(event: PointerEvent, axis: "vertical" | "horizontal", id?: string) {
    if (event.button !== 0 || !this.canvas || (id && this.preferences.guidesLocked())) return;
    event.preventDefault();
    event.stopPropagation();
    this.commitText();
    const point = this.point(event);
    const guideId = this.editor.beginGuideDrag(axis, axis === "vertical" ? point.x : point.y, id);
    if (!guideId) return;
    this.draggingGuideId.set(guideId);
    this.editor.selectLayer(guideId);
    this.preferences.setMeasurement("guidesVisible", true);
    const element = event.currentTarget as HTMLElement;
    element.setPointerCapture(event.pointerId);
    this.guideDrag = { axis, pointerId: event.pointerId, element };
  }
  moveGuide(event: PointerEvent) {
    this.cursorPoint.set({ x: event.clientX, y: event.clientY });
    if (!this.guideDrag || this.guideDrag.pointerId !== event.pointerId) return;
    const raw = this.point(event);
    const config = this.editor.snapConfig();
    const point = config ? snapPoint(raw, { ...config, guides: { ...config.guides, items: this.editor.document().layers.filter(layer => layer.guide && layer.visible && layer.id !== this.draggingGuideId()).map(layer => ({ axis: layer.guide === "vertical" ? "x" as const : "y" as const, position: layer.guide === "vertical" ? layer.x : layer.y })) } }) : raw;
    this.editor.updateGuideDrag(this.guideDrag.axis === "vertical" ? point.x : point.y);
  }
  finishGuide(event: PointerEvent) {
    if (!this.guideDrag || this.guideDrag.pointerId !== event.pointerId) return;
    this.moveGuide(event);
    const point = this.point(event), doc = this.editor.document();
    this.editor.endGuideDrag(point.x >= 0 && point.y >= 0 && point.x <= doc.width && point.y <= doc.height);
    this.releaseGuideCapture();
  }
  cancelGuide() { if (this.guideDrag) this.editor.cancelGuideDrag(); this.releaseGuideCapture(); }
  private releaseGuideCapture() {
    const drag = this.guideDrag;
    this.guideDrag = undefined;
    this.draggingGuideId.set(null);
    if (drag?.element.hasPointerCapture(drag.pointerId)) drag.element.releasePointerCapture(drag.pointerId);
  }
  /** Rows of the Layers panel: the stack from the top, with the content of the groups that are open. */
  private readonly openGroups = signal<ReadonlySet<string>>(new Set());
  readonly layerRows = computed(() => stackRows(this.editor.document(), this.openGroups()));
  /** What of each row is selected: all of it, or something a closed or open group holds. */
  private readonly selectedRows = computed(() => {
    const ids = new Set(this.editor.selectedLayers().map(layer => layer.id)), marks = new Map<string, "whole" | "part">();
    if (!ids.size) return marks;
    const taken = this.editor.selectedGroup()?.path;
    for (const row of this.layerRows()) {
      if (row.kind === "layer") { if (ids.has(row.layer.id)) marks.set(row.key, "whole"); continue; }
      const held = row.members.filter(layer => ids.has(layer.id)).length;
      const free = row.members.filter(layer => this.editor.isShown(layer) && !this.editor.isEffectivelyLocked(layer)).length;
      // A group inside the one that is selected, or the only thing in it, is not the one the click took.
      const above = !!taken && row.path.length < taken.length;
      if (held) marks.set(row.key, held >= (free || row.members.length) && !above ? "whole" : "part");
    }
    return marks;
  });
  rowSelection(row: StackRow) { return this.selectedRows().get(row.key) ?? null; }
  /** Enter and Space press the button in focus here, instead of finishing a path or holding the hand. */
  pressRow(event: KeyboardEvent) {
    if ((event.key === "Enter" || event.key === " ") && !event.ctrlKey && !event.metaKey && event.target instanceof HTMLButtonElement) event.stopPropagation();
  }
  toggleGroupRow(path: readonly string[]) {
    const key = path.join("/");
    this.openGroups.update(open => { const next = new Set(open); if (!next.delete(key)) next.add(key); return next; });
  }
  groupLabel(group: LayerGroup, members: readonly Layer[] = []): string {
    const doc = this.editor.document();
    if (group.name) return group.name;
    if (doc.blends?.some(blend => blend.groupId === group.id)) return this.t("Blend objects");
    if (doc.blends?.some(blend => blend.stepIds.some(step => step[0] === group.id))) return members[0]?.name ?? this.t("Blend objects");
    if (doc.layers.some(layer => layer.envelope?.editing === "contents" && layer.envelope.group === group.id)) return this.t("Envelope contents");
    return groupTitle(group) || this.t("Object group");
  }
  /** A click takes the object of the row by itself; a generated step of a blend takes its blend. */
  selectLayerRow(layer: Layer, add: boolean) {
    if (this.isGeneratedBlendLayer(layer.id)) this.editor.selectLayer(layer.id, add);
    else this.editor.selectLayerExact(layer.id, add);
  }
  readonly renaming = signal<string | null>(null);
  startRename(key: string) {
    this.renaming.set(key);
    requestAnimationFrame(() => {
      const input = document.querySelector<HTMLInputElement>(".layer-name-input");
      input?.focus();
      input?.select();
    });
  }
  /** Ends the typing of a name; the field also closes when it loses the focus, which must not save it twice. */
  endRename(row: StackRow, name: string | null) {
    if (this.renaming() !== row.key) return;
    this.renaming.set(null);
    if (name === null) return;
    if (row.kind === "layer") this.editor.renameLayer(row.layer.id, name);
    else if (name.trim() !== this.groupLabel(row.group, row.members)) this.editor.renameGroup(row.path, name);
  }
  renameKey(event: KeyboardEvent, row: StackRow) {
    event.stopPropagation();
    if (event.key === "Enter") { event.preventDefault(); this.endRename(row, (event.target as HTMLInputElement).value); }
    if (event.key === "Escape") { event.preventDefault(); this.endRename(row, null); }
  }
  private static entry(target: string | readonly string[]): StackItem { return typeof target === "string" ? { layerId: target } : { group: target }; }
  /** Drags an object, by its identifier, or a group, by its path. */
  dragLayer(event: DragEvent, target: string | readonly string[]) {
    event.stopPropagation();
    if (typeof target === "string") event.dataTransfer?.setData("text/x-xds-layer", target);
    else event.dataTransfer?.setData("text/x-xds-group", JSON.stringify(target));
  }
  /** Where a drop would go: beside the row, or into a group by the middle of its row. */
  readonly dropMark = signal<{ key: string; place: StackPlace } | null>(null);
  private dropPlace(event: DragEvent, target: string | readonly string[]): StackPlace {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect(), at = (event.clientY - rect.top) / rect.height;
    if (typeof target !== "string") return at < 0.25 ? "above" : at > 0.75 ? "below" : "inside";
    return at < 0.5 ? "above" : "below";
  }
  overLayer(event: DragEvent, row: StackRow) {
    event.preventDefault();
    const place = this.dropPlace(event, row.kind === "group" ? row.path : row.layer.id), mark = this.dropMark();
    if (mark?.key !== row.key || mark.place !== place) this.dropMark.set({ key: row.key, place });
  }
  dropLayer(event: DragEvent, target: string | readonly string[]) {
    event.preventDefault(); event.stopPropagation();
    this.dropMark?.set(null);
    const layer = event.dataTransfer?.getData("text/x-xds-layer"), group = event.dataTransfer?.getData("text/x-xds-group");
    if (!layer && !group) return;
    this.editor.moveEntry(AppComponent.entry(group ? JSON.parse(group) as string[] : layer!), AppComponent.entry(target), this.dropPlace(event, target));
  }
  clampSize(value: number) {
    return Number.isFinite(value) ? Math.max(1, Math.min(200, value)) : 4;
  }
  t(key: string) {
    return translate(key, this.locale());
  }
  ngAfterViewInit() {
    this.watchPhoneWidth();
    document.addEventListener("scroll", this.contextScrollHandler, true);
    this.viewport?.nativeElement.addEventListener("wheel", this.wheelHandler, {
      passive: false,
    });
    this.fit();
    this.schedule();
    void this.loadReleaseIndex();
    if (location.pathname === "/about") this.about.set(true);
    this.showReading(readingPage(location.pathname));
    void this.session.start();
  }
  ngOnDestroy() {
    document.removeEventListener("scroll", this.contextScrollHandler, true);
    this.viewport?.nativeElement.removeEventListener(
      "wheel",
      this.wheelHandler,
    );
    cancelAnimationFrame(this.frame);
    clearTimeout(this.detailTimer);
    this.spatialView?.dispose();
  }
  schedule() {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      if (!this.canvas) return;
      const document = this.renderDocument(), ids = this.editor.selectedLayers().map((l) => l.id);
      const options = {
            zoom: this.editor.zoom(),
            direct: this.editor.isEditingCurve() || [
              "select",
              "direct",
              "pen",
              "symmetricPen",
              "addAnchor",
              "deleteAnchor",
              "convertAnchor",
              "reshape",
            ].includes(this.activeTool()),
            showHandles: this.editor.showHandles(),
            // The axis has handles of the same kind, so those of the box, idle here, step aside.
            boundingBox: this.editor.boundingBoxVisible() && this.activeTool() !== "symmetricPen" && !this.editor.cropArea(),
            meshNode: this.editor.meshNode()?.index,
            quad: this.activeTool() === "freeTransform" ? (this.editor.freeQuad() ?? this.editor.freeTransformQuad() ?? undefined) : undefined,
            outline: this.editor.outlineView(),
            outlineInk: this.theme?.() === "light" ? "#202b3f" : "#e5e9f0",
            handleSize: this.editor.handleSize(),
            anchors: this.anchorDisplay(),
          };
      // The whole page is drawn at one pixel per unit, which the browser magnifies while the
      // view pans, zooms or a gesture runs; once still, the part in view is drawn again sharp.
      this.editor.renderer.draw(this.canvas.nativeElement, document, ids, () => this.schedule(), this.editor.painting ?? this.editor.liveScene, false, options);
      this.drawDetail(document, ids, options);
    });
  }
  /** Until when the sharp view waits, for the view to have been still for a moment. */
  private detailHeldUntil = 0;
  private detailTimer?: ReturnType<typeof setTimeout>;
  private detailZoom = 0;
  /** Hides the sharp view while the view moves and draws it again once it has been still. */
  holdDetail() {
    this.detailHeldUntil = performance.now() + DETAIL_IDLE_MS;
    this.hideDetail();
    clearTimeout(this.detailTimer);
    this.detailTimer = setTimeout(() => this.schedule(), DETAIL_IDLE_MS + 10);
  }
  /** Draws the sharp view again after a gesture, even one that changed nothing. */
  private restoreDetail() {
    if (this.detail) this.schedule();
  }
  private hideDetail() {
    const detail = this.detail?.nativeElement;
    if (!detail) return;
    detail.style.display = "none";
    if (this.canvas) this.canvas.nativeElement.style.opacity = "";
  }
  private drawDetail(document: StudioDocument, ids: string[], options: Parameters<CanvasRenderer["draw"]>[6]) {
    const detail = this.detail?.nativeElement, canvas = this.canvas?.nativeElement, view = this.viewport?.nativeElement;
    if (!detail || !canvas || !view) return;
    const zoom = this.editor.zoom();
    if (zoom !== this.detailZoom) { this.detailZoom = zoom; this.holdDetail(); return; }
    if (this.editor.pixelPreview() || this.pointerActive || this.pinch || performance.now() < this.detailHeldUntil) { this.hideDetail(); return; }
    const bounds = view.getBoundingClientRect(), rect = canvas.getBoundingClientRect();
    const region = detailRegion(rect, { left: bounds.left + view.clientLeft, top: bounds.top + view.clientTop, width: view.clientWidth, height: view.clientHeight }, zoom, window.devicePixelRatio || 1);
    if (!region) { this.hideDetail(); return; }
    this.editor.renderer.draw(detail, document, ids, () => this.schedule(), this.editor.painting ?? this.editor.liveScene, false, options, region.page);
    Object.assign(detail.style, { display: "block", left: `${canvas.offsetLeft + region.css.left}px`, top: `${canvas.offsetTop + region.css.top}px`, width: `${region.css.width}px`, height: `${region.css.height}px` });
    // The page canvas stays underneath to take the pointer, but is not seen through the sharp one.
    canvas.style.opacity = "0";
  }
  /** What the renderer needs to show anchors and handles as Illustrator does. */
  private anchorDisplay() {
    const editor = this.editor, primary = editor.selected(), layers = editor.selectedLayers();
    const others: Record<string, { selected: string[]; handles: string[] }> = {};
    for (const layer of layers) {
      if (!layer.curves || (layers.length === 1 && layer.id === primary?.id)) continue;
      const selected = editor.anchorKeysOf(layer.id);
      if (selected.length) others[layer.id] = { selected, handles: [...editor.visibleHandles(layer)] };
    }
    const hover = editor.hoverAnchor();
    return {
      selected: primary ? editor.anchorKeysOf(primary.id) : [],
      handles: primary?.curves ? [...editor.visibleHandles(primary)] : [],
      hover: editor.highlightAnchors() && hover && hover.id === primary?.id ? hover.key : null,
      focal: editor.tool() === "reshape" ? editor.reshapeFocal() : [],
      size: editor.anchorDisplay(),
      handleStyle: editor.handleStyle(),
      others,
    };
  }
  areaSelectionPath() {
    const area = this.editor.areaSelection();
    if (!area) return "";
    const { start, end } = area;
    if (area.kind === "rectangle") return `M${start.x} ${start.y}H${end.x}V${end.y}H${start.x}Z`;
    if (area.kind === "ellipse") {
      const radius = Math.hypot(end.x - start.x, end.y - start.y);
      return `M${start.x - radius} ${start.y}a${radius} ${radius} 0 1 0 ${radius * 2} 0a${radius} ${radius} 0 1 0 ${-radius * 2} 0Z`;
    }
    return `M${start.x} ${start.y}` + area.points.map(point => `L${point.x} ${point.y}`).join("") + "Z";
  }
  // Phones. Below the phone width the tools and the panels become drawers that slide in
  // from the left and right edges, the menus fold behind a menu button, a long press
  // stands for the right button and two fingers zoom the canvas or transform the selection.
  readonly mobile = signal(typeof matchMedia === "function" && matchMedia(PHONE_QUERY).matches);
  readonly mobileMenu = signal(false);
  readonly toolsOpen = signal(false);
  readonly panelsOpen = signal(false);
  private phoneQuery?: MediaQueryList;
  private swipeStart: { point: { x: number; y: number }; id: number } | null = null;
  private longPress?: { timer: ReturnType<typeof setTimeout>; id: number; x: number; y: number; target: EventTarget | null; native: boolean };
  private touches = new Map<number, { x: number; y: number }>();
  private pinch?: {
    mode: "view" | "transform";
    start: [{ x: number; y: number }, { x: number; y: number }];
    ids: [number, number];
    zoom: number;
    origin: { x: number; y: number };
  };
  /** Follows the phone width, so turning a tablet or resizing a window switches the layout. */
  watchPhoneWidth() {
    if (typeof matchMedia !== "function") return;
    this.phoneQuery = matchMedia(PHONE_QUERY);
    this.phoneQuery.addEventListener?.("change", (event) => {
      this.mobile.set(event.matches);
      if (!event.matches) this.closeDrawers();
    });
  }
  toggleMobileMenu() {
    this.mobileMenu.update((open) => !open);
    if (this.mobileMenu()) { this.toolsOpen.set(false); this.panelsOpen.set(false); }
  }
  /**
   * Whether the tools or the panels are a drawer: always on a phone, and on a wider screen
   * while their column is hidden, so a handle at that edge still slides them in over the canvas.
   */
  toolsDrawer() {
    return this.mobile() || !this.preferences.layoutBlocks().tools;
  }
  panelsDrawer() {
    return this.mobile() || !this.panels();
  }
  openDrawer(side: "tools" | "panels") {
    this.mobileMenu.set(false);
    // On a phone one drawer covers the other; on a wider screen both may stay open.
    if (this.mobile()) {
      this.toolsOpen.set(side === "tools");
      this.panelsOpen.set(side === "panels");
    } else (side === "tools" ? this.toolsOpen : this.panelsOpen).set(true);
  }
  /**
   * The edge handle of a drawer. On a phone it opens the drawer, which a tap outside closes;
   * on a wider screen the drawer stays open like a column while the canvas is used, and the
   * handle, which then sits on its edge, closes it again.
   */
  toggleDrawer(side: "tools" | "panels") {
    const open = side === "tools" ? this.toolsOpen : this.panelsOpen;
    if (!this.mobile() && open()) open.set(false);
    else this.openDrawer(side);
  }
  closeDrawers() {
    this.toolsOpen.set(false);
    this.panelsOpen.set(false);
    this.mobileMenu.set(false);
  }
  /** A finger that lands near a side edge may be opening the drawer on that side. */
  touchStart(event: PointerEvent) {
    if (event.pointerType !== "touch") return;
    this.swipeStart = this.toolsDrawer() || this.panelsDrawer() ? { point: { x: event.clientX, y: event.clientY }, id: event.pointerId } : null;
    this.startLongPress(event);
  }
  @HostListener("document:pointermove", ["$event"]) touchMove(event: PointerEvent) {
    if (event.pointerType !== "touch" || !this.longPress || this.longPress.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - this.longPress.x, event.clientY - this.longPress.y) > LONG_PRESS_SLOP) this.cancelLongPress();
  }
  @HostListener("document:pointerup", ["$event"]) touchEnd(event: PointerEvent) {
    if (event.pointerType !== "touch") return;
    this.cancelLongPress();
    const start = this.swipeStart;
    this.swipeStart = null;
    if (!start || start.id !== event.pointerId) return;
    const swipe = edgeSwipe(start.point, { x: event.clientX, y: event.clientY }, window.innerWidth, { left: this.toolsOpen(), right: this.panelsOpen() });
    if (swipe === "openLeft" && this.toolsDrawer()) this.openDrawer("tools");
    else if (swipe === "openRight" && this.panelsDrawer()) this.openDrawer("panels");
    else if (swipe === "closeLeft") this.toolsOpen.set(false);
    else if (swipe === "closeRight") this.panelsOpen.set(false);
  }
  @HostListener("document:pointercancel", ["$event"]) touchCancelled(event: PointerEvent) {
    if (event.pointerType !== "touch") return;
    this.cancelLongPress();
    this.swipeStart = null;
  }
  /**
   * A finger resting on the screen opens the context menu, since a phone has no right
   * button. The press is turned into the context menu event of whatever it rests on, so
   * the canvas, the layers and the guides each open their own menu; a browser that opens
   * one by itself on a long press is left to do so.
   */
  private startLongPress(event: PointerEvent) {
    this.cancelLongPress();
    if (!event.isPrimary) return;
    const target = event.target;
    const press = { id: event.pointerId, x: event.clientX, y: event.clientY, target, native: false, timer: setTimeout(() => this.fireLongPress(), LONG_PRESS_MS) };
    this.longPress = press;
  }
  private cancelLongPress() {
    if (this.longPress) clearTimeout(this.longPress.timer);
    this.longPress = undefined;
  }
  private fireLongPress() {
    const press = this.longPress;
    this.longPress = undefined;
    if (!press || press.native || !(press.target instanceof Element)) return;
    // A press that started a drawing gesture on the canvas gives it up for the menu.
    if (press.target.closest("canvas") && this.pointerActive) this.pointerCancel();
    this.syntheticContext = true;
    press.target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: press.x, clientY: press.y, button: 2 }));
    this.syntheticContext = false;
  }
  private syntheticContext = false;
  @HostListener("document:contextmenu") nativeContext() {
    // The browser opened a menu of its own on the long press, so ours is not needed.
    if (!this.syntheticContext && this.longPress) { this.longPress.native = true; this.cancelLongPress(); }
  }
  /**
   * Two fingers on the canvas. Landing on the selection, they scale it in proportion,
   * turn it and move it around its pivot; anywhere else they zoom the canvas around
   * themselves and pan it. Whatever the first finger had started is taken back.
   */
  private touchDown(event: PointerEvent): boolean {
    if (event.pointerType !== "touch") return false;
    this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.touches.size !== 2) return this.touches.size > 2 || !!this.pinch;
    this.cancelLongPress();
    if (this.pointerActive) this.pointerCancel();
    const [[idA, a], [idB, b]] = [...this.touches.entries()];
    const middle = this.point({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 } as PointerEvent);
    const bounds = this.editor.selectedLayers().length ? selectionBounds(this.editor.selectedLayers()) : null;
    const pad = 24 / this.editor.zoom();
    const onSelection = !!bounds && middle.x >= bounds.x - pad && middle.x <= bounds.x + bounds.width + pad && middle.y >= bounds.y - pad && middle.y <= bounds.y + bounds.height + pad;
    const mode = onSelection && this.editor.startTouchTransform() ? "transform" : "view";
    const rect = this.canvas!.nativeElement.getBoundingClientRect();
    this.pinch = { mode, start: [a, b], ids: [idA, idB], zoom: this.editor.zoom(), origin: { x: rect.left, y: rect.top } };
    return true;
  }
  private touchMoveCanvas(event: PointerEvent): boolean {
    if (event.pointerType !== "touch" || !this.touches.has(event.pointerId)) return false;
    this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const pinch = this.pinch;
    if (!pinch) return false;
    const a = this.touches.get(pinch.ids[0]), b = this.touches.get(pinch.ids[1]);
    if (!a || !b) return true;
    const change = twoFingerChange(pinch.start, [a, b]);
    if (pinch.mode === "transform") {
      const zoom = this.editor.zoom();
      this.editor.touchTransform(change.scale, change.rotation, { x: change.shift.x / zoom, y: change.shift.y / zoom });
      return true;
    }
    const nextZoom = Math.min(3, Math.max(0.1, pinch.zoom * change.scale));
    const fingers = pairOf(pinch.start[0], pinch.start[1]).middle, now = pairOf(a, b).middle;
    const target = zoomAround(pinch.origin, pinch.zoom, nextZoom, fingers, now);
    this.setZoom(nextZoom);
    // The canvas takes its new size on the next frame; the view is then scrolled so the
    // point under the fingers stays there.
    requestAnimationFrame(() => {
      const view = this.viewport?.nativeElement, canvas = this.canvas?.nativeElement;
      if (!view || !canvas) return;
      const rect = canvas.getBoundingClientRect();
      view.scrollLeft += rect.left - target.x;
      view.scrollTop += rect.top - target.y;
    });
    return true;
  }
  private touchUpCanvas(event: PointerEvent): boolean {
    if (event.pointerType !== "touch") return false;
    this.touches.delete(event.pointerId);
    if (this.pinch && this.touches.size < 2) {
      if (this.pinch.mode === "transform") this.editor.end();
      this.pinch = undefined;
      // The finger still down after a two-finger gesture draws nothing when it lifts.
      this.pinchResidue = this.touches.size > 0;
      return true;
    }
    if (this.pinchResidue) {
      this.pinchResidue = this.touches.size > 0;
      return true;
    }
    return false;
  }
  // ---- Pictures from the clipboard and the desktop (SC-0194) -----------------------------------------
  /** A drag that brings files is over the canvas. */
  readonly dropping = signal(false);
  private get covered(): boolean { return !!(this.confirmation() || this.transformDialog() || this.contextMenu() || this.about() || this.reading() || this.dialog() || this.settings() || this.spatial()); }
  @HostListener("window:paste", ["$event"]) pasted(event: ClipboardEvent) {
    if (event.defaultPrevented || this.covered) return;
    const files = filesOf(event.clipboardData), field = writes(event.target) || !!this.textEditing();
    // A field keeps the text; a picture alone, which it cannot hold, goes to the canvas.
    if (field && (!files.length || Array.from(event.clipboardData?.types ?? []).some((type) => type.startsWith("text/plain")))) return;
    if (!files.length) { if (!this.modelingOpen() && this.editor.paste()) event.preventDefault(); return; }
    event.preventDefault();
    if (this.textEditing()) this.finishTextEditing();
    void this.bring(files);
  }
  /** Paste of the menus: the picture the clipboard holds, or else the artwork copied here. */
  private async pasteAny(): Promise<void> {
    const files = await clipboardPictures();
    if (files.length) await this.bring(files);
    else if (!this.editor.paste()) this.editor.status.set("There is nothing to paste.");
  }
  /** Files on the canvas: at a point of the screen, or in the middle of what is seen. */
  private async bring(files: readonly File[], at?: MouseEvent): Promise<void> {
    if (this.modelingOpen()) { await this.modelingView?.bring(files, at); return; }
    const view = this.viewport?.nativeElement.getBoundingClientRect();
    const middle = this.point(at ?? ({ clientX: view ? view.left + view.width / 2 : 0, clientY: view ? view.top + view.height / 2 : 0 } as MouseEvent)), page = this.editor.document();
    // Beyond the page it would not be seen, so the middle stays on it.
    const place = { x: Math.max(0, Math.min(page.width, middle.x)), y: Math.max(0, Math.min(page.height, middle.y)) };
    try {
      const pictures = files.filter(isPicture);
      if (pictures.length) await this.editor.placePictures(pictures, place);
      for (const file of files) if (!isPicture(file)) await this.editor.importFile(file);
    } catch (error) { this.notify(error); }
  }
  /** Files dropped beside the canvas would make the browser leave the editor, so every one is taken here. */
  @HostListener("window:dragover", ["$event"]) filesOver(event: DragEvent) {
    if (!bringsFiles(event)) return;
    const taken = !this.covered && !!(event.target as Element | null)?.closest?.(".canvas-viewport, .modeling-stage");
    if (event.target instanceof HTMLInputElement && event.target.type === "file") return;
    event.preventDefault();
    event.dataTransfer!.dropEffect = taken ? "copy" : "none";
    if (this.dropping() !== taken) this.dropping.set(taken);
  }
  @HostListener("window:dragleave", ["$event"]) filesGone(event: DragEvent) { if (!event.relatedTarget && this.dropping()) this.dropping.set(false); }
  @HostListener("window:drop", ["$event"]) filesDropped(event: DragEvent) {
    if (this.dropping()) this.dropping.set(false);
    if (!bringsFiles(event) || (event.target instanceof HTMLInputElement && event.target.type === "file")) return;
    const taken = !event.defaultPrevented && !this.covered && !!(event.target as Element | null)?.closest?.(".canvas-viewport");
    event.preventDefault();
    if (taken) void this.bring(filesOf(event.dataTransfer), event);
  }
  private pinchResidue = false;
  private point(event: MouseEvent) {
    const rect = this.canvas!.nativeElement.getBoundingClientRect();
    return {
      x:
        ((event.clientX - rect.left) * this.editor.document().width) /
        rect.width,
      y:
        ((event.clientY - rect.top) * this.editor.document().height) /
        rect.height,
    };
  }
  /** True between a canvas press and its release; a capture lost afterwards is not a cancellation. */
  private pointerActive = false;
  /** A double press on the pivot mark sends it back to the centre of the selection. */
  canvasDoubleClick(event: MouseEvent) {
    if (event.button !== 0) return;
    const point = this.point(event);
    // A double press on a 3D object that is not locked opens it in the 3D workspace (Edit in 3D).
    if (this.activeTool() === "select" || this.activeTool() === "direct") {
      const solid = pick(this.editor.document().layers.filter((layer) => layer.scene3d && this.editor.isShown(layer)), point);
      if (solid && !this.editor.isEffectivelyLocked(solid)) { event.preventDefault(); this.editor.selectLayer(solid.id); this.openModeling(); return; }
    }
    if (this.activeTool() === "crop" && this.editor.cropContains(point)) { event.preventDefault(); void this.editor.applyCrop(); return; }
    if (this.editor.resetPivotAt(point)) event.preventDefault();
  }
  // Object > Path: Join asks for the kind of a joined point, Average for its axis, and
  // Simplify previews its result while its dialog is open.
  readonly joinDialog = signal(false);
  readonly averageDialog = signal(false);
  readonly averageAxis = signal<"horizontal" | "vertical" | "both">("both");
  readonly simplifyDialog = signal(false);
  readonly simplifySettings = signal<SimplifyOptions & { preview: boolean; showOriginal: boolean }>({ ...DEFAULT_SIMPLIFY, preview: true, showOriginal: false });
  readonly simplifyCounts = signal<{ original: number; current: number } | null>(null);
  runJoin(kind?: "corner" | "smooth") {
    const result = this.editor.joinSelection(kind);
    this.joinDialog.set(result === "chooseKind");
  }
  openAverage() {
    this.dismissMenus();
    this.averageDialog.set(true);
  }
  applyAverage() {
    if (this.editor.averageSelection(this.averageAxis())) this.averageDialog.set(false);
  }
  openSimplify() {
    this.dismissMenus();
    if (!this.editor.selectedLayers().some((l) => l.kind === "path" && l.curves)) { this.editor.status.set("Select the paths to simplify."); return; }
    this.simplifyDialog.set(true);
    this.updateSimplify({});
  }
  updateSimplify(change: Partial<SimplifyOptions & { preview: boolean; showOriginal: boolean }>) {
    const next = { ...this.simplifySettings(), ...change };
    next.precision = Math.min(100, Math.max(0, Number(next.precision) || 0));
    next.angleThreshold = Math.min(180, Math.max(0, Number(next.angleThreshold) || 0));
    this.simplifySettings.set(next);
    this.editor.simplifyShowOriginal.set(next.showOriginal);
    this.simplifyCounts.set(this.editor.previewSimplify(next, next.preview));
  }
  finishSimplify(apply: boolean) {
    if (apply) this.editor.previewSimplify(this.simplifySettings(), true);
    this.editor.simplifyShowOriginal.set(false);
    this.editor.finishSimplify(apply);
    this.simplifyDialog.set(false);
    this.simplifyCounts.set(null);
  }
  // The option dialogs of the freehand tools, opened by double-clicking the tool.
  readonly toolOptions = signal<"path" | "paintbrush" | "smooth" | "eraser" | null>(null);
  readonly toolOptionsDraft = signal<FreehandToolOptions>({ ...PENCIL_DEFAULTS });
  /** [ and ] change the Eraser's diameter while the Eraser is the tool, as in Illustrator. */
  resizeEraser(step: number) {
    if (this.editor.tool() !== "eraser") return;
    this.editor.resizeEraser(step);
    this.preferences.updatePathSettings({ eraser: this.editor.eraserShape() });
  }
  openToolOptions(id: ToolId) {
    if (id === "scale" || id === "shear") { this.openAffineDialog(id); return; }
    // Double-clicking the Zoom tool shows the artwork at its actual size, and the Hand tool fits it.
    if (id === "zoom") { this.flyout.set(null); this.setZoom(1); return; }
    if (id === "hand") { this.flyout.set(null); this.fit(); return; }
    if (this.editor.isLiquifyTool(id)) { this.openLiquifyOptions(id); return; }
    if (id === "eraser") {
      this.flyout.set(null);
      this.brushDraft.set({ kind: "calligraphic", ...this.editor.eraserShape() });
      this.toolOptions.set("eraser");
      return;
    }
    if (id !== "path" && id !== "paintbrush" && id !== "smooth") return;
    this.flyout.set(null);
    const current = id === "path" ? this.editor.pencilOptions() : id === "paintbrush" ? this.editor.paintbrushOptions() : { ...PENCIL_DEFAULTS, ...this.editor.smoothOptions() };
    this.toolOptionsDraft.set({ ...current });
    this.brushDraft.set({ ...this.editor.activeBrushStroke() });
    this.toolOptions.set(id);
  }
  /** The calligraphic brush the Paintbrush dialog edits until it is applied. */
  readonly brushDraft = signal<BrushStroke>({ ...DEFAULT_BRUSH_STROKE });
  toolOptionsTitle(id: "path" | "paintbrush" | "smooth" | "eraser") {
    return id === "path" ? "Pencil tool options" : id === "paintbrush" ? "Paintbrush tool options" : id === "eraser" ? "Eraser tool options" : "Smooth tool options";
  }
  setBrushStroke(key: "angle" | "roundness" | "diameter", value: number) {
    if (!Number.isFinite(value)) return;
    const limits = { angle: [-180, 180], roundness: [0, 100], diameter: [0.1, 1296] }[key];
    this.brushDraft.update((brush) => ({ ...brush, [key]: Math.min(limits[1], Math.max(limits[0], value)) }));
  }
  setToolOption<K extends keyof FreehandToolOptions>(key: K, value: FreehandToolOptions[K]) {
    this.toolOptionsDraft.update((draft) => ({ ...draft, [key]: value }));
  }
  resetToolOptions() {
    const id = this.toolOptions();
    if (id === "eraser") { this.brushDraft.set({ kind: "calligraphic", angle: 0, roundness: 100, diameter: 10 }); return; }
    this.toolOptionsDraft.set({ ...(id === "paintbrush" ? PAINTBRUSH_DEFAULTS : id === "smooth" ? { ...PENCIL_DEFAULTS, ...SMOOTH_DEFAULTS } : PENCIL_DEFAULTS) });
  }
  applyToolOptions() {
    const id = this.toolOptions();
    if (id === "eraser") {
      const { angle, roundness, diameter } = this.brushDraft();
      this.editor.eraserShape.set({ angle, roundness, diameter: Math.max(1, diameter) });
      this.preferences.updatePathSettings({ eraser: this.editor.eraserShape() });
      this.toolOptions.set(null);
      return;
    }
    const draft = validFreehandTool(this.toolOptionsDraft(), id === "paintbrush" ? PAINTBRUSH_DEFAULTS : PENCIL_DEFAULTS);
    if (id === "path") this.editor.pencilOptions.set(draft);
    if (id === "paintbrush") this.editor.paintbrushOptions.set(draft);
    if (id === "smooth") this.editor.smoothOptions.set({ fidelity: draft.fidelity, smoothness: draft.smoothness });
    if (id === "paintbrush") this.editor.activeBrushStroke.set({ ...this.brushDraft() });
    this.preferences.saveToolOptions({ pencil: this.editor.pencilOptions(), paintbrush: this.editor.paintbrushOptions(), smooth: this.editor.smoothOptions(), brush: this.editor.activeBrushStroke() });
    this.toolOptions.set(null);
  }
  // Duplication in series: the dialog holds the settings until they are applied.
  readonly arrayDialog = signal(false);
  readonly arraySettings = signal<ArraySettings>({ ...DEFAULT_ARRAY });
  get arrayModes() { return ARRAY_MODES; }
  openArrayDialog() {
    this.dismissMenus();
    this.dismissContext();
    if (!this.editor.selectedLayers().length) { this.editor.status.set("Select the objects to duplicate."); return; }
    this.arrayDialog.set(true);
  }
  setArray<K extends keyof ArraySettings>(key: K, value: ArraySettings[K]) {
    this.arraySettings.update((settings) => ({ ...settings, [key]: value }));
  }
  setArrayNumber(key: "copies" | "stepX" | "stepY" | "rotation" | "scale" | "sweep" | "columns" | "rows" | "gapX" | "gapY", event: Event) {
    const value = this.number(event);
    if (Number.isFinite(value)) this.setArray(key, value);
  }
  arrayValid() { return validArraySettings(this.arraySettings()); }
  applyArray() {
    if (!this.editor.duplicateSeries(this.arraySettings())) {
      this.editor.status.set("The series cannot be created with these settings.");
      return;
    }
    this.arrayDialog.set(false);
  }
  // Export and print: one dialog chooses the format and which open documents are included.
  readonly exportDialog = signal(false);
  readonly exportFormat = signal<"png" | "svg" | "pdf">("pdf");
  readonly exportTabs = signal<string[]>([]);
  readonly exportFormats = [
    { id: "pdf", label: "PDF document" },
    { id: "svg", label: "SVG drawing" },
    { id: "png", label: "PNG image" },
  ];
  openExport() {
    this.dismissMenus();
    this.exportTabs.set([this.editor.activeTabId()]);
    this.exportDialog.set(true);
  }
  /** The export list as table data: one row per open document, named and tagged. */
  exportColumns() { return [{ key: "name", label: this.t("Document"), noteKey: "note" }]; }
  exportRows() {
    return this.editor.tabs().map((tab) => ({ id: tab.id, name: tab.name, note: tab.active ? this.t("Current document") : "" }));
  }
  toggleExportTab(id: string, checked: boolean) {
    this.exportTabs.update((ids) => (checked ? [...new Set([...ids, id])] : ids.filter((entry) => entry !== id)));
  }
  /** The chosen documents, in the order of the tab strip, or the active one on its own. */
  private exportSelection() {
    const chosen = this.editor.tabOrder().filter((id) => this.exportTabs().includes(id));
    return chosen.length ? chosen : [this.editor.activeTabId()];
  }
  async runExport() {
    const tabs = this.exportSelection();
    this.exportDialog.set(false);
    try {
      await this.editor.exportAs(this.exportFormat(), tabs);
    } catch (error) {
      this.notify(error);
    }
  }
  async exportAsPdf() {
    this.dismissMenus();
    try {
      await this.editor.exportPdf([this.editor.activeTabId()]);
    } catch (error) {
      this.notify(error);
    }
  }
  printSelection() {
    const tabs = this.exportDialog() ? this.exportSelection() : [this.editor.activeTabId()];
    this.dismissMenus();
    this.exportDialog.set(false);
    try {
      this.editor.printDocuments(tabs);
    } catch (error) {
      this.notify(error);
    }
  }
  pointerDown(event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    if (this.touchDown(event)) return;
    // Near a side edge a phone finger is opening a drawer, not drawing.
    if (event.pointerType === "touch" && this.mobile() && (event.clientX <= EDGE_ZONE || event.clientX >= window.innerWidth - EDGE_ZONE)) return;
    this.canvas!.nativeElement.setPointerCapture(event.pointerId);
    this.pointerActive = true;
    this.rest();
    this.hideDetail();
    const zoomMode = this.zoomMode(event);
    if (zoomMode) { this.beginZoomArea(event, zoomMode); return; }
    this.commitText();
    // Ctrl on a handle of the Free Transform box distorts, whether it was pressed before the
    // drag or during it; elsewhere Ctrl gives the selection tool, as usual.
    this.temporarySelect.set(event.ctrlKey && !(this.editor.tool() === "freeTransform" && this.editor.freeTransformHandleAt(this.point(event))));
    const tool = this.activeTool();
    if (tool === "hand" || this.temporaryPan()) {
      const view = this.viewport!.nativeElement;
      this.pan = {
        x: event.clientX,
        y: event.clientY,
        left: view.scrollLeft,
        top: view.scrollTop,
      };
    } else {
      this.altClick = event.altKey && (tool === "scale" || tool === "shear") ? { tool, x: event.clientX, y: event.clientY } : undefined;
      this.stopLiquifyTimer();
      if (this.editor.isLiquifyTool(tool) && !event.altKey) this.liquifyTimer = setInterval(() => this.editor.liquifyTick(), 60);
      this.editor.start(
        this.point(event),
        {
          shift: event.shiftKey,
          alt: event.altKey,
          ctrl: event.ctrlKey,
        },
        this.temporarySelect() ? this.temporarySelectionTool() : undefined,
      );
      if (tool === "text") {
        this.editor.end();
        this.editText();
      }
    }
  }
  pointerMove(event: PointerEvent) {
    if (this.touchMoveCanvas(event) || this.pinchResidue) return;
    this.cursorPoint.set({ x: event.clientX, y: event.clientY });
    if (this.altHeld && this.altHeld() !== event.altKey) this.altHeld.set(event.altKey);
    this.rest(event);
    if (this.zoomDrag) { this.updateZoomArea(event); return; }
    if (this.pan) {
      const view = this.viewport!.nativeElement;
      view.scrollLeft = this.pan.left - event.clientX + this.pan.x;
      view.scrollTop = this.pan.top - event.clientY + this.pan.y;
    } else
      this.editor.move(this.point(event), {
        shift: event.shiftKey,
        alt: event.altKey,
        ctrl: event.ctrlKey,
        // Space held during a Pen drag moves the anchor being placed.
        ...(this.spaceHeld ? { space: true } : {}),
      });
  }
  pointerUp(event?: PointerEvent) {
    if (event && this.touchUpCanvas(event)) return;
    this.pointerActive = false;
    this.restoreDetail();
    if (this.zoomDrag) { this.endZoomArea(); return; }
    this.pan = undefined;
    this.stopLiquifyTimer();
    this.editor.end(event ? { alt: event.altKey } : undefined);
    this.rest(event);
    const click = this.altClick;
    this.altClick = undefined;
    if (click && event && Math.hypot(event.clientX - click.x, event.clientY - click.y) < 3) this.openAffineDialog(click.tool);
  }
  /** Browsers release capture after every pointerup; only an interrupted press cancels the gesture. */
  pointerLost() {
    if (this.pointerActive) this.pointerCancel();
  }
  pointerCancel() {
    this.pointerActive = false;
    this.rest();
    this.restoreDetail();
    if (this.zoomDrag) { this.zoomDrag = undefined; this.zoomArea.set(null); return; }
    if (this.guideDrag) this.cancelGuide();
    this.pan = undefined;
    this.stopLiquifyTimer();
    this.editor.cancel();
  }
  private renderDocument() {
    const preview = this.editor.previewDocument();
    const doc = this.preferences.dimensionsVisible() ? preview : { ...preview, layers: preview.layers.filter(layer => !layer.dimension) };
    const id = this.textEditing();
    return id
      ? {
          ...doc,
          layers: doc.layers.map((l) => (l.id === id ? this.editor.previewText(l, this.textDraft()) : l)),
        }
      : doc;
  }
  editText() {
    const layer = this.editor.selected();
    if (!layer || layer.kind !== "text" || this.editor.isEffectivelyLocked(layer)) return;
    this.textEditing.set(layer.id);
    this.textDraft.set(layer.text);
    requestAnimationFrame(() => {
      const input = window.document.querySelector<HTMLTextAreaElement>(
        ".inline-text-editor",
      );
      input?.focus();
      input?.select();
    });
  }
  textTransform(layer: Layer) {
    return `rotate(${layer.rotation}deg) skewX(${layer.skewX ?? 0}deg) scale(${layer.flipX ? -1 : 1}, ${layer.flipY ? -1 : 1})`;
  }
  commitText() {
    const id = this.textEditing();
    if (!id) return;
    this.textEditing.set(null);
    const layer = this.editor.document().layers.find((l) => l.id === id);
    if (layer && !this.editor.isEffectivelyLocked(layer) && layer.text !== this.textDraft()) {
      this.editor.selectedId.set(id);
      const text = this.textDraft().slice(0, 2000);
      this.editor.updateLayer({ text });
    }
  }
  /**
   * The command a key runs while the writing of a text has the keyboard. A field owns the
   * keys that edit its own text, so only a command of the editor held with the control or
   * command key is taken from it.
   */
  private editorCommand(event: KeyboardEvent): string | undefined {
    if (!event.ctrlKey && !event.metaKey) return undefined;
    const command = matchShortcut(this.preferences.bindings(), event);
    return command && !FIELD_COMMANDS.includes(command) ? command : undefined;
  }
  /** Commits the text being written and leaves its object selected. */
  private finishTextEditing() {
    const id = this.textEditing();
    if (!id) return;
    this.commitText();
    this.editor.selectedId.set(id);
    this.editor.selectedIds.set([id]);
  }
  textKey(event: KeyboardEvent) {
    const editorCommand = this.editorCommand(event);
    if (editorCommand) {
      event.preventDefault();
      event.stopPropagation();
      this.finishTextEditing();
      this.runCommand(editorCommand);
      return;
    }
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      this.textEditing.set(null);
    } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      this.commitText();
    }
  }
  canvasWheel(event: WheelEvent) {
    if (
      !isCanvasZoomGesture(
        event.ctrlKey || event.metaKey,
        this.spaceHeld,
        false,
      )
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    if (this.textEditing() || this.settings() || this.about() || this.reading?.() || this.dialog())
      return;
    this.setZoom(
      canvasWheelZoom(
        this.editor.zoom(),
        event.deltaY *
          (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 600 : 1),
      ),
    );
  }
  familyTool(family: ToolFamily) {
    const id = family.tools.includes(this.activeTool())
      ? this.activeTool()
      : (this.familyChoices()[family.id] ?? family.tools[0]);
    return this.tools.find((t) => t.id === id)!;
  }
  toggleFlyout(id: string, event: MouseEvent) {
    const trigger = event.currentTarget as HTMLElement;
    const rect = trigger.getBoundingClientRect();
    const rail = trigger.closest(".toolrail")?.getBoundingClientRect();
    this.flyoutPosition.set({
      x: (rail?.right ?? rect.right) + 8,
      y: Math.max(8, Math.min(rect.top, window.innerHeight - 340)),
    });
    this.flyout.set(this.flyout() === id ? null : id);
  }
  flyoutTools() {
    return (
      this.families
        .find((f) => f.id === this.flyout())
        ?.tools.map((id) => this.tools.find((t) => t.id === id)!) ?? []
    );
  }
  /** Commands a tool family offers beside its tools, which give it a list of its own. */
  flyoutActionsFor(id: string): string[] {
    return (
      [...this.actionGroups, this.clipboardGroup, this.imageGroup].find((group) => group.id === id)?.commands ??
      (
        {
          rotate: ["rotateCW", "rotateCCW"],
          mirror: ["mirrorH", "mirrorV"],
          scale: ["scaleUp", "scaleDown"],
          zoom: ["zoomIn", "zoomOut", "actualSize", "fit"],
          // Outlining a stroke belongs with the tools that draw one, and outlining a text
          // with the tool that writes it.
          paint: ["outlineStroke"],
          text: ["outlineText"],
        } as Record<string, string[]>
      )[id] ?? []
    );
  }
  flyoutActions() {
    // Generating needs a provider with a token: without one the command is not offered at all.
    return this.flyoutActionsFor(this.flyout() ?? "").filter((id) => id !== "generate3d" || this.generate3d.available());
  }
  /** A family shows its arrow when it has more than one tool or a command of its own. */
  familyHasOptions(family: { id: string; tools: readonly string[] }) {
    return family.tools.length > 1
      || ["rotate", "mirror", "scale", "zoom"].includes(family.id)
      || this.flyoutActionsFor(family.id).length > 0;
  }
  isGeneratedBlendLayer(id: string) { return this.editor.document().blends?.some(blend => blend.stepIds.some(step => step.includes(id))) ?? false; }
  blendStepLimit() {
    const blend = this.editor.selectedBlend();
    const leaves = blend?.backIds.length ?? Math.max(1, Math.floor(this.editor.selectedLayers().length / 2));
    const generated = blend?.stepIds.flat().length ?? 0;
    return Math.max(0, Math.min(100, Math.floor((150 - this.editor.document().layers.length + generated) / leaves)));
  }
  blendStepCount() { return this.editor.selectedBlend()?.steps ?? Math.max(1, Math.min(this.blendSteps(), this.blendStepLimit())); }
  currentBlendEasing() { return this.editor.selectedBlend()?.easing ?? this.blendEasing(); }
  get blendLimitTip() { return BLEND_LIMIT_TIP; }
  /**
   * The single piece of guidance the blend panel is worth showing right now, or null while the
   * panel does what it offers: advice belongs where the user is blocked, not beside correct work.
   */
  blendTip(): string | null {
    if (this.editor.selectedBlend()) {
      if (this.blendIsLocked()) return "Unlock the blend objects before changing the blend.";
      // Only say what the step count excludes when the count cannot grow any further.
      return this.blendStepCount() >= this.blendStepLimit() ? this.blendLimitTip : null;
    }
    if (this.editor.canCreateBlend()) return this.blendStepLimit() < 1 ? this.blendLimitTip : null;
    // Two or more objects are chosen, so the pair itself is what does not qualify.
    return this.editor.selectedLayers().length >= 2
      ? "Use vector endpoints with matching contour counts and open or closed paths. Groups must contain the same number of objects."
      : "Select two compatible unlocked objects or groups at the same hierarchy level.";
  }
  blendIsLocked() {
    const blend = this.editor.selectedBlend();
    if (!blend) return false;
    const ids = new Set([...blend.backIds, ...blend.frontIds, ...blend.stepIds.flat()]);
    return this.editor.document().layers.some(layer => ids.has(layer.id) && this.editor.isEffectivelyLocked(layer));
  }
  setBlendSteps(event: Event) {
    const value = this.number(event), limit = this.blendStepLimit();
    if (!Number.isFinite(value) || limit < 1 || this.blendIsLocked()) return;
    const steps = Math.max(1, Math.min(limit, Math.round(value)));
    this.blendSteps.set(steps);
    if (this.editor.selectedBlend()) this.editor.updateBlend({ steps });
  }
  setBlendEasing(event: Event) {
    const easing = this.text(event);
    if (!this.blendEasings.some(option => option.id === easing) || this.blendIsLocked()) return;
    this.blendEasing.set(easing as BlendEasing);
    if (this.editor.selectedBlend()) this.editor.updateBlend({ easing: easing as BlendEasing });
  }
  commandEnabled(id: string) {
    if (id === "makeBlend") return this.editor.canCreateBlend() && this.blendStepLimit() > 0;
    if (id === "generate3d") return this.generate3d.enabled();
    if (["extrude3d", "lathe3d", "sweep3d", "place3d"].includes(id)) return this.editor.selectedLayers().some((layer) => !layer.scene3d);
    if (id === "expandBlend" || id === "releaseBlend") return !!this.editor.selectedBlend() && !this.blendIsLocked();
    // The clipboard actions say what they need: something selected, or something copied.
    if (["copy", "cut", "duplicate", "duplicateSeries", "outlineStroke"].includes(id)) return this.editor.selectedLayers().length > 0;
    if (id === "rasterize") return this.editor.document().layers.some((layer) => this.editor.isShown(layer) && !layer.guide);
    if (id === "outlineText") return this.editor.selectedLayers().some((layer) => layer.kind === "text");
    if (["lockSelection", "lockAbove", "lockOthers", "hideSelection", "hideAbove", "hideOthers"].includes(id)) return this.editor.selectedLayers().some((layer) => !layer.guide);
    if (id === "unlockAll") return this.editor.document().layers.some((layer) => layer.locked && !layer.guide) || !!this.editor.document().groups?.some((group) => group.locked);
    if (id === "definePattern") return this.editor.selectedLayers().length > 0 && this.editor.selectedLayers().every((layer) => ["rectangle", "ellipse", "path"].includes(layer.kind) && !layer.guide && !layer.dimension && !layer.procedural && !layer.symbolId && !layer.fillPaint);
    if (id === "showAll") return this.editor.document().layers.some((layer) => !this.editor.isShown(layer) && !layer.guide);
    const paths = this.editor.selectedLayers().some((layer) => layer.kind === "path" && !!layer.curves);
    if (["joinPaths", "simplifyPath"].includes(id)) return paths;
    if (["averageAnchors", "convertCorner", "convertSmooth", "removeAnchors", "cutAtAnchors"].includes(id))
      return this.editor.selectedLayers().some((layer) => this.editor.anchorKeysOf(layer.id).length > 0);
    if (id === "transformAgain") return this.editor.selectedLayers().length > 0 && !!this.editor.lastTransform();
    if (["envelopeWarp", "envelopeMesh"].includes(id)) return this.editor.selectedLayers().some((layer) => !layer.guide && !layer.envelope && !layer.collapsed);
    if (id === "envelopeTop") return this.editor.selectedLayers().length > 1;
    if (id === "createGradientMesh") return this.editor.selectedLayers().length === 1 && !this.editor.selectedLayers()[0].gradientMesh && !this.editor.selectedLayers()[0].envelope && !this.editor.selectedLayers()[0].collapsed;
    if (["envelopeRelease", "envelopeExpand", "envelopeResetWarp", "envelopeResetMesh"].includes(id)) return this.editor.selectedEnvelope()?.envelope?.editing === "envelope";
    if (["envelopeOptions", "envelopeEdit"].includes(id)) return !!this.editor.selectedEnvelope();
    if (["scaleDialog", "shearDialog", "transformEach"].includes(id)) return this.editor.selectedLayers().some((layer) => !layer.guide && !this.editor.isEffectivelyLocked(layer));
    // What the clipboard of the system holds is known only when it is read.
    if (id === "paste") return true;
    if (["pasteInFront", "pasteInBack"].includes(id)) return this.editor.canPaste();
    return true;
  }
  /** Edit Contents becomes Edit Envelope while the contents are being edited, as in Illustrator. */
  envelopeEditLabel() { return this.editor.selectedEnvelope()?.envelope?.editing === "contents" ? "Edit envelope" : "Edit contents"; }
  commandLabel(id: string) {
    return this.commandList.find((c) => c.id === id)?.label ?? this.tools.find(tool => "tool." + tool.id === id)?.label ?? id;
  }
  commandTitle(id: string) {
    return (
      this.t(this.commandLabel(id)) +
      (this.shortcut(id) ? " (" + this.shortcut(id) + ")" : "")
    );
  }
  /**
   * What every command does. Menus, the toolbars, the context menu and the keyboard
   * all read the same table, so a command can never reach one of them and not the others.
   */
  private commandActions(): Record<string, () => void> {
    return {
      documentFormat: () => this.openPageDialog("format"),
      expandDocument: () => this.openPageDialog("expand"),
      cropDocument: () => this.openPageDialog("crop"),
      about: () => this.openAbout(),
      importImage: () => this.imageFile?.nativeElement.click(),
      rasterize: () => this.openRasterizeDialog(),
      exportPng: () => {
        void this.editor.exportPng();
      },
      exportSvg: () => this.editor.exportSvg(),
      undo: () => this.editor.undo(),
      redo: () => this.editor.redo(),
      save: () => this.editor.save(),
      saveAs: () => this.saveAs(),
      open: () => this.projectFile?.nativeElement.click(),
      new: () => this.newDocument(),
      duplicate: () => this.editor.duplicate(),
      duplicateSeries: () => this.openArrayDialog(),
      transformAgain: () => this.editor.transformAgain(),
      scaleDialog: () => this.openAffineDialog("scale"),
      createGradientMesh: () => this.gradientMeshDialog.set(true),
      envelopeWarp: () => this.openEnvelopeDialog("warp"),
      envelopeMesh: () => this.openEnvelopeDialog("mesh"),
      envelopeTop: () => this.editor.makeEnvelope("object"),
      envelopeRelease: () => this.editor.releaseEnvelope(),
      envelopeOptions: () => this.openEnvelopeDialog("options"),
      envelopeExpand: () => this.editor.expandEnvelope(),
      envelopeEdit: () => this.editor.toggleEnvelopeEditing(),
      envelopeResetWarp: () => this.openEnvelopeDialog("resetWarp"),
      envelopeResetMesh: () => this.openEnvelopeDialog("resetMesh"),
      shearDialog: () => this.openAffineDialog("shear"),
      transformEach: () => this.openAffineDialog("each"),
      copy: () => this.editor.copySelection(),
      cut: () => this.editor.cutSelection(),
      paste: () => void this.pasteAny(),
      pasteInFront: () => this.editor.paste("front"),
      pasteInBack: () => this.editor.paste("back"),
      toggleBoundingBox: () => this.editor.toggleBoundingBox(),
      toggleOutline: () => this.editor.toggleOutlineView(),
      togglePixelPreview: () => this.editor.togglePixelPreview(),
      outlineStroke: () => this.editor.outlineStrokeSelection(),
      outlineText: () => { void this.editor.outlineTextSelection().catch((error) => this.notify(error)); },
      joinPaths: () => this.runJoin(),
      averageAnchors: () => this.openAverage(),
      simplifyPath: () => this.openSimplify(),
      convertCorner: () => this.editor.convertSelectedAnchors("corner"),
      convertSmooth: () => this.editor.convertSelectedAnchors("smooth"),
      removeAnchors: () => this.editor.removeSelectedAnchors(),
      cutAtAnchors: () => this.editor.cutAtSelectedAnchors(),
      selectStray: () => this.editor.selectStrayPoints(),
      toggleMultipleHandles: () => this.preferences.updatePathSettings({ showHandlesMultiple: !this.preferences.pathSettings().showHandlesMultiple }),
      definePattern: () => this.editor.definePattern(),
      lockSelection: () => this.editor.lockOrHide("locked", "selection"),
      lockAbove: () => this.editor.lockOrHide("locked", "above"),
      lockOthers: () => this.editor.lockOrHide("locked", "others"),
      unlockAll: () => this.editor.unlockOrShowAll("locked"),
      hideSelection: () => this.editor.lockOrHide("hidden", "selection"),
      hideAbove: () => this.editor.lockOrHide("hidden", "above"),
      hideOthers: () => this.editor.lockOrHide("hidden", "others"),
      showAll: () => this.editor.unlockOrShowAll("hidden"),
      eraserSmaller: () => this.resizeEraser(-1),
      eraserLarger: () => this.resizeEraser(1),
      remove: () => this.editor.remove(),
      finish: () => { if (this.editor.cropArea()) void this.editor.applyCrop(); else this.editor.finishPath(); },
      cancel: () => {
        if (this.guideDrag) this.cancelGuide();
        this.editor.cancel();
        this.editor.finishPath();
      },
      fit: () => this.fit(),
      settings: () => this.openSettings(),
    };
  }
  runCommand(id: string) {
    this.flyout.set(null);
    if (!this.commandEnabled(id)) return;
    if (id === "open3d") { this.openModeling(); return; }
    if (id === "place3d") {
      // The selection, drawings or pictures, stands in a new 3D object as a picture on a plane.
      const ids = this.editor.selectedLayers().filter((layer) => !layer.scene3d).map((layer) => layer.id);
      this.modeling.open(null);
      void this.modeling.pictureFromPage(ids).then((done) => { if (done) this.chooseWorkspace("3D Modeling"); else this.editor.status.set(this.t(this.modeling.message())); });
      return;
    }
    if (id === "generate3d") { this.editor.status.set(this.t("Building the 3D object…")); void this.generate3d.generate().then((id) => { const note = this.generate3d.message(); if (note) this.editor.status.set(this.t(note.text)); if (id) this.editor.selectLayer(id); }); return; }
    if (id === "extrude3d" || id === "lathe3d" || id === "sweep3d") { this.openModeling(id.slice(0, -2) as "extrude" | "lathe" | "sweep"); return; }
    if (id === "displacement" || id === "rotation") { this.openTransformDialog(id); return; }
    if (id === "makeBlend") { this.editor.createBlend(this.blendStepCount(), this.currentBlendEasing()); return; }
    if (id === "expandBlend") { this.editor.expandBlend(); return; }
    if (id === "releaseBlend") { this.editor.releaseBlend(); return; }
    if (id === "regroup") { this.editor.regroup(); return; }
    if (id === "group" || id === "ungroup") {
      this.editor.group(id === "ungroup");
      return;
    }
    if (["union", "subtract", "intersect", "exclude"].includes(id)) {
      this.editor.boolean(id as "union" | "subtract" | "intersect" | "exclude");
      return;
    }
    const align: Record<
      string,
      | "left"
      | "centerX"
      | "right"
      | "top"
      | "centerY"
      | "bottom"
      | "distributeX"
      | "distributeY"
    > = {
      alignLeft: "left",
      alignCenterX: "centerX",
      alignRight: "right",
      alignTop: "top",
      alignCenterY: "centerY",
      alignBottom: "bottom",
      distributeX: "distributeX",
      distributeY: "distributeY",
    };
    if (align[id]) {
      try {
        this.editor.arrange(align[id], this.alignToArtboard());
      } catch (error) {
        this.notify(error);
      }
      return;
    }
    const actions: Record<string, () => void> = {
      ...this.commandActions(),
      documentFormat: () => this.openPageDialog("format"),
      expandDocument: () => this.startPageEditing("resize"),
      cropDocument: () => this.startPageEditing("crop"),
      selectAll: () => this.editor.selectAll(),
      mirrorH: () => this.editor.reflect("horizontal"),
      mirrorV: () => this.editor.reflect("vertical"),
      rotateCW: () => this.editor.transformBy(90),
      rotateCCW: () => this.editor.transformBy(-90),
      scaleUp: () => this.editor.transformBy(0, 2),
      scaleDown: () => this.editor.transformBy(0, 0.5),
      zoomIn: () => this.zoomView("in"),
      zoomOut: () => this.zoomView("out"),
      actualSize: () => this.setZoom(1),
      fit: () => this.fit(),
    };
    actions[id]?.();
  }
  dismissToolFlyout(
    event: PointerEvent,
  ) {
    const target = event.target;
    if (
      !(target instanceof Element) ||
      !target.closest(".tool-family,.tool-flyout")
    )
      this.flyout.set(null);
  }
  groupTools() {
    return this.tools.filter((tool) => tool.group === this.toolGroup());
  }
  activeTool(): ToolId {
    // Ctrl+Space and Ctrl+Alt+Space hold the Zoom tool over the tool in use.
    if (this.zoomHold?.()) return "zoom";
    // Ctrl pressed during a Free Transform drag distorts, as in Illustrator, rather than selecting.
    return this.temporarySelect() && !this.editor.isEditingCurve() && !this.editor.freeQuad()
      ? this.temporarySelectionTool()
      : this.editor.tool();
  }
  /**
   * The tool Ctrl gives while it is held: with a selection tool active, the other one;
   * with any other tool, the selection tool used last, as in Illustrator.
   */
  temporarySelectionTool(): "select" | "direct" {
    const tool = this.editor.tool();
    if (tool === "select") return "direct";
    if (tool === "direct") return "select";
    return this.editor.lastSelectionTool?.() ?? "select";
  }
  toolIcon() {
    if (this.temporaryPan()) return "hand";
    if (this.activeTool() === "zoom") return this.zoomHold?.() === "out" || (this.altHeld?.() && !this.zoomHold?.()) ? "zoom-out" : "zoom-in";
    const tool = this.activeTool();
    // Alt turns a tool into its partner while it is held, as in Illustrator.
    if (this.altHeld?.()) {
      const partner: Partial<Record<ToolId, ToolId>> = { pen: "convertAnchor", symmetricPen: "convertAnchor", addAnchor: "deleteAnchor", deleteAnchor: "addAnchor", path: "smooth", direct: "groupSelect", scissors: "addAnchor" };
      const other = partner[tool];
      if (other) return this.tools.find((t) => t.id === other)?.icon ?? other;
    }
    return this.tools.find((t) => t.id === tool)?.icon ?? "select";
  }
  /** The file of the mark a path tool shows beside the cursor. */
  cursorMark(): string | null {
    const mark = this.editor.pathCursor();
    if (!mark || this.temporaryPan() || this.temporarySelect()) return null;
    return mark === "newPath" ? "new-path" : mark;
  }
  cursorAxesPoint() {
    return this.preferences.cursorAxes() ? this.canvasCursorPosition() : null;
  }
  rulerCursorPoint() {
    return this.preferences.rulersVisible() ? this.canvasCursorPosition() : null;
  }
  /** The part of the page on screen, in page units; undefined before there is a canvas. */
  private visiblePage() {
    const canvas = this.canvas?.nativeElement.getBoundingClientRect(), view = this.viewport?.nativeElement.getBoundingClientRect();
    const zoom = this.editor.zoom();
    if (!canvas?.width || !view?.width) return undefined;
    const left = Math.max(0, view.left - canvas.left), top = Math.max(0, view.top - canvas.top);
    const width = Math.min(canvas.width, view.right - canvas.left) - left, height = Math.min(canvas.height, view.bottom - canvas.top) - top;
    return width > 0 && height > 0 ? { x: left / zoom, y: top / zoom, width: width / zoom, height: height / zoom } : undefined;
  }
  private canvasCursorPosition() {
    const cursor = this.cursorPoint();
    if (
      !cursor ||
      !this.canvas ||
      this.textEditing() ||
      this.settings() ||
      this.about() ||
      this.reading?.() ||
      this.dialog() ||
      this.spatial()
    )
      return null;
    const viewport = this.viewport?.nativeElement;
    if (viewport) {
      const bounds = viewport.getBoundingClientRect();
      const left = bounds.left + viewport.clientLeft;
      const top = bounds.top + viewport.clientTop;
      if (
        cursor.x < left ||
        cursor.y < top ||
        cursor.x >= left + viewport.clientWidth ||
        cursor.y >= top + viewport.clientHeight
      )
        return null;
    }
    const rect = this.canvas.nativeElement.getBoundingClientRect();
    const x = cursor.x - rect.left;
    const y = cursor.y - rect.top;
    return x >= 0 && y >= 0 && x < rect.width && y < rect.height
      ? { x, y }
      : null;
  }
  refreshCursorPosition() {
    this.dismissContext();
    this.cursorPoint.update((cursor) => (cursor ? { ...cursor } : null));
  }
  /** The outline of the picture and of the area to keep, whose shade is what lies between them. */
  cropPath(points: readonly { x: number; y: number }[]) { return "M" + points.map((point) => `${point.x},${point.y}`).join("L") + "Z"; }
  /** Where the buttons of the crop go: under the area, and inside the page when there is no room. */
  cropActions(points: readonly { x: number; y: number }[]) {
    const zoom = this.editor.zoom(), { width, height } = this.editor.document(), xs = points.map((point) => point.x);
    const limit = (value: number, most: number) => Math.max(0, Math.min(most, value));
    return { x: limit((Math.min(...xs) + Math.max(...xs)) / 2, width) * zoom, y: limit(Math.max(...points.map((point) => point.y)) * zoom + 12, height * zoom - 44) };
  }
  toolCursor() {
    // The copy cursor is the sign that releasing now leaves the original behind.
    if (this.editor.duplicatingDrag()) return "copy";
    if (this.preferences.cursorAxes()) return "none";
    return this.temporaryPan() || this.activeTool() === "hand"
      ? "grab"
      : this.activeTool() === "text"
        ? "text"
        : ["select", "direct"].includes(this.activeTool()) || (this.activeTool() === "symmetricPen" && this.editor.axisHover())
          ? "default"
          : "crosshair";
  }
  shortcut(id: string) {
    return (this.preferences.bindings()[id] ?? []).join(" / ");
  }
  chooseTool(id: ToolId) {
    // On a phone the drawer closes when a tool is chosen, so the canvas is free to draw on;
    // on a wider screen it stays open, as the column of panels does.
    if (this.mobile?.()) this.toolsOpen.set(false);
    this.commitText();
    this.editor.setTool(id);
    if (id === "symmetricPen") this.editor.showSymmetryAxis(this.visiblePage());
    const mode = ({ selectRectangle: "rectangle", selectEllipse: "ellipse", selectLasso: "lasso" } as const)[id as "selectRectangle" | "selectEllipse" | "selectLasso"];
    if (mode) this.preferences.setAreaSelection(mode);
    const family = this.families.find((f) => f.tools.includes(id));
    if (family) this.familyChoices.update((c) => ({ ...c, [family.id]: id }));
    this.flyout.set(null);
  }
  shapeFields() {
    const fields: Record<string, string[][]> = {
      rounded: [["radius", "Corner radius"]],
      polygon: [["sides", "Sides"]],
      star: [
        ["sides", "Sides"],
        ["inner", "Inner radius ratio"],
      ],
      spiral: [
        ["turns", "Turns"],
        ["decay", "Decay"],
      ],
      grid: [
        ["rows", "Rows"],
        ["columns", "Columns"],
      ],
      polar: [
        ["rings", "Rings"],
        ["rays", "Rays"],
      ],
      flare: [
        ["rings", "Rings"],
        ["rays", "Rays"],
      ],
    };
    return fields[this.editor.tool()] ?? [];
  }
  shapeOption(key: keyof ShapeOptions, event: Event) {
    const value = this.number(event);
    if (Number.isFinite(value))
      this.editor.shapeOptions.update((o) => ({
        ...o,
        [key]: Math.max(0.05, Math.min(200, key === "radius" ? toPixels(value, this.preferences.distanceUnit()) : value)),
      }));
  }
  openServerDialog() { this.dialog.set(true); if (this.serverAccount()) void this.refreshProjects(); }
  openSettings() {
    this.settings.set(true);
    this.recording.set(null);

  }
  activeSettingsCategory() {
    return this.settingsCategories.find(category => category.id === this.settingsCategory())!;
  }
  selectSettingsCategory(id: "cursor" | "selection" | "anchors" | "measurement" | "appearance" | "modeling3d" | "files" | "shortcuts" | "tokens") {
    this.recording.set(null);
    this.settingsCategory.set(id);
    if (id === "tokens") { this.ai.edit(this.ai.active() ?? this.ai.editing()); void this.ai.load(); }
    const panel = document.getElementById("settings-panel");
    if (panel) panel.scrollTop = 0;
  }
  settingsNavKey(event: KeyboardEvent, index: number) {
    const categories = this.visibleSettingsCategories();
    const count = categories.length;
    let next: number;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      document.getElementById("settings-panel")?.focus();
      return;
    }
    if (event.key === "ArrowDown") next = (index + 1) % count;
    else if (event.key === "ArrowUp") next = (index + count - 1) % count;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = count - 1;
    else return;
    event.preventDefault();
    const category = categories[next];
    this.selectSettingsCategory(category.id);
    document.getElementById("settings-tab-" + category.id)?.focus();
  }
  settingsPanelKey(event: KeyboardEvent) {
    if (event.key !== "ArrowLeft" || event.target !== event.currentTarget) return;
    event.preventDefault();
    document.getElementById("settings-tab-" + this.settingsCategory())?.focus();
  }
  captureKey(event: KeyboardEvent, id: string) {
    if (this.recording() !== id) return;
    event.preventDefault();
    event.stopPropagation();
    const chord = eventChord(event);
    if (chord && this.preferences.assign(id, [chord])) this.recording.set(null);
  }
  async symbolsInput(event: Event) {
    const input = event.target as HTMLInputElement;
    try {
      const file = input.files?.[0];
      if (file) {
        if (file.size > MAX_PROJECT) throw new Error("Project exceeds 200 MB.");
        this.editor.importSymbols(await file.text());
      }
    } catch (error) {
      this.notify(error);
    }
    input.value = "";
  }
  traceOption(key: keyof TraceOptions, value: unknown) {
    if (key === "mode" && !["mono", "gray", "color"].includes(String(value)))
      return;
    if (
      (key === "levels" || key === "threshold") &&
      (typeof value !== "number" || !Number.isFinite(value))
    )
      return;
    const safe =
      key === "levels"
        ? Math.round(Math.max(2, Math.min(8, value as number)))
        : key === "threshold"
          ? Math.max(0, Math.min(255, value as number))
          : value;
    this.traceOptions.update((o) => ({ ...o, [key]: safe }));
  }
  trace() {
    void this.editor
      .traceImage(this.traceOptions())
      .catch((error) => this.notify(error));
  }
  /** Rectangle being dragged with the zoom area tool, in client coordinates. */
  readonly zoomArea = signal<{ x: number; y: number; width: number; height: number } | null>(null);
  private zoomDrag?: { start: { x: number; y: number }; last: { x: number; y: number }; mode: "in" | "out" | "area"; spaceAtStart: boolean; moved: boolean };
  /**
   * The Zoom tool held with the keys, as in Illustrator: Ctrl+Space zooms in and
   * Ctrl+Alt+Space zooms out, and letting the keys go gives back the tool in use.
   */
  readonly zoomHold = signal<"in" | "out" | null>(null);
  private updateZoomHold(event: KeyboardEvent) {
    this.zoomHold?.set(this.spaceHeld && (event.ctrlKey || event.metaKey) && !this.textEditing?.() ? (event.altKey ? "out" : "in") : null);
  }
  /** What a press on the canvas zooms: in or out with a click, or the area of a drag. */
  private zoomMode(event: { ctrlKey: boolean; metaKey?: boolean; altKey: boolean }): "in" | "out" | "area" | null {
    if (this.spaceHeld && (event.ctrlKey || event.metaKey === true)) return event.altKey ? "out" : "in";
    const tool = this.activeTool();
    if (tool === "zoomArea") return "area";
    if (tool === "zoom" && !this.temporaryPan()) return event.altKey ? "out" : "in";
    return null;
  }
  private zoomAreaActive(event: { ctrlKey: boolean; metaKey?: boolean; altKey?: boolean }) {
    return this.zoomMode({ altKey: false, ...event }) !== null;
  }
  private beginZoomArea(event: PointerEvent, mode: "in" | "out" | "area" = this.zoomMode(event) ?? "area") {
    this.zoomDrag = { start: { x: event.clientX, y: event.clientY }, last: { x: event.clientX, y: event.clientY }, mode, spaceAtStart: this.spaceHeld, moved: false };
    if (mode === "area") this.zoomArea.set({ x: event.clientX, y: event.clientY, width: 0, height: 0 });
  }
  private updateZoomArea(event: PointerEvent) {
    const drag = this.zoomDrag;
    if (!drag) return;
    // Space held during the drag of the Zoom tool moves the marquee instead of resizing it.
    if (this.spaceHeld && !drag.spaceAtStart && drag.moved) {
      drag.start = { x: drag.start.x + event.clientX - drag.last.x, y: drag.start.y + event.clientY - drag.last.y };
    }
    drag.last = { x: event.clientX, y: event.clientY };
    drag.moved ||= drag.mode === "area" || Math.hypot(event.clientX - drag.start.x, event.clientY - drag.start.y) > 4;
    if (!drag.moved) return;
    this.zoomArea.set({
      x: Math.min(drag.start.x, event.clientX), y: Math.min(drag.start.y, event.clientY),
      width: Math.abs(event.clientX - drag.start.x), height: Math.abs(event.clientY - drag.start.y),
    });
  }
  /**
   * A click of the Zoom tool zooms in, or out with Alt, to the next preset about the point
   * clicked, which comes to the centre of the view, as Illustrator does.
   */
  private zoomAt(client: { x: number; y: number }, direction: "in" | "out") {
    const canvas = this.canvas?.nativeElement, view = this.viewport?.nativeElement;
    const target = canvas ? this.point({ clientX: client.x, clientY: client.y } as MouseEvent) : null;
    this.setZoom(stepZoom(this.editor.zoom(), direction));
    if (!target || !view) return;
    requestAnimationFrame(() => {
      const rect = canvas!.getBoundingClientRect(), bounds = view.getBoundingClientRect(), doc = this.editor.document();
      const at = { x: rect.left + (target.x * rect.width) / doc.width, y: rect.top + (target.y * rect.height) / doc.height };
      view.scrollLeft += at.x - (bounds.left + view.clientWidth / 2);
      view.scrollTop += at.y - (bounds.top + view.clientHeight / 2);
    });
  }
  /** View > Zoom In and Zoom Out: the next preset about the centre of the view. */
  zoomView(direction: "in" | "out") {
    const view = this.viewport?.nativeElement;
    if (!view || !this.canvas) { this.setZoom(stepZoom(this.editor.zoom(), direction)); return; }
    const bounds = view.getBoundingClientRect();
    this.zoomAt({ x: bounds.left + view.clientWidth / 2, y: bounds.top + view.clientHeight / 2 }, direction);
  }
  /** Fits the dragged rectangle into the visible workspace and centres it; a click zooms by a step. */
  private endZoomArea() {
    const area = this.zoomArea(), view = this.viewport?.nativeElement, drag = this.zoomDrag;
    this.zoomDrag = undefined;
    this.zoomArea.set(null);
    if (drag && !drag.moved && drag.mode !== "area") { this.zoomAt(drag.start, drag.mode); return; }
    if (!area || !view || area.width < 8 || area.height < 8) return;
    const zoom = this.editor.zoom();
    const bounds = view.getBoundingClientRect();
    const world = {
      x: (area.x - bounds.left + view.scrollLeft) / zoom,
      y: (area.y - bounds.top + view.scrollTop) / zoom,
      width: area.width / zoom, height: area.height / zoom,
    };
    this.setZoom(Math.min(view.clientWidth / world.width, view.clientHeight / world.height));
    const next = this.editor.zoom();
    view.scrollLeft = (world.x + world.width / 2) * next - view.clientWidth / 2;
    view.scrollTop = (world.y + world.height / 2) * next - view.clientHeight / 2;
  }
  fit() {
    const view = this.viewport?.nativeElement;
    if (view)
      this.editor.zoom.set(
        Math.max(
          0.1,
          Math.min(
            1,
            (view.clientWidth - 100) / this.editor.document().width,
            (view.clientHeight - 100) / this.editor.document().height,
          ),
        ),
      );
  }
  setZoom(value: number) {
    this.editor.zoom.set(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value)));
  }
  number(event: Event) {
    return Number((event.target as HTMLInputElement).value);
  }
  text(event: Event) {
    return (event.target as HTMLInputElement).value;
  }
  patchNumber(
    key:
      | "x"
      | "y"
      | "width"
      | "height"
      | "rotation"
      | "opacity"
      | "fontSize"
      | "strokeWidth",
    event: Event,
  ) {
    let value = this.number(event);
    if (!Number.isFinite(value)) return;
    const limits: Record<string, [number, number]> = {
      x: [-100000, 100000],
      y: [-100000, 100000],
      width: [1, 16384],
      height: [1, 16384],
      rotation: [-360, 360],
      opacity: [0, 1],
      fontSize: [1, 500],
      strokeWidth: [0, 200],
    };
    if (["x", "y", "width", "height", "strokeWidth", "fontSize"].includes(key))
      value = toPixels(value, key === "fontSize" ? this.preferences.fontUnit() : this.preferences.distanceUnit());
    value = Math.min(limits[key][1], Math.max(limits[key][0], value));
    if (key === "fontSize") this.editor.updateTextFontSize(value);
    else this.editor.updateLayer({ [key]: value });
  }
  adjustment(
    key: "brightness" | "contrast" | "saturation" | "blur",
    event: Event,
  ) {
    const layer = this.editor.selected();
    if (layer)
      this.editor.updateLayer({
        adjustments: { ...layer.adjustments, [key]: key === "blur" ? Math.max(0, Math.min(30, this.distanceInput(event))) : this.number(event) },
      });
  }
  resetAdjustments() {
    this.editor.updateLayer({
      adjustments: { brightness: 100, contrast: 100, saturation: 100, blur: 0 },
    });
  }
  async imageInput(event: Event) {
    const input = event.target as HTMLInputElement;
    try {
      if (input.files?.[0]) await this.editor.importFile(input.files[0]);
    } catch (error) {
      this.notify(error);
    }
    input.value = "";
  }
  async projectInput(event: Event) {
    const input = event.target as HTMLInputElement;
    try {
      const file = input.files?.[0];
      if (file) {
        if (file.size > MAX_PROJECT) throw new Error("Project exceeds 200 MB.");
        this.editor.openDocument(await file.text());
        this.fit();
      }
    } catch (error) {
      this.notify(error);
    }
    input.value = "";
  }
  /** In-app confirmation for destructive document actions; replaces native browser dialogs. */
  readonly confirmation = signal<{ title: string; message: string; action: string; run: () => void; deletes?: boolean } | null>(null);
  confirm() { const pending = this.confirmation(); this.confirmation.set(null); pending?.run(); }
  newDocument() {
    this.commitText();
    if (this.editor.newDocument()) this.fit();
  }
  clearDocument() {
    this.dismissMenus();
    const clear = () => { this.commitText(); this.editor.reset(); this.fit(); };
    if (!this.editor.dirty()) { clear(); return; }
    this.confirmation.set({ title: "Unsaved changes", message: "The current document has unsaved changes. Clearing it removes all of its content.", action: "Clear anyway", run: clear });
  }
  /**
   * On a phone the document tabs become a list in the header: choosing a document shows
   * it, and the last two entries make a new document or close the one shown.
   */
  chooseDocument(event: Event) {
    const select = event.target as HTMLSelectElement;
    const active = () => this.editor.tabs().find((tab) => tab.active)?.id ?? "";
    if (select.value === "new") this.newDocument();
    else if (select.value === "close") { if (active()) this.closeDocument(active()); }
    else this.switchDocument(select.value);
    // After an action the list shows the document on screen again.
    select.value = active();
  }
  switchDocument(id: string) {
    this.commitText();
    this.editor.switchDocument(id);
    this.fit();
  }
  closeDocument(id: string) {
    const close = () => { this.commitText(); this.editor.closeDocument(id); this.fit(); };
    if (!this.editor.isDocumentDirty(id)) { close(); return; }
    this.confirmation.set({ title: "Unsaved changes", message: "This document has unsaved changes. Closing it discards them.", action: "Close without saving", run: close });
  }
  sample() {
    this.commitText();
    this.editor.open(JSON.stringify(createSampleDocument()));
    this.editor.selectedId.set(null);
    this.editor.selectedIds.set([]);
    this.fit();
  }
  dropPanel(event: DragEvent, target: string) {
    event.preventDefault();
    const id = event.dataTransfer?.getData("text/x-xds-panel");
    if (!id || !this.panelOrder().includes(id)) return;
    const list = this.panelOrder().filter((x) => x !== id);
    list.splice(list.indexOf(target), 0, id);
    this.panelOrder.set(list);
  }
  dragPanel(event: DragEvent, id: string) {
    event.dataTransfer?.setData("text/x-xds-panel", id);
  }
  notify(error: unknown) {
    this.editor.status.set(
      error instanceof Error
        ? error.message
        : "The operation could not be completed.",
    );
  }
  /** Escape closes the open menu and returns the focus to its name when it was inside. */
  private leaveMenus() {
    const summary = window.document.activeElement?.closest("details.account-menu[open]")?.querySelector("summary");
    const dismissed = this.dismissMenus();
    if (dismissed) summary?.focus();
    return dismissed;
  }
  private dismissMenus(except?: HTMLDetailsElement) {
    let dismissed = false;
    for (const menu of window.document.querySelectorAll<HTMLDetailsElement>(
      ".menus details[open], details.account-menu[open]",
    )) {
      if (menu === except) continue;
      menu.open = false;
      dismissed = true;
    }
    return dismissed;
  }
  /**
   * Every press anywhere in the page: it closes the appearance popover, the list of a tool
   * family and the menus when it lands outside them, and starts the touch gestures. One
   * listener calls them all, as several listeners for the same event were not all called.
   */
  @HostListener("document:pointerdown", ["$event"]) documentPointerDown(event: PointerEvent) {
    this.dismissPaint(event);
    this.dismissToolFlyout(event);
    this.dismissOutsideMenus(event);
    this.touchStart(event);
  }
  dismissOutsideMenus(
    event: PointerEvent,
  ) {
    const target = event.target;
    if (!(target instanceof Element) || !target.closest(".menus details, details.account-menu"))
      this.dismissMenus();
  }
  @HostListener("document:click", ["$event"]) closeMenus(event: MouseEvent) {
    if (
      !(event.target instanceof Element) ||
      !event.target.closest(".tool-family,.tool-flyout")
    )
      this.flyout.set(null);
    const target = event.target;
    const summary =
      target instanceof Element ? target.closest(".menus summary, .account-menu > summary") : null;
    // The licence popover is read, so only its button closes it.
    const read = target instanceof Element && !target.closest("button") ? target.closest(".licence-menu") : null;
    const active = summary?.parentElement ?? read;
    this.dismissMenus(
      active instanceof HTMLDetailsElement ? active : undefined,
    );
  }
  @HostListener("window:keydown", ["$event"]) key(event: KeyboardEvent) {
    if (this.confirmation?.()) {
      if (event.key === "Escape") { this.confirmation.set(null); event.preventDefault(); }
      return;
    }
    if (this.transformDialog?.()) {
      if (event.key === "Escape") { this.transformDialog.set(null); event.preventDefault(); }
      return;
    }
    if (this.contextMenu?.()) {
      if (event.key === "Escape") { this.dismissContext(); event.preventDefault(); }
      return;
    }
    if (!event.isComposing) this.temporarySelect.set(event.ctrlKey);
    // Alt pressed during a transform announces the duplication even without moving the pointer.
    this.editor?.setDuplicatingDrag(event.altKey);
    this.altHeld?.set(event.altKey);
    if (
      event.key === "Escape" &&
      !event.isComposing &&
      !this.recording() &&
      this.flyout()
    ) {
      this.flyout.set(null);
      event.preventDefault();
      return;
    }
    if (
      event.key === "Escape" &&
      !event.isComposing &&
      !this.recording() &&
      this.leaveMenus()
    ) {
      event.preventDefault();
      return;
    }
    if (event.key === "Escape" && this.paintPicker?.()) { this.paintPicker.set(null); event.preventDefault(); return; }
    // Enter and Space press the focused control of a header popover instead of running a command.
    if ((event.key === "Enter" || event.code === "Space") && event.target instanceof Element && event.target.closest(".account-menu")) return;
    if (event.code === "Space" && !event.isComposing) this.spaceHeld = true;
    this.updateZoomHold(event);
    const target = event.target as HTMLElement;
    if (
      event.isComposing ||
      this.about() ||
      this.reading?.() ||
      this.dialog() ||
      this.settings() ||
      this.spatial()
    )
      return;
    if (this.modelingOpen?.() && this.modelingView?.key(event)) { event.preventDefault(); return; }
    // A field keeps the keys that write in it; a command of the editor still runs, as it
    // does in Illustrator, and the text being written is committed before it does.
    if ((target?.closest('input,textarea,select,[contenteditable="true"]') && (writes(target) || !erases(event))) || this.textEditing()) {
      const editorCommand = this.editorCommand(event);
      if (!editorCommand) return;
      event.preventDefault();
      this.finishTextEditing();
      target?.blur?.();
      this.runCommand(editorCommand);
      return;
    }
    if (event.code === "Space") {
      this.spaceHeld = true;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        return;
      }
    }
    const command = matchShortcut(this.preferences.bindings(), event);
    // A list or a slider that had the focus gives it up, so that Ctrl+Z reaches the editor next.
    if (command === "remove" && target?.closest?.("input,select")) target.blur();
    // The tools of the page rest while the 3D workspace is open.
    if (!command || (this.modelingOpen?.() && !SHARED_COMMANDS.includes(command))) return;
    // The browser follows its own paste key with an event that carries what the clipboard holds.
    if (command === "paste" && !event.repeat && event.key.toLowerCase() === "v" && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey) return;
    event.preventDefault();
    if (command === "panHold") {
      // While the Pen is placing an anchor, Space moves the anchor instead of the view.
      if (this.editor.isEditingCurve()) { this.spaceHeld = true; return; }
      this.temporaryPan.set(true);
      this.panKey = event.code;
      return;
    }
    if (
      event.repeat &&
      ![
        "left",
        "right",
        "up",
        "down",
        "leftFast",
        "rightFast",
        "upFast",
        "downFast",
      ].includes(command)
    )
      return;
    if (command.startsWith("tool.")) {
      this.chooseTool(command.slice(5) as ToolId);
      return;
    }
    const action = this.commandActions();
    if (action[command]) action[command]();
    else if (
      ![
        "left",
        "right",
        "up",
        "down",
        "leftFast",
        "rightFast",
        "upFast",
        "downFast",
      ].includes(command)
    )
      this.runCommand(command);
    else {
      const amount = command.endsWith("Fast") ? 10 : 1;
      this.editor.nudge(
        command.startsWith("left")
          ? -amount
          : command.startsWith("right")
            ? amount
            : 0,
        command.startsWith("up")
          ? -amount
          : command.startsWith("down")
            ? amount
            : 0,
      );
    }
  }
  @HostListener("window:keyup", ["$event"]) keyUp(event: KeyboardEvent) {
    this.temporarySelect.set(event.ctrlKey);
    this.editor?.setDuplicatingDrag(event.altKey);
    this.altHeld?.set(event.altKey);
    if (event.code === "Space") this.spaceHeld = false;
    this.updateZoomHold(event);
    if (event.code === this.panKey) {
      this.temporaryPan.set(false);
      this.panKey = "";
    }
  }
  @HostListener("window:blur") resetInput() {
    this.dismissContext();
    this.dismissMenus();
    this.flyout.set(null);
    this.spaceHeld = false;
    this.zoomHold?.set(null);
    this.temporaryPan.set(false);
    this.temporarySelect.set(false);
    this.panKey = "";
    this.pointerCancel();
    this.cursorPoint.set(null);
  }
  /** The licence the build carries: its name and the SHA-256 of the LICENSE file, from the release data. */
  readonly licence = signal<{ name: string; sha256: string } | null>(null);
  async loadReleaseIndex() {
    try {
      const response = await fetch("/assets/changelog/index.json");
      if (!response.ok) throw new Error("Release notes unavailable");
      const data = await response.json();
      this.releases.set(data.entries);
      this.currentVersion.set(data.currentVersion);
      if (data.licence && typeof data.licence.sha256 === "string" && /^[0-9a-f]{64}$/.test(data.licence.sha256))
        this.licence.set({ name: String(data.licence.name ?? "LICENSE"), sha256: data.licence.sha256 });
      await this.selectVersion(
        new URLSearchParams(location.search).get("version") ??
          data.currentVersion,
        false,
      );
    } catch (error) {
      this.aboutError.set(
        error instanceof Error ? error.message : "Release notes unavailable",
      );
    }
  }
  async selectVersion(version: string, updateUrl = true) {
    this.chosenVersion.set(version);
    const entry = this.releases().find((r) => r.version === version);
    this.noteGroups.set([]);
    if (!entry) {
      this.aboutError.set("Unknown version. Select an available release.");
      return;
    }
    this.aboutError.set("");
    if (updateUrl)
      history.pushState(
        {},
        "",
        `/about?version=${encodeURIComponent(version)}`,
      );
    try {
      const response = await fetch(
        "/assets/changelog/" + encodeURIComponent(entry.markdown),
      );
      if (!response.ok) throw new Error("Release notes unavailable");
      const markdown = await response.text(),
        parts = markdown.split(/^## (.+)$/m),
        groups = [];
      for (let i = 1; i < parts.length; i += 2)
        groups.push({
          title: parts[i],
          items: parts[i + 1]
            .trim()
            .split("\n")
            .filter(Boolean)
            .map((line) => line.replace(/^- /, "")),
        });
      this.noteGroups.set(groups);
    } catch (error) {
      this.notify(error);
      this.aboutError.set("Release notes unavailable");
    }
  }
  /**
   * The reading screen: the legal documents (SC-0160) and the user guide (SC-0161), each at an
   * address of its own, so that the registration form can link to it. Their texts are separate
   * chunks, read when a page is opened.
   */
  readonly legalPages = LEGAL_PAGES;
  readonly reading = signal<ReadingPage | null>(null);
  readonly readingError = signal("");
  private readonly readingTexts = signal<Record<string, Record<ReadingPage, ReadingDocument>> | null>(null);
  readonly readingGroup = computed(() => LEGAL_PAGES.some(({ id }) => id === this.reading())
    ? { label: "Legal information", pages: LEGAL_PAGES } : { label: "Help", pages: GUIDE_PAGES });
  readonly readingDocument = computed(() => {
    const page = this.reading(), texts = this.readingTexts();
    return page && texts ? (texts[this.locale()] ?? texts["en"])[page] : null;
  });
  readonly readingDocuments = computed(() => {
    const found = this.readingDocument();
    return found ? [{ ...found, sections: found.sections.map(({ title, blocks }) => ({ title, blocks: blocks.map((block) =>
      typeof block === "string" ? { text: readingParts(block) } : "head" in block ? { table: block } : { list: block.map(readingParts) }) as
        { text?: ReturnType<typeof readingParts>; table?: { head: readonly string[]; rows: readonly (readonly string[])[] }; list?: ReturnType<typeof readingParts>[] }[] })) }] : [];
  });
  private showReading(page: ReadingPage | null) {
    this.reading.set(page);
    if (!page) return;
    this.about.set(false);
    // A link from the registration form brings the language of that form.
    const language = new URLSearchParams(location.search).get("lang");
    if (language === "en" || language === "es") this.locale.set(language);
    if (this.readingTexts()) return;
    this.readingError.set("");
    Promise.all([import("./legal-texts"), import("./guide-texts")]).then(
      ([{ LEGAL_TEXTS }, { GUIDE_TEXTS }]) => this.readingTexts.set({
        en: { ...LEGAL_TEXTS["en"], ...GUIDE_TEXTS["en"] }, es: { ...LEGAL_TEXTS["es"], ...GUIDE_TEXTS["es"] } }),
      () => this.readingError.set("The document could not be loaded. Check the connection and try again."));
  }
  openReading(page: ReadingPage) {
    this.dismissContext();
    history.pushState({}, "", READING_PAGES.find(({ id }) => id === page)!.path);
    this.showReading(page);
  }
  /** A plain click stays in the studio; one that asks for a new tab follows the address. */
  followReading(event: MouseEvent, page: ReadingPage) {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    this.openReading(page);
  }
  closeReading() {
    this.reading.set(null);
    history.pushState({}, "", "/");
  }
  openAbout() {
    this.dismissContext();
    this.about.set(true);
    void this.selectVersion(this.currentVersion());
  }
  closeAbout() {
    this.about.set(false);
    history.pushState({}, "", "/");
  }
  /** Follows the browser, since Escape also leaves the full screen. */
  @HostListener("document:fullscreenchange") fullscreenChanged() {
    this.fullscreen.set(!!window.document.fullscreenElement);
  }
  async toggleFullscreen(): Promise<void> {
    try {
      if (window.document.fullscreenElement) await window.document.exitFullscreen();
      else await window.document.documentElement.requestFullscreen();
    } catch {
      this.editor.status.set(this.t("The browser did not allow the full screen."));
    }
  }
  @HostListener("window:popstate") route() {
    this.dismissContext();
    this.about.set(location.pathname === "/about");
    this.showReading(readingPage(location.pathname));
    if (this.about())
      void this.selectVersion(
        new URLSearchParams(location.search).get("version") ??
          this.currentVersion(),
        false,
      );
  }
  /** A signed-in user stores with their own session; without one, the operator's API token of a local server. */
  readonly serverAccount = computed(() => this.session.state() === "signed-in");
  async serverRequest(path: string, method = "GET", body?: unknown) {
    const response = this.serverAccount() ? await this.session.request("/api/" + path, { method, ...(body ? { body: JSON.stringify(body) } : {}) }) : await fetch("/api/" + path, {
      method,
      headers: {
        Authorization: "Bearer " + this.apiToken(),
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response) throw new Error(this.t("The server is unreachable."));
    if (!response.ok)
      throw new Error(
        response.status === 401
          ? this.serverAccount() ? this.t("Your sign-in has ended; sign in again.") : "Enter the local API token from your environment file."
          : response.status === 507
            ? this.t("There is no room left for your projects on the server; delete one first.")
            : `Server request failed (${response.status}).`,
      );
    return response.status === 204 ? null : response.json();
  }
  async refreshProjects() {
    try {
      this.projects.set(await this.serverRequest("projects"));
      this.editor.status.set(this.t(this.serverAccount() ? "Your projects on the server are up to date" : "Connected to local document service"));
    } catch (error) {
      this.notify(error);
    }
  }
  async saveServer() {
    try {
      await this.serverRequest("projects", "POST", this.editor.document());
      this.editor.markSaved();
      await this.refreshProjects();
      this.editor.status.set(this.t(this.serverAccount() ? "Project saved to your account" : "Project saved to local server"));
    } catch (error) {
      this.notify(error);
    }
  }
  deleteServer(project: { id: string; name: string }) {
    this.confirmation.set({ title: this.t("Delete the saved project?"), message: `${project.name}. ${this.t("It is deleted from the server and cannot be recovered; an open copy stays open.")}`,
      action: this.t("Delete"), deletes: true, run: () => { void this.removeServer(project.id); } });
  }
  async removeServer(id: string) {
    try {
      await this.serverRequest("projects/" + encodeURIComponent(id), "DELETE");
      await this.refreshProjects();
    } catch (error) {
      this.notify(error);
    }
  }
  async openServer(id: string) {
    try {
      const doc = await this.serverRequest(
        "projects/" + encodeURIComponent(id),
      );
      this.editor.openDocument(JSON.stringify(doc));
      this.dialog.set(false);
      this.fit();
    } catch (error) {
      this.notify(error);
    }
  }
  async spatialPreview() {
    this.spatial.set(true);
    this.spatialParallax.set(false);
    try {
      const { createSpatialPreview } = await import("./spatial");
      requestAnimationFrame(async () => {
        try {
          if (this.spatialHost) {
            const view = await createSpatialPreview(
              this.spatialHost.nativeElement,
              this.editor.document(),
              this.editor.renderer,
            );
            if (this.spatial()) {
              this.spatialView = view;
              view.parallax(this.spatialParallax());
            } else view.dispose();
          }
        } catch (error) {
          this.notify(error);
          this.closeSpatial();
        }
      });
    } catch (error) {
      this.notify(error);
      this.closeSpatial();
    }
  }
  toggleParallax() {
    const enabled = !this.spatialParallax();
    this.spatialParallax.set(enabled);
    this.spatialView?.parallax(enabled);
  }
  closeSpatial() {
    this.spatialView?.dispose();
    this.spatialView = undefined;
    this.spatial.set(false);
    this.spatialParallax.set(false);
  }
}
