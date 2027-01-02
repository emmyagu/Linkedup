import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getEventUserForSession } from '@/lib/server/event-admission'

export const dynamic = 'force-dynamic'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type RouteProps = { params: Promise<{ eventId: string }> }

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

async function authenticate(request: Request, eventId: string) {
  const sessionToken = request.headers.get('x-event-session-token')?.trim() || ''
  const eventUserId = request.headers.get('x-event-user-id')?.trim() || ''
  if (!UUID_PATTERN.test(eventId) || !UUID_PATTERN.test(eventUserId) || !sessionToken) {
    return { response: noStore({ error: 'Your event session could not be verified.' }, 401) }
  }

  const adminClient = createAdminClient()
  const { user, error } = await getEventUserForSession(adminClient, eventId, eventUserId, sessionToken)
  if (error) {
    console.error('Could not verify Candy Splash session:', error)
    return { response: noStore({ error: 'Could not verify your event session.' }, 503) }
  }
  if (!user || !user.is_active) {
    return { response: noStore({ error: 'Your event session is unavailable.' }, 401) }
  }

  return { adminClient, user }
}

export async function GET(request: Request, { params }: RouteProps) {
  try {
    const { eventId } = await params
    const auth = await authenticate(request, eventId)
    if ('response' in auth) return auth.response

    const { data: rains, error: rainsError } = await auth.adminClient
      .from('event_candy_rains')
      .select('id, sender_id, created_at, expires_at')
      .eq('event_id', eventId)
      .eq('recipient_id', auth.user.id)
      .is('claimed_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: true })
      .limit(5)

    if (rainsError) {
      console.error('Could not load active Candy Splash:', rainsError)
      return noStore({ error: 'Could not load Candy Splash.' }, 503)
    }

    const senderIds = [...new Set((rains ?? []).map((rain) => rain.sender_id))]
    const { data: senders, error: senderError } = senderIds.length
      ? await auth.adminClient
          .from('event_users')
          .select('id, username, selfie_url')
          .in('id', senderIds)
      : { data: [], error: null }

    if (senderError) {
      console.error('Could not load Candy Splash senders:', senderError)
      return noStore({ error: 'Could not load Candy Splash.' }, 503)
    }

    const senderById = new Map((senders ?? []).map((sender) => [sender.id, sender]))
    const { data: standings } = await auth.adminClient
      .from('event_users')
      .select('id, candy_level, candy_score')
      .eq('event_id', eventId)
      .eq('is_active', true)
      .eq('is_approved', true)
      .eq('guest_state', 'approved')
      .order('candy_score', { ascending: false })
      .order('created_at', { ascending: true })
    const ranked = (standings ?? []).map((user, index) => ({ ...user, rank: index + 1 }))
    const senderIdsSet = new Set((rains ?? []).map((rain) => rain.sender_id))
    const statsBySender = new Map(
      [...senderIdsSet].map((senderId) => [
        senderId,
        ranked.find((user) => user.id === senderId) ?? null,
      ]),
    )
    return noStore({
      rains: (rains ?? []).map((rain) => ({
        id: rain.id,
        sender: senderById.get(rain.sender_id)?.username ?? 'Your Squad',
        senderSelfieUrl: senderById.get(rain.sender_id)?.selfie_url ?? null,
        senderLevel: statsBySender.get(rain.sender_id)?.candy_level ?? 1,
        senderPoints: statsBySender.get(rain.sender_id)?.candy_score ?? 0,
        senderRank: statsBySender.get(rain.sender_id)?.rank ?? null,
        createdAt: rain.created_at,
        expiresAt: rain.expires_at,
      })),
    })
  } catch (error) {
    console.error('Candy Splash request failed:', error)
    return noStore({ error: 'Could not load Candy Splash.' }, 500)
  }
}

export async function POST(request: Request, { params }: RouteProps) {
  try {
    const { eventId } = await params
    const auth = await authenticate(request, eventId)
    if ('response' in auth) return auth.response

    let body: { rainId?: unknown }
    try {
      body = await request.json() as typeof body
    } catch {
      return noStore({ error: 'Invalid Candy Splash claim.' }, 400)
    }
    if (typeof body.rainId !== 'string' || !UUID_PATTERN.test(body.rainId)) {
      return noStore({ error: 'This Candy Splash is unavailable.' }, 404)
    }

    const { error } = await auth.adminClient.rpc('claim_event_candy_rain', {
      target_rain_id: body.rainId,
      target_recipient_id: auth.user.id,
    })
    if (error) {
      if (error.code === 'P0001' || error.code === 'P0002') {
        return noStore({ error: error.message }, 409)
      }
      console.error('Could not claim Candy Rain:', error)
      return noStore({ error: 'Could not catch this Candy Splash.' }, 503)
    }

    return noStore({ claimed: true })
  } catch (error) {
    console.error('Candy Splash claim failed:', error)
    return noStore({ error: 'Could not catch this Candy Splash.' }, 500)
  }
}
