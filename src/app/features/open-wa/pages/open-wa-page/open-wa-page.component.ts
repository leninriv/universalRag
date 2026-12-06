import { BreakpointObserver } from '@angular/cdk/layout';
import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatStepperModule } from '@angular/material/stepper';
import { Router } from '@angular/router';
import { filter, map } from 'rxjs';
import { WorkBook } from 'xlsx';

import { httpErrorMessage } from '../../../../core/utils/http-error';
import { TopbarContentDirective } from '../../../../layout/topbar/topbar-content.directive';
import {
  ConfirmDialogComponent,
  ConfirmDialogData,
} from '../../../../shared/components/confirm-dialog/confirm-dialog.component';
import { FileDropZoneComponent } from '../../../../shared/components/file-drop-zone/file-drop-zone.component';
import { MessageEditorComponent } from '../../components/message-editor/message-editor.component';
import { OpenWaTabsComponent } from '../../components/open-wa-tabs/open-wa-tabs.component';
import { RecipientTableComponent } from '../../components/recipient-table/recipient-table.component';
import { SendPlanComponent } from '../../components/send-plan/send-plan.component';
import { OutgoingMessage, SheetData } from '../../models/broadcast.model';
import { BroadcastService } from '../../services/broadcast.service';
import { WhatsappApiService } from '../../services/whatsapp-api.service';
import { canSend } from '../../utils/api-status';
import { MAX_MESSAGE_LENGTH } from '../../utils/limits';
import { buildMessages, buildRecipients, renderMessage, unknownVariables } from '../../utils/recipients';
import {
  SPREADSHEET_ACCEPT,
  SPREADSHEET_HINT,
  SpreadsheetError,
  guessPhoneColumn,
  readSheet,
  readWorkbook,
} from '../../utils/spreadsheet';

const EXAMPLES_PER_COLUMN = 3;

/**
 * Wizard de envío masivo por WhatsApp: 1) cargar un Excel/CSV (se lee en el navegador), 2) elegir la columna de
 * teléfonos, 3) elegir destinatarios, 4) escribir el mensaje (con variables), 5) elegir las APIs y el ritmo.
 * Al enviar se crea el envío en el servidor (cola + worker) y se pasa a su pantalla de seguimiento: el envío
 * continúa aunque se cierre el navegador.
 */

