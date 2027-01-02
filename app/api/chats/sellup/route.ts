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
      chatId?: string
    }
    const { eventId, eventUserId, sessionToken, chatId } = body
    if (!eventId || !eventUserId || !sessionToken || !chatId) {
      return NextResponse.json({ error: 'Could not verify this SELLUP.' }, { status: 400 })
    }

    const admin = createAdminClient()
    const { user, error } = await getEventUserForSession(admin, eventId, eventUserId, sessionToken)
    if (error) return NextResponse.json({ error: 'Could not verify your event session.' }, { status: 503 })
    if (!user) return NextResponse.json({ error: 'Your event session is invalid.' }, { status: 401 })
    if (user.guest_state !== 'approved' || !user.is_approved || !user.candy_completed_at) {
      return NextResponse.json({ error: 'Approved sellers who completed CandySwap can use SELLUP.' }, { status: 403 })
    }

    const { data: chat } = await admin
      .from('chats')
      .select('id, event_id, chat_kind, user1_id, user2_id')
      .eq('id', chatId)
      .eq('event_id', eventId)
      .eq('chat_kind', 'lock_in')
      .maybeSingle()
    if (!chat || (chat.user1_id !== eventUserId && chat.user2_id !== eventUserId)) {
      return NextResponse.json({ error: 'SELLUP is only available in your LOCK IN chat.' }, { status: 403 })
    }

    const { data: activePost } = await admin
      .from('event_video_posts')
      .select('id')
      .eq('event_id', eventId)
      .eq('owner_id', eventUserId)
      .eq('post_type', 'storefront')
      .limit(1)
      .maybeSingle()
    if (!activePost) {
      return NextResponse.json({ error: 'Publish a STORE video before using SELLUP.' }, { status: 409 })
    }

    const { data: previous } = await admin
      .from('chat_sellups')
      .select('activated_at')
      .eq('chat_id', chatId)
      .eq('seller_id', eventUserId)
      .maybeSingle()
    if (previous) {
      const remainingMs = Date.parse(previous.activated_at) + 15 * 60 * 1000 - Date.now()
      if (remainingMs > 0) {
        const remainingSeconds = Math.ceil(remainingMs / 1000)
        return NextResponse.json({
          error: `Wait ${Math.ceil(remainingSeconds / 60)} minutes before promoting again in this chat.`,
          remainingSeconds,
        }, { status: 429 })
      }
    }

    const { error: updateError } = await admin
      .from('chat_sellups')
      .upsert({
        chat_id: chatId,
        seller_id: eventUserId,
        activated_at: new Date().toISOString(),
      }, { onConflict: 'chat_id,seller_id' })
    if (updateError) {
      console.error('Could not save SELLUP cooldown:', updateError)
      return NextResponse.json({ error: 'Could not activate SELLUP.' }, { status: 500 })
    }

    return NextResponse.json({ activated: true })
  } catch (error) {
    console.error('SELLUP request failed:', error)
    return NextResponse.json({ error: 'Could not activate SELLUP.' }, { status: 500 })
  }
}
