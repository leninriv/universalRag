import { Routes } from '@angular/router';

export const OPEN_WA_ROUTES: Routes = [
  {
    path: '',
    title: 'OpenWa · Universal RAG',
    loadComponent: () => import('./pages/open-wa-page/open-wa-page.component').then((m) => m.OpenWaPageComponent),
  },
  {
    path: 'envios',
    title: 'Envíos de WhatsApp · Universal RAG',
    loadComponent: () =>
      import('./pages/broadcasts-page/broadcasts-page.component').then((m) => m.BroadcastsPageComponent),
  },
  {
    path: 'envios/:jobId',
    title: 'Seguimiento del envío · Universal RAG',
    loadComponent: () =>
      import('./pages/broadcast-detail-page/broadcast-detail-page.component').then(
        (m) => m.BroadcastDetailPageComponent,
      ),
  },
  {
    path: 'apis',
    title: 'APIs de WhatsApp · Universal RAG',
    loadComponent: () => import('./pages/apis-page/apis-page.component').then((m) => m.ApisPageComponent),
  },
];
