import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { WhatsappApi, WhatsappApiStatus } from '../../models/whatsapp-api.model';
import { GET_WHATSAPP_SETTINGS_URL, WHATSAPP_APIS_URL, WhatsappApiService } from '../../services/whatsapp-api.service';
import { daysToExpiry, keepAliveCooldownMs } from '../../utils/api-status';
import { ApisPageComponent } from './apis-page.component';

function session(name: string, status: WhatsappApiStatus): WhatsappApi {
  return {
    id: name,
    name,
    session_id: name,
    enabled: true,
    status,
    phone: null,
    status_checked_at: null,
    last_error: null,
    created_at: '',
    last_activity_at: new Date().toISOString(),
    keepalive_last_error: null,
  };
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

  it('deshabilita «Mantener activas» con menos de 2 sesiones conectadas y lo habilita con 2 o más', () => {
    TestBed.configureTestingModule({
      imports: [ApisPageComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(ApisPageComponent);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne(GET_WHATSAPP_SETTINGS_URL).flush([]);
    http.expectOne(WHATSAPP_APIS_URL).flush({ apis: [session('ventas', 'ready'), session('soporte', 'disconnected')] });
    fixture.detectChanges();

    const page: HTMLElement = fixture.nativeElement;
    const keepAliveButton = () =>
      Array.from(page.querySelectorAll('button')).find((button) => button.textContent?.includes('Mantener activas'));
    expect(keepAliveButton()?.disabled).toBeTrue();
    expect(page.textContent).toContain('al menos 2 sesiones conectadas');

    TestBed.inject(WhatsappApiService)['apisState'].set([session('ventas', 'ready'), session('soporte', 'ready')]);
    fixture.detectChanges();
    expect(keepAliveButton()?.disabled).toBeFalse();
  });
});

describe('utils de keep-alive', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');

  it('daysToExpiry cuenta los días que faltan para los 15 sin actividad', () => {
    expect(daysToExpiry('2026-12-21T08:00:00Z', now)).toBe(15);
    expect(daysToExpiry('2026-12-08T12:00:00Z', now)).toBe(2);
    expect(daysToExpiry('2026-11-01T12:00:00Z', now)).toBe(0);
    expect(daysToExpiry(null, now)).toBeNull();
  });

  it('keepAliveCooldownMs bloquea 30 minutos tras un lanzamiento manual', () => {
    expect(keepAliveCooldownMs('2026-12-21T11:45:00Z', now)).toBe(15 * 60 * 1000);
    expect(keepAliveCooldownMs('2026-12-21T11:00:00Z', now)).toBe(0);
    expect(keepAliveCooldownMs(null, now)).toBe(0);
  });
});
