import { ChangeDetectionStrategy, Component, computed, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { RouterLink } from '@angular/router';

import { WhatsappApi, WhatsappSettings } from '../../models/whatsapp-api.model';
import { canSend } from '../../utils/api-status';
import { estimateSeconds, formatDuration } from '../../utils/broadcast-plan';
import { ApiStatusChipComponent } from '../api-status-chip/api-status-chip.component';

/**
 * Paso "APIs y ritmo" del envío: qué APIs participan (solo las conectadas) y cuánto espera cada una entre
 * mensajes (base + aleatorio), con una estimación de duración.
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
  readonly baseSeconds = model(8);
  readonly jitterSeconds = model(7);
  readonly toggled = output<string>();

  protected readonly enabledApis = computed(() => this.apis().filter((api) => api.enabled));
  protected readonly estimate = computed(() =>
    formatDuration(estimateSeconds(this.count(), this.selected().size, this.baseSeconds(), this.jitterSeconds())),
  );
  protected readonly canSend = canSend;
}
