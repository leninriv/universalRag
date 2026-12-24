-- Keep-alive de sesiones: OpenWA caduca las sesiones de WhatsApp tras ~15 días sin comunicación.
--
-- `whatsapp_apis.last_activity_at` = última comunicación real de la sesión: un mensaje masivo enviado (`sent`),
-- un keep-alive exitoso o su vinculación (QR escaneado). La edge function `session-keepalive` (cron cada hora o
-- lanzada a mano por un usuario) hace que cada sesión sin actividad en `keepalive_after_days` días le escriba a la
-- siguiente sesión conectada (anillo A→B→C→A).
--
-- Un lanzamiento manual marca `keepalive_requested_at` en todas las sesiones elegibles: cuenta como vencida mientras
-- `keepalive_requested_at > keepalive_last_at`, así que lo que no alcance a enviarse en esa invocación lo termina el cron.

ALTER TABLE public.whatsapp_apis
  ADD COLUMN last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN keepalive_last_at TIMESTAMPTZ,
  ADD COLUMN keepalive_requested_at TIMESTAMPTZ,
  ADD COLUMN keepalive_last_error TEXT;

ALTER TABLE public.whatsapp_settings
  ADD COLUMN keepalive_enabled BOOLEAN NOT NULL DEFAULT true,
  -- La caducidad es a los 15 días: 13 deja 2 días de margen para reintentos.
  ADD COLUMN keepalive_after_days INT NOT NULL DEFAULT 13 CHECK (keepalive_after_days BETWEEN 3 AND 14),
  ADD COLUMN keepalive_manual_at TIMESTAMPTZ;

-- ---------------------------------------------------------------------------
-- Qué cuenta como actividad
-- ---------------------------------------------------------------------------

-- Un mensaje masivo enviado con éxito por una sesión real.
CREATE FUNCTION public.wa_touch_activity_on_sent()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.api_id IS NOT NULL THEN
    UPDATE public.whatsapp_apis
       SET last_activity_at = now()
     WHERE id = NEW.api_id AND virtual_job_id IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER broadcast_messages_touch_activity
  AFTER UPDATE OF status ON public.broadcast_messages
  FOR EACH ROW
  WHEN (NEW.status = 'sent' AND OLD.status IS DISTINCT FROM 'sent')
  EXECUTE FUNCTION public.wa_touch_activity_on_sent();

-- La sesión se acaba de vincular (QR escaneado). Solo desde los estados de arranque: un `unreachable` →
-- `ready` pasajero no reinicia nada en OpenWA.
CREATE FUNCTION public.wa_touch_activity_on_ready()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.last_activity_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER whatsapp_apis_touch_activity_on_ready
  BEFORE UPDATE OF status ON public.whatsapp_apis
  FOR EACH ROW
  WHEN (NEW.status = 'ready' AND OLD.status IN ('created', 'initializing', 'qr_ready', 'authenticating'))
  EXECUTE FUNCTION public.wa_touch_activity_on_ready();

-- ---------------------------------------------------------------------------
-- Ajustes (se recrea: cambia el tipo de retorno)
-- ---------------------------------------------------------------------------

DROP FUNCTION public.get_whatsapp_settings();

