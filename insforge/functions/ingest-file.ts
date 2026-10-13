/**
 * Edge function `ingest-file` (Deno, InsForge).
 *
 * POST /functions/ingest-file
 * Authorization: Bearer <token de un usuario con sesión iniciada>
 * Body: multipart/form-data con `file` (.pdf, .doc o .docx) y `source` opcional (por defecto, el nombre del archivo).
 *
 * Envía el archivo al servicio MarkItDown (`MARKITDOWN_URL/convert`), que devuelve el contenido en Markdown,
 * y lo ingesta en el RAG llamando a la edge function `ingest` con el mismo token del usuario.
 */
const ALLOWED_EXTENSIONS = ['pdf', 'doc', 'docx'];
const MAX_FILE_BYTES = 10_000_000;
const MAX_SOURCE_CHARS = 300;
const CONVERT_TIMEOUT_MS = 120_000;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export default async function (req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Método no permitido. Usa POST.' }, 405);
  }

  const baseUrl = Deno.env.get('INSFORGE_BASE_URL');
  const markitdownUrl = Deno.env.get('MARKITDOWN_URL');
  const markitdownKey = Deno.env.get('MARKITDOWN_API_KEY');
  if (!baseUrl || !markitdownUrl || !markitdownKey) {
    return json({ error: 'Faltan los secrets INSFORGE_BASE_URL, MARKITDOWN_URL o MARKITDOWN_API_KEY.' }, 500);
  }

  // `ingest` valida la sesión; aquí solo se exige que haya un token para no convertir archivos de anónimos.
  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ') || authorization.length <= 'Bearer '.length) {
    return json({ error: 'No autorizado: inicia sesión y envía tu token de acceso.' }, 401);
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ error: 'El cuerpo debe ser multipart/form-data con el campo `file`.' }, 400);
  }

  const file = form.get('file');
  if (!(file instanceof File)) {
    return json({ error: '`file` es obligatorio.' }, 400);
  }
  const extension = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
  if (!ALLOWED_EXTENSIONS.includes(extension)) {
    return json({ error: `Tipo de archivo no permitido. Usa: ${ALLOWED_EXTENSIONS.join(', ')}.` }, 415);
  }
  if (file.size === 0) {
    return json({ error: 'El archivo está vacío.' }, 400);
  }
  if (file.size > MAX_FILE_BYTES) {
    return json({ error: `El archivo supera el máximo de ${MAX_FILE_BYTES / 1_000_000} MB.` }, 413);
  }

  const rawSource = form.get('source');
  const source = (typeof rawSource === 'string' && rawSource.trim() ? rawSource.trim() : file.name).trim();
  if (source.length > MAX_SOURCE_CHARS) {
    return json({ error: `\`source\` no puede superar ${MAX_SOURCE_CHARS} caracteres.` }, 400);
  }

  try {
    const markdown = await convertToMarkdown(file, markitdownUrl, markitdownKey);
    if (!markdown) {
      return json({ error: 'No se pudo extraer texto del archivo.' }, 422);
    }

    const ingestResponse = await fetch(`${baseUrl.replace(/\/+$/, '')}/functions/ingest`, {
      method: 'POST',
      headers: { Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: markdown, source }),
    });
    const body = await ingestResponse.json().catch(() => ({ error: 'Respuesta inválida de ingest.' }));
    return json(ingestResponse.ok ? { ...body, markdown_chars: markdown.length } : body, ingestResponse.status);
  } catch (error) {
    console.error('ingest-file failed', error);
    return json({ error: error instanceof Error ? error.message : 'Error inesperado.' }, 502);
  }
}

/** Envía el archivo a MarkItDown y devuelve el Markdown resultante (el servicio responde `text/markdown`). */
async function convertToMarkdown(file: File, serviceUrl: string, apiKey: string): Promise<string> {
  const body = new FormData();
  body.append('file', file, file.name);
  const response = await fetch(`${serviceUrl.replace(/\/+$/, '')}/convert`, {
    method: 'POST',
    headers: { 'X-API-Key': apiKey },
    body,
    signal: AbortSignal.timeout(CONVERT_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`MarkItDown respondió ${response.status} al convertir el archivo: ${(await response.text()).slice(0, 300)}`);
  }
  return (await response.text()).trim();
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}
