import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';

import { jobStatusView, messageStatusView } from '../../utils/broadcast-status';

/** Estado de un envío (`kind="job"`) o de uno de sus mensajes (`kind="message"`): etiqueta, ícono y color. */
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
  readonly status = input.required<string>();
  readonly kind = input<'job' | 'message'>('message');

  protected readonly view = computed(() =>
    this.kind() === 'job' ? jobStatusView(this.status()) : messageStatusView(this.status()),
  );
}
