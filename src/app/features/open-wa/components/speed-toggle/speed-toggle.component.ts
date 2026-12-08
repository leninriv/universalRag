import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';

import { SPEEDS } from '../../utils/simulation';

/** Velocidad de una simulación: x1, x2, x5, x10 o máximo. Solo acelera la prueba. */
@Component({
  selector: 'app-speed-toggle',
  imports: [MatButtonToggleModule],
  template: `
    <mat-button-toggle-group aria-label="Velocidad de la prueba" [value]="speed()" [disabled]="disabled()" (change)="speed.set($event.value)">
      @for (option of speeds; track option.value) {
        <mat-button-toggle [value]="option.value">{{ option.label }}</mat-button-toggle>
      }
    </mat-button-toggle-group>
  `,
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SpeedToggleComponent {
  readonly speed = model(1);
  readonly disabled = input(false);

  protected readonly speeds = SPEEDS;
}
