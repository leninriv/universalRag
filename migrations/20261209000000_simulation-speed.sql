-- Velocidad de las simulaciones, cambiable mientras corren. Los envíos reales no cambian.
--
-- `broadcast_jobs.base_delay_ms`/`jitter_ms` y `simulation.response_ms` guardan los valores de PRODUCCIÓN (con
-- ellos se estima cuánto tardaría el envío real). `simulation.speed` (1, 2, 5, 10; 0 = máximo, sin esperas) los
-- divide solo al ejecutar la prueba. Además, solo en simulaciones: esperas desde 0 s y hasta 50 sesiones.

ALTER TABLE public.broadcast_jobs
  DROP CONSTRAINT broadcast_jobs_base_delay_ms_check,
  ADD CONSTRAINT broadcast_jobs_base_delay_ms_check
    CHECK (base_delay_ms BETWEEN CASE WHEN simulation IS NULL THEN 1000 ELSE 0 END AND 600000);

-- Valida las opciones de una simulación y las devuelve normalizadas (sin `speed` = 1).
CREATE FUNCTION public.wa_check_simulation(p_simulation JSONB)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_sessions INT := (p_simulation ->> 'sessions')::int;
  v_response_ms INT := (p_simulation ->> 'response_ms')::int;
  v_unconfirmed NUMERIC := (p_simulation ->> 'unconfirmed_pct')::numeric;
  v_rejected NUMERIC := (p_simulation ->> 'rejected_pct')::numeric;
  v_failed NUMERIC := (p_simulation ->> 'failed_pct')::numeric;
  v_speed INT := COALESCE((p_simulation ->> 'speed')::int, 1);
