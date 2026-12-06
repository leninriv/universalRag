import { HttpErrorResponse } from '@angular/common/http';

/** Mensaje de error de una respuesta de las edge functions (`{ error }`) o, si no hay, el de respaldo. */
export function httpErrorMessage(error: unknown, fallback: string): string {
  const body =
    error instanceof HttpErrorResponse ? (error.error as { error?: unknown; message?: unknown } | null) : null;
  const message = body?.error ?? body?.message;
  return typeof message === 'string' ? message : fallback;
}
