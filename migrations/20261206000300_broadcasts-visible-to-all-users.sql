-- Todos los usuarios son administradores: cualquier usuario con sesión ve y gestiona (pausar, reanudar,
-- cancelar, reintentar) todos los envíos, sin importar quién los creó. Son las mismas funciones de
-- `20261206000100_create-whatsapp-broadcasts.sql` sin el filtro por `user_id`. `broadcast_jobs.user_id`
-- sigue guardando quién creó el envío. `CREATE OR REPLACE` conserva los permisos: siguen cerradas para
-- `anon`.

-- Todos los envíos, los más recientes primero, con sus conteos.
CREATE OR REPLACE FUNCTION public.list_broadcast_jobs(p_limit INT DEFAULT 20, p_offset INT DEFAULT 0)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(s.item ORDER BY s.created_at DESC), '[]'::jsonb)
    FROM (
      SELECT j.created_at,
             jsonb_build_object(
               'id', j.id, 'name', j.name, 'status', j.status, 'total', j.total,
               'base_delay_ms', j.base_delay_ms, 'jitter_ms', j.jitter_ms,
               'created_at', j.created_at, 'finished_at', j.finished_at,
               'counts', public.wa_job_counts(j.id)
             ) AS item
        FROM public.broadcast_jobs AS j
       ORDER BY j.created_at DESC
       LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100)
      OFFSET GREATEST(COALESCE(p_offset, 0), 0)
    ) AS s;
$$;

-- Estado de un envío: conteos, avance por API y la información para explicar por qué no avanza
-- (fuera de la franja, o ninguna API conectada).
CREATE OR REPLACE FUNCTION public.get_broadcast_job(p_job_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job public.broadcast_jobs%ROWTYPE;
  v_result JSONB;
BEGIN
  SELECT * INTO v_job FROM public.broadcast_jobs WHERE id = p_job_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Envío no encontrado' USING ERRCODE = 'P0002';
  END IF;

  SELECT jsonb_build_object(
    'id', v_job.id, 'name', v_job.name, 'status', v_job.status, 'total', v_job.total,
    'base_delay_ms', v_job.base_delay_ms, 'jitter_ms', v_job.jitter_ms,
    'created_at', v_job.created_at, 'finished_at', v_job.finished_at,
    'counts', public.wa_job_counts(v_job.id),
    'in_window', public.wa_in_window(),
    'window_start', to_char(s.window_start, 'HH24:MI'),
    'window_end', to_char(s.window_end, 'HH24:MI'),
    'timezone', s.timezone,
    -- APIs que pueden enviar este envío (habilitadas y dentro de la selección) y lo que enviaron.
    'apis', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', a.id, 'name', a.name, 'status', a.status, 'enabled', a.enabled,
               'total', x.total, 'sent', x.sent, 'rejected', x.rejected, 'failed', x.failed
             ) ORDER BY a.created_at)
        FROM public.whatsapp_apis AS a
        LEFT JOIN LATERAL (
          SELECT count(*) AS total,
                 count(*) FILTER (WHERE m.status IN ('sent', 'unconfirmed')) AS sent,
                 count(*) FILTER (WHERE m.status = 'rejected') AS rejected,
                 count(*) FILTER (WHERE m.status = 'failed') AS failed
            FROM public.broadcast_messages AS m
           WHERE m.job_id = v_job.id AND m.api_id = a.id
        ) AS x ON true
       WHERE x.total > 0
          OR (a.enabled AND (cardinality(v_job.api_ids) = 0 OR a.id = ANY (v_job.api_ids)))
    ), '[]'::jsonb)
  )
    INTO v_result
    FROM public.whatsapp_settings AS s;

  RETURN v_result;
END;
$$;

