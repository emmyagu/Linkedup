BEGIN;

ALTER TABLE public.event_users
  DROP CONSTRAINT IF EXISTS event_users_candy_level_check,
  ADD CONSTRAINT event_users_candy_level_check
    CHECK (candy_level >= 1);

CREATE TABLE IF NOT EXISTS public.event_candy_rains (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES public.event_users(id) ON DELETE CASCADE,
  recipient_id UUID NOT NULL REFERENCES public.event_users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  expires_at TIMESTAMPTZ NOT NULL,
  claimed_at TIMESTAMPTZ,
  CONSTRAINT event_candy_rains_distinct_users CHECK (sender_id <> recipient_id),
  CONSTRAINT event_candy_rains_five_second_window
    CHECK (expires_at <= created_at + INTERVAL '5 seconds')
);

CREATE INDEX IF NOT EXISTS idx_event_candy_rains_recipient_active
  ON public.event_candy_rains (recipient_id, expires_at)
  WHERE claimed_at IS NULL;

ALTER TABLE public.event_candy_rains ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_candy_rains FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.event_candy_rains TO service_role;

CREATE OR REPLACE FUNCTION public.keep_candy_creator_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF OLD.candy_completed_at IS NOT NULL AND NEW.candy_completed_at IS NULL THEN
    NEW.candy_completed_at := OLD.candy_completed_at;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS keep_candy_creator_status ON public.event_users;
CREATE TRIGGER keep_candy_creator_status
  BEFORE UPDATE OF candy_completed_at
  ON public.event_users
  FOR EACH ROW
  EXECUTE FUNCTION public.keep_candy_creator_status();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'event_candy_rains'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.event_candy_rains;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.award_candy_level_and_start_rain()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  completed_event_id UUID;
  lock_in_partner RECORD;
  rain_created_at TIMESTAMPTZ;
BEGIN
  IF GREATEST(OLD.red_count, OLD.purple_count, OLD.blue_count, OLD.green_count, OLD.yellow_count) >= 5
    OR GREATEST(NEW.red_count, NEW.purple_count, NEW.blue_count, NEW.green_count, NEW.yellow_count) <> 5
  THEN
    RETURN NEW;
  END IF;

  UPDATE public.event_users
  SET candy_level = candy_level + 1,
      candy_score = candy_score + 5,
      candy_completed_at = COALESCE(candy_completed_at, clock_timestamp())
  WHERE id = NEW.participant_id
  RETURNING event_id INTO completed_event_id;

  IF completed_event_id IS NULL THEN
    RAISE EXCEPTION 'Candy level owner was not found.';
  END IF;

  FOR lock_in_partner IN
    SELECT DISTINCT
      CASE
        WHEN chats.user1_id = NEW.participant_id THEN chats.user2_id
        ELSE chats.user1_id
      END AS partner_id
    FROM public.chats AS chats
    JOIN public.event_users AS partners
      ON partners.id = CASE
        WHEN chats.user1_id = NEW.participant_id THEN chats.user2_id
        ELSE chats.user1_id
      END
     AND partners.event_id = chats.event_id
    WHERE chats.event_id = completed_event_id
      AND chats.is_active
      AND chats.chat_kind = 'lock_in'
      AND NEW.participant_id IN (chats.user1_id, chats.user2_id)
      AND partners.is_active
      AND partners.last_seen IS NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.blocked_users AS blocks
        WHERE blocks.event_id = chats.event_id
          AND (
            (blocks.blocker_id = NEW.participant_id AND blocks.blocked_id = partners.id)
            OR (blocks.blocker_id = partners.id AND blocks.blocked_id = NEW.participant_id)
          )
      )
  LOOP
    rain_created_at := clock_timestamp();
    INSERT INTO public.event_candy_rains (
      event_id,
      sender_id,
      recipient_id,
      created_at,
      expires_at
    )
    VALUES (
      completed_event_id,
      NEW.participant_id,
      lock_in_partner.partner_id,
      rain_created_at,
      rain_created_at + INTERVAL '5 seconds'
    );
  END LOOP;

  UPDATE public.event_candy_inventories
  SET red_count = 1,
      purple_count = 1,
      blue_count = 1,
      green_count = 1,
      yellow_count = 1
  WHERE participant_id = NEW.participant_id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS award_candy_level_and_start_rain ON public.event_candy_inventories;
CREATE TRIGGER award_candy_level_and_start_rain
  AFTER UPDATE OF red_count, purple_count, blue_count, green_count, yellow_count
  ON public.event_candy_inventories
  FOR EACH ROW
  EXECUTE FUNCTION public.award_candy_level_and_start_rain();
REVOKE ALL ON FUNCTION public.award_candy_level_and_start_rain() FROM PUBLIC, anon, authenticated;

UPDATE public.event_users AS participants
SET candy_level = participants.candy_level + 1,
    candy_score = participants.candy_score + 5,
    candy_completed_at = COALESCE(participants.candy_completed_at, clock_timestamp())
FROM public.event_candy_inventories AS inventory
WHERE inventory.participant_id = participants.id
  AND GREATEST(inventory.red_count, inventory.purple_count, inventory.blue_count, inventory.green_count, inventory.yellow_count) = 5;

UPDATE public.event_candy_inventories
SET red_count = 1,
    purple_count = 1,
    blue_count = 1,
    green_count = 1,
    yellow_count = 1
WHERE GREATEST(red_count, purple_count, blue_count, green_count, yellow_count) = 5;

CREATE OR REPLACE FUNCTION public.claim_event_candy_rain(
  target_rain_id UUID,
  target_recipient_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  rain_row public.event_candy_rains%ROWTYPE;
BEGIN
  SELECT * INTO rain_row
  FROM public.event_candy_rains
  WHERE id = target_rain_id
    AND recipient_id = target_recipient_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This Candy Rain is unavailable.' USING ERRCODE = 'P0002';
  END IF;

  IF rain_row.claimed_at IS NOT NULL THEN
    RAISE EXCEPTION 'This Candy Rain has already been caught.' USING ERRCODE = 'P0001';
  END IF;

  IF rain_row.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'This Candy Rain has disappeared.' USING ERRCODE = 'P0001';
  END IF;

  PERFORM id
  FROM public.event_users
  WHERE id IN (rain_row.sender_id, rain_row.recipient_id)
    AND event_id = rain_row.event_id
    AND is_active
  ORDER BY id
  FOR UPDATE;

  IF (
    SELECT COUNT(*)
    FROM public.event_users
    WHERE id IN (rain_row.sender_id, rain_row.recipient_id)
      AND event_id = rain_row.event_id
      AND is_active
  ) <> 2 THEN
    RAISE EXCEPTION 'One participant is no longer active.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.event_users
  SET candy_score = candy_score + 1
  WHERE id IN (rain_row.sender_id, rain_row.recipient_id)
    AND event_id = rain_row.event_id;

  UPDATE public.event_candy_rains
  SET claimed_at = clock_timestamp()
  WHERE id = rain_row.id
    AND claimed_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This Candy Rain has already been caught.' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_event_candy_rain(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_event_candy_rain(UUID, UUID) TO service_role;

COMMIT;
