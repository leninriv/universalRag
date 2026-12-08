-- Envíos simulados: probar la cola, los delays y el volumen del `broadcast-worker` sin enviar nada por WhatsApp.
--
-- Un envío es simulado si `broadcast_jobs.simulation` no es null:
--   { sessions, response_ms, unconfirmed_pct, rejected_pct, failed_pct }
-- Cada envío simulado tiene sus propias sesiones virtuales (filas de `whatsapp_apis` con `virtual_job_id`),
-- así reutiliza el reloj, el candado y el historial por API. Aislamiento: una sesión virtual solo toma
-- mensajes de su envío y una sesión real nunca toma mensajes de un envío simulado. Los simulados ignoran
-- la franja horaria.
--
-- Además: tiempo de trabajo del worker por minuto configurable y hasta 20.000 mensajes por envío.

ALTER TABLE public.broadcast_jobs ADD COLUMN simulation JSONB;

ALTER TABLE public.whatsapp_apis
  ADD COLUMN virtual_job_id UUID REFERENCES public.broadcast_jobs(id) ON DELETE CASCADE;

CREATE INDEX whatsapp_apis_virtual_job_idx ON public.whatsapp_apis (virtual_job_id)
  WHERE virtual_job_id IS NOT NULL;

-- Segundos que el worker dedica a enviar en cada invocación (una por minuto). El máximo deja margen al
-- límite de 60 s del runtime: consulta de estado (10 s) + presupuesto + un envío (20 s).
ALTER TABLE public.whatsapp_settings
  ADD COLUMN worker_budget_seconds INT NOT NULL DEFAULT 20 CHECK (worker_budget_seconds BETWEEN 5 AND 30);

-- Cambia el tipo de retorno: hay que recrearla.
DROP FUNCTION public.get_whatsapp_settings();

