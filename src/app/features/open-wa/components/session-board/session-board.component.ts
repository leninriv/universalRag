import { ChangeDetectionStrategy, Component, computed, input, linkedSignal } from '@angular/core';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';

import { BroadcastLive, LiveSession } from '../../models/broadcast.model';
import { throughput } from '../../utils/broadcast-plan';
import { Arrival, arrivals, resultKey, resultView, sessionState, sessionStateView } from '../../utils/session-board';
import { StatusChipComponent } from '../status-chip/status-chip.component';

/**
 * Tablero en vivo de un envío: una tarjeta por teléfono con su estado (borde de color), a quién está enviando,
 * sus últimos resultados y sus contadores. Un envío que empezó y terminó entre dos consultas se anima igual,
 * con su resultado real.
 */
@Component({
  selector: 'app-session-board',
  imports: [MatCardModule, MatIconModule, RouterLink, StatusChipComponent],
  templateUrl: './session-board.component.html',
  styleUrl: './session-board.component.scss',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SessionBoardComponent {
  readonly live = input<BroadcastLive | null>(null);
  readonly failed = input(false);

  /** Sesiones con un intento nuevo desde la consulta anterior. */
  private readonly arrived = linkedSignal<LiveSession[] | undefined, Map<string, Arrival>>({
    source: () => this.live()?.sessions,
    computation: (sessions, previous) => arrivals(previous?.source, sessions ?? []),
  });

  protected readonly cards = computed(() => {
    const live = this.live();
    const arrived = this.arrived();
    return (live?.sessions ?? []).map((session) => {
      const latest = session.recent[0];
      const featured = session.current ?? latest;
      const { perMinute } = throughput(session.sent + session.errors, live!.created_at, live!.finished_at);
      return {
        session,
        state: sessionState(session),
        view: sessionStateView(session),
        arrival: session.current ? null : (arrived.get(session.id) ?? null),
        /** Destinatario destacado: el que se está enviando o el último. La clave reinicia la animación. */
        featured: featured && {
          key: session.current ? `sending-${session.current.id}` : resultKey(latest),
          phone: featured.phone,
          status: session.current ? 'sending' : latest.status,
        },
        history: session.recent.map((result) => ({ ...result, key: resultKey(result), view: resultView(result.status) })),
        perMinute: perMinute.toLocaleString('es', { maximumFractionDigits: 1 }),
      };
    });
  });
}
