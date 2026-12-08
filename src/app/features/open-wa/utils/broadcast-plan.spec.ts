import { estimateSeconds, formatDuration, throughput } from './broadcast-plan';

describe('broadcast-plan', () => {
  it('reparte los mensajes entre las APIs y usa la espera media', () => {
    // 1.000 mensajes / 4 APIs = 250 por API; 249 esperas de 8 + 7/2 = 11,5 s.
    expect(estimateSeconds(1000, 4, 8, 7)).toBe(249 * 11.5);
  });

  it('no tarda nada sin mensajes ni APIs, y un solo mensaje sale sin espera', () => {
    expect(estimateSeconds(0, 2, 8, 7)).toBe(0);
    expect(estimateSeconds(10, 0, 8, 7)).toBe(0);
    expect(estimateSeconds(1, 1, 8, 7)).toBe(0);
  });

  it('da formato legible a la duración', () => {
    expect(formatDuration(45)).toBe('45 s');
    expect(formatDuration(12 * 60)).toBe('12 min');
    expect(formatDuration(3600)).toBe('1 h');
    expect(formatDuration(3600 + 5 * 60)).toBe('1 h 05 min');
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
