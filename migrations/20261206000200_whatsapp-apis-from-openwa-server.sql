-- El servidor OpenWA es uno solo: su URL y su API key salen de la tabla y pasan a los secrets
-- `OPENWA_URL` y `OPENWA_API_KEY`. La lista de sesiones que ve el usuario se pide a OpenWA
-- (`GET /api/sessions`) cada vez que se abre el módulo: ningún cliente lee ya esta tabla.
--
-- `whatsapp_apis` NO se elimina porque es el estado del motor de envíos, que OpenWA no guarda:
--   * `next_send_at`: reloj de cada sesión (espera base + aleatorio entre mensajes). Tiene que
--     persistir entre las invocaciones del worker (una por minuto).
--   * La fila es el candado (`FOR UPDATE` en `wa_claim_message`) que impide que dos invocaciones
--     envíen a la vez por la misma sesión.
--   * `enabled`: interruptor para dejar de usar una sesión sin desconectarla.
--   * `id`: lo referencian `broadcast_messages.api_id` (qué sesión envió cada mensaje) y
--     `broadcast_jobs.api_ids` (sesiones elegidas para un envío).
-- `name`, `status` y `phone` son una copia de OpenWA para esas funciones SQL; la refrescan el worker
-- (cada minuto) y la edge function `whatsapp-apis` (cada vez que se abre el módulo).

-- Si una misma sesión estaba registrada más de una vez (con otra URL), se conserva la más antigua.
DELETE FROM public.whatsapp_apis AS a
 USING public.whatsapp_apis AS b
 WHERE a.session_id = b.session_id
   AND (a.created_at, a.id) > (b.created_at, b.id);

-- Los clientes ya no leen la tabla: la lista sale de la edge function `whatsapp-apis` (acción `refresh`).
DROP FUNCTION public.list_whatsapp_apis();

-- Al quitar `base_url` Postgres elimina también UNIQUE (base_url, session_id).
ALTER TABLE public.whatsapp_apis
  DROP COLUMN base_url,
  DROP COLUMN api_key,
  ADD CONSTRAINT whatsapp_apis_session_id_key UNIQUE (session_id);
