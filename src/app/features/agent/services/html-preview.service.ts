import { Injectable, signal } from '@angular/core';

import { HtmlArtifact } from '../utils/message-content';

/** Documento HTML que se muestra en el visualizador lateral del chat (`null` = cerrado). */
@Injectable({ providedIn: 'root' })
export class HtmlPreviewService {
  readonly artifact = signal<HtmlArtifact | null>(null);

  open(artifact: HtmlArtifact): void {
    this.artifact.set(artifact);
  }

  close(): void {
    this.artifact.set(null);
  }
}