CREATE FUNCTION public.get_whatsapp_settings()
RETURNS TABLE (
  base_delay_ms INT,
  jitter_ms INT,
  window_start TEXT,
  window_end TEXT,
  timezone TEXT,
  worker_budget_seconds INT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.base_delay_ms, s.jitter_ms,
         to_char(s.window_start, 'HH24:MI'), to_char(s.window_end, 'HH24:MI'), s.timezone,
         s.worker_budget_seconds
    FROM public.whatsapp_settings AS s;
$$;

REVOKE EXECUTE ON FUNCTION public.get_whatsapp_settings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_whatsapp_settings() TO authenticated, project_admin;

-- ---------------------------------------------------------------------------
-- Crear envíos (con parámetro nuevo: se elimina la firma anterior para no dejar una sobrecarga)
-- ---------------------------------------------------------------------------

DROP FUNCTION public.create_broadcast(TEXT, JSONB, INT, INT, UUID[]);

-- Crea un envío con sus mensajes. p_messages = [{ "phone": "...", "text": "..." }].
-- Los teléfonos inválidos (8 a 15 dígitos) quedan como `rejected` para que se vean en el historial.
-- Sin ritmo (null) usa el de whatsapp_settings. Con p_simulation no se envía nada por WhatsApp: se ignora
-- p_api_ids y se crean las sesiones virtuales del envío. Devuelve el id del envío.
CREATE FUNCTION public.create_broadcast(
  p_name TEXT,
  p_messages JSONB,
  p_base_delay_ms INT DEFAULT NULL,
  p_jitter_ms INT DEFAULT NULL,
  p_api_ids UUID[] DEFAULT '{}',
  p_simulation JSONB DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user UUID := (SELECT auth.uid());
  v_job UUID;
  v_count INT;
  v_base INT;
  v_jitter INT;
  v_apis UUID[] := COALESCE(p_api_ids, '{}');
  v_simulation JSONB;
  v_sessions INT;
  v_response_ms INT;
  v_unconfirmed NUMERIC;
  v_rejected NUMERIC;
  v_failed NUMERIC;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'El nombre del envío es obligatorio (máx. 200 caracteres).' USING ERRCODE = '22023';
  END IF;
  IF p_messages IS NULL OR jsonb_typeof(p_messages) <> 'array' THEN
    RAISE EXCEPTION 'p_messages debe ser un arreglo.' USING ERRCODE = '22023';
  END IF;
  v_count := jsonb_array_length(p_messages);
  IF v_count NOT BETWEEN 1 AND 20000 THEN
    RAISE EXCEPTION 'Un envío debe tener entre 1 y 20.000 mensajes.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_messages) AS e
     WHERE jsonb_typeof(e) <> 'object' OR length(btrim(COALESCE(e ->> 'text', ''))) NOT BETWEEN 1 AND 4096
  ) THEN
    RAISE EXCEPTION 'Cada mensaje necesita un texto de 1 a 4.096 caracteres.' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(p_base_delay_ms, s.base_delay_ms), COALESCE(p_jitter_ms, s.jitter_ms)
    INTO v_base, v_jitter
    FROM public.whatsapp_settings AS s;
  IF v_base NOT BETWEEN 1000 AND 600000 OR v_jitter NOT BETWEEN 0 AND 600000 THEN
    RAISE EXCEPTION 'La espera debe estar entre 1 y 600 segundos (aleatorio: 0 a 600).' USING ERRCODE = '22023';
  END IF;

  IF p_simulation IS NOT NULL AND jsonb_typeof(p_simulation) <> 'null' THEN
    v_sessions := (p_simulation ->> 'sessions')::int;
    v_response_ms := (p_simulation ->> 'response_ms')::int;
    v_unconfirmed := (p_simulation ->> 'unconfirmed_pct')::numeric;
    v_rejected := (p_simulation ->> 'rejected_pct')::numeric;
    v_failed := (p_simulation ->> 'failed_pct')::numeric;
    IF v_sessions IS NULL OR v_sessions NOT BETWEEN 1 AND 20 THEN
      RAISE EXCEPTION 'Las sesiones virtuales deben ser entre 1 y 20.' USING ERRCODE = '22023';
    END IF;
    IF v_response_ms IS NULL OR v_response_ms NOT BETWEEN 0 AND 10000 THEN
      RAISE EXCEPTION 'La demora de respuesta debe estar entre 0 y 10 segundos.' USING ERRCODE = '22023';
    END IF;
    IF v_unconfirmed IS NULL OR v_rejected IS NULL OR v_failed IS NULL
       OR LEAST(v_unconfirmed, v_rejected, v_failed) < 0 OR v_unconfirmed + v_rejected + v_failed > 100 THEN
      RAISE EXCEPTION 'Los porcentajes deben ser positivos y sumar como máximo 100.' USING ERRCODE = '22023';
    END IF;
    v_simulation := jsonb_build_object(
      'sessions', v_sessions, 'response_ms', v_response_ms,
      'unconfirmed_pct', v_unconfirmed, 'rejected_pct', v_rejected, 'failed_pct', v_failed
    );
    v_apis := '{}';
  ELSIF cardinality(v_apis) > 0 AND (
    SELECT count(*) FROM public.whatsapp_apis AS a WHERE a.id = ANY (v_apis) AND a.virtual_job_id IS NULL
  ) <> (SELECT count(DISTINCT x) FROM unnest(v_apis) AS x) THEN
    RAISE EXCEPTION 'Alguna de las APIs elegidas no existe.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.broadcast_jobs (user_id, name, base_delay_ms, jitter_ms, api_ids, total, simulation)
  VALUES (v_user, btrim(p_name), v_base, v_jitter, v_apis, v_count, v_simulation)
  RETURNING id INTO v_job;

  IF v_simulation IS NOT NULL THEN
    INSERT INTO public.whatsapp_apis (name, session_id, status, virtual_job_id, created_at)
    SELECT 'Virtual ' || n, 'sim-' || v_job || '-' || n, 'ready', v_job,
           -- Un instante distinto por sesión para que se listen en orden.
           now() + n * interval '1 microsecond'
      FROM generate_series(1, v_sessions) AS n;
  END IF;

  INSERT INTO public.broadcast_messages (job_id, phone, body, status, error)
  SELECT v_job,
         m.phone,
         m.body,
         CASE WHEN length(m.phone) BETWEEN 8 AND 15 THEN 'queued' ELSE 'rejected' END,
         CASE WHEN length(m.phone) BETWEEN 8 AND 15 THEN NULL ELSE 'Número de teléfono inválido.' END
    FROM (
      SELECT public.wa_normalize_phone(e ->> 'phone') AS phone, btrim(e ->> 'text') AS body
        FROM jsonb_array_elements(p_messages) WITH ORDINALITY AS t(e, n)
       ORDER BY t.n
    ) AS m;

  -- Si ningún mensaje quedó en cola (todos inválidos), el envío ya terminó.
  IF NOT EXISTS (SELECT 1 FROM public.broadcast_messages WHERE job_id = v_job AND status = 'queued') THEN
    UPDATE public.broadcast_jobs SET status = 'completed', finished_at = now() WHERE id = v_job;
  END IF;

  RETURN v_job;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_broadcast(TEXT, JSONB, INT, INT, UUID[], JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_broadcast(TEXT, JSONB, INT, INT, UUID[], JSONB) TO authenticated;

-- Elimina un envío simulado con sus mensajes y sesiones virtuales. Los envíos reales no se pueden borrar.
CREATE FUNCTION public.delete_broadcast(p_job_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job public.broadcast_jobs%ROWTYPE;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_job FROM public.broadcast_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Envío no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_job.simulation IS NULL THEN
    RAISE EXCEPTION 'Solo se pueden eliminar los envíos de simulación.' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.broadcast_jobs WHERE id = p_job_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.delete_broadcast(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_broadcast(UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- Consultas de los clientes (`CREATE OR REPLACE` conserva los permisos)
-- ---------------------------------------------------------------------------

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
               'simulation', j.simulation,
               'counts', public.wa_job_counts(j.id)
             ) AS item
        FROM public.broadcast_jobs AS j
       ORDER BY j.created_at DESC
       LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100)
      OFFSET GREATEST(COALESCE(p_offset, 0), 0)
    ) AS s;
$$;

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
    'simulation', v_job.simulation,
    'counts', public.wa_job_counts(v_job.id),
    -- Los envíos simulados ignoran la franja.
    'in_window', v_job.simulation IS NOT NULL OR public.wa_in_window(),
    'window_start', to_char(s.window_start, 'HH24:MI'),
    'window_end', to_char(s.window_end, 'HH24:MI'),
    'timezone', s.timezone,
    -- APIs que pueden enviar este envío y lo que enviaron: las virtuales propias si es simulado; si no,
    -- las reales habilitadas y dentro de la selección.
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
       WHERE CASE
               WHEN v_job.simulation IS NOT NULL THEN a.virtual_job_id = v_job.id
               ELSE a.virtual_job_id IS NULL
                    AND (x.total > 0 OR (a.enabled AND (cardinality(v_job.api_ids) = 0 OR a.id = ANY (v_job.api_ids))))
             END
    ), '[]'::jsonb)
  )
    INTO v_result
    FROM public.whatsapp_settings AS s;

  RETURN v_result;
