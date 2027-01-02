import { NextResponse } from 'next/server'
import { getEventUserForSession, getLiveEvent } from '@/lib/server/event-admission'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

type DirectoryRequest = {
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

export async function POST(request: Request) {
  let body: DirectoryRequest
  try {
    body = await request.json() as DirectoryRequest
  } catch {
    return noStore({ error: 'Invalid directory request.' }, 400)
  }

  const eventId = typeof body.eventId === 'string' ? body.eventId : ''
  const eventUserId = typeof body.eventUserId === 'string' ? body.eventUserId : ''
  const sessionToken = typeof body.sessionToken === 'string' ? body.sessionToken : ''
  if (!eventId || !eventUserId || !sessionToken) {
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
    console.error('Could not verify event admission directory session:', sessionError)
    return noStore({ error: 'Could not verify your event session. Please try again.' }, 503)
  }
  if (!user) return noStore({ error: 'Your event session is invalid or expired.' }, 401)

  const { event, error: eventError } = await getLiveEvent(adminClient, eventId)
  if (eventError) {
    console.error('Could not check event status for directory:', eventError)
    return noStore({ error: 'Could not check this event. Please try again.' }, 503)
  }
  if (!event) return noStore({ error: 'This event is no longer live.' }, 409)
  if (!event.approval_required) {
    return noStore({
      role: user.event_role ?? 'guest',
      isApproved: user.is_approved ?? true,
      approvalRequired: false,
      ambassadors: [],
      spots: [],
    })
  }

  const [{ data: slots, error: slotsError }, { data: spots, error: spotsError }] = await Promise.all([
    adminClient
      .from('event_ambassadors')
      .select('id, title, location, claimed_user_id')
      .eq('event_id', eventId)
      .not('claimed_user_id', 'is', null),
    adminClient
      .from('event_spots')
      .select('id, name, location, spot_code')
      .eq('event_id', eventId),
  ])
  if (slotsError || spotsError) {
    console.error('Could not load event admission directory:', { slotsError, spotsError })
    return noStore({ error: 'Could not load approval options. Please try again.' }, 503)
  }

  const ambassadorIds = (slots ?? []).flatMap((slot) => slot.claimed_user_id ? [slot.claimed_user_id] : [])
  const { data: profiles, error: profilesError } = ambassadorIds.length
    ? await adminClient
      .from('event_users')
      .select('id, username, selfie_url, location, is_active')
      .eq('event_id', eventId)
      .in('id', ambassadorIds)
    : { data: [], error: null }

  if (profilesError) {
    console.error('Could not load ambassador profiles:', profilesError)
    return noStore({ error: 'Could not load approval options. Please try again.' }, 503)
  }

  const profileById = new Map((profiles ?? []).map((profile) => [profile.id, profile]))
  const ambassadors = (slots ?? []).flatMap((slot) => {
    const profile = slot.claimed_user_id ? profileById.get(slot.claimed_user_id) : null
    if (!profile?.is_active) return []
    return [{
      id: profile.id,
      username: profile.username,
      selfie_url: profile.selfie_url,
      title: slot.title,
      location: slot.location,
    }]
  })

  return noStore({
    role: user.event_role ?? 'guest',
    isApproved: user.is_approved ?? true,
    approvalRequired: true,
    ambassadors,
    spots: spots ?? [],
  })
}
