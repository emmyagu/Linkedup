ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS countdown_delay_hours INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS approval_required BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.event_users
  ADD COLUMN IF NOT EXISTS event_role TEXT NOT NULL DEFAULT 'guest',
  ADD COLUMN IF NOT EXISTS is_approved BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approval_method TEXT,
  ADD COLUMN IF NOT EXISTS approved_by_event_user_id UUID
    REFERENCES public.event_users(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'events_countdown_delay_hours_check'
  ) THEN
    ALTER TABLE public.events
      ADD CONSTRAINT events_countdown_delay_hours_check
      CHECK (countdown_delay_hours IN (0, 1));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'event_users_event_role_check'
  ) THEN
    ALTER TABLE public.event_users
      ADD CONSTRAINT event_users_event_role_check
      CHECK (event_role IN ('guest', 'ambassador'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'event_users_approval_method_check'
  ) THEN
    ALTER TABLE public.event_users
      ADD CONSTRAINT event_users_approval_method_check
      CHECK (approval_method IS NULL OR approval_method IN ('ambassador_chat', 'spot_qr'));
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.event_ambassadors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  location TEXT NOT NULL,
  invite_code TEXT NOT NULL UNIQUE,
  claimed_user_id UUID UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  claimed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_event_ambassadors_event_id
  ON public.event_ambassadors(event_id);

CREATE TABLE IF NOT EXISTS public.event_spots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  location TEXT NOT NULL,
  spot_code TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_event_spots_event_id
  ON public.event_spots(event_id);

CREATE TABLE IF NOT EXISTS public.event_approval_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  chat_id UUID NOT NULL REFERENCES public.chats(id) ON DELETE CASCADE,
  guest_user_id UUID NOT NULL REFERENCES public.event_users(id) ON DELETE CASCADE,
  ambassador_user_id UUID NOT NULL REFERENCES public.event_users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (event_id, guest_user_id, ambassador_user_id)
);

CREATE INDEX IF NOT EXISTS idx_event_approval_requests_chat_id
  ON public.event_approval_requests(chat_id);

