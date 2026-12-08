import { ChangeDetectionStrategy, Component, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';

import { SimulationConfig } from '../../models/broadcast.model';
import { DEFAULT_SIMULATION, MAX_RESPONSE_MS, MAX_VIRTUAL_SESSIONS } from '../../utils/simulation';

/** Opciones de un envío de prueba: sesiones virtuales, demora de respuesta y mezcla de resultados. */
@Component({
  selector: 'app-simulation-form',
  imports: [FormsModule, MatFormFieldModule, MatIconModule, MatInputModule],
  templateUrl: './simulation-form.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SimulationFormComponent {
  readonly value = model<SimulationConfig>(DEFAULT_SIMULATION);

  protected readonly maxSessions = MAX_VIRTUAL_SESSIONS;
  protected readonly maxResponseSeconds = MAX_RESPONSE_MS / 1000;

  protected patch(changes: Partial<SimulationConfig>): void {
    this.value.update((value) => ({ ...value, ...changes }));
  }

  protected setResponseSeconds(seconds: number): void {
    this.patch({ response_ms: Math.round(seconds * 1000) });
  }
}
