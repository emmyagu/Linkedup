COMMENT ON TABLE public.event_candy_rains IS 'Five-second Candy Splash prompts triggered by Candy set level-ups.';
COMMENT ON FUNCTION public.claim_event_candy_rain(UUID, UUID) IS 'Awards +1 to the Candy Splash tapper and +1 to the leveling player.';

CREATE OR REPLACE FUNCTION public.award_candy_level_and_start_rain()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  completed_event_id UUID;
  lock_in_partner RECORD;
  splash_created_at TIMESTAMPTZ;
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
    splash_created_at := clock_timestamp();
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
      splash_created_at,
      splash_created_at + INTERVAL '5 seconds'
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
