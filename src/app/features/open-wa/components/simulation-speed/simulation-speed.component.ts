import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';

import { BroadcastJobDetail, SimulationChanges, SimulationConfig } from '../../models/broadcast.model';
import { estimateSeconds, formatDuration, windowDays } from '../../utils/broadcast-plan';
import { DEFAULT_SIMULATION, isSimulationValid } from '../../utils/simulation';
import { SimulationFormComponent } from '../simulation-form/simulation-form.component';
import { SpeedToggleComponent } from '../speed-toggle/speed-toggle.component';

/** Valores editables en el panel (la velocidad va aparte porque aplica al instante). */
interface Draft {
  config: SimulationConfig;
  baseSeconds: number;
  jitterSeconds: number;
}

/**
 * Panel de una simulación en curso: cambia su velocidad y sus valores sin crear otro envío, y calcula cuánto
 * tardaría el mismo envío en producción (con los valores sin acelerar, la franja y el tiempo real del worker).
 */
@Component({
  selector: 'app-simulation-speed',
  imports: [
    FormsModule,
    MatButtonModule,
    MatCardModule,
    MatExpansionModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    SimulationFormComponent,
    SpeedToggleComponent,
  ],
  templateUrl: './simulation-speed.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SimulationSpeedComponent {
  readonly job = input.required<BroadcastJobDetail>();
  /** Segundos por minuto que trabaja el worker en los envíos reales. */
  readonly workerSeconds = input.required<number>();
  /** El envío aún puede avanzar: se muestran los controles. */
  readonly editable = input(true);
  readonly busy = input(false);
  readonly changed = output<SimulationChanges>();

  private readonly config = computed((): SimulationConfig => ({ ...DEFAULT_SIMULATION, ...this.job().simulation }));
  protected readonly speed = computed(() => this.config().speed);

  /** Texto para que el borrador solo se reinicie si los valores cambian, no con cada actualización del envío. */
  private readonly saved = computed(() =>
    JSON.stringify({
      config: { ...this.config(), speed: 1 },
      baseSeconds: this.job().base_delay_ms / 1000,
      jitterSeconds: this.job().jitter_ms / 1000,
    } satisfies Draft),
  );
  protected readonly draft = linkedSignal(() => JSON.parse(this.saved()) as Draft);
  protected readonly dirty = computed(() => JSON.stringify(this.draft()) !== this.saved());
  protected readonly valid = computed(() => {
    const { config, baseSeconds, jitterSeconds } = this.draft();
    return isSimulationValid(config) && isDelay(baseSeconds) && isDelay(jitterSeconds);
  });

  // Estimación de producción (por defecto, tantos teléfonos como sesiones virtuales).
  private readonly virtualSessions = computed(() => this.config().sessions);
  protected readonly phones = linkedSignal(() => this.virtualSessions());
  protected readonly production = computed(() => {
    const job = this.job();
    const phones = this.phones();
    if (!Number.isInteger(phones) || phones < 1) {
      return null;
    }
    const seconds = estimateSeconds(
      job.total,
      phones,
      job.base_delay_ms / 1000,
      job.jitter_ms / 1000,
      this.config().response_ms / 1000,
      this.workerSeconds(),
    );
    return { duration: formatDuration(seconds), days: windowDays(seconds, job.window_start, job.window_end) };
  });

  protected patch(changes: Partial<Draft>): void {
    this.draft.update((draft) => ({ ...draft, ...changes }));
  }

  protected apply(): void {
    const { config, baseSeconds, jitterSeconds } = this.draft();
    const { speed: _, ...values } = config;
    this.changed.emit({ ...values, base_delay_ms: Math.round(baseSeconds * 1000), jitter_ms: Math.round(jitterSeconds * 1000) });
  }
}

function isDelay(seconds: number): boolean {
  return typeof seconds === 'number' && seconds >= 0 && seconds <= 600;
}
