ALTER TABLE public.chats
  DROP CONSTRAINT IF EXISTS chats_chat_kind_check;

ALTER TABLE public.chats
  ADD CONSTRAINT chats_chat_kind_check
  CHECK (chat_kind IN ('talking_stage', 'lock_in', 'store_chat'));

UPDATE public.chats
SET expires_at = NULL
WHERE chat_kind = 'store_chat';
