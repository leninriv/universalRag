import { estimateSeconds, formatDuration, throughput, windowDays } from './broadcast-plan';

describe('estimateSeconds', () => {
  it('cuenta que el worker solo trabaja parte de cada minuto', () => {
    // 250 por API, ciclo de 11,5 s: caben 2 por minuto con 20 s de trabajo.
    expect(estimateSeconds(1000, 4, 8, 7, 0, 20)).toBe(124 * 60 + 11.5);
    expect(estimateSeconds(1000, 4, 8, 7, 0, 30)).toBe(83 * 60);
  });

  it('es continuo si los mensajes llenan el minuto', () => {
    expect(estimateSeconds(101, 1, 1, 0, 0, 60)).toBe(100);
  });

  it('con esperas de más de un minuto sale uno cada varios minutos', () => {
    expect(estimateSeconds(3, 1, 90, 0, 0, 20)).toBe(240);
  });

  it('es cero sin mensajes, sin APIs, con un solo envío por API o sin esperas', () => {
    expect(estimateSeconds(0, 2, 8, 7)).toBe(0);
    expect(estimateSeconds(10, 0, 8, 7)).toBe(0);
    expect(estimateSeconds(1, 1, 8, 7)).toBe(0);
    expect(estimateSeconds(10, 1, 0, 0, 0)).toBe(0);
  });
});

describe('formatDuration', () => {
  it('da formato legible a la duración', () => {
    expect(formatDuration(45)).toBe('45 s');
    expect(formatDuration(12 * 60)).toBe('12 min');
    expect(formatDuration(3600)).toBe('1 h');
    expect(formatDuration(3600 + 5 * 60)).toBe('1 h 05 min');
  });
});

describe('windowDays', () => {
  it('reparte el envío en la franja diaria', () => {
    expect(windowDays(3600, '08:00', '20:00')).toBe(1);
    expect(windowDays(13 * 3600, '08:00', '20:00')).toBe(2);
    expect(windowDays(13 * 3600, '00:00', '00:00')).toBe(1);
    expect(windowDays(5 * 3600, '22:00', '02:00')).toBe(2);
  });
});

describe('throughput', () => {
  const createdAt = '2026-12-07T10:00:00Z';

  it('mide hasta que terminó el envío', () => {
    expect(throughput(30, createdAt, '2026-12-07T10:05:00Z')).toEqual({ seconds: 300, perMinute: 6 });
  });

  it('mide hasta ahora mientras sigue en curso', () => {
    expect(throughput(4, createdAt, null, Date.parse('2026-12-07T10:02:00Z'))).toEqual({ seconds: 120, perMinute: 2 });
  });

  it('no divide entre cero', () => {
    expect(throughput(0, createdAt, createdAt).perMinute).toBe(0);
  });
});