CREATE FUNCTION public.get_whatsapp_settings()
RETURNS TABLE (
  base_delay_ms INT,
  jitter_ms INT,
  window_start TEXT,
  window_end TEXT,
  timezone TEXT,
  worker_budget_seconds INT,
  keepalive_enabled BOOLEAN,
  keepalive_after_days INT,
  keepalive_manual_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.base_delay_ms, s.jitter_ms,
         to_char(s.window_start, 'HH24:MI'), to_char(s.window_end, 'HH24:MI'), s.timezone,
         s.worker_budget_seconds, s.keepalive_enabled, s.keepalive_after_days, s.keepalive_manual_at
    FROM public.whatsapp_settings AS s;
$$;

REVOKE EXECUTE ON FUNCTION public.get_whatsapp_settings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_whatsapp_settings() TO authenticated, project_admin;

-- ---------------------------------------------------------------------------
-- Funciones de la edge function `session-keepalive` (solo project_admin)
-- ---------------------------------------------------------------------------

-- Sesiones elegibles (reales, activas, conectadas y con teléfono) y si les toca keep-alive.
-- `broadcast_active` = hay mensajes reales en cola dentro de la franja: esos envíos ya generan actividad.
CREATE FUNCTION public.wa_keepalive_due()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'enabled', s.keepalive_enabled,
    'in_window', public.wa_in_window(),
    'base_delay_ms', s.base_delay_ms,
    'jitter_ms', s.jitter_ms,
    'broadcast_active', EXISTS (
      SELECT 1
        FROM public.broadcast_messages AS m
        JOIN public.broadcast_jobs AS j ON j.id = m.job_id
       WHERE m.status = 'queued' AND j.status = 'running' AND j.simulation IS NULL
    ),
    'apis', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', a.id,
               'name', a.name,
               'session_id', a.session_id,
               'phone', a.phone,
               'last_activity_at', a.last_activity_at,
               'due', a.last_activity_at <= now() - s.keepalive_after_days * interval '1 day'
                      OR (a.keepalive_requested_at IS NOT NULL
                          AND a.keepalive_requested_at > COALESCE(a.keepalive_last_at, '-infinity'::timestamptz))
             ) ORDER BY a.created_at, a.id)
        FROM public.whatsapp_apis AS a
       WHERE a.virtual_job_id IS NULL AND a.enabled AND a.status = 'ready'
         AND a.phone IS NOT NULL AND btrim(a.phone) <> ''
    ), '[]'::jsonb)
  )
    FROM public.whatsapp_settings AS s;
$$;

-- Lanzamiento manual: como máximo uno cada 30 minutos y marca todas las sesiones elegibles.
-- Devuelve { status: 'ok' } o { status: 'cooldown', retry_after_seconds }.
CREATE FUNCTION public.wa_keepalive_request()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_at TIMESTAMPTZ;
BEGIN
  UPDATE public.whatsapp_settings
     SET keepalive_manual_at = now()
   WHERE keepalive_manual_at IS NULL OR keepalive_manual_at <= now() - interval '30 minutes';
  IF NOT FOUND THEN
    SELECT keepalive_manual_at INTO v_at FROM public.whatsapp_settings;
    RETURN jsonb_build_object(
      'status', 'cooldown',
      'retry_after_seconds', GREATEST(1, ceil(extract(epoch FROM (v_at + interval '30 minutes' - now())))::int)
    );
  END IF;

  UPDATE public.whatsapp_apis
     SET keepalive_requested_at = now()
   WHERE virtual_job_id IS NULL AND enabled AND status = 'ready';
  RETURN jsonb_build_object('status', 'ok');
END;
$$;

-- Resultado del keep-alive de una sesión. Si falló, sigue vencida y se reintenta en la siguiente corrida.
CREATE FUNCTION public.wa_keepalive_done(p_api_id UUID, p_ok BOOLEAN, p_error TEXT DEFAULT NULL)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.whatsapp_apis
     SET last_activity_at = CASE WHEN p_ok THEN now() ELSE last_activity_at END,
         keepalive_last_at = CASE WHEN p_ok THEN now() ELSE keepalive_last_at END,
         keepalive_last_error = CASE WHEN p_ok THEN NULL ELSE left(COALESCE(p_error, 'Error desconocido.'), 300) END
   WHERE id = p_api_id AND virtual_job_id IS NULL;
$$;

REVOKE EXECUTE ON FUNCTION public.wa_keepalive_due() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.wa_keepalive_request() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.wa_keepalive_done(UUID, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.wa_touch_activity_on_sent() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wa_keepalive_due() TO project_admin;
GRANT EXECUTE ON FUNCTION public.wa_keepalive_request() TO project_admin;
GRANT EXECUTE ON FUNCTION public.wa_keepalive_done(UUID, BOOLEAN, TEXT) TO project_admin;