-- Historial de mensajes de un envío con filtros (estado, API, teléfono) y paginación.
CREATE OR REPLACE FUNCTION public.list_broadcast_messages(
  p_job_id UUID,
  p_status TEXT DEFAULT NULL,
  p_api_id UUID DEFAULT NULL,
  p_search TEXT DEFAULT NULL,
  p_limit INT DEFAULT 25,
  p_offset INT DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_search TEXT := NULLIF(regexp_replace(COALESCE(p_search, ''), '\D', '', 'g'), '');
  v_total INT;
  v_items JSONB;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.broadcast_jobs WHERE id = p_job_id) THEN
    RAISE EXCEPTION 'Envío no encontrado' USING ERRCODE = 'P0002';
  END IF;

  SELECT count(*) INTO v_total
    FROM public.broadcast_messages AS m
   WHERE m.job_id = p_job_id
     AND (p_status IS NULL OR m.status = p_status)
     AND (p_api_id IS NULL OR m.api_id = p_api_id)
     AND (v_search IS NULL OR m.phone LIKE '%' || v_search || '%');

  SELECT COALESCE(jsonb_agg(s.item ORDER BY s.id), '[]'::jsonb) INTO v_items
    FROM (
      SELECT m.id,
             jsonb_build_object(
               'id', m.id, 'phone', m.phone, 'text', m.body, 'status', m.status, 'error', m.error,
               'attempts', m.attempts, 'api_id', m.api_id, 'api_name', a.name,
               'sent_at', m.sent_at, 'updated_at', m.updated_at
             ) AS item
        FROM public.broadcast_messages AS m
        LEFT JOIN public.whatsapp_apis AS a ON a.id = m.api_id
       WHERE m.job_id = p_job_id
         AND (p_status IS NULL OR m.status = p_status)
         AND (p_api_id IS NULL OR m.api_id = p_api_id)
         AND (v_search IS NULL OR m.phone LIKE '%' || v_search || '%')
       ORDER BY m.id
       LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 1000)
      OFFSET GREATEST(COALESCE(p_offset, 0), 0)
    ) AS s;

  RETURN jsonb_build_object('total', v_total, 'messages', v_items);
END;
$$;

-- Pausa, reanuda, cancela o reintenta los fallidos de un envío. Devuelve el estado nuevo del envío.
--   pause        running → paused
--   resume       paused → running
--   cancel       los mensajes en cola pasan a `cancelled` (los que se están enviando terminan)
--   retry_failed los `failed` vuelven a la cola; un envío terminado vuelve a `running`
CREATE OR REPLACE FUNCTION public.set_broadcast_status(p_job_id UUID, p_action TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job public.broadcast_jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_job FROM public.broadcast_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Envío no encontrado' USING ERRCODE = 'P0002';
  END IF;

  IF p_action = 'pause' THEN
    IF v_job.status <> 'running' THEN
      RAISE EXCEPTION 'Solo se puede pausar un envío en curso.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.broadcast_jobs SET status = 'paused' WHERE id = p_job_id;
  ELSIF p_action = 'resume' THEN
    IF v_job.status <> 'paused' THEN
      RAISE EXCEPTION 'Solo se puede reanudar un envío en pausa.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.broadcast_jobs SET status = 'running' WHERE id = p_job_id;
  ELSIF p_action = 'cancel' THEN
    IF v_job.status NOT IN ('running', 'paused') THEN
      RAISE EXCEPTION 'El envío ya terminó.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.broadcast_messages
       SET status = 'cancelled', updated_at = now()
     WHERE job_id = p_job_id AND status = 'queued';
    UPDATE public.broadcast_jobs SET status = 'cancelled', finished_at = now() WHERE id = p_job_id;
  ELSIF p_action = 'retry_failed' THEN
    IF v_job.status = 'cancelled' THEN
      RAISE EXCEPTION 'Un envío cancelado no se puede reintentar.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.broadcast_messages
       SET status = 'queued', attempts = 0, error = NULL, updated_at = now()
     WHERE job_id = p_job_id AND status = 'failed';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'No hay mensajes fallidos para reintentar.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.broadcast_jobs SET status = 'running', finished_at = NULL
     WHERE id = p_job_id AND status = 'completed';
  ELSE
    RAISE EXCEPTION 'p_action debe ser pause, resume, cancel o retry_failed.' USING ERRCODE = '22023';
  END IF;

  RETURN (SELECT status FROM public.broadcast_jobs WHERE id = p_job_id);
END;
$$;
