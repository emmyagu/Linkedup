import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getEventUserForSession } from '@/lib/server/event-admission'

export const dynamic = 'force-dynamic'

type StayRouteProps = { params: Promise<{ eventId: string }> }
type StayRequest = {
  action?: unknown
  eventUserId?: unknown
  targetUserId?: unknown
}

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

export async function POST(request: Request, { params }: StayRouteProps) {
  try {
    const { eventId } = await params
    const body = await request.json() as StayRequest
    const action = typeof body.action === 'string' ? body.action : ''
    const eventUserId = typeof body.eventUserId === 'string' ? body.eventUserId : ''
    const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId : ''
    const sessionToken = request.headers.get('x-event-session-token')?.trim() || ''

    if (!sessionToken || !eventUserId || !targetUserId) {
      return noStore({ error: 'Your event session could not be verified.' }, 401)
    }
    if (action !== 'give' && action !== 'reclaim') {
      return noStore({ error: 'Choose whether to give or reclaim a STAY.' }, 400)
    }

    const adminClient = createAdminClient()
    const { user, error: sessionError } = await getEventUserForSession(
      adminClient,
      eventId,
      eventUserId,
      sessionToken,
    )
    if (sessionError) {
      console.error('Could not verify STAY session:', sessionError)
      return noStore({ error: 'Could not verify your event session.' }, 503)
    }
    if (!user?.is_active) return noStore({ error: 'Your event profile is unavailable.' }, 401)

    const { data: result, error: stayError } = await adminClient.rpc(
      action === 'give' ? 'give_event_stay' : 'reclaim_event_stay',
      {
        target_event_id: eventId,
        target_approver_user_id: eventUserId,
        target_guest_user_id: targetUserId,
      },
    )
    if (stayError) {
      if (stayError.code === 'P0001') return noStore({ error: stayError.message }, 409)
      console.error(`Could not ${action} event STAY:`, stayError)
      return noStore({ error: `Could not ${action} this STAY. Please try again.` }, 503)
    }
    if (result !== true) return noStore({ error: `Could not ${action} this STAY.` }, 409)

    const { data: updatedUser, error: userError } = await adminClient
      .from('event_users')
      .select('stay_gifts_remaining')
      .eq('event_id', eventId)
      .eq('id', eventUserId)
      .maybeSingle()
    if (userError || !updatedUser) {
      console.error('Could not reload STAY balance:', userError ?? 'Approver profile not found.')
      return noStore({ error: 'STAY was updated, but its balance could not be reloaded.' }, 503)
    }

    return noStore({ success: true, stayGiftsRemaining: updatedUser.stay_gifts_remaining })
  } catch (error) {
    console.error('STAY request failed:', error)
    return noStore({ error: 'Could not update STAY.' }, 500)
  }
}
