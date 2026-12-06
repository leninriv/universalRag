import { apiStatusView, canSend } from './api-status';

describe('api-status', () => {
  it('muestra "Conectada" solo para ready', () => {
    expect(apiStatusView('ready')).toEqual({ label: 'Conectada', icon: 'check_circle', tone: 'ok' });
    expect(canSend('ready')).toBeTrue();
    expect(canSend('disconnected')).toBeFalse();
  });

  it('marca como error las sesiones que no pueden enviar', () => {
    for (const status of ['disconnected', 'failed', 'unreachable']) {
      expect(apiStatusView(status).tone).toBe('error');
    }
  });

  it('trata un estado desconocido como "Sin verificar"', () => {
    expect(apiStatusView('algo-nuevo').label).toBe('Sin verificar');
  });
});
