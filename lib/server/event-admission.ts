import { createHash } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPrivateEventUser } from '@/lib/server/event-identity'

type AdminClient = ReturnType<typeof createAdminClient>

export function canEventParticipantStay(
  participant: {
    is_active: boolean | null
    is_approved: boolean | null
    guest_state: string | null
    guest_timer_started_at?: string | null
    guest_timer_paused_at?: string | null
    guest_timer_paused_seconds?: number | null
    created_at?: string | null
    stay_granted_at?: string | null
    stay_earned_at?: string | null
  },
  now = Date.now(),
) {
  if (!participant.is_active) return false
  if (participant.is_approved && participant.guest_state === 'approved') return true
  if (participant.guest_state !== 'guest') return false
  if (participant.stay_granted_at || participant.stay_earned_at) return true

  const startedAt = Date.parse(
    participant.guest_timer_started_at ?? participant.created_at ?? '',
  )
  if (!Number.isFinite(startedAt)) return false

  const pausedSeconds = participant.guest_timer_paused_seconds ?? 0
  const activePauseSeconds = participant.guest_timer_paused_at
    ? Math.max(0, Math.floor((now - Date.parse(participant.guest_timer_paused_at)) / 1000))
    : 0
  const elapsedSeconds = Math.max(
    0,
    Math.floor((now - startedAt) / 1000) - pausedSeconds - activePauseSeconds,
  )

  return elapsedSeconds < 15 * 60
}

export type EventAdmissionLink =
  | {
      type: 'ambassador'
      id: string
      eventId: string
      title: string
      location: string
      claimed: boolean
    }
  | {
      type: 'spot'
      id: string
      eventId: string
      name: string
      location: string
    }
  | {
      type: 'pass'
      id: string
      eventId: string
      creatorId: string
      location: string
      claimed: boolean
    }

export async function getEventAdmissionLink(
  adminClient: AdminClient,
  entryCode: string,
): Promise<{ link: EventAdmissionLink | null; error: Error | null }> {
  const normalizedCode = entryCode.toLowerCase()

  if (/^amb-[a-f0-9]{48}$/i.test(entryCode)) {
    const { data, error } = await adminClient
      .from('event_ambassadors')
      .select('id, event_id, title, location, claimed_user_id')
      .eq('invite_code', normalizedCode)
      .maybeSingle()

    if (error) return { link: null, error }
    if (!data) return { link: null, error: null }

    return {
      link: {
        type: 'ambassador',
        id: data.id,
        eventId: data.event_id,
        title: data.title,
        location: data.location,
        claimed: Boolean(data.claimed_user_id),
      },
      error: null,
    }
  }

  if (/^spot-[a-f0-9]{48}$/i.test(entryCode)) {
    const { data, error } = await adminClient
      .from('event_spots')
      .select('id, event_id, name, location')
      .eq('spot_code', normalizedCode)
      .maybeSingle()

    if (error) return { link: null, error }
    if (!data) return { link: null, error: null }

    return {
      link: {
        type: 'spot',
        id: data.id,
        eventId: data.event_id,
        name: data.name,
        location: data.location,
      },
      error: null,
    }
  }

  if (/^link-[a-f0-9]{48}$/i.test(entryCode)) {
    const tokenHash = createHash('sha256').update(normalizedCode).digest('hex')
    const { data, error } = await adminClient
      .from('event_linkup_tokens')
      .select('id, event_id, creator_id, campus_location, expires_at, used_at')
      .eq('token_hash', tokenHash)
      .maybeSingle()

    if (error) return { link: null, error }
    if (!data || data.used_at || Date.parse(data.expires_at) <= Date.now()) {
      return { link: null, error: null }
    }

    return {
      link: {
        type: 'pass',
        id: data.id,
        eventId: data.event_id,
        creatorId: data.creator_id,
        location: data.campus_location,
        claimed: false,
      },
      error: null,
    }
  }

  return { link: null, error: null }
}

export async function getLiveEvent(
  adminClient: AdminClient,
  eventId: string,
) {
  const { data: event, error } = await adminClient
    .from('events')
    .select('id, event_code, show_name, location, locations, duration_hours, countdown_delay_hours, approval_required, status, starts_at, ends_at, scheduled_start_at')
    .eq('id', eventId)
    .maybeSingle()

  if (error) return { event: null, error }
  if (
    !event
    || event.status !== 'live'
    || (event.starts_at && Date.parse(event.starts_at) > Date.now())
    || (event.ends_at && Date.parse(event.ends_at) <= Date.now())
  ) {
    return { event: null, error: null }
  }

  return { event, error: null }
}

