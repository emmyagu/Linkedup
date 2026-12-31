BEGIN;

ALTER TABLE public.event_users
  ADD COLUMN IF NOT EXISTS guest_state TEXT NOT NULL DEFAULT 'guest',
  ADD COLUMN IF NOT EXISTS guest_timer_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS guest_timer_paused_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS guest_timer_paused_seconds INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS candy_level INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS candy_score INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'event_users_guest_state_check'
  ) THEN
    ALTER TABLE public.event_users
      ADD CONSTRAINT event_users_guest_state_check
      CHECK (guest_state IN ('guest', 'approved', 'waiting_room'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'event_users_candy_level_check'
  ) THEN
    ALTER TABLE public.event_users
      ADD CONSTRAINT event_users_candy_level_check
      CHECK (candy_level BETWEEN 1 AND 5);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'event_users_candy_score_check'
  ) THEN
    ALTER TABLE public.event_users
      ADD CONSTRAINT event_users_candy_score_check
      CHECK (candy_score >= 0);
  END IF;
END;
$$;

UPDATE public.event_users
SET guest_state = CASE WHEN is_approved THEN 'approved' ELSE 'guest' END,
    guest_timer_started_at = CASE
      WHEN is_approved THEN NULL
      ELSE COALESCE(guest_timer_started_at, created_at)
    END;

CREATE OR REPLACE FUNCTION public.sync_event_guest_state()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.is_approved THEN
    NEW.guest_state := 'approved';
    NEW.guest_timer_started_at := NULL;
    NEW.guest_timer_paused_at := NULL;
    NEW.guest_timer_paused_seconds := 0;
  ELSIF TG_OP = 'INSERT' AND NEW.guest_timer_started_at IS NULL THEN
    NEW.guest_state := 'guest';
    NEW.guest_timer_started_at := NOW();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_event_guest_state ON public.event_users;
DROP TRIGGER IF EXISTS sync_event_guest_state_insert ON public.event_users;
DROP TRIGGER IF EXISTS sync_event_guest_state_update ON public.event_users;
CREATE TRIGGER sync_event_guest_state_insert
  BEFORE INSERT ON public.event_users
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_event_guest_state();
CREATE TRIGGER sync_event_guest_state_update
  BEFORE UPDATE OF is_approved ON public.event_users
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_event_guest_state();
REVOKE ALL ON FUNCTION public.sync_event_guest_state() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.chats
  ADD COLUMN IF NOT EXISTS chat_kind TEXT NOT NULL DEFAULT 'talking_stage',
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS timer_paused_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS timer_paused_seconds INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chats_chat_kind_check'
  ) THEN
    ALTER TABLE public.chats
      ADD CONSTRAINT chats_chat_kind_check
      CHECK (chat_kind IN ('talking_stage', 'lock_in'));
  END IF;
END;
$$;

UPDATE public.chats
SET expires_at = created_at + INTERVAL '5 minutes'
WHERE chat_kind = 'talking_stage'
  AND is_active
  AND expires_at IS NULL;

UPDATE public.chats
SET chat_kind = 'lock_in',
    expires_at = NULL,
    timer_paused_at = NULL,
    timer_paused_seconds = 0
WHERE chat_kind = 'talking_stage'
  AND EXISTS (
    SELECT 1
    FROM public.chat_candy_rounds AS rounds
    WHERE rounds.chat_id = chats.id
      AND rounds.user1_color IS NOT NULL
      AND rounds.user2_color IS NOT NULL
  );

CREATE OR REPLACE FUNCTION public.start_event_talking_stage()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  open_count INTEGER;
  active_participant_count INTEGER;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT COUNT(*)
    INTO active_participant_count
    FROM public.event_users AS participants
    WHERE participants.event_id = NEW.event_id
      AND participants.id IN (NEW.user1_id, NEW.user2_id)
      AND participants.is_active;

    IF active_participant_count <> 2 THEN
      RAISE EXCEPTION 'Both active event profiles are required to start a conversation.';
    END IF;

    SELECT COUNT(*)
    INTO open_count
    FROM public.chats AS chats
    WHERE chats.is_active
      AND chats.chat_kind = 'talking_stage'
      AND (chats.expires_at IS NULL OR chats.expires_at > NOW())
      AND (
        chats.user1_id IN (NEW.user1_id, NEW.user2_id)
        OR chats.user2_id IN (NEW.user1_id, NEW.user2_id)
      );

    IF open_count >= 3 THEN
      RAISE EXCEPTION 'You can have up to three open TalkingStages at a time.';
    END IF;

    NEW.chat_kind := 'talking_stage';
    NEW.expires_at := NOW() + INTERVAL '5 minutes';
    NEW.timer_paused_at := NULL;
    NEW.timer_paused_seconds := 0;

    IF EXISTS (
      SELECT 1
      FROM public.chats AS previous_chat
      JOIN public.chat_candy_rounds AS rounds ON rounds.chat_id = previous_chat.id
      WHERE previous_chat.event_id = NEW.event_id
        AND (
          (previous_chat.user1_id = NEW.user1_id AND previous_chat.user2_id = NEW.user2_id)
          OR (previous_chat.user1_id = NEW.user2_id AND previous_chat.user2_id = NEW.user1_id)
        )
        AND rounds.user1_color IS NOT NULL
        AND rounds.user2_color IS NOT NULL
    ) THEN
      NEW.chat_kind := 'lock_in';
      NEW.expires_at := NULL;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS start_event_talking_stage ON public.chats;
