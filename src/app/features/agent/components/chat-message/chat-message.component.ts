import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { AvatarComponent } from '../../../../shared/components/avatar/avatar.component';
import { ChatMessage } from '../../models/chat.model';
import { HtmlPreviewService } from '../../services/html-preview.service';
import { HtmlArtifact, parseMessageContent } from '../../utils/message-content';

const COPIED_FEEDBACK_MS = 1500;

/** Un mensaje del chat: burbuja a la derecha (usuario) o respuesta con avatar (agente). */
@Component({
    selector: 'app-chat-message',
    imports: [MatButtonModule, MatIconModule, MatTooltipModule, AvatarComponent],
    templateUrl: './chat-message.component.html',
    styleUrl: './chat-message.component.scss',
    host: { class: 'block mb-4' },
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class ChatMessageComponent {
  private readonly preview = inject(HtmlPreviewService);

  readonly message = input.required<ChatMessage>();

  protected readonly parts = computed(() => parseMessageContent(this.message().id, this.message().content));
  protected readonly activeArtifactId = computed(() => this.preview.artifact()?.id);

  protected readonly copied = signal(false);

  protected open(artifact: HtmlArtifact): void {
    this.preview.open(artifact);
  }

  protected async copy(): Promise<void> {
    await navigator.clipboard.writeText(this.message().content);
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), COPIED_FEEDBACK_MS);
  }
}
