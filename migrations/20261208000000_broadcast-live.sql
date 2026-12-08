-- Vista en vivo de un envío: qué hace cada teléfono ahora y sus últimos resultados. Es una consulta ligera
-- (la pantalla la pide cada 1,5 s mientras el envío está en curso).

CREATE INDEX broadcast_messages_job_api_idx ON public.broadcast_messages (job_id, api_id, updated_at DESC);

-- Devuelve { status, created_at, finished_at, sessions: [...] }. Sesiones: las virtuales propias si el envío es
-- simulado; si no, todas las reales (`participates` = pueden enviar este envío). Por sesión:
--   current     mensaje de este envío que está en `sending` (o null)
--   busy_other  está enviando un mensaje de otro envío
--   recent      sus 5 últimos intentos en este envío (`queued` = falló y se reintentará)
--   sent        enviados + sin confirmar
--   errors      rechazados + fallidos
CREATE FUNCTION public.get_broadcast_live(p_job_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job public.broadcast_jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_job FROM public.broadcast_jobs WHERE id = p_job_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Envío no encontrado' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object(
    'status', v_job.status,
    'created_at', v_job.created_at,
    'finished_at', v_job.finished_at,
    'sessions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', a.id,
               'name', a.name,
               'phone', a.phone,
               'status', a.status,
               'enabled', a.enabled,
               'participates', v_job.simulation IS NOT NULL
                 OR (a.enabled AND (cardinality(v_job.api_ids) = 0 OR a.id = ANY (v_job.api_ids))),
               'current', (
                 SELECT jsonb_build_object('id', m.id, 'phone', m.phone)
                   FROM public.broadcast_messages AS m
                  WHERE m.status = 'sending' AND m.job_id = v_job.id AND m.api_id = a.id
                  ORDER BY m.updated_at DESC
                  LIMIT 1
               ),
               'busy_other', EXISTS (
                 SELECT 1 FROM public.broadcast_messages AS m
                  WHERE m.status = 'sending' AND m.job_id <> v_job.id AND m.api_id = a.id
               ),
               'recent', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object(
                          'id', r.id, 'phone', r.phone, 'status', r.status, 'attempts', r.attempts, 'error', r.error
                        ) ORDER BY r.updated_at DESC, r.id DESC)
                   FROM (
                     SELECT m.id, m.phone, m.status, m.attempts, m.error, m.updated_at
                       FROM public.broadcast_messages AS m
                      WHERE m.job_id = v_job.id AND m.api_id = a.id AND m.status <> 'sending'
                        AND (m.status <> 'queued' OR m.attempts > 0)
                      ORDER BY m.updated_at DESC, m.id DESC
                      LIMIT 5
                   ) AS r
               ), '[]'::jsonb),
               'sent', COALESCE(t.sent, 0),
               'errors', COALESCE(t.errors, 0)
             ) ORDER BY a.created_at, a.name)
        FROM public.whatsapp_apis AS a
        -- Una sola pasada por los mensajes del envío para los contadores de todas las sesiones.
        LEFT JOIN (
          SELECT m.api_id,
                 count(*) FILTER (WHERE m.status IN ('sent', 'unconfirmed')) AS sent,
                 count(*) FILTER (WHERE m.status IN ('rejected', 'failed')) AS errors
            FROM public.broadcast_messages AS m
           WHERE m.job_id = v_job.id AND m.api_id IS NOT NULL
           GROUP BY m.api_id
        ) AS t ON t.api_id = a.id
       WHERE CASE
               WHEN v_job.simulation IS NOT NULL THEN a.virtual_job_id = v_job.id
               ELSE a.virtual_job_id IS NULL
             END
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_broadcast_live(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_broadcast_live(UUID) TO authenticated;
