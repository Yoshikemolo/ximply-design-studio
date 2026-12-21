import { Component, computed, input, output } from "@angular/core";
import type { View3D } from "../../../../packages/domain/src/scene3d";
import { ViewAxis, axisView, orbitView, viewAxes } from "../../../../packages/domain/src/view3d";
import { translate } from "./i18n";

const SIZE = 76, REACH = 27;
/** The colours of the axes, as every 3D program draws them: x red, y green, z blue. */
const COLOURS: Record<string, string> = { x: "#e5484d", y: "#46a758", z: "#3e7bfa" };

/**
 * The navigation gizmo (SC-0172): drag it to turn the point of view of a 3D object, click an axis
 * to look along it, or use the arrow keys. It reports each view as it goes, and the last one done.
 * Drawn from the view in the template, as the viewport draws its own handles: it is not an icon.
 */
@Component({
  selector: "xds-view-gizmo",
  standalone: true,
  template: `
    <svg [attr.viewBox]="'0 0 ' + size + ' ' + size" [attr.width]="size" [attr.height]="size" role="slider" tabindex="0" [attr.aria-label]="t('Turn the point of view')" aria-valuetext=""
      [attr.aria-description]="t('Drag, click an axis or use the arrow keys')" (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up($event)" (pointercancel)="cancel()" (keydown)="key($event)">
      <circle class="gizmo-ground" [attr.cx]="half" [attr.cy]="half" [attr.r]="half - 1"></circle>
      @for (item of axes(); track item.axis) {
        @let negative = item.axis.startsWith('-');
        @if (!negative) {<line [attr.x1]="half" [attr.y1]="half" [attr.x2]="half + item.x * reach" [attr.y2]="half + item.y * reach" [attr.stroke]="colour(item.axis)" stroke-width="2" stroke-linecap="round"></line>}
        <g class="gizmo-axis" [attr.data-axis]="item.axis" [style.opacity]="item.depth > 0.35 ? 0.55 : 1">
          <circle [attr.cx]="half + item.x * reach" [attr.cy]="half + item.y * reach" [attr.r]="negative ? 6 : 8" [attr.fill]="negative ? 'var(--panel)' : colour(item.axis)" [attr.stroke]="colour(item.axis)" stroke-width="1.5"><title>{{ t('Look along') }} {{ item.axis.toUpperCase() }}</title></circle>
          @if (!negative) {<text [attr.x]="half + item.x * reach" [attr.y]="half + item.y * reach + 3.5" text-anchor="middle">{{ item.axis.toUpperCase() }}</text>}
        </g>
      }
    </svg>`,
  host: { class: "view-gizmo" },
})
export class ViewGizmoComponent {
  readonly view = input.required<View3D>();
  readonly locale = input("en");
  readonly turn = output<{ view: View3D; done: boolean }>();
  readonly size = SIZE;
  readonly half = SIZE / 2;
  readonly reach = REACH;
  readonly axes = computed(() => viewAxes(this.view()));
  private drag?: { x: number; y: number; start: View3D; moved: boolean; axis: ViewAxis | null };
  t(text: string) { return translate(text, this.locale()); }
  colour(axis: string) { return COLOURS[axis.replace("-", "")]; }
  down(event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
    const axis = (event.target as Element).closest?.("[data-axis]")?.getAttribute("data-axis") as ViewAxis | null;
    this.drag = { x: event.clientX, y: event.clientY, start: this.view(), moved: false, axis };
  }
  move(event: PointerEvent) {
    const drag = this.drag;
    if (!drag) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    drag.moved = true;
    // The object follows the hand: the eye goes the other way round it.
    this.turn.emit({ view: orbitView(drag.start, -dx * 0.8, dy * 0.8), done: false });
  }
  up(event: PointerEvent) {
    const drag = this.drag;
    if (!drag) return;
    this.drag = undefined;
    event.stopPropagation();
    if (drag.moved) this.turn.emit({ view: orbitView(drag.start, -(event.clientX - drag.x) * 0.8, (event.clientY - drag.y) * 0.8), done: true });
    else if (drag.axis) this.turn.emit({ view: axisView(drag.start, drag.axis), done: true });
  }
  cancel() {
    const drag = this.drag;
    this.drag = undefined;
    if (drag?.moved) this.turn.emit({ view: drag.start, done: true });
  }
  key(event: KeyboardEvent) {
    const step = event.shiftKey ? 5 : 15, turns: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const turn = turns[event.key];
    if (!turn) return;
    event.preventDefault();
    event.stopPropagation();
    this.turn.emit({ view: orbitView(this.view(), turn[0], turn[1]), done: true });
  }
}
