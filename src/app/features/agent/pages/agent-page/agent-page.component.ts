import { BreakpointObserver } from '@angular/cdk/layout';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSidenavModule } from '@angular/material/sidenav';
import { filter, map } from 'rxjs';

import { DrawerHeaderComponent } from '../../../../shared/components/drawer-header/drawer-header.component';
import { TopbarContentDirective } from '../../../../layout/topbar/topbar-content.directive';
import { ChatHistoryComponent } from '../../components/chat-history/chat-history.component';
import { HtmlPreviewComponent } from '../../components/html-preview/html-preview.component';
import { HtmlPreviewService } from '../../services/html-preview.service';
import { ChatService } from '../../services/chat.service';

/** Página del módulo Agent: historial de chats + conversación activa (ruta hija). */
@Component({
    selector: 'app-agent-page',
    imports: [RouterOutlet, MatButtonModule, MatIconModule, MatSidenavModule, DrawerHeaderComponent, TopbarContentDirective, ChatHistoryComponent, HtmlPreviewComponent],
    templateUrl: './agent-page.component.html',
    styleUrl: './agent-page.component.scss',
    host: { class: 'block h-full' },
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class AgentPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly chatService = inject(ChatService);

  protected readonly preview = inject(HtmlPreviewService);

  protected readonly historyVisible = signal(false);

  // Desde `lg` el visualizador comparte el ancho con la conversación; por debajo la cubre.
  private readonly breakpoints = inject(BreakpointObserver);
  protected readonly isDesktop = toSignal(
    this.breakpoints.observe('(min-width: 992px)').pipe(map((state) => state.matches)),
    { initialValue: this.breakpoints.isMatched('(min-width: 992px)') },
  );

  private readonly navigationEnd$ = inject(Router).events.pipe(
    filter((event) => event instanceof NavigationEnd),
  );

  // La página se crea durante una navegación, así que siempre recibe su NavigationEnd. No se lee la
  // ruta hija en el constructor: en ese momento todavía no está activada y no tiene snapshot.
  private readonly activeChatId = toSignal(
    this.navigationEnd$.pipe(map(() => this.route.firstChild?.snapshot.paramMap.get('chatId') ?? null)),
    { initialValue: null },
  );

  protected readonly title = computed(() => {
    const chatId = this.activeChatId();
    return (chatId && this.chatService.getChat(chatId)?.title) || 'Nuevo chat';
  });

  constructor() {
    this.chatService.ensureChatsLoaded().subscribe();
    // La vista previa pertenece a un chat: al cambiar de chat (o salir del módulo) se cierra.
    effect(() => {
      this.activeChatId();
      untracked(() => this.preview.close());
    });
    inject(DestroyRef).onDestroy(() => this.preview.close());
    this.navigationEnd$.pipe(takeUntilDestroyed()).subscribe(() => this.historyVisible.set(false));
  }
}
