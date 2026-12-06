-- Cola de envíos masivos por WhatsApp.
--
-- Un "envío" (broadcast_jobs) tiene muchos mensajes ya personalizados (broadcast_messages). Los mensajes
-- NO se preasignan a una API: cada API conectada toma el siguiente mensaje en cola cuando le toca
-- (reloj propio `whatsapp_apis.next_send_at`). Si una API cae, deja de tomar mensajes y las demás
-- absorben la cola. Quien envía es la edge function `broadcast-worker` (un schedule la invoca cada
-- minuto); el navegador solo crea el envío y consulta el progreso.
--
-- Acceso: las tablas están cerradas para los clientes. Los clientes usan las RPC `create_broadcast`,
-- `list_broadcast_jobs`, `get_broadcast_job`, `list_broadcast_messages` y `set_broadcast_status`
-- (SECURITY DEFINER, siempre filtradas por el usuario en sesión). Las funciones `wa_*` son solo
-- del worker (project_admin).

CREATE TABLE public.broadcast_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Normalmente el nombre del archivo.
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'paused', 'completed', 'cancelled')),
  -- Espera entre mensajes de una misma API = base + aleatorio entre 0 y jitter (milisegundos).
  base_delay_ms INT NOT NULL CHECK (base_delay_ms BETWEEN 1000 AND 600000),
  jitter_ms INT NOT NULL CHECK (jitter_ms BETWEEN 0 AND 600000),
  -- APIs que participan; vacío = todas las habilitadas.
  api_ids UUID[] NOT NULL DEFAULT '{}',
  total INT NOT NULL CHECK (total > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX broadcast_jobs_user_idx ON public.broadcast_jobs (user_id, created_at DESC);
CREATE INDEX broadcast_jobs_running_idx ON public.broadcast_jobs (created_at) WHERE status = 'running';

CREATE TABLE public.broadcast_messages (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES public.broadcast_jobs(id) ON DELETE CASCADE,
  -- Teléfono normalizado: solo dígitos con código de país (0998129299 → 593998129299).
  phone TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4096),
  -- queued | sending | sent | unconfirmed (OpenWA respondió 5xx: puede haberse enviado) |
  -- rejected (número inválido o rechazado, no se reintenta) | failed (agotó reintentos) | cancelled
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'sending', 'sent', 'unconfirmed', 'rejected', 'failed', 'cancelled')),
  attempts INT NOT NULL DEFAULT 0,
  error TEXT,
  -- API que lo envió (o lo está enviando).
  api_id UUID REFERENCES public.whatsapp_apis(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX broadcast_messages_job_status_idx ON public.broadcast_messages (job_id, status);
CREATE INDEX broadcast_messages_queue_idx ON public.broadcast_messages (job_id, id) WHERE status = 'queued';
CREATE INDEX broadcast_messages_sending_idx ON public.broadcast_messages (updated_at) WHERE status = 'sending';

ALTER TABLE public.broadcast_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.broadcast_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.broadcast_jobs, public.broadcast_messages FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- Utilidades
-- ---------------------------------------------------------------------------

-- Solo dígitos; un 0 inicial se cambia por 593 (Ecuador).
CREATE FUNCTION public.wa_normalize_phone(p_phone TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE WHEN d LIKE '0%' THEN '593' || substr(d, 2) ELSE d END
    FROM (SELECT regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g') AS d) AS x;
$$;

-- ¿La hora local actual está dentro de la franja diaria de envío?
-- Si inicio = fin se envía las 24 horas; si inicio > fin la franja cruza la medianoche.
CREATE FUNCTION public.wa_in_window()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
           WHEN s.window_start = s.window_end THEN true
           WHEN s.window_start < s.window_end THEN t.local_time >= s.window_start AND t.local_time < s.window_end
           ELSE t.local_time >= s.window_start OR t.local_time < s.window_end
         END
    FROM public.whatsapp_settings AS s,
         LATERAL (SELECT (now() AT TIME ZONE s.timezone)::time AS local_time) AS t;
$$;

-- Mensajes del envío por estado.
CREATE FUNCTION public.wa_job_counts(p_job_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'queued', count(*) FILTER (WHERE status = 'queued'),
    'sending', count(*) FILTER (WHERE status = 'sending'),
    'sent', count(*) FILTER (WHERE status = 'sent'),
    'unconfirmed', count(*) FILTER (WHERE status = 'unconfirmed'),
    'rejected', count(*) FILTER (WHERE status = 'rejected'),
    'failed', count(*) FILTER (WHERE status = 'failed'),
    'cancelled', count(*) FILTER (WHERE status = 'cancelled')
  )
    FROM public.broadcast_messages
   WHERE job_id = p_job_id;
$$;

-- ---------------------------------------------------------------------------
-- RPC para los clientes (siempre del usuario en sesión)
-- ---------------------------------------------------------------------------

-- Crea un envío con sus mensajes. p_messages = [{ "phone": "...", "text": "..." }].
-- Los teléfonos inválidos (8 a 15 dígitos) quedan como `rejected` para que se vean en el historial.
-- Sin ritmo (null) usa el de whatsapp_settings. Devuelve el id del envío.
CREATE FUNCTION public.create_broadcast(
  p_name TEXT,
  p_messages JSONB,
  p_base_delay_ms INT DEFAULT NULL,
  p_jitter_ms INT DEFAULT NULL,
  p_api_ids UUID[] DEFAULT '{}'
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
  IF v_count NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'Un envío debe tener entre 1 y 5.000 mensajes.' USING ERRCODE = '22023';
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

  IF cardinality(v_apis) > 0 AND (
    SELECT count(*) FROM public.whatsapp_apis AS a WHERE a.id = ANY (v_apis)
  ) <> (SELECT count(DISTINCT x) FROM unnest(v_apis) AS x) THEN
    RAISE EXCEPTION 'Alguna de las APIs elegidas no existe.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.broadcast_jobs (user_id, name, base_delay_ms, jitter_ms, api_ids, total)
  VALUES (v_user, btrim(p_name), v_base, v_jitter, v_apis, v_count)
  RETURNING id INTO v_job;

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

-- Envíos del usuario, los más recientes primero, con sus conteos.
CREATE FUNCTION public.list_broadcast_jobs(p_limit INT DEFAULT 20, p_offset INT DEFAULT 0)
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
       WHERE j.user_id = (SELECT auth.uid())
       ORDER BY j.created_at DESC
       LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100)
      OFFSET GREATEST(COALESCE(p_offset, 0), 0)
    ) AS s;
$$;

-- Estado de un envío: conteos, avance por API y la información para explicar por qué no avanza
-- (fuera de la franja, o ninguna API conectada).
CREATE FUNCTION public.get_broadcast_job(p_job_id UUID)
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
  SELECT * INTO v_job FROM public.broadcast_jobs WHERE id = p_job_id AND user_id = (SELECT auth.uid());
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
CREATE FUNCTION public.list_broadcast_messages(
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
  IF NOT EXISTS (SELECT 1 FROM public.broadcast_jobs WHERE id = p_job_id AND user_id = (SELECT auth.uid())) THEN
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
CREATE FUNCTION public.set_broadcast_status(p_job_id UUID, p_action TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job public.broadcast_jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_job FROM public.broadcast_jobs WHERE id = p_job_id AND user_id = (SELECT auth.uid()) FOR UPDATE;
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

-- ---------------------------------------------------------------------------
-- Funciones del worker (solo project_admin)
-- ---------------------------------------------------------------------------

-- Mantenimiento: un mensaje que lleva más de 5 minutos en `sending` (el worker murió a mitad del
-- envío) no se reenvía —podría duplicarse—: queda `unconfirmed`. Cierra los envíos sin pendientes.
CREATE FUNCTION public.wa_sweep()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.broadcast_messages
     SET status = 'unconfirmed', error = 'Se interrumpió el envío: no se pudo confirmar.', updated_at = now()
   WHERE status = 'sending' AND updated_at < now() - interval '5 minutes';

  UPDATE public.broadcast_jobs AS j
     SET status = 'completed', finished_at = now()
   WHERE j.status = 'running'
     AND NOT EXISTS (
       SELECT 1 FROM public.broadcast_messages AS m WHERE m.job_id = j.id AND m.status IN ('queued', 'sending')
     );
END;
$$;

-- ¿Hay trabajo? Mensajes en cola de envíos en curso y si la franja está abierta.
CREATE FUNCTION public.wa_pending()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'queued', (
      SELECT count(*) FROM public.broadcast_messages AS m
        JOIN public.broadcast_jobs AS j ON j.id = m.job_id
       WHERE m.status = 'queued' AND j.status = 'running'
    ),
    'in_window', public.wa_in_window()
  );
$$;

-- Toma, de forma atómica, el siguiente mensaje para una API. Responde:
--   { status: 'blocked' }                  la API no está habilitada/conectada o la franja está cerrada
--   { status: 'wait', wait_ms }            todavía no le toca (reloj propio de la API)
--   { status: 'idle' }                     no hay mensajes en cola para esta API
--   { status: 'claimed', message_id, phone, text }
-- Mientras envía, la API queda "arrendada" 90 s (next_send_at): si el worker muere no se le entrega
-- otro mensaje enseguida. `wa_finish_message` fija la espera real.
CREATE FUNCTION public.wa_claim_message(p_api_id UUID)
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
  IF NOT FOUND OR NOT v_api.enabled OR v_api.status <> 'ready' OR NOT public.wa_in_window() THEN
    RETURN jsonb_build_object('status', 'blocked');
  END IF;
  IF v_api.next_send_at > now() THEN
    RETURN jsonb_build_object(
      'status', 'wait',
      'wait_ms', ceil(extract(epoch FROM (v_api.next_send_at - now())) * 1000)::int
    );
  END IF;

  SELECT m.id, m.phone, m.body
    INTO v_msg
    FROM public.broadcast_messages AS m
    JOIN public.broadcast_jobs AS j ON j.id = m.job_id
   WHERE m.status = 'queued'
     AND j.status = 'running'
     AND (cardinality(j.api_ids) = 0 OR p_api_id = ANY (j.api_ids))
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

  RETURN jsonb_build_object('status', 'claimed', 'message_id', v_msg.id, 'phone', v_msg.phone, 'text', v_msg.body);
END;
$$;

-- Registra el resultado de un envío y programa el siguiente de esa API.
--   sent         OpenWA aceptó el mensaje
--   unconfirmed  OpenWA respondió 5xx (a veces envía igual)
--   rejected     OpenWA rechazó el mensaje (p. ej. número inexistente): no se reintenta
--   failed       error del mensaje: se reintenta hasta 3 intentos y luego queda `failed`
--   requeue      la API falló (sesión caída, sin conexión): el mensaje vuelve a la cola sin gastar
--                intento para que lo tome otra API; p_api_status/p_api_error actualizan la API
-- Espera siguiente = base + aleatorio(0..jitter) del envío (no hay espera tras un `requeue`).
CREATE FUNCTION public.wa_finish_message(
  p_message_id BIGINT,
  p_outcome TEXT,
  p_error TEXT DEFAULT NULL,
  p_api_status TEXT DEFAULT NULL,
  p_api_error TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_msg public.broadcast_messages%ROWTYPE;
  v_job public.broadcast_jobs%ROWTYPE;
  v_delay_ms INT;
BEGIN
  IF p_outcome NOT IN ('sent', 'unconfirmed', 'rejected', 'failed', 'requeue') THEN
    RAISE EXCEPTION 'p_outcome inválido' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_msg FROM public.broadcast_messages WHERE id = p_message_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT * INTO v_job FROM public.broadcast_jobs WHERE id = v_msg.job_id;

  IF p_outcome IN ('sent', 'unconfirmed') THEN
    UPDATE public.broadcast_messages
       SET status = p_outcome, attempts = attempts + 1, error = p_error, sent_at = now(), updated_at = now()
     WHERE id = p_message_id;
  ELSIF p_outcome = 'rejected' THEN
    UPDATE public.broadcast_messages
       SET status = 'rejected', attempts = attempts + 1, error = p_error, updated_at = now()
     WHERE id = p_message_id;
  ELSIF p_outcome = 'failed' THEN
    UPDATE public.broadcast_messages
       SET status = CASE WHEN attempts + 1 >= 3 THEN 'failed' ELSE 'queued' END,
           attempts = attempts + 1, error = p_error, updated_at = now()
     WHERE id = p_message_id;
  ELSE
    -- Un envío cancelado no recupera sus mensajes.
    UPDATE public.broadcast_messages
       SET status = CASE WHEN v_job.status = 'cancelled' THEN 'cancelled' ELSE 'queued' END,
           api_id = NULL, updated_at = now()
     WHERE id = p_message_id;
  END IF;

  v_delay_ms := v_job.base_delay_ms + floor(random() * (v_job.jitter_ms + 1))::int;
  IF v_msg.api_id IS NOT NULL THEN
    UPDATE public.whatsapp_apis
       SET next_send_at = CASE WHEN p_outcome = 'requeue' THEN now() ELSE now() + v_delay_ms * interval '1 millisecond' END,
           status = COALESCE(p_api_status, status),
           last_error = CASE WHEN p_api_status IS NULL THEN last_error ELSE p_api_error END,
           status_checked_at = CASE WHEN p_api_status IS NULL THEN status_checked_at ELSE now() END
     WHERE id = v_msg.api_id;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------

REVOKE EXECUTE ON FUNCTION public.wa_normalize_phone(TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.wa_in_window() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.wa_job_counts(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.create_broadcast(TEXT, JSONB, INT, INT, UUID[]) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.list_broadcast_jobs(INT, INT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_broadcast_job(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.list_broadcast_messages(UUID, TEXT, UUID, TEXT, INT, INT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.set_broadcast_status(UUID, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.wa_sweep() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.wa_pending() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.wa_claim_message(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.wa_finish_message(BIGINT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.wa_in_window() TO authenticated, project_admin;
GRANT EXECUTE ON FUNCTION public.wa_normalize_phone(TEXT) TO authenticated, project_admin;
GRANT EXECUTE ON FUNCTION public.create_broadcast(TEXT, JSONB, INT, INT, UUID[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_broadcast_jobs(INT, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_broadcast_job(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_broadcast_messages(UUID, TEXT, UUID, TEXT, INT, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_broadcast_status(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.wa_sweep() TO project_admin;
GRANT EXECUTE ON FUNCTION public.wa_pending() TO project_admin;
GRANT EXECUTE ON FUNCTION public.wa_claim_message(UUID) TO project_admin;
GRANT EXECUTE ON FUNCTION public.wa_finish_message(BIGINT, TEXT, TEXT, TEXT, TEXT) TO project_admin;
