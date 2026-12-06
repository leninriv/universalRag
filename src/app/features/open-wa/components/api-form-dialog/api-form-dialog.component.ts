import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

import { httpErrorMessage } from '../../../../core/utils/http-error';
import { WhatsappApi } from '../../models/whatsapp-api.model';
import { ApiTestResult, WhatsappApiService } from '../../services/whatsapp-api.service';
import { apiStatusView, canSend } from '../../utils/api-status';

export interface ApiFormDialogData {
  /** API a editar; sin ella el diálogo crea una nueva. */
  api?: WhatsappApi;
}

/** Alta y edición de una API de WhatsApp (sesión de OpenWA). Se cierra con la API guardada. */
@Component({
  selector: 'app-api-form-dialog',
  imports: [
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
  ],
  templateUrl: './api-form-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ApiFormDialogComponent {
  private readonly service = inject(WhatsappApiService);
  private readonly dialogRef = inject<MatDialogRef<ApiFormDialogComponent, WhatsappApi>>(MatDialogRef);
  protected readonly editing = inject<ApiFormDialogData>(MAT_DIALOG_DATA).api;

  protected readonly name = signal(this.editing?.name ?? '');
  protected readonly baseUrl = signal(this.editing?.base_url ?? '');
  protected readonly sessionId = signal(this.editing?.session_id ?? '');
  protected readonly apiKey = signal('');

  protected readonly testing = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly testResult = signal<ApiTestResult | null>(null);
  protected readonly testView = computed(() => {
    const result = this.testResult();
    return result ? apiStatusView(result.status) : null;
  });
  protected readonly testOk = computed(() => {
    const result = this.testResult();
    return result ? canSend(result.status) : false;
  });

  /** Al editar, la key puede quedar vacía (se conserva la guardada). */
  protected readonly valid = computed(
    () =>
      this.name().trim() !== '' &&
      this.baseUrl().trim() !== '' &&
      this.sessionId().trim() !== '' &&
      (this.editing !== undefined || this.apiKey().trim() !== ''),
  );

  protected test(): void {
    this.testing.set(true);
    this.error.set(null);
    this.testResult.set(null);
    this.service.test(this.connection(), this.editing?.id).subscribe({
      next: (result) => {
        this.testResult.set(result);
        this.testing.set(false);
      },
      error: (error: unknown) => {
        this.error.set(httpErrorMessage(error, 'No se pudo probar la conexión.'));
        this.testing.set(false);
      },
    });
  }

  protected save(): void {
    if (!this.valid() || this.saving()) {
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    const request = this.editing
      ? this.service.update(this.editing.id, { name: this.name().trim(), ...this.connection() })
      : this.service.create({ name: this.name().trim(), ...this.connection(), api_key: this.apiKey().trim() });
    request.subscribe({
      next: (api) => this.dialogRef.close(api),
      error: (error: unknown) => {
        this.error.set(httpErrorMessage(error, 'No se pudo guardar la API.'));
        this.saving.set(false);
      },
    });
  }

  private connection() {
    return {
      base_url: this.baseUrl().trim(),
      session_id: this.sessionId().trim(),
      api_key: this.apiKey().trim(),
    };
  }
}
