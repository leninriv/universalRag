import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';

import { httpErrorMessage } from '../../../../core/utils/http-error';
import { WhatsappApiService } from '../../services/whatsapp-api.service';

const FALLBACK_TIME_ZONES = ['America/Guayaquil', 'America/Bogota', 'America/Lima', 'America/Mexico_City', 'UTC'];

/**
 * Ritmo y franja de envío por defecto: espera base + aleatorio (en segundos) entre mensajes de una misma API
 * y horario diario en que se envía, más los segundos por minuto que trabaja el worker. Cada envío puede cambiar
 * el ritmo; la franja y el tiempo del worker son globales.
 */
@Component({
  selector: 'app-send-settings-form',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    MatSlideToggleModule,
  ],
  templateUrl: './send-settings-form.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SendSettingsFormComponent {
  private readonly service = inject(WhatsappApiService);
  private readonly snackBar = inject(MatSnackBar);

  protected readonly baseSeconds = signal(8);
  protected readonly jitterSeconds = signal(7);
  protected readonly windowStart = signal('08:00');
  protected readonly windowEnd = signal('20:00');
  protected readonly timezone = signal('America/Guayaquil');
  protected readonly workerSeconds = signal(20);
  protected readonly keepAliveEnabled = signal(true);
  protected readonly keepAliveDays = signal(13);

  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly timeZones = computed(() => {
    const zones =
      'supportedValuesOf' in Intl ? (Intl as unknown as { supportedValuesOf(key: string): string[] }).supportedValuesOf('timeZone') : [];
    const list = zones.length ? zones : FALLBACK_TIME_ZONES;
    return list.includes(this.timezone()) ? list : [this.timezone(), ...list];
  });
  protected readonly valid = computed(
    () =>
      Number.isInteger(this.baseSeconds()) &&
      this.baseSeconds() >= 1 &&
      this.baseSeconds() <= 600 &&
      Number.isInteger(this.jitterSeconds()) &&
      this.jitterSeconds() >= 0 &&
      this.jitterSeconds() <= 600 &&
      Number.isInteger(this.workerSeconds()) &&
      this.workerSeconds() >= 5 &&
      this.workerSeconds() <= 30 &&
      Number.isInteger(this.keepAliveDays()) &&
      this.keepAliveDays() >= 3 &&
      this.keepAliveDays() <= 14 &&
      this.windowStart() !== '' &&
      this.windowEnd() !== '',
  );

  constructor() {
    // Carga los valores guardados cuando llegan.
    effect(() => {
      const settings = this.service.settings();
      if (settings) {
        untracked(() => {
          this.baseSeconds.set(settings.base_delay_ms / 1000);
          this.jitterSeconds.set(settings.jitter_ms / 1000);
          this.windowStart.set(settings.window_start);
          this.windowEnd.set(settings.window_end);
          this.timezone.set(settings.timezone);
          this.workerSeconds.set(settings.worker_budget_seconds ?? 20);
          this.keepAliveEnabled.set(settings.keepalive_enabled ?? true);
          this.keepAliveDays.set(settings.keepalive_after_days ?? 13);
        });
      }
    });
  }

  protected save(): void {
    if (!this.valid() || this.saving()) {
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    this.service
      .updateSettings({
        base_delay_ms: this.baseSeconds() * 1000,
        jitter_ms: this.jitterSeconds() * 1000,
        window_start: this.windowStart(),
        window_end: this.windowEnd(),
        timezone: this.timezone(),
        worker_budget_seconds: this.workerSeconds(),
        keepalive_enabled: this.keepAliveEnabled(),
        keepalive_after_days: this.keepAliveDays(),
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.snackBar.open('Configuración guardada', 'Cerrar', { duration: 3000 });
        },
        error: (error: unknown) => {
          this.error.set(httpErrorMessage(error, 'No se pudo guardar la configuración.'));
          this.saving.set(false);
        },
      });
  }
}
