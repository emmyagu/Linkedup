BEGIN;

UPDATE public.chats
SET expires_at = created_at + INTERVAL '5 minutes'
WHERE is_active
  AND chat_kind = 'talking_stage'
  AND expires_at IS NULL;

UPDATE public.chats AS chats
SET chat_kind = 'lock_in',
    expires_at = NULL,
    timer_paused_at = NULL,
    timer_paused_seconds = 0
WHERE EXISTS (
  SELECT 1
  FROM public.chat_candy_rounds AS rounds
  WHERE rounds.chat_id = chats.id
    AND rounds.user1_color IS NOT NULL
    AND rounds.user2_color IS NOT NULL
);

DROP TRIGGER IF EXISTS clear_approved_talking_stage_timer ON public.event_users;
DROP FUNCTION IF EXISTS public.clear_approved_talking_stage_timer();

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
  BEFORE INSERT ON public.chat_candy_rounds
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
  AFTER UPDATE OF user1_color, user2_color, user1_gave_color, user2_gave_color
  ON public.chat_candy_rounds
  FOR EACH ROW
  EXECUTE FUNCTION public.lock_in_after_candy_swap();
REVOKE ALL ON FUNCTION public.lock_in_after_candy_swap() FROM PUBLIC, anon, authenticated;

COMMIT;
