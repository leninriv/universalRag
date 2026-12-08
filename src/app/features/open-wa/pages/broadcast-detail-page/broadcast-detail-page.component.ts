import { BreakpointObserver } from '@angular/cdk/layout';
import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTableModule } from '@angular/material/table';
import { Router, RouterLink } from '@angular/router';
import {
  EMPTY,
  Subject,
  catchError,
  debounceTime,
  distinctUntilChanged,
  exhaustMap,
  filter,
  forkJoin,
  map,
  merge,
  switchMap,
  timer,
} from 'rxjs';

import { httpErrorMessage } from '../../../../core/utils/http-error';
import { TopbarContentDirective } from '../../../../layout/topbar/topbar-content.directive';
import { ConfirmDialogComponent, ConfirmDialogData } from '../../../../shared/components/confirm-dialog/confirm-dialog.component';
import { OpenWaTabsComponent } from '../../components/open-wa-tabs/open-wa-tabs.component';
import { SessionBoardComponent } from '../../components/session-board/session-board.component';
import { SimulationSpeedComponent } from '../../components/simulation-speed/simulation-speed.component';
import { StatusChipComponent } from '../../components/status-chip/status-chip.component';
import {
  BroadcastAction,
  BroadcastJobDetail,
  BroadcastLive,
  BroadcastMessage,
  MessageStatus,
  SimulationChanges,
} from '../../models/broadcast.model';
import { BroadcastService } from '../../services/broadcast.service';
import { WhatsappApiService } from '../../services/whatsapp-api.service';
import { canSend } from '../../utils/api-status';
import { DEFAULT_WORKER_SECONDS, estimateSeconds, formatDuration, throughput } from '../../utils/broadcast-plan';
import { MESSAGE_STATUSES, isActiveStatus, messageStatusView, progressPercent } from '../../utils/broadcast-status';
import { downloadText, toCsv } from '../../utils/csv';
import { SIMULATION_WORKER_SECONDS, accelerate } from '../../utils/simulation';

const REFRESH_EVERY_MS = 5_000;
const LIVE_EVERY_MS = 1_500;
const ALL_COLUMNS = ['phone', 'status', 'api', 'time', 'error'];
const COMPACT_COLUMNS = ['phone', 'status'];

/**
 * Seguimiento de un envío: avance, tablero en vivo de cada teléfono, historial de mensajes con filtros y acciones
 * (pausar, reanudar, cancelar, reintentar fallidos y, si es una simulación, eliminar). El estado sale del servidor, así que al reabrir la
 * página se ve el progreso real. Se actualiza solo mientras el envío siga en curso.
 */
