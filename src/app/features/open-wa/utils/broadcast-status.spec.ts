import { isActiveStatus, jobStatusView, messageStatusView, progressPercent } from './broadcast-status';

describe('broadcast-status', () => {
  it('calcula el avance sin contar lo pendiente', () => {
    expect(progressPercent({ queued: 30, sending: 1, sent: 60, rejected: 9 }, 100)).toBe(69);
    expect(progressPercent({}, 0)).toBe(0);
    expect(progressPercent({ sent: 10 }, 10)).toBe(100);
  });

  it('describe los estados de envío y de mensaje', () => {
    expect(jobStatusView('paused').label).toBe('En pausa');
    expect(messageStatusView('rejected').tone).toBe('error');
    expect(messageStatusView('unconfirmed').label).toBe('Sin confirmar');
  });

  it('solo refresca los envíos en curso o en pausa', () => {
    expect(isActiveStatus('running')).toBeTrue();
    expect(isActiveStatus('paused')).toBeTrue();
    expect(isActiveStatus('completed')).toBeFalse();
    expect(isActiveStatus('cancelled')).toBeFalse();
  });
});
