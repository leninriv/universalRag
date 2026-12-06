import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTableModule } from '@angular/material/table';
import { MatTooltipModule } from '@angular/material/tooltip';
import { filter, interval } from 'rxjs';

import { httpErrorMessage } from '../../../../core/utils/http-error';
import { TopbarContentDirective } from '../../../../layout/topbar/topbar-content.directive';
import { ConfirmDialogComponent, ConfirmDialogData } from '../../../../shared/components/confirm-dialog/confirm-dialog.component';
import { ApiFormDialogComponent, ApiFormDialogData } from '../../components/api-form-dialog/api-form-dialog.component';
import { ApiStatusChipComponent } from '../../components/api-status-chip/api-status-chip.component';
import { OpenWaTabsComponent } from '../../components/open-wa-tabs/open-wa-tabs.component';
import { SendSettingsFormComponent } from '../../components/send-settings-form/send-settings-form.component';
import { WhatsappApi } from '../../models/whatsapp-api.model';
import { WhatsappApiService } from '../../services/whatsapp-api.service';

/** Cada cuánto se consulta a OpenWA el estado de las sesiones mientras la pantalla está abierta. */
const REFRESH_EVERY_MS = 45_000;

/** APIs de WhatsApp registradas: alta, edición, baja, estado de cada sesión y ajustes de envío. */
@Component({
  selector: 'app-apis-page',
  imports: [
    DatePipe,
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    MatMenuModule,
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

  constructor() {
    this.service.load();
    this.service.loadSettings();
    // El listado sale de la base de datos; el estado real se consulta a OpenWA al abrir y cada tanto.
    this.service.refresh();
    interval(REFRESH_EVERY_MS)
      .pipe(
        filter(() => !document.hidden),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe(() => this.service.refresh());
  }

  protected add(): void {
    this.dialog.open<ApiFormDialogComponent, ApiFormDialogData, WhatsappApi>(ApiFormDialogComponent, {
      data: {},
      width: '32rem',
      maxWidth: '95vw',
    });
  }

  protected edit(api: WhatsappApi): void {
    this.dialog.open<ApiFormDialogComponent, ApiFormDialogData, WhatsappApi>(ApiFormDialogComponent, {
      data: { api },
      width: '32rem',
      maxWidth: '95vw',
    });
  }

  protected toggle(api: WhatsappApi, enabled: boolean): void {
    this.service.update(api.id, { enabled }).subscribe({
      error: (error: unknown) => {
        // Se vuelve a pintar el interruptor con el valor real.
        this.service.load();
        this.snackBar.open(httpErrorMessage(error, 'No se pudo actualizar la API.'), 'Cerrar', { duration: 5000 });
      },
    });
  }

  protected remove(api: WhatsappApi): void {
    this.dialog
      .open<ConfirmDialogComponent, ConfirmDialogData, boolean>(ConfirmDialogComponent, {
        data: {
          title: '¿Eliminar API?',
          message: `Se eliminará «${api.name}». Los envíos en curso dejarán de usarla.`,
          confirmLabel: 'Eliminar',
          destructive: true,
        },
      })
      .afterClosed()
      .pipe(filter(Boolean))
      .subscribe(() =>
        this.service.remove(api.id).subscribe({
          error: (error: unknown) =>
            this.snackBar.open(httpErrorMessage(error, 'No se pudo eliminar la API.'), 'Cerrar', { duration: 5000 }),
        }),
      );
  }
}
