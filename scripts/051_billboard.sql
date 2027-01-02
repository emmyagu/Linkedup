CREATE TABLE IF NOT EXISTS public.event_billboard_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES public.event_users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('shoutout', 'notice')),
  title TEXT,
  content TEXT,
  audio_url TEXT,
  scope_type TEXT NOT NULL DEFAULT 'global' CHECK (scope_type IN ('global', 'ambassador')),
  scope_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  expires_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_event_billboard_posts_live
  ON public.event_billboard_posts(event_id, kind, created_at DESC);

ALTER TABLE public.event_billboard_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_billboard_posts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.event_billboard_posts TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'event-billboard',
  'event-billboard',
  false,
  4194304,
  ARRAY['audio/webm', 'audio/mp4', 'audio/mpeg', 'video/webm']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 4194304,
  allowed_mime_types = ARRAY['audio/webm', 'audio/mp4', 'audio/mpeg', 'video/webm'];