END;
$$;

-- ---------------------------------------------------------------------------
-- Funciones del worker
-- ---------------------------------------------------------------------------

-- ¿Hay trabajo? `queued` = mensajes reales en cola (solo salen dentro de la franja);
-- `simulated_queued` = mensajes de envíos simulados (salen a cualquier hora).
CREATE OR REPLACE FUNCTION public.wa_pending()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'queued', count(*) FILTER (WHERE j.simulation IS NULL),
    'simulated_queued', count(*) FILTER (WHERE j.simulation IS NOT NULL),
    'in_window', public.wa_in_window()
  )
    FROM public.broadcast_messages AS m
    JOIN public.broadcast_jobs AS j ON j.id = m.job_id
   WHERE m.status = 'queued' AND j.status = 'running';
$$;

-- Igual que antes, más el aislamiento de la simulación; `claimed` incluye `simulation` (null = envío real).
CREATE OR REPLACE FUNCTION public.wa_claim_message(p_api_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_api public.whatsapp_apis%ROWTYPE;
  v_msg RECORD;
BEGIN
  SELECT * INTO v_api FROM public.whatsapp_apis WHERE id = p_api_id FOR UPDATE;
  IF NOT FOUND OR NOT v_api.enabled OR v_api.status <> 'ready'
     OR (v_api.virtual_job_id IS NULL AND NOT public.wa_in_window()) THEN
    RETURN jsonb_build_object('status', 'blocked');
  END IF;
  IF v_api.next_send_at > now() THEN
    RETURN jsonb_build_object(
      'status', 'wait',
      'wait_ms', ceil(extract(epoch FROM (v_api.next_send_at - now())) * 1000)::int
    );
  END IF;

  SELECT m.id, m.phone, m.body, j.simulation
    INTO v_msg
    FROM public.broadcast_messages AS m
    JOIN public.broadcast_jobs AS j ON j.id = m.job_id
   WHERE m.status = 'queued'
     AND j.status = 'running'
     AND CASE
           WHEN v_api.virtual_job_id IS NOT NULL THEN j.id = v_api.virtual_job_id AND j.simulation IS NOT NULL
           ELSE j.simulation IS NULL AND (cardinality(j.api_ids) = 0 OR p_api_id = ANY (j.api_ids))
         END
   ORDER BY j.created_at, m.id
   LIMIT 1
   FOR UPDATE OF m SKIP LOCKED;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'idle');
  END IF;

  UPDATE public.broadcast_messages
     SET status = 'sending', api_id = p_api_id, updated_at = now()
   WHERE id = v_msg.id;
  UPDATE public.whatsapp_apis SET next_send_at = now() + interval '90 seconds' WHERE id = p_api_id;

  RETURN jsonb_build_object(
    'status', 'claimed', 'message_id', v_msg.id, 'phone', v_msg.phone, 'text', v_msg.body,
    'simulation', v_msg.simulation
  );
END;
$$;
