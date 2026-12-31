import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getEventAdmissionLink, getEventUserForSession, getLiveEvent } from '@/lib/server/event-admission'

export const dynamic = 'force-dynamic'

type SpotApprovalRequest = {
  eventId?: unknown
  eventUserId?: unknown
  sessionToken?: unknown
  entryToken?: unknown
}

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

export async function POST(request: Request) {
  let body: SpotApprovalRequest
  try {
    body = await request.json() as SpotApprovalRequest
  } catch {
    return noStore({ error: 'Invalid Spot approval request.' }, 400)
  }

  const eventId = typeof body.eventId === 'string' ? body.eventId : ''
  const eventUserId = typeof body.eventUserId === 'string' ? body.eventUserId : ''
  const sessionToken = typeof body.sessionToken === 'string' ? body.sessionToken : ''
  const entryToken = typeof body.entryToken === 'string' ? body.entryToken : ''

  if (!eventId || !eventUserId || !sessionToken || !entryToken) {
    return noStore({ error: 'Your event session could not be verified.' }, 401)
  }

  const adminClient = createAdminClient()
  const { user, error: sessionError } = await getEventUserForSession(
    adminClient,
    eventId,
    eventUserId,
    sessionToken,
  )
  if (sessionError) {
    console.error('Could not verify Spot approval session:', sessionError)
    return noStore({ error: 'Could not verify your event session. Please try again.' }, 503)
  }
  if (!user) return noStore({ error: 'Your event session is invalid or expired.' }, 401)
  if (!user.selfie_url) {
    return noStore({ error: 'Record your live face video before requesting approval.' }, 403)
  }
  if (user.event_role !== 'guest' || user.is_approved) {
    return noStore({ error: 'Only an unapproved Guest can use Spot approval.' }, 409)
  }

  const { link, error: linkError } = await getEventAdmissionLink(adminClient, entryToken)
  if (linkError) {
    console.error('Could not load scanned Spot QR:', linkError)
    return noStore({ error: 'Could not verify this Spot QR. Please try again.' }, 503)
  }
  if (!link || link.type !== 'spot' || link.eventId !== eventId) {
    return noStore({ error: 'This QR is not a Spot for this event.' }, 404)
  }

  const { event, error: eventError } = await getLiveEvent(adminClient, eventId)
  if (eventError) {
    console.error('Could not check event before Spot approval:', eventError)
    return noStore({ error: 'Could not check this event. Please try again.' }, 503)
  }
  if (!event || !event.approval_required) {
    return noStore({ error: 'Spot approvals are only active during the live event.' }, 409)
  }

  const { data: approved, error: approvalError } = await adminClient.rpc('approve_event_guest', {
    target_event_id: eventId,
    target_guest_user_id: eventUserId,
    target_method: 'spot_qr',
    target_spot_id: link.id,
  })
  if (approvalError) {
    console.error('Could not approve Guest at Spot:', approvalError)
    return noStore({ error: 'Could not approve you at this Spot. Please try again.' }, 503)
  }

  return noStore({ approved: approved === true, spotName: link.name })
}
