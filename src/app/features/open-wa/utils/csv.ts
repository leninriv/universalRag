/** Celda CSV: entre comillas si lleva separador, comillas o saltos de línea. */
function cell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV para Excel en español: separador `;` y BOM UTF-8 (para que respete las tildes). */
export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers, ...rows].map((row) => row.map(cell).join(';'));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/** Descarga un texto como archivo en el navegador. */
export function downloadText(filename: string, content: string, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
