import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from "@angular/core";
import type { Material3D } from "../../../../packages/domain/src/scene3d";
import { plainColor } from "../../../../packages/domain/src/material-graph";
import { ModelingService } from "./modeling.service";

/** A material on a ball, drawn when it is first shown and again a moment after it changes. Its colour stands in until then. */
@Component({
  selector: "xds-material-picture",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (source(); as picture) {<img [src]="picture" alt="" draggable="false" />} @else {<span class="material-waiting" [style.--swatch]="tone()"></span>}`,
})
export class MaterialPictureComponent {
  private readonly modeling = inject(ModelingService);
  readonly material = input.required<Material3D>();
  /** The name of a ready material, whose picture is kept in the browser. */
  readonly keep = input("");
  readonly source = signal("");
  readonly tone = computed(() => { const { graph, color } = this.material(); return (graph && plainColor(graph)) || color; });
  constructor() {
    effect((onCleanup) => {
      const material = this.material();
      let wanted = true;
      const timer = setTimeout(() => void this.modeling.swatch(material, untracked(this.keep)).then((source) => { if (wanted) this.source.set(source); }, () => undefined), untracked(this.source) ? 150 : 0);
      onCleanup(() => { wanted = false; clearTimeout(timer); });
    });
  }
}
