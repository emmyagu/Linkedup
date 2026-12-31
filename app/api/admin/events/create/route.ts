import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { generateEventCode } from '@/lib/utils/generate-event-code'

type AdmissionEntry = {
  title?: unknown
  name?: unknown
  location?: unknown
}

type CreateEventRequest = {
  showName?: unknown
  locations?: unknown
  ambassadors?: unknown
  spots?: unknown
  durationHours?: unknown
  countdownDelayHours?: unknown
}

function isEntryArray(value: unknown): value is AdmissionEntry[] {
  return Array.isArray(value) && value.every(
    (entry) => entry !== null && typeof entry === 'object' && !Array.isArray(entry),
  )
}

function validText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= maxLength
}

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

export async function POST(request: Request) {
  let body: CreateEventRequest
  try {
    body = await request.json() as CreateEventRequest
  } catch {
    return noStore({ error: 'Invalid event details.' }, 400)
  }

  if (!validText(body.showName, 120)) {
    return noStore({ error: 'Enter an event name up to 120 characters.' }, 400)
  }
  if (
    !Array.isArray(body.locations)
    || body.locations.length === 0
    || body.locations.length > 20
    || !body.locations.every((location) => validText(location, 120))
  ) {
    return noStore({ error: 'Enter between one and twenty valid event locations.' }, 400)
  }
  if (!isEntryArray(body.ambassadors) || body.ambassadors.length === 0) {
    return noStore({ error: 'Add at least one admin entry.' }, 400)
  }
  if (!isEntryArray(body.spots) || body.spots.length === 0) {
    return noStore({ error: 'Add at least one approval spot.' }, 400)
  }
  if (body.ambassadors.length > 30 || body.spots.length > 30) {
    return noStore({ error: 'Add no more than 30 admin entries and 30 approval spots.' }, 400)
  }
  if (
    !body.ambassadors.every((entry) => validText(entry.title, 60) && validText(entry.location, 120))
    || !body.spots.every((entry) => validText(entry.name, 60) && validText(entry.location, 120))
  ) {
    return noStore({ error: 'Check the names and locations for each admin and spot.' }, 400)
  }
  if (body.durationHours !== 3 && body.durationHours !== 5) {
    return noStore({ error: 'Choose an event duration of 3 or 5 hours.' }, 400)
  }
  if (body.countdownDelayHours !== 0 && body.countdownDelayHours !== 1) {
    return noStore({ error: 'Choose no delay or a 1-hour countdown.' }, 400)
  }

  const adminClient = createAdminClient()
  let user
  const authClient = await createServerClient()
  const { data: sessionData } = await authClient.auth.getSession()
  const accessToken = sessionData.session?.access_token

  if (accessToken) {
    const { data: verifiedUser, error: authError } = await adminClient.auth.getUser(accessToken)
    if (authError) {
      console.error('Could not verify event creator:', authError)
      return noStore({ error: 'Could not verify your account. Sign in again.' }, 401)
    }
    user = verifiedUser.user
  } else {
    const { data: userData, error: authError } = await authClient.auth.getUser()
    if (authError || !userData.user) {
      if (authError && authError.name !== 'AuthSessionMissingError') {
        console.error('Could not verify event creator:', authError)
      }
      return noStore({ error: 'Sign in before creating an event.' }, 401)
    }
    user = userData.user
  }

  if (!user) return noStore({ error: 'Sign in before creating an event.' }, 401)
  const locations = (body.locations as string[]).map((location) => location.trim())
  const ambassadors = body.ambassadors.map((entry) => ({
    title: (entry.title as string).trim(),
    location: (entry.location as string).trim(),
    invite_code: `amb-${randomBytes(24).toString('hex')}`,
  }))
  const spots = body.spots.map((entry) => ({
    name: (entry.name as string).trim(),
    location: (entry.location as string).trim(),
    spot_code: `spot-${randomBytes(24).toString('hex')}`,
  }))

  const durationHours = body.durationHours
  const countdownDelayHours = body.countdownDelayHours
  const eventStart = new Date(Date.now() + countdownDelayHours * 60 * 60 * 1000)
  const status = countdownDelayHours === 0 ? 'live' as const : 'upcoming' as const
  const startsAt = countdownDelayHours === 0 ? eventStart : null
  const scheduledStartAt = countdownDelayHours === 1 ? eventStart : null
  const endsAt = new Date(eventStart.getTime() + durationHours * 60 * 60 * 1000)

  let event: {
    id: string
    event_code: string
    status: 'upcoming' | 'live'
    starts_at: string | null
    scheduled_start_at: string | null
    ends_at: string
  } | null = null
  let eventError: { code?: string; message: string } | null = null

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const result = await adminClient
      .from('events')
      .insert({
        event_code: generateEventCode(locations[0]),
        show_name: body.showName.trim(),
        location: locations[0],
        locations,
        duration_hours: durationHours,
        countdown_delay_hours: countdownDelayHours,
        approval_required: true,
        scheduled_start_at: scheduledStartAt?.toISOString() ?? null,
        status,
        starts_at: startsAt?.toISOString() ?? null,
        ends_at: endsAt.toISOString(),
        host_id: user.id,
      })
      .select('id, event_code, status, starts_at, scheduled_start_at, ends_at')
      .single()

    if (result.data && !result.error) {
      event = result.data
      eventError = null
      break
    }

    eventError = result.error
    if (result.error?.code !== '23505') break
  }

  if (eventError || !event) {
    console.error('Could not create event:', eventError)
    return noStore({ error: 'Could not create the event. Please try again.' }, 500)
  }

  const [{ data: ambassadorRows, error: ambassadorError }, { data: spotRows, error: spotError }] =
    await Promise.all([
      adminClient
        .from('event_ambassadors')
        .insert(ambassadors.map((entry) => ({ ...entry, event_id: event.id })))
        .select('id, title, location, invite_code'),
      adminClient
        .from('event_spots')
        .insert(spots.map((entry) => ({ ...entry, event_id: event.id })))
        .select('id, name, location, spot_code'),
    ])

  if (ambassadorError || spotError) {
    console.error('Could not create event admission links:', { ambassadorError, spotError })
    const { error: cleanupError } = await adminClient.from('events').delete().eq('id', event.id)
    if (cleanupError) console.error('Could not roll back incomplete event creation:', cleanupError)
    return noStore({ error: 'Could not create the event admission links. Please try again.' }, 500)
  }

  return noStore({
    event,
    ambassadors: (ambassadorRows ?? []).map((entry) => ({
      ...entry,
      url: `/join/${entry.invite_code}`,
    })),
    spots: (spotRows ?? []).map((entry) => ({
      ...entry,
      url: `/join/${entry.spot_code}`,
    })),
  }, 201)
}
