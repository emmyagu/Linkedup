import { NextResponse } from 'next/server'
import { applyEventAdmissionLink, getEventUserForSession, getLiveEvent } from '@/lib/server/event-admission'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

type ClaimRequest = {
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
  let body: ClaimRequest
  try {
    body = await request.json() as ClaimRequest
  } catch {
    return noStore({ error: 'Invalid admission request.' }, 400)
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
    console.error('Could not verify event admission session:', sessionError)
    return noStore({ error: 'Could not verify your event session. Please try again.' }, 503)
  }
  if (!user) return noStore({ error: 'Your event session is invalid or expired.' }, 401)

  const { event, error: eventError } = await getLiveEvent(adminClient, eventId)
  if (eventError) {
    console.error('Could not check event status before admission:', eventError)
    return noStore({ error: 'Could not check this event. Please try again.' }, 503)
  }
  if (!event) return noStore({ error: 'This link only works while its event is live.' }, 409)

  const result = await applyEventAdmissionLink(adminClient, eventId, eventUserId, entryToken)
  if (result.error) return noStore({ error: result.error }, result.status)

  const { user: updatedUser, error: userError } = await getEventUserForSession(
    adminClient,
    eventId,
    eventUserId,
    sessionToken,
  )
  if (userError || !updatedUser) {
    console.error('Could not reload event user after admission:', userError)
    return noStore({ error: 'Admission succeeded, but your profile could not be reloaded.' }, 503)
  }

  return noStore({ user: updatedUser })
}
