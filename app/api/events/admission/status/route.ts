import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getEventUserForSession, getLiveEvent } from '@/lib/server/event-admission'

export const dynamic = 'force-dynamic'

const GUEST_TIMER_SECONDS = 15 * 60

type GuestStatusRequest = {
  action?: unknown
  eventId?: unknown
  eventUserId?: unknown
  sessionToken?: unknown
}

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

async function closeGuestTalkingStages(
  adminClient: ReturnType<typeof createAdminClient>,
  eventId: string,
  eventUserId: string,
) {
  return adminClient
    .from('chats')
    .update({ is_active: false })
    .eq('event_id', eventId)
    .eq('is_active', true)
    .or(`user1_id.eq.${eventUserId},user2_id.eq.${eventUserId}`)
    .eq('chat_kind', 'talking_stage')
}

export async function POST(request: Request) {
  let body: GuestStatusRequest
  try {
    body = await request.json() as GuestStatusRequest
  } catch {
    return noStore({ error: 'Invalid Guest status request.' }, 400)
  }

  const action = typeof body.action === 'string' ? body.action : 'status'
  const eventId = typeof body.eventId === 'string' ? body.eventId : ''
  const eventUserId = typeof body.eventUserId === 'string' ? body.eventUserId : ''
  const sessionToken = typeof body.sessionToken === 'string' ? body.sessionToken : ''
  if (!eventId || !eventUserId || !sessionToken) {
    return noStore({ error: 'Your event session could not be verified.' }, 401)
  }
  if (!['status', 'pause', 'resume'].includes(action)) {
    return noStore({ error: 'Unsupported Guest timer action.' }, 400)
  }

  const adminClient = createAdminClient()
  const { user, error: sessionError } = await getEventUserForSession(
    adminClient,
    eventId,
    eventUserId,
    sessionToken,
  )
  if (sessionError) {
    console.error('Could not verify Guest timer session:', sessionError)
    return noStore({ error: 'Could not verify your event session. Please try again.' }, 503)
  }
  if (!user) return noStore({ error: 'Your event session is invalid or expired.' }, 401)

  const { event, error: eventError } = await getLiveEvent(adminClient, eventId)
  if (eventError) {
    console.error('Could not check event for Guest timer:', eventError)
    return noStore({ error: 'Could not check this event. Please try again.' }, 503)
  }
  if (!event) return noStore({ error: 'This event is no longer live.' }, 409)

  if (user.is_approved || user.guest_state === 'approved' || !event.approval_required) {
    return noStore({ state: 'approved', remainingSeconds: null, hasStay: false, location: user.location })
  }
  if (user.stay_granted_at || user.stay_earned_at) {
    return noStore({ state: 'guest', remainingSeconds: null, hasStay: true, location: user.location })
  }
  if (user.guest_state === 'waiting_room') {
    const { error: closeChatsError } = await closeGuestTalkingStages(adminClient, eventId, eventUserId)
    if (closeChatsError) {
      console.error('Could not close Guest TalkingStages in Waiting Room:', closeChatsError)
      return noStore({ error: 'Could not close Guest chats.' }, 503)
    }
    return noStore({ state: 'waiting_room', remainingSeconds: 0, hasStay: false, location: user.location })
  }

  const now = new Date()
  const nowIso = now.toISOString()
  let pausedSeconds = user.guest_timer_paused_seconds ?? 0
  let pausedAt = user.guest_timer_paused_at ?? null
  let timerStartedAt = user.guest_timer_started_at ?? user.created_at

  if (action === 'pause' && !pausedAt) {
    const { error: pauseError } = await adminClient
      .from('event_users')
      .update({ guest_timer_paused_at: nowIso })
      .eq('id', eventUserId)
      .eq('event_id', eventId)
      .eq('guest_state', 'guest')
      .is('guest_timer_paused_at', null)

    if (pauseError) {
      console.error('Could not pause Guest timer:', pauseError)
      return noStore({ error: 'Could not pause your Guest timer.' }, 503)
    }
    pausedAt = nowIso
  } else if (action === 'resume' && pausedAt) {
    const pauseDuration = Math.max(0, Math.floor((now.getTime() - Date.parse(pausedAt)) / 1000))
    const { error: resumeError } = await adminClient
      .from('event_users')
      .update({
        guest_timer_paused_at: null,
        guest_timer_paused_seconds: pausedSeconds + pauseDuration,
      })
      .eq('id', eventUserId)
      .eq('event_id', eventId)
      .eq('guest_state', 'guest')

    if (resumeError) {
      console.error('Could not resume Guest timer:', resumeError)
      return noStore({ error: 'Could not resume your Guest timer.' }, 503)
    }
    pausedSeconds += pauseDuration
    pausedAt = null
  }

  const activePauseSeconds = pausedAt
    ? Math.max(0, Math.floor((now.getTime() - Date.parse(pausedAt)) / 1000))
    : 0
  const elapsedSeconds = Math.max(
    0,
    Math.floor((now.getTime() - Date.parse(timerStartedAt)) / 1000)
      - pausedSeconds
      - activePauseSeconds,
  )
  const remainingSeconds = Math.max(0, GUEST_TIMER_SECONDS - elapsedSeconds)

  if (remainingSeconds === 0 && !pausedAt) {
    const { error: waitingRoomError } = await adminClient
      .from('event_users')
      .update({ guest_state: 'waiting_room' })
      .eq('id', eventUserId)
      .eq('event_id', eventId)
      .eq('guest_state', 'guest')

    if (waitingRoomError) {
      console.error('Could not move expired Guest to Waiting Room:', waitingRoomError)
      return noStore({ error: 'Could not update your Guest status.' }, 503)
    }
    const { error: closeChatsError } = await closeGuestTalkingStages(adminClient, eventId, eventUserId)
    if (closeChatsError) {
      console.error('Could not close Guest TalkingStages on timeout:', closeChatsError)
      return noStore({ error: 'Your Waiting Room is ready, but chats could not be closed.' }, 503)
    }
    return noStore({ state: 'waiting_room', remainingSeconds: 0, hasStay: false, location: user.location })
  }

  return noStore({
    state: pausedAt ? 'paused' : 'guest',
    remainingSeconds,
    hasStay: false,
    startedAt: timerStartedAt,
  })
}
