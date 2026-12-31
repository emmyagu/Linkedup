import { createHash, randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canEventParticipantStay, getEventUserForSession, getLiveEvent } from '@/lib/server/event-admission'

export const dynamic = 'force-dynamic'

type LinkupRequest = {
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
  let body: LinkupRequest
  try {
    body = await request.json() as LinkupRequest
  } catch {
    return noStore({ error: 'Invalid PASS LINK request.' }, 400)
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
    console.error('Could not verify PASS LINK session:', sessionError)
    return noStore({ error: 'Could not verify your event session. Please try again.' }, 503)
  }
  if (!user) return noStore({ error: 'Your event session is invalid.' }, 401)
  if (!canEventParticipantStay(user)) {
    return noStore({ error: 'Only a Guest, STAY, or Approved person currently inside the event can create a PASS LINK.' }, 403)
  }

  const { event, error: eventError } = await getLiveEvent(adminClient, eventId)
  if (eventError) {
    console.error('Could not check event before PASS LINK:', eventError)
    return noStore({ error: 'Could not check this event. Please try again.' }, 503)
  }
  if (!event || !event.approval_required) {
    return noStore({ error: 'PASS LINKs are only available during the live CampusConnect event.' }, 409)
  }

  const token = `link-${randomBytes(24).toString('hex')}`
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const { data: tokenId, error: createError } = await adminClient.rpc('create_event_linkup_token', {
    target_event_id: eventId,
    target_creator_id: eventUserId,
    target_token_hash: tokenHash,
  })
  if (createError || typeof tokenId !== 'string') {
    if (createError?.message.includes('Wait 30 seconds')) {
      return noStore({ error: createError.message, retryAfterSeconds: 30 }, 429)
    }
    console.error('Could not create PASS LINK:', createError)
    return noStore({ error: 'Could not create a PASS LINK. Please try again.' }, 503)
  }
  const { data: invite, error: inviteError } = await adminClient
    .from('event_linkup_tokens')
    .select('expires_at')
    .eq('id', tokenId)
    .eq('creator_id', eventUserId)
    .maybeSingle()
  if (inviteError || !invite) {
    console.error('Could not reload PASS LINK expiry:', inviteError)
    return noStore({ error: 'The PASS LINK was created, but its expiry could not be loaded.' }, 503)
  }

  return noStore({
    id: tokenId,
    url: `/join/${token}`,
    expiresAt: invite.expires_at,
    cooldownSeconds: 30,
  }, 201)
}
