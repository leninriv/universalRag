import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';

import { apiStatusView } from '../../utils/api-status';

/** Estado de una API de WhatsApp: verde si la sesión está conectada, rojo si no. */
@Component({
  selector: 'app-api-status-chip',
  imports: [MatChipsModule, MatIconModule],
  template: `
    <mat-chip [class.app-chip-success]="view().tone === 'ok'" [class.app-chip-error]="view().tone !== 'ok'" disableRipple>
      <mat-icon matChipAvatar>{{ view().icon }}</mat-icon>
      {{ view().label }}
    </mat-chip>
  `,
  host: { class: 'inline-block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ApiStatusChipComponent {
  readonly status = input.required<string>();

  protected readonly view = computed(() => apiStatusView(this.status()));
}
