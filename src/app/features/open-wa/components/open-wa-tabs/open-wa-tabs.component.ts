import { ChangeDetectionStrategy, Component } from '@angular/core';
import { MatTabsModule } from '@angular/material/tabs';
import { RouterLink, RouterLinkActive } from '@angular/router';

/** Navegación entre las pantallas del módulo OpenWa (nuevo envío, envíos y APIs); el contenido de la página va dentro. */
@Component({
  selector: 'app-open-wa-tabs',
  imports: [MatTabsModule, RouterLink, RouterLinkActive],
  template: `
    <nav mat-tab-nav-bar [tabPanel]="panel" aria-label="Secciones de OpenWa">
      <a mat-tab-link routerLink="/open-wa" routerLinkActive #send="routerLinkActive" [routerLinkActiveOptions]="{ exact: true }" [active]="send.isActive">
        Nuevo envío
      </a>
      <a mat-tab-link routerLink="/open-wa/envios" routerLinkActive #jobs="routerLinkActive" [active]="jobs.isActive">Envíos</a>
      <a mat-tab-link routerLink="/open-wa/apis" routerLinkActive #apis="routerLinkActive" [active]="apis.isActive">APIs</a>
    </nav>
    <mat-tab-nav-panel #panel><ng-content /></mat-tab-nav-panel>
  `,
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OpenWaTabsComponent {}