CREATE TRIGGER start_event_talking_stage
  BEFORE INSERT ON public.chats
  FOR EACH ROW
  EXECUTE FUNCTION public.start_event_talking_stage();
REVOKE ALL ON FUNCTION public.start_event_talking_stage() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS clear_approved_talking_stage_timer ON public.event_users;
DROP FUNCTION IF EXISTS public.clear_approved_talking_stage_timer();

CREATE OR REPLACE FUNCTION public.enforce_talking_stage_messages()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  chat_row public.chats%ROWTYPE;
  sender_is_approved BOOLEAN;
BEGIN
  SELECT * INTO chat_row
  FROM public.chats
  WHERE id = NEW.chat_id
  FOR UPDATE;

  IF NOT FOUND OR NOT chat_row.is_active THEN
    RAISE EXCEPTION 'This conversation is closed.';
  END IF;

  IF NEW.sender_id NOT IN (chat_row.user1_id, chat_row.user2_id) THEN
    RAISE EXCEPTION 'You are not a participant in this conversation.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.events
    WHERE id = chat_row.event_id
      AND status = 'live'
      AND (starts_at IS NULL OR starts_at <= NOW())
      AND (ends_at IS NULL OR ends_at > NOW())
  ) THEN
    RAISE EXCEPTION 'Chat is only available during the live event.';
  END IF;

  IF chat_row.chat_kind = 'talking_stage'
    AND chat_row.expires_at IS NOT NULL
    AND chat_row.expires_at <= NOW()
  THEN
    RAISE EXCEPTION 'This TalkingStage has ended.';
  END IF;

  IF chat_row.chat_kind = 'talking_stage'
    AND NEW.message_type IN ('video', 'audio')
  THEN
    RAISE EXCEPTION 'Voice and DROP unlock after you Lock In.';
  END IF;

  SELECT event_users.is_approved
  INTO sender_is_approved
  FROM public.event_users
  WHERE event_users.id = NEW.sender_id
    AND event_users.event_id = chat_row.event_id
    AND event_users.is_active;

  IF sender_is_approved IS NULL THEN
    RAISE EXCEPTION 'Your event profile is unavailable.';
  END IF;

  IF NOT sender_is_approved AND NEW.message_type <> 'text' THEN
    RAISE EXCEPTION 'Guests can send text only.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_talking_stage_messages ON public.messages;
CREATE TRIGGER enforce_talking_stage_messages
  BEFORE INSERT ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_talking_stage_messages();
REVOKE ALL ON FUNCTION public.enforce_talking_stage_messages() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_approved_event_candy_swaps()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  chat_row public.chats%ROWTYPE;
BEGIN
  SELECT * INTO chat_row
  FROM public.chats
  WHERE id = NEW.chat_id
  FOR UPDATE;

  IF NOT FOUND
    OR NOT chat_row.is_active
    OR chat_row.chat_kind <> 'talking_stage'
    OR (chat_row.expires_at IS NOT NULL AND chat_row.expires_at <= NOW())
  THEN
    RAISE EXCEPTION 'This TalkingStage is not available for a candy swap.';
  END IF;

  IF (
    SELECT COUNT(*)
    FROM public.event_users AS participants
    WHERE participants.id IN (chat_row.user1_id, chat_row.user2_id)
      AND participants.event_id = chat_row.event_id
      AND participants.is_active
      AND participants.is_approved
      AND participants.guest_state = 'approved'
  ) <> 2 THEN
    RAISE EXCEPTION 'Only Approved students can play CandySwap.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.events AS events
    WHERE events.id = chat_row.event_id
      AND events.status = 'live'
      AND (events.starts_at IS NULL OR events.starts_at <= NOW())
      AND (events.ends_at IS NULL OR events.ends_at > NOW())
  ) THEN
    RAISE EXCEPTION 'CandySwap is only available during the live event.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_approved_event_candy_swaps ON public.chat_candy_rounds;