BEGIN
  IF v_sessions IS NULL OR v_sessions NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Las sesiones virtuales deben ser entre 1 y 50.' USING ERRCODE = '22023';
  END IF;
  IF v_response_ms IS NULL OR v_response_ms NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'La demora de respuesta debe estar entre 0 y 10 segundos.' USING ERRCODE = '22023';
  END IF;
  IF v_unconfirmed IS NULL OR v_rejected IS NULL OR v_failed IS NULL
     OR LEAST(v_unconfirmed, v_rejected, v_failed) < 0 OR v_unconfirmed + v_rejected + v_failed > 100 THEN
    RAISE EXCEPTION 'Los porcentajes deben ser positivos y sumar como máximo 100.' USING ERRCODE = '22023';
  END IF;
  IF v_speed NOT IN (0, 1, 2, 5, 10) THEN
    RAISE EXCEPTION 'La velocidad debe ser 1, 2, 5, 10 o 0 (máximo).' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object(
    'sessions', v_sessions, 'response_ms', v_response_ms, 'speed', v_speed,
    'unconfirmed_pct', v_unconfirmed, 'rejected_pct', v_rejected, 'failed_pct', v_failed
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.wa_check_simulation(JSONB) FROM PUBLIC, anon, authenticated;

-- Deja el envío simulado con las sesiones 1..p_sessions activas: crea las que falten y desactiva las sobrantes
-- (no se borran: conservan su historial).
CREATE FUNCTION public.wa_set_virtual_sessions(p_job_id UUID, p_sessions INT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.whatsapp_apis (name, session_id, status, virtual_job_id, created_at)
  SELECT 'Virtual ' || n, 'sim-' || p_job_id || '-' || n, 'ready', p_job_id,
         -- Un instante distinto por sesión para que se listen en orden.
         now() + n * interval '1 microsecond'
    FROM generate_series(1, p_sessions) AS n
  ON CONFLICT (session_id) DO NOTHING;

  UPDATE public.whatsapp_apis
     SET enabled = substring(session_id FROM '[0-9]+$')::int <= p_sessions
   WHERE virtual_job_id = p_job_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.wa_set_virtual_sessions(UUID, INT) FROM PUBLIC, anon, authenticated;

-- Igual que antes (misma firma, conserva permisos), con las validaciones de simulación en `wa_check_simulation`
-- y esperas desde 0 en los simulados.
CREATE OR REPLACE FUNCTION public.create_broadcast(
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

  IF p_simulation IS NOT NULL AND jsonb_typeof(p_simulation) <> 'null' THEN
    v_simulation := public.wa_check_simulation(p_simulation);
    v_apis := '{}';
  END IF;

  SELECT COALESCE(p_base_delay_ms, s.base_delay_ms), COALESCE(p_jitter_ms, s.jitter_ms)
    INTO v_base, v_jitter
    FROM public.whatsapp_settings AS s;
  IF v_base NOT BETWEEN (CASE WHEN v_simulation IS NULL THEN 1000 ELSE 0 END) AND 600000
     OR v_jitter NOT BETWEEN 0 AND 600000 THEN
    RAISE EXCEPTION 'La espera debe estar entre 1 y 600 segundos (aleatorio: 0 a 600).' USING ERRCODE = '22023';
  END IF;

  IF cardinality(v_apis) > 0 AND (
    SELECT count(*) FROM public.whatsapp_apis AS a WHERE a.id = ANY (v_apis) AND a.virtual_job_id IS NULL
  ) <> (SELECT count(DISTINCT x) FROM unnest(v_apis) AS x) THEN
    RAISE EXCEPTION 'Alguna de las APIs elegidas no existe.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.broadcast_jobs (user_id, name, base_delay_ms, jitter_ms, api_ids, total, simulation)
  VALUES (v_user, btrim(p_name), v_base, v_jitter, v_apis, v_count, v_simulation)
  RETURNING id INTO v_job;

  IF v_simulation IS NOT NULL THEN
    PERFORM public.wa_set_virtual_sessions(v_job, (v_simulation ->> 'sessions')::int);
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

-- Cambia una simulación mientras corre. p_changes admite cualquiera de: speed, sessions, response_ms,
-- unconfirmed_pct, rejected_pct, failed_pct, base_delay_ms, jitter_ms. Aplica desde el siguiente mensaje (las
-- sesiones nuevas, en la siguiente invocación del worker).
CREATE FUNCTION public.update_simulation(p_job_id UUID, p_changes JSONB)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job public.broadcast_jobs%ROWTYPE;
  v_simulation JSONB;
  v_base INT;
  v_jitter INT;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'object' THEN
    RAISE EXCEPTION 'p_changes debe ser un objeto.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_job FROM public.broadcast_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Envío no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_job.simulation IS NULL THEN
    RAISE EXCEPTION 'Solo se puede cambiar la velocidad de una simulación.' USING ERRCODE = '22023';
  END IF;

  v_simulation := public.wa_check_simulation(v_job.simulation || p_changes);
  v_base := COALESCE((p_changes ->> 'base_delay_ms')::int, v_job.base_delay_ms);
  v_jitter := COALESCE((p_changes ->> 'jitter_ms')::int, v_job.jitter_ms);
  IF v_base NOT BETWEEN 0 AND 600000 OR v_jitter NOT BETWEEN 0 AND 600000 THEN
    RAISE EXCEPTION 'La espera debe estar entre 0 y 600 segundos.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.broadcast_jobs
     SET simulation = v_simulation, base_delay_ms = v_base, jitter_ms = v_jitter
   WHERE id = p_job_id;
  PERFORM public.wa_set_virtual_sessions(p_job_id, (v_simulation ->> 'sessions')::int);

  -- Para que el cambio se note ya: las sesiones que no están enviando no esperan el reloj anterior.
  UPDATE public.whatsapp_apis AS a
     SET next_send_at = now()
   WHERE a.virtual_job_id = p_job_id
     AND a.next_send_at > now()
     AND NOT EXISTS (SELECT 1 FROM public.broadcast_messages AS m WHERE m.status = 'sending' AND m.api_id = a.id);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_simulation(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_simulation(UUID, JSONB) TO authenticated;

-- Igual que antes; en un envío simulado `simulation.response_ms` llega ya dividido por la velocidad.
CREATE OR REPLACE FUNCTION public.wa_claim_message(p_api_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_api public.whatsapp_apis%ROWTYPE;
  v_msg RECORD;
  v_speed INT;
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

  IF v_msg.simulation IS NOT NULL THEN
    v_speed := COALESCE((v_msg.simulation ->> 'speed')::int, 1);
    v_msg.simulation := jsonb_set(
      v_msg.simulation,
      '{response_ms}',
      to_jsonb(CASE WHEN v_speed = 0 THEN 0 ELSE (v_msg.simulation ->> 'response_ms')::int / v_speed END)
    );
  END IF;

  RETURN jsonb_build_object(
    'status', 'claimed', 'message_id', v_msg.id, 'phone', v_msg.phone, 'text', v_msg.body,
    'simulation', v_msg.simulation
  );
END;
$$;

-- Igual que antes; en un envío simulado la espera siguiente se divide por la velocidad.
CREATE OR REPLACE FUNCTION public.wa_finish_message(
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
  v_speed INT;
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
  IF v_job.simulation IS NOT NULL THEN
    v_speed := COALESCE((v_job.simulation ->> 'speed')::int, 1);
    v_delay_ms := CASE WHEN v_speed = 0 THEN 0 ELSE v_delay_ms / v_speed END;
  END IF;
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
