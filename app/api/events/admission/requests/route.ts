import { NextResponse } from 'next/server'
import { getEventUserForSession, getLiveEvent } from '@/lib/server/event-admission'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

type ApprovalRequestBody = {
  action?: unknown
  eventId?: unknown
  eventUserId?: unknown
  sessionToken?: unknown
  chatId?: unknown
  requestId?: unknown
}

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

export async function POST(request: Request) {
  let body: ApprovalRequestBody
  try {
    body = await request.json() as ApprovalRequestBody
  } catch {
    return noStore({ error: 'Invalid approval request.' }, 400)
  }

  const action = typeof body.action === 'string' ? body.action : ''
  const eventId = typeof body.eventId === 'string' ? body.eventId : ''
  const eventUserId = typeof body.eventUserId === 'string' ? body.eventUserId : ''
  const sessionToken = typeof body.sessionToken === 'string' ? body.sessionToken : ''
  const chatId = typeof body.chatId === 'string' ? body.chatId : ''
  const requestId = typeof body.requestId === 'string' ? body.requestId : ''
  if (!eventId || !eventUserId || !sessionToken || !chatId) {
    return noStore({ error: 'Your event session could not be verified.' }, 401)
  }
  if (!['status', 'request', 'approve'].includes(action)) {
    return noStore({ error: 'Unsupported approval action.' }, 400)
  }

  const adminClient = createAdminClient()
  const { user, error: sessionError } = await getEventUserForSession(
    adminClient,
    eventId,
    eventUserId,
    sessionToken,
  )
  if (sessionError) {
    console.error('Could not verify approval chat session:', sessionError)
    return noStore({ error: 'Could not verify your event session. Please try again.' }, 503)
  }
  if (!user) return noStore({ error: 'Your event session is invalid or expired.' }, 401)

  const { data: chat, error: chatError } = await adminClient
    .from('chats')
    .select('id, event_id, user1_id, user2_id, is_active')
    .eq('id', chatId)
    .eq('event_id', eventId)
    .maybeSingle()
  if (chatError) {
    console.error('Could not load approval chat:', chatError)
    return noStore({ error: 'Could not verify this conversation. Please try again.' }, 503)
  }
  if (
    !chat
    || !chat.is_active
    || (chat.user1_id !== eventUserId && chat.user2_id !== eventUserId)
  ) {
    return noStore({ error: 'This approval conversation is not available.' }, 404)
  }

  const partnerId = chat.user1_id === eventUserId ? chat.user2_id : chat.user1_id
  const { data: participants, error: participantsError } = await adminClient
    .from('event_users')
    .select('id, event_role, is_approved, is_active')
    .eq('event_id', eventId)
    .in('id', [eventUserId, partnerId])
  if (participantsError) {
    console.error('Could not load approval chat participants:', participantsError)
    return noStore({ error: 'Could not verify this conversation. Please try again.' }, 503)
  }

  const viewer = participants?.find((participant) => participant.id === eventUserId)
  const partner = participants?.find((participant) => participant.id === partnerId)
  if (!viewer?.is_active || !partner?.is_active) {
    return noStore({ error: 'This approval conversation is no longer available.' }, 404)
  }

  const { data: blockedRelation, error: blockedError } = await adminClient
    .from('blocked_users')
    .select('blocker_id')
    .eq('event_id', eventId)
    .or(
      `and(blocker_id.eq.${eventUserId},blocked_id.eq.${partnerId}),and(blocker_id.eq.${partnerId},blocked_id.eq.${eventUserId})`,
    )
    .limit(1)
    .maybeSingle()
  if (blockedError && blockedError.code !== 'PGRST205') {
    console.error('Could not check chat block status for approval:', blockedError)
    return noStore({ error: 'Could not verify this conversation. Please try again.' }, 503)
  }
  if (blockedRelation) {
    return noStore({ error: 'Approval is unavailable in a blocked conversation.' }, 403)
  }

  const isGuestAmbassadorPair =
    (viewer.event_role === 'guest' && partner.event_role === 'ambassador')
    || (viewer.event_role === 'ambassador' && partner.event_role === 'guest')
  if (!isGuestAmbassadorPair) {
    return noStore({
      viewerRole: viewer.event_role,
      isApproved: viewer.is_approved,
      request: null,
      error: 'Approval is only available in a Guest and Admin conversation.',
    }, 200)
  }

  const guestId = viewer.event_role === 'guest' ? eventUserId : partnerId
  const ambassadorId = viewer.event_role === 'ambassador' ? eventUserId : partnerId
  const { data: approvalRequest, error: requestError } = await adminClient
    .from('event_approval_requests')
    .select('id, status, created_at')
    .eq('event_id', eventId)
    .eq('guest_user_id', guestId)
    .eq('ambassador_user_id', ambassadorId)
    .maybeSingle()
  if (requestError) {
    console.error('Could not load approval request:', requestError)
    return noStore({ error: 'Could not load approval status. Please try again.' }, 503)
  }

  if (action === 'status') {
    return noStore({
      viewerRole: viewer.event_role,
      isApproved: viewer.is_approved,
      request: approvalRequest,
    })
  }

  const { event, error: eventError } = await getLiveEvent(adminClient, eventId)
  if (eventError) {
    console.error('Could not check approval event status:', eventError)
    return noStore({ error: 'Could not check this event. Please try again.' }, 503)
  }
  if (!event || !event.approval_required) {
    return noStore({ error: 'This event does not accept admission approvals.' }, 409)
  }

  if (action === 'request') {
    if (viewer.event_role !== 'guest' || viewer.is_approved || partner.event_role !== 'ambassador') {
      return noStore({ error: 'Only an unapproved Guest can request Admin approval.' }, 403)
    }

    if (approvalRequest?.status === 'approved') {
      return noStore({ error: 'This guest has already been approved.' }, 409)
    }
    if (approvalRequest?.status === 'pending') {
      return noStore({ request: approvalRequest })
    }

    const { data: insertedRequest, error: insertError } = await adminClient
      .from('event_approval_requests')
      .insert({
        event_id: eventId,
        chat_id: chatId,
        guest_user_id: guestId,
        ambassador_user_id: ambassadorId,
        status: 'pending',
      })
      .select('id, status, created_at')
      .single()
    if (insertError || !insertedRequest) {
      console.error('Could not create approval request:', insertError)
      return noStore({ error: 'Could not send your approval request. Please try again.' }, 503)
    }

    const { error: messageError } = await adminClient
      .from('messages')
      .insert({
        chat_id: chatId,
        sender_id: guestId,
        content: 'I am requesting approval to join this event.',
        message_type: 'text',
      })
    if (messageError) {
      console.error('Could not notify ambassador about approval request:', messageError)
      const { error: cleanupError } = await adminClient
        .from('event_approval_requests')
        .delete()
        .eq('id', insertedRequest.id)
      if (cleanupError) console.error('Could not roll back failed approval request:', cleanupError)
      return noStore({ error: 'Could not send the request in chat. Please try again.' }, 503)
    }

    return noStore({ request: insertedRequest }, 201)
  }

  if (viewer.event_role !== 'ambassador' || partner.event_role !== 'guest') {
    return noStore({ error: 'Only the Admin in this conversation can approve the Guest.' }, 403)
  }
  if (!requestId || !approvalRequest || approvalRequest.id !== requestId || approvalRequest.status !== 'pending') {
    return noStore({ error: 'This approval request is no longer pending.' }, 409)
  }

  const { data: approved, error: approvalError } = await adminClient.rpc('approve_event_guest', {
    target_event_id: eventId,
    target_guest_user_id: guestId,
    target_method: 'ambassador_chat',
    target_approver_user_id: ambassadorId,
    target_request_id: requestId,
  })
  if (approvalError) {
    console.error('Could not approve event guest from chat:', approvalError)
    return noStore({ error: 'Could not approve this guest. Please try again.' }, 503)
  }

  return noStore({ approved: approved === true, request: { ...approvalRequest, status: 'approved' } })
}