DROP TRIGGER IF EXISTS enforce_approved_event_candy_swaps_insert ON public.chat_candy_rounds;
DROP TRIGGER IF EXISTS enforce_approved_event_candy_swaps_update ON public.chat_candy_rounds;
CREATE TRIGGER enforce_approved_event_candy_swaps_insert
  BEFORE INSERT
  ON public.chat_candy_rounds
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_approved_event_candy_swaps();
CREATE TRIGGER enforce_approved_event_candy_swaps_update
  BEFORE UPDATE OF user1_color, user2_color, user1_gave_color, user2_gave_color
  ON public.chat_candy_rounds
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_approved_event_candy_swaps();
REVOKE ALL ON FUNCTION public.enforce_approved_event_candy_swaps() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.lock_in_after_candy_swap()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.user1_color IS NOT NULL
    AND NEW.user2_color IS NOT NULL
  THEN
    UPDATE public.chats
    SET chat_kind = 'lock_in',
        expires_at = NULL,
        timer_paused_at = NULL,
        timer_paused_seconds = 0
    WHERE id = NEW.chat_id
      AND chat_kind = 'talking_stage'
      AND is_active;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS lock_in_after_candy_swap ON public.chat_candy_rounds;
DROP TRIGGER IF EXISTS lock_in_after_candy_swap_insert ON public.chat_candy_rounds;
DROP TRIGGER IF EXISTS lock_in_after_candy_swap_update ON public.chat_candy_rounds;
CREATE TRIGGER lock_in_after_candy_swap_insert
  AFTER INSERT ON public.chat_candy_rounds
  FOR EACH ROW
  EXECUTE FUNCTION public.lock_in_after_candy_swap();
CREATE TRIGGER lock_in_after_candy_swap_update
  AFTER UPDATE OF user1_color, user2_color, user1_gave_color, user2_gave_color ON public.chat_candy_rounds
  FOR EACH ROW
  EXECUTE FUNCTION public.lock_in_after_candy_swap();
REVOKE ALL ON FUNCTION public.lock_in_after_candy_swap() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.event_video_posts
  DROP CONSTRAINT IF EXISTS event_video_posts_post_type_check,
  DROP CONSTRAINT IF EXISTS event_video_posts_check,
  ADD CONSTRAINT event_video_posts_post_type_check
    CHECK (post_type IN ('dump', 'shop', 'storefront')),
  ADD CONSTRAINT event_video_posts_recording_check
    CHECK (
      (post_type = 'dump' AND recording_mode = 'selfie' AND duration_seconds = 3)
      OR (post_type = 'shop' AND recording_mode = 'back' AND duration_seconds = 9)
      OR (post_type = 'storefront' AND duration_seconds = 15)
    );

CREATE UNIQUE INDEX IF NOT EXISTS idx_event_video_posts_storefront_slot
  ON public.event_video_posts (event_id, owner_id)
  WHERE post_type = 'storefront';

CREATE TABLE IF NOT EXISTS public.event_moods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES public.event_users(id) ON DELETE CASCADE,
  vibe_tag TEXT NOT NULL CHECK (
    vibe_tag IN ('chill', 'hype', 'heartbroken', 'focused', 'romantic', 'party', 'grateful', 'lowkey')
  ),
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds BETWEEN 2 AND 15),
  storage_path TEXT NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_event_moods_one_active_per_owner
  ON public.event_moods (event_id, owner_id)
  WHERE is_active;
CREATE INDEX IF NOT EXISTS idx_event_moods_feed
  ON public.event_moods (event_id, created_at DESC)
  WHERE is_active;

ALTER TABLE public.event_moods ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_moods FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.event_moods TO service_role;

CREATE TABLE IF NOT EXISTS public.event_linkup_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  creator_id UUID NOT NULL REFERENCES public.event_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  campus_location TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  used_by UUID REFERENCES public.event_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expires_at <= created_at + INTERVAL '15 minutes')
);

CREATE INDEX IF NOT EXISTS idx_event_linkup_tokens_creator
  ON public.event_linkup_tokens (event_id, creator_id, created_at DESC);
ALTER TABLE public.event_linkup_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_linkup_tokens FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.event_linkup_tokens TO service_role;

