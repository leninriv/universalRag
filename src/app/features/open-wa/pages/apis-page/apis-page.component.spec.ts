import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { WhatsappApi, WhatsappApiStatus } from '../../models/whatsapp-api.model';
import { GET_WHATSAPP_SETTINGS_URL, WHATSAPP_APIS_URL } from '../../services/whatsapp-api.service';
import { ApisPageComponent } from './apis-page.component';

function session(name: string, status: WhatsappApiStatus): WhatsappApi {
  return { id: name, name, session_id: name, enabled: true, status, phone: null, status_checked_at: null, last_error: null, created_at: '' };
}

describe('ApisPageComponent', () => {
  it('lista las sesiones de OpenWA y solo deja eliminar las que no están conectadas', () => {
    TestBed.configureTestingModule({
      imports: [ApisPageComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(ApisPageComponent);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne(GET_WHATSAPP_SETTINGS_URL).flush([]);
    const refresh = http.expectOne(WHATSAPP_APIS_URL);
    expect(refresh.request.body).toEqual({ action: 'refresh' });
    refresh.flush({ apis: [session('ventas', 'ready'), session('soporte', 'disconnected')] });
    fixture.detectChanges();
    http.verify(); // la lista sale solo de OpenWA: no hay otra lectura

    const page: HTMLElement = fixture.nativeElement;
    const [ventas, soporte] = Array.from(page.querySelectorAll('tr[mat-row]'));
    expect(ventas.querySelector('mat-chip')?.classList).toContain('app-chip-success');
    expect(ventas.querySelector('button[aria-label="Eliminar ventas"]')).toBeNull();
    expect(soporte.querySelector('mat-chip')?.classList).toContain('app-chip-error');
    expect(soporte.querySelector('button[aria-label="Eliminar soporte"]')).not.toBeNull();
    expect(page.textContent).toContain('+ Sesión');
    expect(page.textContent).not.toContain('Nueva API');
  });
});