@Component({
  selector: 'app-open-wa-page',
  imports: [
    FormsModule,
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatRadioModule,
    MatSelectModule,
    MatStepperModule,
    TopbarContentDirective,
    FileDropZoneComponent,
    MessageEditorComponent,
    OpenWaTabsComponent,
    RecipientTableComponent,
    SendPlanComponent,
  ],
  templateUrl: './open-wa-page.component.html',
  host: { class: 'block h-full overflow-y-auto' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OpenWaPageComponent {
  private readonly dialog = inject(MatDialog);
  private readonly broadcasts = inject(BroadcastService);
  private readonly router = inject(Router);
  private readonly snackBar = inject(MatSnackBar);
  protected readonly apiService = inject(WhatsappApiService);

  protected readonly accept = SPREADSHEET_ACCEPT;
  protected readonly hint = SPREADSHEET_HINT;

  protected readonly compact = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 767.98px)')
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );

  // Paso 1: archivo
  private readonly workbook = signal<WorkBook | null>(null);
  protected readonly fileName = signal('');
  protected readonly reading = signal(false);
  protected readonly fileError = signal<string | null>(null);
  protected readonly sheetNames = computed(() => this.workbook()?.SheetNames ?? []);
  protected readonly sheetName = linkedSignal(() => this.sheetNames()[0] ?? '');
  private readonly sheetResult = computed((): { sheet: SheetData | null; error: string | null } => {
    const workbook = this.workbook();
    if (!workbook) {
      return { sheet: null, error: null };
    }
    try {
      return { sheet: readSheet(workbook, this.sheetName()), error: null };
    } catch (error) {
      return { sheet: null, error: errorText(error) };
    }
  });
  protected readonly sheet = computed(() => this.sheetResult().sheet);
  protected readonly sheetError = computed(() => this.sheetResult().error);
  protected readonly headers = computed(() => this.sheet()?.headers ?? []);

  // Paso 2: columna de teléfono (se preselecciona si el nombre lo sugiere)
  protected readonly phoneColumn = linkedSignal<string | null>(() => guessPhoneColumn(this.headers()));
  protected readonly columnExamples = computed(() => {
    const rows = this.sheet()?.rows ?? [];
    return Object.fromEntries(
      this.headers().map((header) => [
        header,
        rows
          .map((row) => row[header])
          .filter(Boolean)
          .slice(0, EXAMPLES_PER_COLUMN)
          .join(' · '),
      ]),
    );
  });

  // Paso 3: destinatarios (todos seleccionados al cambiar de archivo, hoja o columna)
  protected readonly recipientList = computed(() => {
    const sheet = this.sheet();
    const column = this.phoneColumn();
    return sheet && column ? buildRecipients(sheet, column) : { recipients: [], emptyCount: 0, duplicateCount: 0 };
  });
  protected readonly selectedIds = linkedSignal<ReadonlySet<string>>(
    () => new Set(this.recipientList().recipients.map((recipient) => recipient.id)),
  );
  protected readonly selectedRecipients = computed(() => {
    const ids = this.selectedIds();
    return this.recipientList().recipients.filter((recipient) => ids.has(recipient.id));
  });
  /** "Se omitieron 2 filas sin teléfono y 1 teléfono repetido." (vacío si no se omitió nada). */
  protected readonly omittedSummary = computed(() => {
    const { emptyCount, duplicateCount } = this.recipientList();
    const parts = [
      emptyCount ? `${emptyCount} ${emptyCount === 1 ? 'fila sin teléfono' : 'filas sin teléfono'}` : '',
      duplicateCount ? `${duplicateCount} ${duplicateCount === 1 ? 'teléfono repetido' : 'teléfonos repetidos'}` : '',
    ].filter(Boolean);
    return parts.length ? `Se omitieron ${parts.join(' y ')}.` : '';
  });
  protected readonly otherColumns = computed(() => this.headers().filter((header) => header !== this.phoneColumn()));

  // Paso 4: mensaje
  protected readonly message = signal('');
  protected readonly longestMessage = computed(() => {
    const template = this.message();
    return this.selectedRecipients().reduce((max, recipient) => Math.max(max, renderMessage(template, recipient.data).length), 0);
  });
  protected readonly messageValid = computed(
    () =>
      this.message().trim().length > 0 &&
      unknownVariables(this.message(), this.headers()).length === 0 &&
      this.longestMessage() <= MAX_MESSAGE_LENGTH,
  );

  // Paso 5: APIs y ritmo (por defecto, todas las conectadas y los valores de la configuración)
  private readonly chosenApiIds = signal<ReadonlySet<string> | null>(null);
  protected readonly selectedApiIds = computed<ReadonlySet<string>>(() => {
    const chosen = this.chosenApiIds();
    return new Set(
      this.apiService
        .apis()
        .filter((api) => api.enabled && canSend(api.status) && (chosen === null || chosen.has(api.id)))
        .map((api) => api.id),
    );
  });
  protected readonly baseSeconds = linkedSignal(() => (this.apiService.settings()?.base_delay_ms ?? 8000) / 1000);
  protected readonly jitterSeconds = linkedSignal(() => (this.apiService.settings()?.jitter_ms ?? 7000) / 1000);
  protected readonly planValid = computed(
    () =>
      this.selectedApiIds().size > 0 &&
      isSeconds(this.baseSeconds(), 1) &&
      isSeconds(this.jitterSeconds(), 0),
  );

  // Envío
  protected readonly sending = signal(false);
  protected readonly sendError = signal<string | null>(null);

  constructor() {
    this.apiService.load();
    this.apiService.loadSettings();
    // Estado real de las sesiones: solo se pueden elegir las conectadas.
    this.apiService.refresh();
  }

  protected async onFiles(files: File[]): Promise<void> {
    const file = files[0];
    this.reading.set(true);
    this.fileError.set(null);
    try {
      const workbook = await readWorkbook(file);
      this.workbook.set(workbook);
      this.fileName.set(file.name);
    } catch (error) {
      this.workbook.set(null);
      this.fileName.set('');
      this.fileError.set(errorText(error));
    } finally {
      this.reading.set(false);
    }
  }

  protected toggleApi(id: string): void {
    const next = new Set(this.selectedApiIds());
    if (!next.delete(id)) {
      next.add(id);
    }
    this.chosenApiIds.set(next);
  }

  protected send(): void {
    const recipients = this.selectedRecipients();
    const count = recipients.length;
    const apis = this.selectedApiIds().size;
    this.dialog
      .open<ConfirmDialogComponent, ConfirmDialogData, boolean>(ConfirmDialogComponent, {
        data: {
          title: '¿Enviar mensajes?',
          message: `Se ${count === 1 ? 'enviará 1 mensaje' : `enviarán ${count.toLocaleString('es')} mensajes`} por WhatsApp con ${apis} ${apis === 1 ? 'API' : 'APIs'}. El envío continúa en el servidor aunque cierres esta página; podrás pausarlo o cancelarlo desde su pantalla de seguimiento.`,
          confirmLabel: 'Enviar',
        },
      })
      .afterClosed()
      .pipe(filter(Boolean))
      .subscribe(() => this.createBroadcast(buildMessages(this.message(), recipients)));
  }

  /** Crea el envío en el servidor (cola) y abre su seguimiento. */
  private createBroadcast(messages: OutgoingMessage[]): void {
    this.sending.set(true);
    this.sendError.set(null);
    this.broadcasts
      .create(this.fileName() || 'Envío por WhatsApp', messages, {
        baseDelayMs: Math.round(this.baseSeconds() * 1000),
        jitterMs: Math.round(this.jitterSeconds() * 1000),
        apiIds: [...this.selectedApiIds()],
      })
      .subscribe({
        next: (jobId) => {
          this.sending.set(false);
          this.snackBar.open('Envío en cola. Puedes cerrar esta página: continúa en el servidor.', 'Cerrar', { duration: 6000 });
          void this.router.navigate(['/open-wa/envios', jobId]);
        },
        error: (error: unknown) => {
          this.sendError.set(httpErrorMessage(error, 'No se pudo crear el envío. Intenta de nuevo.'));
          this.sending.set(false);
        },
      });
  }
}

/** Segundos enteros entre `min` y 600. */
function isSeconds(value: number, min: number): boolean {
  return Number.isInteger(value) && value >= min && value <= 600;
}

function errorText(error: unknown): string {
  if (error instanceof SpreadsheetError) {
    return error.message;
  }
  return 'No se pudo leer el archivo.';
}