CREATE OR REPLACE FUNCTION public.create_event_linkup_token(
  target_event_id UUID,
  target_creator_id UUID,
  target_token_hash TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  creator_location TEXT;
  token_id UUID;
BEGIN
  SELECT location
  INTO creator_location
  FROM public.event_users
  WHERE id = target_creator_id
    AND event_id = target_event_id
    AND is_active
    AND is_approved
    AND guest_state = 'approved'
  FOR UPDATE;

  IF creator_location IS NULL THEN
    RAISE EXCEPTION 'Only Approved students can generate Linkup invites.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.events
    WHERE id = target_event_id
      AND status = 'live'
      AND (starts_at IS NULL OR starts_at <= NOW())
      AND (ends_at IS NULL OR ends_at > NOW())
  ) THEN
    RAISE EXCEPTION 'Linkup invites are only available during the live event.';
  END IF;

  IF (
    SELECT COUNT(*)
    FROM public.event_linkup_tokens
    WHERE event_id = target_event_id
      AND creator_id = target_creator_id
  ) >= 3 THEN
    RAISE EXCEPTION 'You have used all three Linkup invites for this event.';
  END IF;

  INSERT INTO public.event_linkup_tokens (
    event_id,
    creator_id,
    token_hash,
    campus_location,
    expires_at
  )
  VALUES (
    target_event_id,
    target_creator_id,
    target_token_hash,
    creator_location,
    NOW() + INTERVAL '15 minutes'
  )
  RETURNING id INTO token_id;

  RETURN token_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_event_linkup_token(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_event_linkup_token(UUID, UUID, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.redeem_event_linkup_token(
  target_event_id UUID,
  target_guest_id UUID,
  target_token_hash TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  invite public.event_linkup_tokens%ROWTYPE;
BEGIN
  SELECT * INTO invite
  FROM public.event_linkup_tokens
  WHERE event_id = target_event_id
    AND token_hash = target_token_hash
    AND used_at IS NULL
    AND expires_at > NOW()
  FOR UPDATE;

  IF NOT FOUND OR invite.creator_id = target_guest_id THEN
    RETURN FALSE;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.events
    WHERE id = target_event_id
      AND status = 'live'
      AND (starts_at IS NULL OR starts_at <= NOW())
      AND (ends_at IS NULL OR ends_at > NOW())
  ) THEN
    RETURN FALSE;
  END IF;

  UPDATE public.event_users
  SET location = invite.campus_location,
      guest_state = 'guest',
      guest_timer_started_at = NOW(),
      guest_timer_paused_at = NULL,
      guest_timer_paused_seconds = 0
  WHERE id = target_guest_id
    AND event_id = target_event_id
    AND event_role = 'guest'
    AND is_active
    AND NOT is_approved;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  UPDATE public.event_linkup_tokens
  SET used_at = NOW(),
      used_by = target_guest_id
  WHERE id = invite.id;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_event_linkup_token(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_event_linkup_token(UUID, UUID, TEXT) TO service_role;

CREATE TABLE IF NOT EXISTS public.proof_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  recipient_hint TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.proof_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES public.proof_requests(id) ON DELETE CASCADE,
  view_token_hash TEXT NOT NULL UNIQUE,
  storage_path TEXT NOT NULL UNIQUE,
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds = 15),
  view_count INTEGER NOT NULL DEFAULT 0 CHECK (view_count BETWEEN 0 AND 3),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_proof_records_request
  ON public.proof_records (request_id, created_at DESC);
ALTER TABLE public.proof_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proof_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.proof_requests, public.proof_records FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.proof_requests, public.proof_records TO service_role;

CREATE OR REPLACE FUNCTION public.consume_proof_view(target_view_token_hash TEXT)
RETURNS TABLE(record_id UUID, storage_path TEXT)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.proof_records AS records
  SET view_count = records.view_count + 1
  FROM public.proof_requests AS requests
  WHERE records.view_token_hash = target_view_token_hash
    AND records.request_id = requests.id
    AND records.view_count < 3
    AND records.expires_at > NOW()
    AND records.revoked_at IS NULL
    AND requests.revoked_at IS NULL
  RETURNING records.id, records.storage_path;
$$;

REVOKE ALL ON FUNCTION public.consume_proof_view(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_proof_view(TEXT) TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'event-video-posts',
  'event-video-posts',
  FALSE,
  4194304,
  ARRAY['video/webm', 'video/mp4']
)
ON CONFLICT (id) DO UPDATE SET
  public = FALSE,
  file_size_limit = 4194304,
  allowed_mime_types = ARRAY['video/webm', 'video/mp4'];

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'event-mood-audio',
  'event-mood-audio',
  FALSE,
  1048576,
  ARRAY['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg']
)
ON CONFLICT (id) DO UPDATE SET
  public = FALSE,
  file_size_limit = 1048576,
  allowed_mime_types = ARRAY['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg'];

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'proof-recordings',
  'proof-recordings',
  FALSE,
  4194304,
  ARRAY['video/webm', 'video/mp4']
)
ON CONFLICT (id) DO UPDATE SET
  public = FALSE,
  file_size_limit = 4194304,
  allowed_mime_types = ARRAY['video/webm', 'video/mp4'];

COMMIT;
