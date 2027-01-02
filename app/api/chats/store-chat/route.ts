import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getEventUserForSession } from '@/lib/server/event-admission'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as {
      eventId?: string
      eventUserId?: string
      sessionToken?: string
      sellerId?: string
      action?: 'open' | 'end'
      chatId?: string
    }
    const { eventId, eventUserId, sessionToken, sellerId, action = 'open', chatId } = body
    if (!eventId || !eventUserId || !sessionToken) {
      return NextResponse.json({ error: 'Your event session could not be verified.' }, { status: 401 })
    }

    const admin = createAdminClient()
    const { user, error } = await getEventUserForSession(admin, eventId, eventUserId, sessionToken)
    if (error) return NextResponse.json({ error: 'Could not verify your event session.' }, { status: 503 })
    if (!user) return NextResponse.json({ error: 'Your event session is invalid.' }, { status: 401 })

    if (action === 'end') {
      if (!chatId) return NextResponse.json({ error: 'Choose a store chat.' }, { status: 400 })
      const { data: chat } = await admin
        .from('chats')
        .select('id, user1_id, user2_id, chat_kind')
        .eq('id', chatId)
        .eq('event_id', eventId)
        .maybeSingle()
      if (!chat || chat.chat_kind !== 'store_chat') {
        return NextResponse.json({ error: 'This store chat could not be found.' }, { status: 404 })
      }
      if (chat.user1_id !== eventUserId && chat.user2_id !== eventUserId) {
        return NextResponse.json({ error: 'You cannot end this store chat.' }, { status: 403 })
      }
      await admin.from('messages').delete().eq('chat_id', chatId)
      const { error: endError } = await admin
        .from('chats')
        .delete()
        .eq('id', chatId)
      if (endError) return NextResponse.json({ error: 'Could not end this store chat.' }, { status: 500 })
      return NextResponse.json({ ended: true })
    }

    if (!sellerId || sellerId === eventUserId) {
      return NextResponse.json({ error: 'Choose a seller.' }, { status: 400 })
    }

    const { data: existing } = await admin
      .from('chats')
      .select('id')
      .eq('event_id', eventId)
      .eq('chat_kind', 'store_chat')
      .eq('is_active', true)
      .or(
        `and(user1_id.eq.${eventUserId},user2_id.eq.${sellerId}),and(user1_id.eq.${sellerId},user2_id.eq.${eventUserId})`,
      )
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (existing) return NextResponse.json({ chatId: existing.id })

    const { data: chat, error: chatError } = await admin
      .from('chats')
      .insert({
        event_id: eventId,
        user1_id: eventUserId,
        user2_id: sellerId,
        chat_kind: 'store_chat',
        expires_at: null,
        is_active: true,
      })
      .select('id')
      .single()
    if (chatError || !chat) {
      return NextResponse.json({ error: 'Could not open this store chat.' }, { status: 500 })
    }
    return NextResponse.json({ chatId: chat.id }, { status: 201 })
  } catch (error) {
    console.error('Store chat request failed:', error)
    return NextResponse.json({ error: 'Could not process this store chat.' }, { status: 500 })
  }
}
