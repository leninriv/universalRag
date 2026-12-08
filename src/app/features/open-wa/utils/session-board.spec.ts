import { LiveResult, LiveSession } from '../models/broadcast.model';
import { arrivals, resultView, sessionState, sessionStateView } from './session-board';

const result = (id: number, attempts = 1): LiveResult => ({ id, phone: `59390000000${id}`, status: 'sent', attempts, error: null });
const session = (changes: Partial<LiveSession> = {}): LiveSession => ({
  id: 'a',
  name: 'Ventas',
  phone: null,
  status: 'ready',
  enabled: true,
  participates: true,
  current: null,
  busy_other: false,
  recent: [],
  sent: 0,
  errors: 0,
  ...changes,
});

describe('session-board', () => {
  it('distingue disponible, enviando, ocupada, desconectada e inactiva', () => {
    expect(sessionState(session())).toBe('available');
    expect(sessionState(session({ current: { id: 1, phone: '1' } }))).toBe('sending');
    expect(sessionState(session({ busy_other: true }))).toBe('busy');
    expect(sessionState(session({ status: 'disconnected' }))).toBe('disconnected');
    expect(sessionState(session({ participates: false }))).toBe('inactive');
    expect(sessionStateView(session({ participates: false, enabled: false })).label).toBe('Desactivada');
  });

  it('no anima en la primera consulta ni si nada cambió', () => {
    const sessions = [session({ recent: [result(1)] })];

    expect(arrivals(undefined, sessions).size).toBe(0);
    expect(arrivals(sessions, [session({ recent: [result(1)] })]).size).toBe(0);
  });

  it('repite el envío que ocurrió entre dos consultas', () => {
    expect(arrivals([session()], [session({ recent: [result(1)] })]).get('a')).toBe('replay');
    // Un reintento del mismo mensaje también es un intento nuevo.
    expect(arrivals([session({ recent: [result(1)] })], [session({ recent: [result(1, 2)] })]).get('a')).toBe('replay');
  });

  it('solo revela el resultado si ya se veía enviando', () => {
    const before = [session({ current: { id: 2, phone: '2' }, recent: [result(1)] })];

    expect(arrivals(before, [session({ recent: [result(2), result(1)] })]).get('a')).toBe('result');
  });

  it('un mensaje que volvió a la cola se muestra como reintento', () => {
    expect(resultView('queued').label).toBe('Falló, se reintenta');
    expect(resultView('sent').label).toBe('Enviado');
  });
});
