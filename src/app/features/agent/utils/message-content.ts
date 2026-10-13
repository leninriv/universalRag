/** Documento HTML que el agente devolvió dentro de una respuesta (bloque ```html). */
export interface HtmlArtifact {
  /** `<id del mensaje>:<posición del bloque>`. */
  id: string;
  title: string;
  html: string;
}

export type MessagePart = { type: 'text'; text: string } | { type: 'html'; artifact: HtmlArtifact };

const HTML_FENCE = /```html[^\S\n]*\n([\s\S]*?)(?:```|$)/gi;
const DEFAULT_TITLE = 'Vista previa HTML';

/** Separa una respuesta en texto y bloques ```html (también uno sin cerrar, si la respuesta se cortó). */
export function parseMessageContent(messageId: string, content: string): MessagePart[] {
  const parts: MessagePart[] = [];
  let last = 0;
  let index = 0;

  for (const match of content.matchAll(HTML_FENCE)) {
    pushText(parts, content.slice(last, match.index));
    const html = match[1].trim();
    if (html) {
      parts.push({ type: 'html', artifact: { id: `${messageId}:${index++}`, title: titleOf(html), html } });
    }
    last = match.index + match[0].length;
  }
  pushText(parts, content.slice(last));
  return parts;
}

function pushText(parts: MessagePart[], text: string): void {
  const trimmed = text.trim();
  if (trimmed) {
    parts.push({ type: 'text', text: trimmed });
  }
}

function titleOf(html: string): string {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1].replace(/\s+/g, ' ').trim();
  return title || DEFAULT_TITLE;
}