export async function getEventUserForSession(
  adminClient: AdminClient,
  eventId: string,
  eventUserId: string,
  sessionToken: string,
) {
  const { data: credentials, error: credentialsError } = await adminClient
    .from('event_user_credentials')
    .select('event_user_id')
    .eq('event_id', eventId)
    .eq('event_user_id', eventUserId)
    .eq('session_token', sessionToken)
    .maybeSingle()

  if (credentialsError) {
    return { user: null, error: credentialsError }
  }
  if (!credentials) return { user: null, error: null }

  return getPrivateEventUser(adminClient, eventId, eventUserId)
}

export async function applyEventAdmissionLink(
  adminClient: AdminClient,
  eventId: string,
  eventUserId: string,
  entryCode: string,
): Promise<{ error: string | null; status: number }> {
  const { link, error: linkError } = await getEventAdmissionLink(adminClient, entryCode)
  if (linkError) {
    console.error('Could not load event admission link:', linkError)
    return { error: 'Could not verify this admission link. Please try again.', status: 503 }
  }
  if (!link || link.eventId !== eventId) {
    return { error: 'This admission link is not valid for this event.', status: 404 }
  }

  const { event, error: eventError } = await getLiveEvent(adminClient, eventId)
  if (eventError) {
    console.error('Could not check event status for admission:', eventError)
    return { error: 'Could not check this event. Please try again.', status: 503 }
  }
  if (!event) {
    return { error: 'This event is not currently accepting admissions.', status: 409 }
  }
  if (!event.approval_required) {
    return { error: 'This event does not use admission links.', status: 409 }
  }

  if (link.type === 'spot') {
    const { error: approvalError } = await adminClient.rpc('approve_event_guest', {
      target_event_id: eventId,
      target_guest_user_id: eventUserId,
      target_method: 'spot_qr',
      target_spot_id: link.id,
    })
    if (approvalError) {
      console.error('Could not approve Guest from Spot QR:', approvalError)
      return { error: 'Could not approve you from this Spot QR. Please try again.', status: 503 }
    }
    return { error: null, status: 200 }
  }

  if (link.type === 'pass') {
    const tokenHash = createHash('sha256').update(entryCode.toLowerCase()).digest('hex')
    const { data: redeemed, error: redeemError } = await adminClient.rpc('redeem_event_linkup_token', {
      target_event_id: eventId,
      target_guest_id: eventUserId,
      target_token_hash: tokenHash,
    })
    if (redeemError) {
      console.error('Could not redeem PASS LINK:', redeemError)
      return { error: 'Could not use this PASS LINK. Please try again.', status: 503 }
    }
    if (redeemed !== true) {
      return { error: 'This PASS LINK is expired, used, or unavailable.', status: 409 }
    }
    return { error: null, status: 200 }
  }

  const { data: currentSlot, error: slotError } = await adminClient
    .from('event_ambassadors')
    .select('claimed_user_id')
    .eq('id', link.id)
    .maybeSingle()

  if (slotError) {
    console.error('Could not check ambassador invite claim:', slotError)
    return { error: 'Could not verify this Admin invite. Please try again.', status: 503 }
  }
  if (!currentSlot) return { error: 'This Admin invite is no longer available.', status: 404 }
  if (currentSlot.claimed_user_id && currentSlot.claimed_user_id !== eventUserId) {
    return { error: 'This Admin invite has already been claimed.', status: 409 }
  }

  if (!currentSlot.claimed_user_id) {
    const { data: claimedSlot, error: claimError } = await adminClient
      .from('event_ambassadors')
      .update({ claimed_user_id: eventUserId, claimed_at: new Date().toISOString() })
      .eq('id', link.id)
      .is('claimed_user_id', null)
      .select('id')
      .maybeSingle()

    if (claimError) {
      console.error('Could not claim ambassador invite:', claimError)
      return { error: 'Could not claim this Admin invite. Please try again.', status: 503 }
    }
    if (!claimedSlot) {
      return { error: 'This Admin invite has already been claimed.', status: 409 }
    }
  }

  const { error: updateError } = await adminClient
    .from('event_users')
    .update({
      event_role: 'ambassador',
      is_approved: true,
      approved_at: new Date().toISOString(),
      approval_method: null,
      approved_by_event_user_id: null,
      location: link.location,
    })
    .eq('id', eventUserId)
    .eq('event_id', eventId)
    .eq('is_active', true)

  if (updateError) {
    console.error('Could not grant ambassador role:', updateError)
    await adminClient
      .from('event_ambassadors')
      .update({ claimed_user_id: null, claimed_at: null })
      .eq('id', link.id)
      .eq('claimed_user_id', eventUserId)
    return { error: 'Could not activate this Admin invite. Please try again.', status: 503 }
  }

  return { error: null, status: 200 }
}
