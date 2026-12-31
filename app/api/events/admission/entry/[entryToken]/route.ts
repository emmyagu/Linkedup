import { NextResponse } from 'next/server'
import { getEventAdmissionLink, getLiveEvent } from '@/lib/server/event-admission'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ entryToken: string }> },
) {
  const { entryToken } = await context.params
  const adminClient = createAdminClient()
  const { link, error: linkError } = await getEventAdmissionLink(adminClient, entryToken)

  if (linkError) {
    console.error('Could not load event admission link:', linkError)
    return noStore({ error: 'Could not verify this admission link. Please try again.' }, 503)
  }
  if (!link) return noStore({ error: 'This admission link is not valid.' }, 404)

  const { event, error: eventError } = await getLiveEvent(adminClient, link.eventId)
  if (eventError) {
    console.error('Could not load event for admission link:', eventError)
    return noStore({ error: 'Could not check this event. Please try again.' }, 503)
  }
  if (!event || !event.approval_required) {
    return noStore({ error: 'This link only works while its event is live.' }, 409)
  }

  return noStore({
    type: link.type,
    title: link.type === 'ambassador'
      ? link.title
      : link.type === 'spot'
        ? link.name
        : 'PASS LINK',
    location: link.location,
    claimed: link.type === 'ambassador' ? link.claimed : undefined,
    event: {
      id: event.id,
      event_code: event.event_code,
      show_name: event.show_name,
      location: event.location,
      locations: event.locations,
      duration_hours: event.duration_hours,
      countdown_delay_hours: event.countdown_delay_hours,
      status: event.status,
      starts_at: event.starts_at,
      ends_at: event.ends_at,
      scheduled_start_at: event.scheduled_start_at,
    },
  })
}
