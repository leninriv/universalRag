import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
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
import { WhatsappApi } from '../../models/whatsapp-api.model';
import { WhatsappApiService } from '../../services/whatsapp-api.service';
import { canSend } from '../../utils/api-status';
import { WHATSAPP_ICON_SVG } from '../../utils/whatsapp-icon';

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

  protected readonly columns = ['name', 'status', 'checked', 'enabled', 'actions'];
  protected readonly skeletonRows = [35, 28, 40];
  protected readonly canSend = canSend;
  /** Id de la sesión que se está eliminando (su botón queda deshabilitado). */
  protected readonly removing = signal<string | null>(null);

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
      .subscribe(() => this.service.refresh());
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
