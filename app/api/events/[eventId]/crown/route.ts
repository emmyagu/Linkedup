import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getEventUserForSession } from '@/lib/server/event-admission'

export const dynamic = 'force-dynamic'

type CrownRouteProps = { params: Promise<{ eventId: string }> }

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

export async function GET(request: Request, { params }: CrownRouteProps) {
  try {
    const { eventId } = await params
    const sessionToken = request.headers.get('x-event-session-token')?.trim() || ''
    const searchParams = new URL(request.url).searchParams
    const eventUserId = searchParams.get('userId') || ''
    const profileUserId = searchParams.get('profileUserId')
    if (!sessionToken || !eventUserId) {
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
      console.error('Could not verify Crown session:', sessionError)
      return noStore({ error: 'Could not verify your event session.' }, 503)
    }
    if (!user) return noStore({ error: 'Your event session is invalid.' }, 401)

    const { data: event, error: eventError } = await adminClient
      .from('events')
      .select('status, starts_at, ends_at')
      .eq('id', eventId)
      .maybeSingle()
    if (eventError) {
      console.error('Could not load event Crown state:', eventError)
      return noStore({ error: 'Could not load Crown standings.' }, 503)
    }
    if (!event || event.status !== 'live' || (event.ends_at && Date.parse(event.ends_at) <= Date.now())) {
      return noStore({ error: 'Crown standings are only available during the live event.' }, 403)
    }

    const { data: contenders, error: contendersError } = await adminClient
      .from('event_users')
      .select('id, username, selfie_url, candy_level, candy_score, created_at')
      .eq('event_id', eventId)
      .eq('is_active', true)
      .eq('is_approved', true)
      .eq('guest_state', 'approved')
      .order('candy_score', { ascending: false })
      .order('created_at', { ascending: true })
    if (contendersError) {
      console.error('Could not load Crown contenders:', contendersError)
      return noStore({ error: 'Could not load Crown standings.' }, 503)
    }

    const { data: lockIns, error: lockInsError } = await adminClient
      .from('chats')
      .select('user1_id, user2_id')
      .eq('event_id', eventId)
      .eq('is_active', true)
      .eq('chat_kind', 'lock_in')
    if (lockInsError) {
      console.error('Could not load SQUAD counts for Crown:', lockInsError)
      return noStore({ error: 'Could not load Crown standings.' }, 503)
    }

    const squadCounts = new Map<string, number>()
    for (const chat of lockIns ?? []) {
      squadCounts.set(chat.user1_id, (squadCounts.get(chat.user1_id) ?? 0) + 1)
      squadCounts.set(chat.user2_id, (squadCounts.get(chat.user2_id) ?? 0) + 1)
    }
    const withSquadCount = (contender: NonNullable<typeof contenders>[number]) => ({
      id: contender.id,
      username: contender.username,
      selfieUrl: contender.selfie_url,
      level: contender.candy_level,
      score: contender.candy_score,
      squadCount: squadCounts.get(contender.id) ?? 0,
    })
    const rankedContenders = (contenders ?? []).map((contender, index) => ({
      ...withSquadCount(contender),
      rank: index + 1,
    }))
    const current = rankedContenders.find((contender) => contender.id === user.id) ?? null
    const top = rankedContenders[0] ?? null
    const next = rankedContenders.slice(1, 3)
    const profileUser = profileUserId
      ? contenders?.find((contender) => contender.id === profileUserId)
      : null
    const minutesToEnd = event.ends_at
      ? (Date.parse(event.ends_at) - Date.now()) / 60_000
      : Number.POSITIVE_INFINITY

    return noStore({
      top,
      next,
      current,
      profile: profileUser ? withSquadCount(profileUser) : null,
      pointsBehind: top && current ? Math.max(top.score - current.score, 0) : null,
      crownRush: minutesToEnd <= 15 && minutesToEnd > 0,
    })
  } catch (error) {
    console.error('Crown standings request failed:', error)
    return noStore({ error: 'Could not load Crown standings.' }, 500)
  }
}
