import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';

import { SIMULATION_VIEW, jobStatusView, messageStatusView } from '../../utils/broadcast-status';
import { resultView } from '../../utils/session-board';

/**
 * Estado de un envío (`kind="job"`) o de uno de sus mensajes (`kind="message"`): etiqueta, ícono y color.
 * `kind="simulation"` marca los envíos de prueba (sin `status`) y `kind="result"` el de un intento en el tablero
 * en vivo (`queued` = se reintentará).
 */
@Component({
  selector: 'app-status-chip',
  imports: [MatChipsModule, MatIconModule],
  template: `
    <mat-chip [class.app-chip-error]="view().tone === 'error'" [highlighted]="view().tone === 'ok'" disableRipple>
      <mat-icon matChipAvatar>{{ view().icon }}</mat-icon>
      {{ view().label }}
    </mat-chip>
  `,
  host: { class: 'inline-block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatusChipComponent {
  readonly status = input('');
  readonly kind = input<'job' | 'message' | 'simulation' | 'result'>('message');

  protected readonly view = computed(() => {
    if (this.kind() === 'simulation') {
      return SIMULATION_VIEW;
    }
    if (this.kind() === 'job') {
      return jobStatusView(this.status());
    }
    // Mientras se envía, `sending` es igual en un mensaje y en un intento.
    return this.kind() === 'result' ? resultView(this.status()) : messageStatusView(this.status());
  });
}
