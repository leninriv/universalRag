import { parseMessageContent } from './message-content';

describe('parseMessageContent', () => {
  it('devuelve solo texto cuando no hay bloques html', () => {
    expect(parseMessageContent('m1', 'Hola')).toEqual([{ type: 'text', text: 'Hola' }]);
  });

  it('separa el texto del documento html y toma el título', () => {
    const parts = parseMessageContent('m1', 'Aquí está:\n```html\n<html><title>Ventas</title></html>\n```');
    expect(parts.length).toBe(2);
    expect(parts[1]).toEqual({
      type: 'html',
      artifact: { id: 'm1:0', title: 'Ventas', html: '<html><title>Ventas</title></html>' },
    });
  });

  it('acepta un bloque sin cerrar', () => {
    const parts = parseMessageContent('m1', '```html\n<div>x</div>');
    expect(parts).toEqual([{ type: 'html', artifact: { id: 'm1:0', title: 'Vista previa HTML', html: '<div>x</div>' } }]);
  });
});
