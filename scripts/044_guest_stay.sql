BEGIN;

ALTER TABLE public.event_users
  ADD COLUMN IF NOT EXISTS stay_gifts_remaining INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stay_granted_by_event_user_id UUID
    REFERENCES public.event_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS stay_granted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS stay_locked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS stay_earned_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'event_users_stay_gifts_remaining_check'
  ) THEN
    ALTER TABLE public.event_users
      ADD CONSTRAINT event_users_stay_gifts_remaining_check
      CHECK (stay_gifts_remaining BETWEEN 0 AND 1);
  END IF;
END;
$$;

UPDATE public.event_users
SET stay_gifts_remaining = 1
WHERE event_role = 'guest'
  AND is_approved
  AND stay_gifts_remaining = 0;

UPDATE public.event_users
SET stay_earned_at = candy_completed_at
WHERE candy_completed_at IS NOT NULL
  AND stay_earned_at IS NULL;

CREATE OR REPLACE FUNCTION public.grant_approved_guest_stay()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.is_approved
    AND NEW.event_role = 'guest'
    AND (
      TG_OP = 'INSERT'
      OR (NOT OLD.is_approved AND OLD.event_role = 'guest')
    )
  THEN
    UPDATE public.event_users
    SET stay_gifts_remaining = 1
    WHERE id = NEW.id
      AND stay_gifts_remaining = 0;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS grant_approved_guest_stay_insert ON public.event_users;
CREATE TRIGGER grant_approved_guest_stay_insert
  AFTER INSERT ON public.event_users
  FOR EACH ROW
  EXECUTE FUNCTION public.grant_approved_guest_stay();

DROP TRIGGER IF EXISTS grant_approved_guest_stay_update ON public.event_users;
CREATE TRIGGER grant_approved_guest_stay_update
  AFTER UPDATE OF is_approved ON public.event_users
  FOR EACH ROW
  WHEN (NEW.is_approved AND NOT OLD.is_approved)
  EXECUTE FUNCTION public.grant_approved_guest_stay();

REVOKE ALL ON FUNCTION public.grant_approved_guest_stay() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.mark_candy_set_stay_earned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.candy_completed_at IS NOT NULL AND OLD.candy_completed_at IS NULL THEN
    UPDATE public.event_users
    SET stay_earned_at = COALESCE(stay_earned_at, NEW.candy_completed_at)
    WHERE id = NEW.id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mark_candy_set_stay_earned ON public.event_users;
CREATE TRIGGER mark_candy_set_stay_earned
  AFTER UPDATE OF candy_completed_at ON public.event_users
  FOR EACH ROW
  EXECUTE FUNCTION public.mark_candy_set_stay_earned();

