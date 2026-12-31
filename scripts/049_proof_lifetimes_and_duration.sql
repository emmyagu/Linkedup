BEGIN;

ALTER TABLE public.peep_requests
  ALTER COLUMN expires_at SET DEFAULT (NOW() + INTERVAL '24 hours');

ALTER TABLE public.proof_records
  DROP CONSTRAINT IF EXISTS proof_records_duration_seconds_check,
  ADD CONSTRAINT proof_records_duration_seconds_check
    CHECK (duration_seconds BETWEEN 1 AND 15);

COMMIT;
