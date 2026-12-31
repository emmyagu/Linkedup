import { NextResponse } from 'next/server'
import { getEventUserForSession } from '@/lib/server/event-admission'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

export async function POST(
  request: Request,
  context: { params: Promise<{ chatId: string }> },
) {
  try {
    const { chatId } = await context.params
    if (!UUID_PATTERN.test(chatId)) return noStore({ error: 'Chat not found.' }, 404)

    let body: { eventId?: unknown; eventUserId?: unknown; sessionToken?: unknown }
    try {
      body = await request.json() as typeof body
    } catch {
      return noStore({ error: 'Invalid chat expiry request.' }, 400)
    }

    const eventId = typeof body.eventId === 'string' ? body.eventId : ''
    const eventUserId = typeof body.eventUserId === 'string' ? body.eventUserId : ''
    const sessionToken = typeof body.sessionToken === 'string' ? body.sessionToken : ''
    if (!UUID_PATTERN.test(eventId) || !UUID_PATTERN.test(eventUserId) || !sessionToken) {
      return noStore({ error: 'Your chat session could not be verified.' }, 401)
    }

    const adminClient = createAdminClient()
    const { user, error: sessionError } = await getEventUserForSession(
      adminClient,
      eventId,
      eventUserId,
      sessionToken,
    )
    if (sessionError) {
      console.error('Could not verify expired chat session:', sessionError)
      return noStore({ error: 'Could not verify your chat session.' }, 503)
    }
    if (!user) return noStore({ error: 'Your chat session is invalid.' }, 401)

    const { data: chat, error: chatError } = await adminClient
      .from('chats')
      .select('id, event_id, user1_id, user2_id, is_active, chat_kind, expires_at')
      .eq('id', chatId)
      .eq('event_id', eventId)
      .maybeSingle()
    if (chatError) {
      console.error('Could not load expired chat:', chatError)
      return noStore({ error: 'Could not close this conversation.' }, 503)
    }
    if (!chat || (chat.user1_id !== eventUserId && chat.user2_id !== eventUserId)) {
      return noStore({ error: 'This chat is unavailable.' }, 404)
    }
    if (!chat.is_active) return noStore({ closed: true })
    if (chat.chat_kind !== 'talking_stage' || !chat.expires_at) {
      return noStore({ error: 'This conversation has no expiry timer.' }, 409)
    }
    if (Date.parse(chat.expires_at) > Date.now()) {
      return noStore({ error: 'This conversation has not expired yet.' }, 409)
    }

    const { data: closedChat, error: closeError } = await adminClient
      .from('chats')
      .update({ is_active: false })
      .eq('id', chatId)
      .eq('event_id', eventId)
      .eq('is_active', true)
      .eq('chat_kind', 'talking_stage')
      .eq('expires_at', chat.expires_at)
      .select('id')
      .maybeSingle()
    if (closeError) {
      console.error('Could not close expired chat:', closeError)
      return noStore({ error: 'Could not close this conversation.' }, 503)
    }
    return noStore({ closed: Boolean(closedChat) })
  } catch (error) {
    console.error('Chat expiry request failed:', error)
    return noStore({ error: 'Could not close this conversation.' }, 500)
  }
}
