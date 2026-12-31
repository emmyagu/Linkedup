BEGIN;

ALTER TABLE public.event_spots
  DROP COLUMN IF EXISTS latitude,
  DROP COLUMN IF EXISTS longitude,
  DROP COLUMN IF EXISTS radius_m;

COMMIT;
