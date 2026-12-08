import { ChangeDetectionStrategy, Component, computed, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { RouterLink } from '@angular/router';

import { WhatsappApi, WhatsappSettings } from '../../models/whatsapp-api.model';
import { canSend } from '../../utils/api-status';
import { DEFAULT_WORKER_SECONDS, estimateSeconds, formatDuration } from '../../utils/broadcast-plan';
import { SIMULATION_WORKER_SECONDS, accelerate } from '../../utils/simulation';
import { ApiStatusChipComponent } from '../api-status-chip/api-status-chip.component';

/**
 * Paso "APIs y ritmo" del envío: qué APIs participan (solo las conectadas) y cuánto espera cada una entre
 * mensajes (base + aleatorio), con una estimación de duración. En una simulación (`virtualSessions`) no se
 * eligen APIs ni aplica la franja horaria.
 */
@Component({
  selector: 'app-send-plan',
  imports: [FormsModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule, RouterLink, ApiStatusChipComponent],
  templateUrl: './send-plan.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SendPlanComponent {
  readonly apis = input.required<WhatsappApi[]>();
  readonly settings = input<WhatsappSettings | null>(null);
  /** Mensajes a enviar. */
  readonly count = input.required<number>();
  /** Ids de las APIs elegidas (solo conectadas). */
  readonly selected = input.required<ReadonlySet<string>>();
  /** Sesiones virtuales de un envío de prueba; `null` = envío real. */
  readonly virtualSessions = input<number | null>(null);
  /** Velocidad y demora de respuesta de la prueba. */
  readonly speed = input(1);
  readonly responseSeconds = input(1);
  readonly baseSeconds = model(8);
  readonly jitterSeconds = model(7);
  readonly toggled = output<string>();

  protected readonly enabledApis = computed(() => this.apis().filter((api) => api.enabled));
  /** APIs (o sesiones virtuales) que se repartirán los mensajes. */
  protected readonly senders = computed(() => this.virtualSessions() ?? this.selected().size);
  protected readonly estimate = computed(() => {
    const virtual = this.virtualSessions() !== null;
    const speed = virtual ? this.speed() : 1;
    return formatDuration(
      estimateSeconds(
        this.count(),
        this.senders(),
        accelerate(this.baseSeconds(), speed),
        accelerate(this.jitterSeconds(), speed),
        virtual ? accelerate(this.responseSeconds(), speed) : undefined,
        virtual ? SIMULATION_WORKER_SECONDS : (this.settings()?.worker_budget_seconds ?? DEFAULT_WORKER_SECONDS),
      ),
    );
  });
  protected readonly canSend = canSend;
}
