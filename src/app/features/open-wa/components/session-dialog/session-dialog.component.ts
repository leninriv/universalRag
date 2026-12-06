import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { EMPTY, catchError, exhaustMap, takeWhile, timer } from 'rxjs';

import { httpErrorMessage } from '../../../../core/utils/http-error';
import { WhatsappApi } from '../../models/whatsapp-api.model';
import { WhatsappApiService } from '../../services/whatsapp-api.service';
import { canSend } from '../../utils/api-status';
import { ApiStatusChipComponent } from '../api-status-chip/api-status-chip.component';

/** La misma regla que aplica OpenWA al nombre de una sesión. */
const NAME_PATTERN = /^[a-zA-Z0-9-]{3,50}$/;
/** Cada cuánto se consulta la sesión mientras se vincula (WhatsApp renueva el QR cada pocos segundos). */
const POLL_EVERY_MS = 3000;

/** Nueva sesión de WhatsApp: pide solo el nombre, la crea en OpenWA y muestra el QR hasta que el teléfono se vincula. */
@Component({
  selector: 'app-session-dialog',
  imports: [
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
    ApiStatusChipComponent,
  ],
  templateUrl: './session-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SessionDialogComponent {
  private readonly service = inject(WhatsappApiService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly name = signal('');
  protected readonly valid = computed(() => NAME_PATTERN.test(this.name().trim()));
  protected readonly creating = signal(false);
  protected readonly error = signal<string | null>(null);

  /** La sesión ya creada: desde aquí el diálogo solo espera a que se escanee el QR. */
  protected readonly api = signal<WhatsappApi | null>(null);
  protected readonly qr = signal<string | null>(null);
  protected readonly connected = computed(() => canSend(this.api()?.status ?? ''));

  protected create(): void {
    if (!this.valid() || this.creating()) {
      return;
    }
    this.creating.set(true);
    this.error.set(null);
    this.service.create(this.name().trim()).subscribe({
      next: (api) => {
        this.api.set(api);
        this.watch(api.id);
      },
      error: (error: unknown) => {
        this.error.set(httpErrorMessage(error, 'No se pudo crear la sesión.'));
        this.creating.set(false);
      },
    });
  }

  /** Consulta la sesión hasta que queda conectada o se cierra el diálogo. La primera consulta la arranca. */
  private watch(id: string): void {
    timer(0, POLL_EVERY_MS)
      .pipe(
        // exhaustMap: no se lanza otra consulta mientras la anterior sigue en curso (arrancar tarda).
        exhaustMap(() =>
          this.service.connect(id).pipe(
            catchError((error: unknown) => {
              // Un fallo puntual no corta la espera: se muestra y se reintenta en la siguiente vuelta.
              this.error.set(httpErrorMessage(error, 'No se pudo consultar la sesión.'));
              return EMPTY;
            }),
          ),
        ),
        takeWhile(({ api }) => !canSend(api.status), true),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ api, qr }) => {
        this.error.set(null);
        this.api.set(api);
        this.qr.set(qr);
      });
  }
}
