BEGIN;

CREATE TABLE IF NOT EXISTS public.event_store_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES public.event_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  price TEXT NOT NULL CHECK (char_length(price) BETWEEN 1 AND 30),
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 500),
  storage_path TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_event_store_items_feed
  ON public.event_store_items (event_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_event_store_items_owner
  ON public.event_store_items (event_id, owner_id, created_at DESC);

ALTER TABLE public.event_store_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_store_items FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.event_store_items TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_event_store_item_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  owner_is_creator BOOLEAN;
  item_count INTEGER;
BEGIN
  SELECT candy_completed_at IS NOT NULL
  INTO owner_is_creator
  FROM public.event_users
  WHERE id = NEW.owner_id
    AND event_id = NEW.event_id
    AND is_active
  FOR UPDATE;

  IF NOT COALESCE(owner_is_creator, FALSE) THEN
    RAISE EXCEPTION 'Complete your Candy set to add STORE items.';
  END IF;

  SELECT COUNT(*)
  INTO item_count
  FROM public.event_store_items
  WHERE event_id = NEW.event_id
    AND owner_id = NEW.owner_id;

  IF item_count >= 3 THEN
    RAISE EXCEPTION 'A STORE can contain at most three items.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_event_store_item_limit ON public.event_store_items;
CREATE TRIGGER enforce_event_store_item_limit
  BEFORE INSERT ON public.event_store_items
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_event_store_item_limit();

REVOKE ALL ON FUNCTION public.enforce_event_store_item_limit() FROM PUBLIC, anon, authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'event-store-items',
  'event-store-items',
  FALSE,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = FALSE,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

COMMIT;