@Component({
  selector: 'app-broadcast-detail-page',
  imports: [
    DatePipe,
    FormsModule,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatPaginatorModule,
    MatProgressBarModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    MatTableModule,
    RouterLink,
    TopbarContentDirective,
    OpenWaTabsComponent,
    SessionBoardComponent,
    SimulationSpeedComponent,
    StatusChipComponent,
  ],
  templateUrl: './broadcast-detail-page.component.html',
  host: { class: 'block h-full overflow-y-auto' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BroadcastDetailPageComponent {
  private readonly broadcasts = inject(BroadcastService);
  private readonly dialog = inject(MatDialog);
  private readonly router = inject(Router);
  private readonly apiService = inject(WhatsappApiService);
  private readonly snackBar = inject(MatSnackBar);

  /** Id del envío (parámetro de ruta). */
  readonly jobId = input.required<string>();

  protected readonly job = signal<BroadcastJobDetail | null>(null);
  protected readonly messages = signal<BroadcastMessage[]>([]);
  protected readonly total = signal(0);
  protected readonly error = signal<string | null>(null);
  protected readonly live = signal<BroadcastLive | null>(null);
  protected readonly liveFailed = signal(false);
  protected readonly acting = signal(false);
  protected readonly exporting = signal(false);

  // Filtros del historial
  protected readonly statusFilter = signal<MessageStatus | ''>('');
  protected readonly apiFilter = signal('');
  protected readonly search = signal('');
  protected readonly pageIndex = signal(0);
  protected readonly pageSize = signal(25);

  protected readonly statuses = MESSAGE_STATUSES;
  protected readonly messageStatusView = messageStatusView;
  protected readonly canSend = canSend;
  protected readonly compact = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 767.98px)')
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );
  protected readonly columns = computed(() => (this.compact() ? COMPACT_COLUMNS : ALL_COLUMNS));

  protected readonly percent = computed(() => {
    const job = this.job();
    return job ? progressPercent(job.counts, job.total) : 0;
  });
  /** Con filtros, los contadores y la tabla no coinciden: se avisa. */
  protected readonly hasFilters = computed(() => Boolean(this.statusFilter() || this.apiFilter() || this.search().trim()));
  protected readonly readyApis = computed(() => this.job()?.apis.filter((api) => api.enabled && canSend(api.status)) ?? []);
  /** Motivo por el que un envío activo no avanza (franja cerrada, pausa o sin APIs conectadas). */
  protected readonly waiting = computed(() => {
    const job = this.job();
    if (!job || job.counts.queued === 0) {
      return null;
    }
    if (job.status === 'paused') {
      return 'El envío está en pausa. Reanúdalo para continuar.';
    }
    if (job.status !== 'running') {
      return null;
    }
    if (!job.in_window) {
      return `Fuera de la franja de envío (${job.window_start} a ${job.window_end}, ${job.timezone}). Continuará automáticamente al abrirse.`;
    }
    if (this.readyApis().length === 0) {
      return 'Esperando una API conectada. El envío continuará solo cuando alguna sesión vuelva a estar conectada.';
    }
    return null;
  });
  protected readonly remaining = computed(() => {
    const job = this.job();
    const apis = this.readyApis().length;
    if (!job || job.status !== 'running' || job.counts.queued === 0 || apis === 0) {
      return null;
    }
    // En una simulación cuentan la velocidad elegida y el tiempo de las sesiones virtuales.
    const speed = job.simulation ? (job.simulation.speed ?? 1) : 1;
    const seconds = estimateSeconds(
      job.counts.queued,
      apis,
      accelerate(job.base_delay_ms / 1000, speed),
      accelerate(job.jitter_ms / 1000, speed),
      job.simulation ? accelerate(job.simulation.response_ms / 1000, speed) : undefined,
      job.simulation ? SIMULATION_WORKER_SECONDS : this.workerSeconds(),
    );
    return seconds > 0 ? formatDuration(seconds) : null;
  });
  protected readonly workerSeconds = computed(() => this.apiService.settings()?.worker_budget_seconds ?? DEFAULT_WORKER_SECONDS);
  /** Cuánto lleva (o tardó) el envío y a qué ritmo, para medir. Se recalcula con cada actualización. */
  protected readonly measured = computed(() => {
    const job = this.job();
    if (!job) {
      return null;
    }
    const { sent, unconfirmed, rejected, failed } = job.counts;
    const { seconds, perMinute } = throughput(sent + unconfirmed + rejected + failed, job.created_at, job.finished_at);
    return {
      duration: formatDuration(seconds),
      perMinute: perMinute.toLocaleString('es', { maximumFractionDigits: 1 }),
    };
  });
  protected readonly canPause = computed(() => this.job()?.status === 'running');
  protected readonly canResume = computed(() => this.job()?.status === 'paused');
  protected readonly canCancel = computed(() => isActiveStatus(this.job()?.status ?? ''));
  protected readonly canRetry = computed(() => {
    const job = this.job();
    return job !== null && job.status !== 'cancelled' && job.counts.failed > 0;
  });

  /** Fuerza una recarga inmediata (cambió un filtro o se ejecutó una acción). */
  private readonly reload$ = new Subject<void>();

  constructor() {
    this.apiService.loadSettings();
    // El buscador espera a que se deje de escribir; los demás filtros recargan al instante.
    effect(() => {
      this.statusFilter();
      this.apiFilter();
      this.pageIndex();
      this.pageSize();
      untracked(() => this.reload$.next());
    });
    toObservable(this.search)
      .pipe(debounceTime(400), distinctUntilChanged(), takeUntilDestroyed())
      .subscribe(() => {
        if (this.pageIndex() !== 0) {
          this.pageIndex.set(0);
        } else {
          this.reload$.next();
        }
      });

    merge(timer(0, REFRESH_EVERY_MS).pipe(filter(() => !document.hidden && this.shouldPoll())), this.reload$)
      .pipe(
        switchMap(() =>
          forkJoin({
            job: this.broadcasts.get(this.jobId()),
            page: this.broadcasts.messages(this.jobId(), this.currentFilter(), this.pageSize(), this.pageIndex() * this.pageSize()),
          }).pipe(
            catchError((error: unknown) => {
              this.error.set(httpErrorMessage(error, 'No se pudo cargar el envío.'));
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ job, page }) => {
        this.job.set(job);
        this.messages.set(page.messages);
        this.total.set(page.total);
        this.error.set(null);
      });

    // El tablero se consulta aparte y más seguido; `exhaustMap` no encima peticiones si el servidor tarda.
    timer(0, LIVE_EVERY_MS)
      .pipe(
        filter(() => !document.hidden && this.shouldPollLive()),
        exhaustMap(() =>
          this.broadcasts.live(this.jobId()).pipe(
            catchError(() => {
              this.liveFailed.set(true);
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((live) => {
        this.live.set(live);
        this.liveFailed.set(false);
      });
  }

  protected onPage(event: PageEvent): void {
    this.pageSize.set(event.pageSize);
    this.pageIndex.set(event.pageIndex);
  }

  protected setStatusFilter(value: MessageStatus | ''): void {
    this.pageIndex.set(0);
    this.statusFilter.set(value);
  }

  protected setApiFilter(value: string): void {
    this.pageIndex.set(0);
    this.apiFilter.set(value);
  }

  protected clearFilters(): void {
    this.pageIndex.set(0);
    this.statusFilter.set('');
    this.apiFilter.set('');
    this.search.set('');
  }

  protected run(action: BroadcastAction): void {
    this.acting.set(true);
    this.broadcasts.act(this.jobId(), action).subscribe({
      next: () => {
        this.acting.set(false);
        this.reload$.next();
      },
      error: (error: unknown) => {
        this.acting.set(false);
        this.snackBar.open(httpErrorMessage(error, 'No se pudo completar la acción.'), 'Cerrar', { duration: 5000 });
      },
    });
  }

  /** Cambia la simulación en curso. */
  protected changeSimulation(changes: SimulationChanges): void {
    this.acting.set(true);
    this.broadcasts.updateSimulation(this.jobId(), changes).subscribe({
      next: () => {
        this.acting.set(false);
        this.reload$.next();
      },
      error: (error: unknown) => {
        this.acting.set(false);
        this.snackBar.open(httpErrorMessage(error, 'No se pudo cambiar la simulación.'), 'Cerrar', { duration: 5000 });
      },
    });
  }

  protected cancel(): void {
    this.dialog
      .open<ConfirmDialogComponent, ConfirmDialogData, boolean>(ConfirmDialogComponent, {
        data: {
          title: '¿Cancelar el envío?',
          message: 'Los mensajes que aún están en cola no se enviarán. Los que ya salieron no se pueden deshacer.',
          confirmLabel: 'Cancelar envío',
          cancelLabel: 'Volver',
          destructive: true,
        },
      })
      .afterClosed()
      .pipe(filter(Boolean))
      .subscribe(() => this.run('cancel'));
  }

  /** Borra un envío de simulación y vuelve al listado. */
  protected remove(): void {
    this.dialog
      .open<ConfirmDialogComponent, ConfirmDialogData, boolean>(ConfirmDialogComponent, {
        data: {
          title: '¿Eliminar la simulación?',
          message: 'Se borrarán el envío de prueba y su historial de mensajes.',
          confirmLabel: 'Eliminar',
          destructive: true,
        },
      })
      .afterClosed()
      .pipe(filter(Boolean))
      .subscribe(() => {
        this.acting.set(true);
        this.broadcasts.remove(this.jobId()).subscribe({
          next: () => void this.router.navigate(['/open-wa/envios']),
          error: (error: unknown) => {
            this.acting.set(false);
            this.snackBar.open(httpErrorMessage(error, 'No se pudo eliminar el envío.'), 'Cerrar', { duration: 5000 });
          },
        });
      });
  }

  /** Descarga el historial (con los filtros activos) como CSV. */
  protected exportCsv(): void {
    this.exporting.set(true);
    this.broadcasts.allMessages(this.jobId(), this.currentFilter()).subscribe({
      next: (rows) => {
        const csv = toCsv(
          ['Teléfono', 'Estado', 'API', 'Fecha', 'Intentos', 'Error', 'Mensaje'],
          rows.map((row) => [
            row.phone,
            messageStatusView(row.status).label,
            row.api_name ?? '',
            row.sent_at ?? row.updated_at,
            row.attempts,
            row.error ?? '',
            row.text,
          ]),
        );
        downloadText(`${safeFilename(this.job()?.name ?? 'envio')}.csv`, csv);
        this.exporting.set(false);
      },
      error: (error: unknown) => {
        this.exporting.set(false);
        this.snackBar.open(httpErrorMessage(error, 'No se pudo exportar el historial.'), 'Cerrar', { duration: 5000 });
      },
    });
  }

  private currentFilter() {
    return { status: this.statusFilter() || null, apiId: this.apiFilter() || null, search: this.search() };
  }

  /**
   * El tablero se actualiza con el envío en curso; además, hasta reflejar un cambio de estado (pausa, fin,
   * reintento) y mientras quede un mensaje a medio enviar.
   */
  private shouldPollLive(): boolean {
    const live = this.live();
    const status = this.job()?.status;
    return (
      live === null ||
      live.status === 'running' ||
      (status !== undefined && status !== live.status) ||
      live.sessions.some((session) => session.current !== null)
    );
  }

  /** Se refresca solo mientras el envío cambia (o aún no se cargó). */
  private shouldPoll(): boolean {
    const job = this.job();
    return job === null || isActiveStatus(job.status) || job.counts.sending > 0;
  }
}

function safeFilename(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '_') || 'envio';
}
