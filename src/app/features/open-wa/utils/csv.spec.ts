import { toCsv } from './csv';

describe('toCsv', () => {
  it('une con ; y salto de línea CRLF, con BOM', () => {
    expect(toCsv(['a', 'b'], [[1, 'x']])).toBe('﻿a;b\r\n1;x\r\n');
  });

  it('escapa separadores, comillas y saltos de línea', () => {
    expect(toCsv(['t'], [['a;b'], ['di "hola"'], ['l1\nl2'], [null]])).toBe(
      '﻿t\r\n"a;b"\r\n"di ""hola"""\r\n"l1\nl2"\r\n\r\n',
    );
  });
});
