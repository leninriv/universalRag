import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { HtmlPreviewService } from '../../services/html-preview.service';

const COPIED_FEEDBACK_MS = 1500;

/** Visualizador lateral del HTML generado por el agente: vista previa aislada o código fuente. */
@Component({
  selector: 'app-html-preview',
  imports: [MatButtonModule, MatButtonToggleModule, MatIconModule, MatTooltipModule],
  templateUrl: './html-preview.component.html',
  styleUrl: './html-preview.component.scss',
  host: { class: 'block h-full' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HtmlPreviewComponent {
  private readonly preview = inject(HtmlPreviewService);

  protected readonly artifact = this.preview.artifact;
  protected readonly view = signal<'preview' | 'code'>('preview');
  protected readonly copied = signal(false);
  private readonly frame = viewChild<ElementRef<HTMLIFrameElement>>('frame');
  private readonly html = computed(() => this.artifact()?.html ?? '');

  constructor() {
    // `srcdoc` se asigna directamente: el binding de Angular sanitizaría el HTML y le quitaría scripts y estilos.
    effect(() => {
      const frame = this.frame()?.nativeElement;
      if (frame) {
        frame.srcdoc = this.html();
      }
    });
  }

  protected close(): void {
    this.preview.close();
  }

  protected async copy(): Promise<void> {
    await navigator.clipboard.writeText(this.html());
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), COPIED_FEEDBACK_MS);
  }

  protected download(): void {
    const url = URL.createObjectURL(new Blob([this.html()], { type: 'text/html' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'vista-previa.html';
    link.click();
    URL.revokeObjectURL(url);
  }
}
