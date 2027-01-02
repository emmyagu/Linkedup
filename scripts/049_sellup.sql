CREATE TABLE IF NOT EXISTS public.chat_sellups (
  chat_id UUID NOT NULL REFERENCES public.chats(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES public.event_users(id) ON DELETE CASCADE,
  activated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (chat_id, seller_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_sellups_chat_seller
  ON public.chat_sellups(chat_id, seller_id, activated_at DESC);

ALTER TABLE public.chat_sellups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_sellups FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.chat_sellups TO service_role;