REVOKE ALL ON FUNCTION public.mark_candy_set_stay_earned() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.event_participant_can_stay(
  target_event_id UUID,
  target_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.event_users AS participant
    WHERE participant.id = target_user_id
      AND participant.event_id = target_event_id
      AND participant.is_active
      AND (
        (participant.is_approved AND participant.guest_state = 'approved')
        OR (
          NOT participant.is_approved
          AND participant.guest_state = 'guest'
          AND (
            participant.stay_granted_at IS NOT NULL
            OR participant.stay_earned_at IS NOT NULL
            OR GREATEST(
              0,
              FLOOR(EXTRACT(EPOCH FROM (NOW() - COALESCE(participant.guest_timer_started_at, participant.created_at))))::INTEGER
              - participant.guest_timer_paused_seconds
              - CASE
                  WHEN participant.guest_timer_paused_at IS NOT NULL
                  THEN GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - participant.guest_timer_paused_at)))::INTEGER)
                  ELSE 0
                END
            ) < 15 * 60
          )
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.event_participant_can_stay(UUID, UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_guest_activity_window()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  target_event_id UUID;
  participant_one_id UUID;
  participant_two_id UUID;
BEGIN
  IF TG_TABLE_NAME = 'chats' THEN
    target_event_id := NEW.event_id;
    participant_one_id := NEW.user1_id;
    participant_two_id := NEW.user2_id;
  ELSE
    SELECT event_id, user1_id, user2_id
    INTO target_event_id, participant_one_id, participant_two_id
    FROM public.chats
    WHERE id = NEW.chat_id;
  END IF;

  IF target_event_id IS NULL
    OR NOT public.event_participant_can_stay(target_event_id, participant_one_id)
    OR NOT public.event_participant_can_stay(target_event_id, participant_two_id)
  THEN
    RAISE EXCEPTION 'Guest time ended. Get APPROVED or receive STAY to remain in the event.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_guest_activity_window_chats ON public.chats;
CREATE TRIGGER enforce_guest_activity_window_chats
  BEFORE INSERT ON public.chats
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_guest_activity_window();

DROP TRIGGER IF EXISTS enforce_guest_activity_window_messages ON public.messages;
CREATE TRIGGER enforce_guest_activity_window_messages
  BEFORE INSERT ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_guest_activity_window();

REVOKE ALL ON FUNCTION public.enforce_guest_activity_window() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.lock_received_stay_after_candy_swap()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  chat_row public.chats%ROWTYPE;
BEGIN
  IF NEW.user1_color IS NULL OR NEW.user2_color IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO chat_row
  FROM public.chats
  WHERE id = NEW.chat_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  UPDATE public.event_users
  SET stay_locked_at = COALESCE(stay_locked_at, NOW())
  WHERE id IN (chat_row.user1_id, chat_row.user2_id)
    AND event_id = chat_row.event_id
    AND stay_granted_at IS NOT NULL
    AND stay_locked_at IS NULL;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS lock_received_stay_after_candy_swap ON public.chat_candy_rounds;
CREATE TRIGGER lock_received_stay_after_candy_swap
  AFTER INSERT OR UPDATE ON public.chat_candy_rounds
  FOR EACH ROW
  EXECUTE FUNCTION public.lock_received_stay_after_candy_swap();

REVOKE ALL ON FUNCTION public.lock_received_stay_after_candy_swap() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.give_event_stay(
  target_event_id UUID,
  target_approver_user_id UUID,
  target_guest_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  event_is_live BOOLEAN;
  approver public.event_users%ROWTYPE;
  guest public.event_users%ROWTYPE;
BEGIN
  PERFORM id
  FROM public.event_users
  WHERE id IN (target_approver_user_id, target_guest_user_id)
  ORDER BY id
  FOR UPDATE;

  SELECT * INTO approver
  FROM public.event_users
  WHERE id = target_approver_user_id AND event_id = target_event_id;
  SELECT * INTO guest
  FROM public.event_users
  WHERE id = target_guest_user_id AND event_id = target_event_id;

  SELECT status = 'live'
    AND (starts_at IS NULL OR starts_at <= NOW())
    AND (ends_at IS NULL OR ends_at > NOW())
  INTO event_is_live
  FROM public.events
  WHERE id = target_event_id;

  IF NOT COALESCE(event_is_live, FALSE)
    OR approver.id IS NULL
    OR guest.id IS NULL
    OR approver.id = guest.id
    OR NOT approver.is_active
    OR approver.event_role <> 'guest'
    OR NOT approver.is_approved
    OR approver.guest_state <> 'approved'
    OR approver.stay_gifts_remaining <> 1
    OR NOT guest.is_active
    OR guest.event_role <> 'guest'
    OR guest.is_approved
    OR guest.guest_state NOT IN ('guest', 'waiting_room')
    OR guest.stay_earned_at IS NOT NULL
    OR guest.stay_granted_at IS NOT NULL
  THEN
    RAISE EXCEPTION 'This STAY cannot be given to that Guest.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.event_users
  SET stay_gifts_remaining = 0
  WHERE id = approver.id;

  UPDATE public.event_users
  SET stay_granted_by_event_user_id = approver.id,
      stay_granted_at = NOW(),
      stay_locked_at = NULL,
      guest_state = 'guest'
  WHERE id = guest.id;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.give_event_stay(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.give_event_stay(UUID, UUID, UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.reclaim_event_stay(
  target_event_id UUID,
  target_approver_user_id UUID,
  target_guest_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  approver public.event_users%ROWTYPE;
  guest public.event_users%ROWTYPE;
  event_is_live BOOLEAN;
BEGIN
  PERFORM id
  FROM public.event_users
  WHERE id IN (target_approver_user_id, target_guest_user_id)
  ORDER BY id
  FOR UPDATE;

  SELECT * INTO approver
  FROM public.event_users
  WHERE id = target_approver_user_id AND event_id = target_event_id;
  SELECT * INTO guest
  FROM public.event_users
  WHERE id = target_guest_user_id AND event_id = target_event_id;

  SELECT status = 'live'
    AND (starts_at IS NULL OR starts_at <= NOW())
    AND (ends_at IS NULL OR ends_at > NOW())
  INTO event_is_live
  FROM public.events
  WHERE id = target_event_id;

  IF NOT COALESCE(event_is_live, FALSE)
    OR approver.id IS NULL
    OR guest.id IS NULL
    OR NOT approver.is_active
    OR approver.event_role <> 'guest'
    OR NOT approver.is_approved
    OR approver.guest_state <> 'approved'
    OR NOT guest.is_active
    OR guest.is_approved
    OR guest.stay_granted_by_event_user_id <> approver.id
    OR guest.stay_granted_at IS NULL
    OR guest.stay_locked_at IS NOT NULL
    OR guest.stay_earned_at IS NOT NULL
  THEN
    RAISE EXCEPTION 'This STAY is locked or cannot be reclaimed.' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.chat_candy_rounds AS rounds
    JOIN public.chats AS chats ON chats.id = rounds.chat_id
    WHERE chats.event_id = target_event_id
      AND guest.id IN (chats.user1_id, chats.user2_id)
      AND rounds.user1_color IS NOT NULL
      AND rounds.user2_color IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'The Guest completed a Candy Swap, so this STAY is locked.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.event_users
  SET stay_gifts_remaining = 1
  WHERE id = approver.id;

  UPDATE public.event_users
  SET stay_granted_by_event_user_id = NULL,
      stay_granted_at = NULL,
      stay_locked_at = NULL,
      guest_state = CASE
        WHEN guest.guest_state = 'waiting_room' THEN 'waiting_room'
        ELSE 'guest'
      END
  WHERE id = guest.id;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.reclaim_event_stay(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reclaim_event_stay(UUID, UUID, UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_approved_event_candy_swaps()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  chat_row public.chats%ROWTYPE;
  participant_count INTEGER;
  eligible_count INTEGER;
BEGIN
  SELECT * INTO chat_row
  FROM public.chats
  WHERE id = NEW.chat_id
  FOR UPDATE;

  IF NOT FOUND OR NOT chat_row.is_active
    OR chat_row.chat_kind <> 'talking_stage'
    OR (chat_row.expires_at IS NOT NULL AND chat_row.expires_at <= NOW())
  THEN
    RAISE EXCEPTION 'This TalkingStage is not available for a candy swap.';
  END IF;

  SELECT COUNT(*),
    COUNT(*) FILTER (
      WHERE participants.is_approved
        AND participants.guest_state = 'approved'
        OR (
          NOT participants.is_approved
          AND participants.guest_state = 'guest'
          AND (
            participants.stay_earned_at IS NOT NULL
            OR participants.stay_granted_at IS NOT NULL
            OR (
              GREATEST(
                0,
                FLOOR(EXTRACT(EPOCH FROM (NOW() - COALESCE(participants.guest_timer_started_at, participants.created_at))))::INTEGER
                - participants.guest_timer_paused_seconds
                - CASE
                    WHEN participants.guest_timer_paused_at IS NOT NULL
                    THEN GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - participants.guest_timer_paused_at)))::INTEGER)
                    ELSE 0
                  END
              ) < 15 * 60
            )
          )
        )
    )
  INTO participant_count, eligible_count
  FROM public.event_users AS participants
  WHERE participants.event_id = chat_row.event_id
    AND participants.id IN (chat_row.user1_id, chat_row.user2_id)
    AND participants.is_active;

  IF participant_count <> 2 OR eligible_count <> 2 THEN
    RAISE EXCEPTION 'Candy swaps require Approved participants or Guests with active STAY.';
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

REVOKE ALL ON FUNCTION public.enforce_approved_event_candy_swaps() FROM PUBLIC, anon, authenticated;

COMMIT;
