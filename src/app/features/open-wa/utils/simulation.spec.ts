import { buildRecipients } from './recipients';
import { DEFAULT_SIMULATION, buildTestSheet, isSimulationValid, isTestCountValid } from './simulation';

describe('simulation', () => {
  it('genera teléfonos únicos y sin filas omitidas', () => {
    const list = buildRecipients(buildTestSheet(20_000), 'Telefono');

    expect(list.recipients.length).toBe(20_000);
    expect(list.duplicateCount).toBe(0);
    expect(list.emptyCount).toBe(0);
    expect(list.recipients[0].phone).toBe('0900000000');
  });

  it('limita la cantidad de destinatarios de prueba', () => {
    expect(isTestCountValid(1)).toBeTrue();
    expect(isTestCountValid(20_000)).toBeTrue();
    expect(isTestCountValid(0)).toBeFalse();
    expect(isTestCountValid(20_001)).toBeFalse();
    expect(isTestCountValid(1.5)).toBeFalse();
  });

  it('valida los rangos y que los porcentajes no pasen de 100', () => {
    expect(isSimulationValid(DEFAULT_SIMULATION)).toBeTrue();
    expect(isSimulationValid({ ...DEFAULT_SIMULATION, sessions: 21 })).toBeFalse();
    expect(isSimulationValid({ ...DEFAULT_SIMULATION, response_ms: -1 })).toBeFalse();
    expect(isSimulationValid({ ...DEFAULT_SIMULATION, failed_pct: 96 })).toBeFalse();
  });
});
