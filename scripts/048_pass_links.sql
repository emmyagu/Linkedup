BEGIN;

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
  SELECT COALESCE(location, '')
  INTO creator_location
  FROM public.event_users
  WHERE id = target_creator_id
    AND event_id = target_event_id
    AND is_active
    AND guest_state IN ('guest', 'approved')
  FOR UPDATE;

  IF NOT FOUND OR NOT public.event_participant_can_stay(target_event_id, target_creator_id) THEN
    RAISE EXCEPTION 'Only a Guest, STAY, or Approved person inside the event can create a PASS LINK.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.events
    WHERE id = target_event_id
      AND status = 'live'
      AND approval_required
      AND (starts_at IS NULL OR starts_at <= NOW())
      AND (ends_at IS NULL OR ends_at > NOW())
  ) THEN
    RAISE EXCEPTION 'PASS LINKs are only available during the live event.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.event_linkup_tokens
    WHERE event_id = target_event_id
      AND creator_id = target_creator_id
      AND created_at > NOW() - INTERVAL '30 seconds'
  ) THEN
    RAISE EXCEPTION 'Wait 30 seconds before generating another PASS LINK.';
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

COMMIT;