CREATE TABLE IF NOT EXISTS public.event_approval_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL,
  approved_user_id UUID NOT NULL,
  approved_username TEXT NOT NULL,
  approver_event_user_id UUID,
  approver_username TEXT,
  approver_spot_id UUID,
  approver_spot_name TEXT,
  approval_method TEXT NOT NULL CHECK (approval_method IN ('ambassador_chat', 'spot_qr')),
  approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (event_id, approved_user_id),
  CHECK (
    (
      approval_method = 'ambassador_chat'
      AND approver_event_user_id IS NOT NULL
      AND approver_username IS NOT NULL
      AND approver_spot_id IS NULL
      AND approver_spot_name IS NULL
    )
    OR
    (
      approval_method = 'spot_qr'
      AND approver_event_user_id IS NULL
      AND approver_username IS NULL
      AND approver_spot_id IS NOT NULL
      AND approver_spot_name IS NOT NULL
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_event_approval_logs_event_approved_at
  ON public.event_approval_logs(event_id, approved_at DESC);

ALTER TABLE public.event_ambassadors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_spots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_approval_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_approval_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.event_ambassadors, public.event_spots,
  public.event_approval_requests, public.event_approval_logs
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.event_ambassadors, public.event_spots,
  public.event_approval_requests, public.event_approval_logs
  TO service_role;

CREATE OR REPLACE FUNCTION public.prevent_event_timing_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.approval_required
      AND (
        NEW.duration_hours NOT IN (3, 5)
        OR (
          NEW.countdown_delay_hours = 0
          AND (NEW.status <> 'live' OR NEW.scheduled_start_at IS NOT NULL)
        )
        OR (
          NEW.countdown_delay_hours = 1
          AND (
            NEW.status <> 'upcoming'
            OR NEW.scheduled_start_at IS NULL
            OR NEW.scheduled_start_at <= NOW()
          )
        )
      )
    THEN
      RAISE EXCEPTION 'Admission events require a 3 or 5 hour duration and a valid start delay';
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.duration_hours IS DISTINCT FROM OLD.duration_hours
    OR NEW.countdown_delay_hours IS DISTINCT FROM OLD.countdown_delay_hours
    OR NEW.approval_required IS DISTINCT FROM OLD.approval_required
  THEN
    RAISE EXCEPTION 'Event duration, start delay, and admission settings cannot be changed after creation';
  END IF;

  IF NEW.scheduled_start_at IS DISTINCT FROM OLD.scheduled_start_at
    AND NOT (
      OLD.status = 'upcoming'
      AND NEW.status = 'live'
      AND OLD.scheduled_start_at IS NOT NULL
      AND OLD.scheduled_start_at <= NOW()
      AND NEW.scheduled_start_at IS NULL
    )
    AND NOT (NEW.status IN ('ended', 'archived') AND NEW.scheduled_start_at IS NULL)
  THEN
    RAISE EXCEPTION 'Scheduled event start time cannot be changed after creation';
  END IF;

  IF OLD.status IS DISTINCT FROM 'live'
    AND NEW.status = 'live'
    AND NOT (
      OLD.status = 'upcoming'
      AND OLD.scheduled_start_at IS NOT NULL
      AND OLD.scheduled_start_at <= NOW()
      AND NEW.scheduled_start_at IS NULL
    )
  THEN
    RAISE EXCEPTION 'An event can only start after its scheduled start time';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prevent_event_timing_changes ON public.events;
CREATE TRIGGER prevent_event_timing_changes
  BEFORE INSERT OR UPDATE ON public.events
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_event_timing_changes();

REVOKE ALL ON FUNCTION public.prevent_event_timing_changes() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.prevent_event_admission_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  is_host_profile BOOLEAN;
BEGIN
  IF coalesce(auth.role(), '') = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.events AS events
      WHERE events.id = NEW.event_id
        AND events.host_id = auth.uid()
    ) AND NEW.username = 'HOST' AND NEW.auth_user_id = auth.uid()
    INTO is_host_profile;

    IF NEW.event_role IS DISTINCT FROM 'guest'
      OR NEW.approved_at IS NOT NULL
      OR NEW.approval_method IS NOT NULL
      OR NEW.approved_by_event_user_id IS NOT NULL
      OR (NEW.is_approved AND NOT coalesce(is_host_profile, FALSE))
    THEN
      RAISE EXCEPTION 'Event admission roles and approval status can only be assigned by the server';
    END IF;
  ELSIF NEW.event_role IS DISTINCT FROM OLD.event_role
    OR NEW.is_approved IS DISTINCT FROM OLD.is_approved
    OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
    OR NEW.approval_method IS DISTINCT FROM OLD.approval_method
    OR NEW.approved_by_event_user_id IS DISTINCT FROM OLD.approved_by_event_user_id
  THEN
    RAISE EXCEPTION 'Event admission roles and approval status can only be changed by the server';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prevent_event_admission_escalation ON public.event_users;
CREATE TRIGGER prevent_event_admission_escalation
  BEFORE INSERT OR UPDATE ON public.event_users
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_event_admission_escalation();

REVOKE ALL ON FUNCTION public.prevent_event_admission_escalation() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.approve_event_guest(
  target_event_id UUID,
  target_guest_user_id UUID,
  target_method TEXT,
  target_approver_user_id UUID DEFAULT NULL,
  target_spot_id UUID DEFAULT NULL,
  target_request_id UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  event_is_live BOOLEAN;
  event_campus TEXT;
  guest_is_approved BOOLEAN;
  guest_username TEXT;
  approver_username_snapshot TEXT;
  approver_spot_name_snapshot TEXT;
  request_row public.event_approval_requests%ROWTYPE;
BEGIN
  SELECT events.status = 'live'
    AND events.approval_required = TRUE
    AND events.starts_at IS NOT NULL
    AND events.starts_at <= NOW()
    AND (events.ends_at IS NULL OR events.ends_at > NOW())
  INTO event_is_live,
       event_campus
  FROM public.events AS events
  WHERE events.id = target_event_id
  FOR UPDATE;

  IF NOT coalesce(event_is_live, FALSE) OR event_campus IS NULL THEN
    RAISE EXCEPTION 'This event is not currently accepting approvals';
  END IF;

  IF target_method = 'ambassador_chat' THEN
    IF target_approver_user_id IS NULL
      OR target_approver_user_id = target_guest_user_id
      OR target_spot_id IS NOT NULL
      OR target_request_id IS NULL
    THEN
      RAISE EXCEPTION 'Invalid ambassador approval';
    END IF;

    SELECT *
    INTO request_row
    FROM public.event_approval_requests AS requests
    WHERE requests.id = target_request_id
      AND requests.event_id = target_event_id
      AND requests.guest_user_id = target_guest_user_id
      AND requests.ambassador_user_id = target_approver_user_id
      AND requests.status = 'pending'
      AND EXISTS (
        SELECT 1
        FROM public.chats AS chats
        WHERE chats.id = requests.chat_id
          AND chats.event_id = target_event_id
          AND chats.is_active = TRUE
          AND (
            (chats.user1_id = target_guest_user_id AND chats.user2_id = target_approver_user_id)
            OR (chats.user2_id = target_guest_user_id AND chats.user1_id = target_approver_user_id)
          )
      )
    FOR UPDATE;

    IF request_row.id IS NULL THEN
      RAISE EXCEPTION 'This approval request is no longer pending';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.event_users AS ambassador
      WHERE ambassador.id = target_approver_user_id
        AND ambassador.event_id = target_event_id
        AND ambassador.event_role = 'ambassador'
        AND ambassador.is_active = TRUE
    ) THEN
      RAISE EXCEPTION 'Only an event ambassador can approve guests';
    END IF;

    SELECT event_users.username
    INTO approver_username_snapshot
    FROM public.event_users
    WHERE event_users.id = target_approver_user_id
      AND event_users.event_id = target_event_id;
  ELSIF target_method = 'spot_qr' THEN
    IF target_spot_id IS NULL
      OR target_approver_user_id IS NOT NULL
      OR target_request_id IS NOT NULL
      OR NOT EXISTS (
        SELECT 1
        FROM public.event_spots AS spots
        WHERE spots.id = target_spot_id
          AND spots.event_id = target_event_id
      )
    THEN
      RAISE EXCEPTION 'Invalid spot approval';
    END IF;

    SELECT event_spots.name
    INTO approver_spot_name_snapshot
    FROM public.event_spots
    WHERE event_spots.id = target_spot_id
      AND event_spots.event_id = target_event_id;
  ELSE
    RAISE EXCEPTION 'Unsupported approval method';
  END IF;

  SELECT event_users.is_approved, event_users.username
  INTO guest_is_approved, guest_username
  FROM public.event_users AS event_users
  WHERE event_users.id = target_guest_user_id
    AND event_users.event_id = target_event_id
    AND event_users.event_role = 'guest'
    AND event_users.is_active = TRUE
    AND event_users.selfie_url IS NOT NULL
  FOR UPDATE;

  IF guest_is_approved IS NULL THEN
    RAISE EXCEPTION 'Guest profile could not be found';
  END IF;

  IF guest_is_approved THEN
    IF target_request_id IS NOT NULL THEN
      UPDATE public.event_approval_requests
      SET status = 'approved', updated_at = NOW()
      WHERE id = target_request_id;
    END IF;
    RETURN FALSE;
  END IF;

  UPDATE public.event_users
  SET is_approved = TRUE,
      location = event_campus,
      approved_at = NOW(),
      approval_method = target_method,
      approved_by_event_user_id = target_approver_user_id
  WHERE id = target_guest_user_id
    AND event_id = target_event_id;

  IF target_request_id IS NOT NULL THEN
    UPDATE public.event_approval_requests
    SET status = 'approved', updated_at = NOW()
    WHERE id = target_request_id;
  END IF;

  INSERT INTO public.event_approval_logs (
    event_id,
    approved_user_id,
    approved_username,
    approver_event_user_id,
    approver_username,
    approver_spot_id,
    approver_spot_name,
    approval_method
  )
  VALUES (
    target_event_id,
    target_guest_user_id,
    guest_username,
    target_approver_user_id,
    approver_username_snapshot,
    target_spot_id,
    approver_spot_name_snapshot,
    target_method
  );

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_event_guest(UUID, UUID, TEXT, UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_event_guest(UUID, UUID, TEXT, UUID, UUID, UUID)
  TO service_role;

