import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule, MatIconRegistry } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTableModule } from '@angular/material/table';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DomSanitizer } from '@angular/platform-browser';
import { filter, interval } from 'rxjs';

import { httpErrorMessage } from '../../../../core/utils/http-error';
import { TopbarContentDirective } from '../../../../layout/topbar/topbar-content.directive';
import { ConfirmDialogComponent, ConfirmDialogData } from '../../../../shared/components/confirm-dialog/confirm-dialog.component';
import { ApiStatusChipComponent } from '../../components/api-status-chip/api-status-chip.component';
import { OpenWaTabsComponent } from '../../components/open-wa-tabs/open-wa-tabs.component';
import { SendSettingsFormComponent } from '../../components/send-settings-form/send-settings-form.component';
import { SessionDialogComponent } from '../../components/session-dialog/session-dialog.component';
import { KeepAliveResult, WhatsappApi } from '../../models/whatsapp-api.model';
import { WhatsappApiService } from '../../services/whatsapp-api.service';
import { canSend, daysToExpiry, keepAliveCooldownMs } from '../../utils/api-status';
import { WHATSAPP_ICON_SVG } from '../../utils/whatsapp-icon';

/** Texto con el resultado de un keep-alive lanzado a mano. */
function keepAliveSummary(result: KeepAliveResult): string {
  if (result.skipped === 'not_enough_sessions') {
    return 'Se necesitan al menos 2 sesiones conectadas.';
  }
  if (result.skipped) {
    return 'No había nada que enviar.';
  }
  const parts = [`${result.sent ?? 0} enviados`];
  if (result.failed) {
    parts.push(`${result.failed} con error`);
  }
  if (result.pending) {
    parts.push(`${result.pending} pendientes: continuarán en la siguiente hora`);
  }
  return `Keep-alive: ${parts.join(', ')}.`;
}

/** Cada cuánto se vuelve a pedir a OpenWA la lista de sesiones mientras la pantalla está abierta. */
const REFRESH_EVERY_MS = 45_000;

/** Sesiones del servidor OpenWA (conectadas o no): estado, alta con QR, baja de las no conectadas y ajustes de envío. */
@Component({
  selector: 'app-apis-page',
  imports: [
    DatePipe,
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSlideToggleModule,
    MatTableModule,
    MatTooltipModule,
    TopbarContentDirective,
    ApiStatusChipComponent,
    OpenWaTabsComponent,
    SendSettingsFormComponent,
  ],
  templateUrl: './apis-page.component.html',
  host: { class: 'block h-full overflow-y-auto' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ApisPageComponent {
  protected readonly service = inject(WhatsappApiService);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);

  protected readonly columns = ['name', 'status', 'activity', 'enabled', 'actions'];
  protected readonly skeletonRows = [35, 28, 40];
  protected readonly canSend = canSend;
  protected readonly daysToExpiry = daysToExpiry;
  /** Id de la sesión que se está eliminando (su botón queda deshabilitado). */
  protected readonly removing = signal<string | null>(null);
  /** Hora actual, para el enfriamiento del keep-alive manual (se actualiza con cada refresco). */
  private readonly now = signal(Date.now());
  protected readonly connectedCount = computed(() => this.service.apis().filter((api) => canSend(api.status)).length);
  protected readonly cooldownMinutes = computed(() =>
    Math.ceil(keepAliveCooldownMs(this.service.settings()?.keepalive_manual_at, this.now()) / 60_000),
  );
  protected readonly canKeepAlive = computed(
    () => this.connectedCount() >= 2 && this.cooldownMinutes() === 0 && !this.service.keepAliveRunning(),
  );
  protected readonly keepAliveHint = computed(() => {
    if (this.connectedCount() < 2) {
      return 'Se necesitan al menos 2 sesiones conectadas.';
    }
    return this.cooldownMinutes() > 0
      ? `Disponible de nuevo en ${this.cooldownMinutes()} min.`
      : 'Cada sesión conectada envía un saludo a la siguiente para mantenerlas activas.';
  });

  constructor() {
    inject(MatIconRegistry).addSvgIconLiteral('whatsapp', inject(DomSanitizer).bypassSecurityTrustHtml(WHATSAPP_ICON_SVG));
    this.service.loadSettings();
    // La lista de sesiones se pide a OpenWA al abrir la pantalla y cada tanto.
    this.service.refresh();
    interval(REFRESH_EVERY_MS)
      .pipe(
        filter(() => !document.hidden),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe(() => {
        this.now.set(Date.now());
        this.service.refresh();
      });
  }

  /** Lanza a mano el keep-alive: evita que OpenWA caduque las sesiones y que WhatsApp las bloquee por inactividad. */
  protected keepAlive(): void {
    this.dialog
      .open<ConfirmDialogComponent, ConfirmDialogData, boolean>(ConfirmDialogComponent, {
        data: {
          title: '¿Mantener las sesiones activas?',
          message:
            `Cada una de las ${this.connectedCount()} sesiones conectadas enviará un saludo corto a la siguiente. ` +
            'Tarda alrededor de un minuto y solo se puede lanzar una vez cada 30 minutos.',
          confirmLabel: 'Lanzar',
        },
      })
      .afterClosed()
      .pipe(filter(Boolean))
      .subscribe(() => {
        this.service.keepAlive().subscribe({
          next: (result) => {
            this.now.set(Date.now());
            this.snackBar.open(keepAliveSummary(result), 'Cerrar', { duration: 7000 });
          },
          error: (error: unknown) => {
            this.now.set(Date.now());
            this.snackBar.open(httpErrorMessage(error, 'No se pudo lanzar el keep-alive.'), 'Cerrar', { duration: 6000 });
          },
        });
      });
  }

  protected add(): void {
    this.dialog.open(SessionDialogComponent, { width: '26rem', maxWidth: '95vw' });
  }

  protected toggle(api: WhatsappApi, enabled: boolean): void {
    this.service.update(api.id, { enabled }).subscribe({
      error: (error: unknown) => {
        // Se vuelve a pintar el interruptor con el valor real.
        this.service.refresh();
        this.snackBar.open(httpErrorMessage(error, 'No se pudo actualizar la sesión.'), 'Cerrar', { duration: 5000 });
      },
    });
  }

  /** Solo se ofrece para las sesiones que no están conectadas; el servidor lo vuelve a comprobar. */
  protected remove(api: WhatsappApi): void {
    this.dialog
      .open<ConfirmDialogComponent, ConfirmDialogData, boolean>(ConfirmDialogComponent, {
        data: {
          title: '¿Eliminar sesión?',
          message: `Se eliminará «${api.name}» de esta lista y del servidor OpenWA. No se puede deshacer.`,
          confirmLabel: 'Eliminar',
          destructive: true,
        },
      })
      .afterClosed()
      .pipe(filter(Boolean))
      .subscribe(() => {
        this.removing.set(api.id);
        this.service.remove(api.id).subscribe({
          next: () => this.removing.set(null),
          error: (error: unknown) => {
            this.removing.set(null);
            // Si se conectó mientras tanto, el servidor lo rechaza: se trae su estado actual.
            this.service.refresh();
            this.snackBar.open(httpErrorMessage(error, 'No se pudo eliminar la sesión.'), 'Cerrar', { duration: 5000 });
          },
        });
      });
  }
}
