import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTableModule } from '@angular/material/table';
import { RouterLink } from '@angular/router';
import { EMPTY, catchError, filter, switchMap, timer } from 'rxjs';

import { httpErrorMessage } from '../../../../core/utils/http-error';
import { TopbarContentDirective } from '../../../../layout/topbar/topbar-content.directive';
import { OpenWaTabsComponent } from '../../components/open-wa-tabs/open-wa-tabs.component';
import { StatusChipComponent } from '../../components/status-chip/status-chip.component';
import { BroadcastJob } from '../../models/broadcast.model';
import { BroadcastService } from '../../services/broadcast.service';
import { progressPercent } from '../../utils/broadcast-status';

const REFRESH_EVERY_MS = 10_000;

/** Envíos del usuario con su avance. Se actualiza solo mientras la pantalla está abierta. */
@Component({
  selector: 'app-broadcasts-page',
  imports: [
    DatePipe,
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    MatProgressBarModule,
    MatTableModule,
    RouterLink,
    TopbarContentDirective,
    OpenWaTabsComponent,
    StatusChipComponent,
  ],
  templateUrl: './broadcasts-page.component.html',
  host: { class: 'block h-full overflow-y-auto' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BroadcastsPageComponent {
  private readonly broadcasts = inject(BroadcastService);

  protected readonly jobs = signal<BroadcastJob[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly columns = ['name', 'status', 'progress', 'createdAt'];
  protected readonly skeletonRows = [35, 28, 40];
  protected readonly progressPercent = progressPercent;

  constructor() {
    timer(0, REFRESH_EVERY_MS)
      .pipe(
        filter(() => !document.hidden),
        switchMap(() =>
          this.broadcasts.list().pipe(
            catchError((error: unknown) => {
              this.error.set(httpErrorMessage(error, 'No se pudieron cargar los envíos.'));
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((jobs) => {
        this.jobs.set(jobs);
        this.error.set(null);
      });
  }
}
