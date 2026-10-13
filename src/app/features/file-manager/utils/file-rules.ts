/** Tipos de archivo que se pueden cargar, con su etiqueta e ícono (Material Symbols). Texto plano va directo a `ingest`; PDF/Word pasan por `ingest-file` (conversión a Markdown). */
const FILE_TYPES: Record<string, { label: string; icon: string }> = {
  txt: { label: 'TXT', icon: 'article' },
  md: { label: 'MD', icon: 'article' },
  csv: { label: 'CSV', icon: 'table_chart' },
  pdf: { label: 'PDF', icon: 'picture_as_pdf' },
  doc: { label: 'Word', icon: 'description' },
  docx: { label: 'Word', icon: 'description' },
};

/** Extensiones que el backend convierte a Markdown antes de ingestar. */
const CONVERTED_EXTENSIONS: readonly string[] = ['pdf', 'doc', 'docx'];

const UNKNOWN_TYPE = { label: 'Archivo', icon: 'draft' };

export const UPLOAD_RULES = {
  extensions: Object.keys(FILE_TYPES),
  maxSizeBytes: 200_000,
  maxConvertedSizeBytes: 10_000_000,
} as const;

/** Valor del atributo `accept` del `<input type="file">`. */
export const ACCEPT_ATTR = UPLOAD_RULES.extensions.map((extension) => `.${extension}`).join(',');

/** Texto de ayuda con los tipos y el tamaño permitidos. */
export const UPLOAD_HINT = `${UPLOAD_RULES.extensions.map((extension) => extension.toUpperCase()).join(', ')} · máx. ${UPLOAD_RULES.maxSizeBytes / 1000} KB (PDF y Word: ${UPLOAD_RULES.maxConvertedSizeBytes / 1_000_000} MB)`;

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** `true` si el archivo (PDF/Word) se envía a `ingest-file` para convertirlo a Markdown. */
export function needsConversion(name: string): boolean {
  return CONVERTED_EXTENSIONS.includes(fileExtension(name));
}

export function fileTypeOf(name: string): { label: string; icon: string } {
  return FILE_TYPES[fileExtension(name)] ?? UNKNOWN_TYPE;
}

/** Devuelve el motivo por el que no se puede cargar el archivo, o `null` si es válido. Se valida por extensión: el MIME de md/csv no es confiable. */
export function validateFile(file: Pick<File, 'name' | 'size'>): string | null {
  if (!UPLOAD_RULES.extensions.includes(fileExtension(file.name))) {
    return 'Tipo de archivo no permitido.';
  }
  const maxSize = needsConversion(file.name) ? UPLOAD_RULES.maxConvertedSizeBytes : UPLOAD_RULES.maxSizeBytes;
  if (file.size > maxSize) {
    return `Supera el máximo de ${maxSize >= 1_000_000 ? `${maxSize / 1_000_000} MB` : `${maxSize / 1000} KB`}.`;
  }
  if (file.size === 0) {
    return 'El archivo está vacío.';
  }
  return null;
}
