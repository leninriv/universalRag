-- APIs de WhatsApp (= sesiones de un servidor OpenWA) y ajustes de envío.
--
-- `whatsapp_apis` guarda la URL, el Session ID y la API key de cada sesión. La key NUNCA llega al
-- navegador: la tabla está cerrada para los clientes y se escribe solo desde la edge function
-- `whatsapp-apis` (admin client). Los clientes leen el listado con `list_whatsapp_apis()`, que no
-- incluye la key.
--
-- `whatsapp_settings` es una sola fila con los valores por defecto del ritmo de envío y la franja
-- horaria diaria (hora local de `timezone`).

CREATE TABLE public.whatsapp_apis (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  -- Sin barra final (la normaliza la edge function).
  base_url TEXT NOT NULL CHECK (base_url ~* '^https?://'),
  session_id TEXT NOT NULL CHECK (length(btrim(session_id)) BETWEEN 1 AND 200),
  api_key TEXT NOT NULL CHECK (length(api_key) > 0),
  enabled BOOLEAN NOT NULL DEFAULT true,
  -- Último estado de la sesión en OpenWA: created | initializing | qr_ready | authenticating |
  -- ready | disconnected | failed, o `unreachable` si el servidor no respondió, o `unknown`.
  status TEXT NOT NULL DEFAULT 'unknown',
  phone TEXT,
  status_checked_at TIMESTAMPTZ,
  last_error TEXT,
  -- Reloj propio de la API: no se le entrega otro mensaje antes de esta hora (lo usa el worker).
  next_send_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (base_url, session_id)
);

CREATE TABLE public.whatsapp_settings (
  -- Una sola fila.
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  -- Espera entre mensajes de una misma API = base + aleatorio entre 0 y jitter (milisegundos).
  base_delay_ms INT NOT NULL DEFAULT 8000 CHECK (base_delay_ms BETWEEN 1000 AND 600000),
  jitter_ms INT NOT NULL DEFAULT 7000 CHECK (jitter_ms BETWEEN 0 AND 600000),
  -- Franja diaria de envío. Si window_start = window_end se envía las 24 horas.
  window_start TIME NOT NULL DEFAULT '08:00',
  window_end TIME NOT NULL DEFAULT '20:00',
  timezone TEXT NOT NULL DEFAULT 'America/Guayaquil',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.whatsapp_settings DEFAULT VALUES;

ALTER TABLE public.whatsapp_apis ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_apis, public.whatsapp_settings FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- Lectura para los clientes (sin api_key)
-- ---------------------------------------------------------------------------

CREATE FUNCTION public.list_whatsapp_apis()
RETURNS TABLE (
  id UUID,
  name TEXT,
  base_url TEXT,
  session_id TEXT,
  enabled BOOLEAN,
  status TEXT,
  phone TEXT,
  status_checked_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT a.id, a.name, a.base_url, a.session_id, a.enabled, a.status, a.phone,
         a.status_checked_at, a.last_error, a.created_at
    FROM public.whatsapp_apis AS a
   ORDER BY a.created_at, a.name;
$$;

CREATE FUNCTION public.get_whatsapp_settings()
RETURNS TABLE (
  base_delay_ms INT,
  jitter_ms INT,
  window_start TEXT,
  window_end TEXT,
  timezone TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.base_delay_ms, s.jitter_ms,
         to_char(s.window_start, 'HH24:MI'), to_char(s.window_end, 'HH24:MI'), s.timezone
    FROM public.whatsapp_settings AS s;
$$;

REVOKE EXECUTE ON FUNCTION public.list_whatsapp_apis() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_whatsapp_settings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_whatsapp_apis() TO authenticated, project_admin;
GRANT EXECUTE ON FUNCTION public.get_whatsapp_settings() TO authenticated, project_admin;
