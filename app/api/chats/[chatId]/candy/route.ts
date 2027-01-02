import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getCandyInventoryProgress } from '@/lib/server/candy-match-progress'
import type { IncomingCandyOffer } from '@/lib/server/candy-match-progress'

export const dynamic = 'force-dynamic'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CANDY_COLORS = ['red', 'yellow', 'green', 'blue', 'purple'] as const

type CandyColor = (typeof CANDY_COLORS)[number]

type CandyRoundRow = {
  round_number: number
  created_at: string
  user1_color: CandyColor | null
  user2_color: CandyColor | null
  user1_gave_color: CandyColor | null
  user2_gave_color: CandyColor | null
}

type ChatParticipant = {
  id: string
  event_id: string
  is_approved: boolean
  guest_state: string
  guest_timer_started_at: string | null
  guest_timer_paused_at: string | null
  guest_timer_paused_seconds: number
  created_at: string
  stay_granted_at: string | null
  stay_earned_at: string | null
}

type CandyChat = {
  id: string
  event_id: string
  user1_id: string
  user2_id: string
  is_active: boolean
  chat_kind: 'talking_stage' | 'lock_in'
  expires_at: string | null
}

type AuthenticatedChat = {
  adminClient: ReturnType<typeof createAdminClient>
  chat: CandyChat
  participant: ChatParticipant
}

type AuthResult = AuthenticatedChat | { response: NextResponse }

type CandyGameState = {
  inventory: CandyColor[]
  level: number
  score: number
  reservedColors: CandyColor[]
  incomingOffer: (IncomingCandyOffer & { partnerName: string }) | null
  pendingColor: CandyColor | null
  partnerPendingColor: CandyColor | null
  pendingExpiresAt: string | null
  pendingElsewhere: boolean
  partnerPendingElsewhere: boolean
  waitingForPartner: boolean
  hasSwappedWithPartner: boolean
  gameComplete: boolean
  partnerComplete: boolean
  chatKind: 'talking_stage' | 'lock_in'
  canPick: boolean
  featuresUnlocked: boolean
}

type CandyRouteProps = {
  params: Promise<{ chatId: string }>
}

const GUEST_TIMER_SECONDS = 15 * 60

function canUseCandyAsParticipant(participant: ChatParticipant, now = Date.now()) {
  if (participant.is_approved && participant.guest_state === 'approved') return true
  if (participant.guest_state !== 'guest') return false
  if (participant.stay_granted_at || participant.stay_earned_at) return true

  const startedAt = Date.parse(participant.guest_timer_started_at ?? participant.created_at)
  const pausedSeconds = participant.guest_timer_paused_seconds ?? 0
  const activePauseSeconds = participant.guest_timer_paused_at
    ? Math.max(0, Math.floor((now - Date.parse(participant.guest_timer_paused_at)) / 1000))
    : 0
  const elapsedSeconds = Math.max(
    0,
    Math.floor((now - startedAt) / 1000) - pausedSeconds - activePauseSeconds,
  )

  return elapsedSeconds < GUEST_TIMER_SECONDS
}

async function authenticateChat(
  request: NextRequest,
  chatId: string,
): Promise<AuthResult> {
  if (!UUID_PATTERN.test(chatId)) {
    return { response: NextResponse.json({ error: 'Chat not found.' }, { status: 404 }) }
  }

  const sessionToken = request.headers.get('x-event-session-token')?.trim()
  if (!sessionToken || sessionToken.length > 256) {
    return { response: NextResponse.json({ error: 'Your chat session is unavailable.' }, { status: 401 }) }
  }

  const adminClient = createAdminClient()
  const { data: credentials, error: credentialsError } = await adminClient
    .from('event_user_credentials')
    .select('event_user_id, event_id')
    .eq('session_token', sessionToken)
    .maybeSingle()

  let participantId = credentials?.event_user_id
  let participantEventId = credentials?.event_id
  if (credentialsError?.code === 'PGRST205') {
    console.warn('Private event credentials table is not available yet; checking legacy session fields.')
    const { data: legacyParticipant, error: legacyError } = await adminClient
      .from('event_users')
      .select('id, event_id')
      .eq('session_token', sessionToken)
      .maybeSingle()
    if (legacyError) {
      console.error('Candy game legacy session lookup failed:', legacyError)
      return { response: NextResponse.json({ error: 'Could not verify this chat session.' }, { status: 500 }) }
    }
    participantId = legacyParticipant?.id
    participantEventId = legacyParticipant?.event_id
  } else if (credentialsError) {
    console.error('Candy game credential lookup failed:', credentialsError)
    return { response: NextResponse.json({ error: 'Could not verify this chat session.' }, { status: 500 }) }
  }
  if (!participantId || !participantEventId) {
    return { response: NextResponse.json({ error: 'Your chat session is unavailable.' }, { status: 401 }) }
  }

  const { data: participant, error: participantError } = await adminClient
    .from('event_users')
    .select('id, event_id, is_active, is_approved, guest_state, guest_timer_started_at, guest_timer_paused_at, guest_timer_paused_seconds, created_at, stay_granted_at, stay_earned_at')
    .eq('id', participantId)
    .eq('event_id', participantEventId)
    .maybeSingle()

  if (participantError) {
    console.error('Candy game participant lookup failed:', participantError)
    return { response: NextResponse.json({ error: 'Could not verify this chat session.' }, { status: 500 }) }
  }
  if (!participant || !participant.is_active) {
    return { response: NextResponse.json({ error: 'Your chat session is unavailable.' }, { status: 401 }) }
  }
  const { data: chat, error: chatError } = await adminClient
    .from('chats')
    .select('id, event_id, user1_id, user2_id, is_active, chat_kind, expires_at')
    .eq('id', chatId)
    .maybeSingle()

  if (chatError) {
    console.error('Candy game chat lookup failed:', chatError)
    return { response: NextResponse.json({ error: 'Could not load this chat.' }, { status: 500 }) }
  }
  if (
    !chat
    || !chat.is_active
    || chat.event_id !== participant.event_id
    || ![chat.user1_id, chat.user2_id].includes(participant.id)
  ) {
    return { response: NextResponse.json({ error: 'This chat is unavailable.' }, { status: 404 }) }
  }

  const { data: event, error: eventError } = await adminClient
    .from('events')
    .select('status, starts_at, ends_at, approval_required')
    .eq('id', participant.event_id)
    .maybeSingle()
  if (eventError) {
    console.error('Candy game event lookup failed:', eventError)
    return { response: NextResponse.json({ error: 'Could not verify this event.' }, { status: 500 }) }
  }
  if (
    !event
    || event.status !== 'live'
    || (event.starts_at && Date.parse(event.starts_at) > Date.now())
    || (event.ends_at && Date.parse(event.ends_at) <= Date.now())
  ) {
    return { response: NextResponse.json({ error: 'CandySwap is only available during the live event.' }, { status: 403 }) }
  }
  if (
    !canUseCandyAsParticipant(participant as ChatParticipant)
    || (!event.approval_required && !participant.is_approved)
  ) {
    return { response: NextResponse.json({ error: 'Your Guest time ended. Get APPROVED or receive STAY to keep swapping.' }, { status: 403 }) }
  }
  if (chat.chat_kind === 'talking_stage' && chat.expires_at && Date.parse(chat.expires_at) <= Date.now()) {
    return { response: NextResponse.json({ error: 'This CandySwap has ended.' }, { status: 409 }) }
  }

  const partnerId = chat.user1_id === participant.id ? chat.user2_id : chat.user1_id
  const { data: partner, error: partnerError } = await adminClient
    .from('event_users')
    .select('id, event_id, is_active, is_approved, guest_state, guest_timer_started_at, guest_timer_paused_at, guest_timer_paused_seconds, created_at, stay_granted_at, stay_earned_at')
    .eq('event_id', chat.event_id)
    .eq('id', partnerId)
    .maybeSingle()
  if (partnerError) {
    console.error('Candy game partner lookup failed:', partnerError)
    return { response: NextResponse.json({ error: 'Could not verify the other participant.' }, { status: 500 }) }
  }
  if (
    !partner?.is_active
    || !canUseCandyAsParticipant(partner as ChatParticipant)
    || (!event.approval_required && !partner.is_approved)
  ) {
    return { response: NextResponse.json({ error: 'The other participant is no longer eligible to swap.' }, { status: 403 }) }
  }
  const { data: block, error: blockError } = await adminClient
    .from('blocked_users')
    .select('id')
    .eq('event_id', chat.event_id)
    .or(
      `and(blocker_id.eq.${participant.id},blocked_id.eq.${partnerId}),and(blocker_id.eq.${partnerId},blocked_id.eq.${participant.id})`,
    )
    .limit(1)
    .maybeSingle()

  if (blockError) {
    console.error('Candy game block lookup failed:', blockError)
    return { response: NextResponse.json({ error: 'Could not verify chat availability.' }, { status: 500 }) }
  }
  if (block) {
    return { response: NextResponse.json({ error: 'Candy swaps are unavailable in this chat.' }, { status: 403 }) }
  }

  return { adminClient, chat: chat as CandyChat, participant }
}

async function loadCandyState(
  adminClient: ReturnType<typeof createAdminClient>,
  chat: CandyChat,
  participant: ChatParticipant,
): Promise<{ state: CandyGameState | null; error: string | null }> {
  const partnerId = chat.user1_id === participant.id ? chat.user2_id : chat.user1_id
  const progress = await getCandyInventoryProgress(
    adminClient,
    participant.id,
  )

  if (!progress.inventory || progress.complete === null) {
    return { state: null, error: progress.error }
  }

  const partnerProgress = await getCandyInventoryProgress(
    adminClient,
    partnerId,
  )

  if (!partnerProgress.inventory || partnerProgress.complete === null) {
    return { state: null, error: partnerProgress.error }
  }

  const { data: participantProgress, error: participantProgressError } = await adminClient
    .from('event_users')
    .select('candy_level, candy_score, candy_completed_at')
    .eq('id', participant.id)
    .eq('event_id', chat.event_id)
    .maybeSingle()
  if (participantProgressError || !participantProgress) {
    console.error('Candy level lookup failed:', participantProgressError)
    return { state: null, error: 'Could not load your Candy points and level.' }
  }

  const externalOffer = progress.incomingOffers.find((offer) => offer.chatId !== chat.id)
  let incomingOffer: CandyGameState['incomingOffer'] = null
  if (externalOffer) {
    const { data: offerer, error: offererError } = await adminClient
      .from('event_users')
      .select('username')
      .eq('id', externalOffer.partnerId)
      .eq('event_id', chat.event_id)
      .maybeSingle()

    if (offererError || !offerer) {
      console.error('Candy offer sender lookup failed:', offererError ?? 'Sender not found.')
      return { state: null, error: 'Could not load the candy offer sender.' }
    }

    incomingOffer = {
      ...externalOffer,
      partnerName: offerer.username,
    }
  }

  const { data, error } = await adminClient
    .from('chat_candy_rounds')
    .select('round_number, created_at, user1_color, user2_color, user1_gave_color, user2_gave_color')
    .eq('chat_id', chat.id)
    .order('round_number', { ascending: true })

  if (error) {
    console.error('Candy game state lookup failed:', error)
    if (error.code === '42703' || error.code === 'PGRST204') {
      return {
        state: null,
        error: 'Candy game setup is incomplete. Apply scripts/034_track_candy_inventory.sql in Supabase.',
      }
    }
    return { state: null, error: 'Could not load the candy game.' }
  }

  const rows = (data ?? []) as CandyRoundRow[]
  const isUser1 = participant.id === chat.user1_id
  const pending = rows.find((round) => round.user1_color === null || round.user2_color === null)
  const ownPendingColor = pending
    ? (isUser1 ? pending.user1_gave_color : pending.user2_gave_color)
    : null
  const partnerPendingColor = pending
    ? (isUser1 ? pending.user2_gave_color : pending.user1_gave_color)
    : null
  const pendingExpiresAt = pending
    ? new Date(new Date(pending.created_at).getTime() + 10_000).toISOString()
    : null

  const hasSwappedWithPartner = progress.partnerIds.includes(partnerId)
  const waitingForPartner = ownPendingColor !== null
  const pendingElsewhere = progress.pendingChatIds.some((pendingChatId) => pendingChatId !== chat.id)
  const partnerPendingElsewhere = partnerProgress.pendingChatIds.some((pendingChatId) => pendingChatId !== chat.id)
  const replyingToOffer = partnerPendingColor !== null

  return {
    state: {
      inventory: progress.inventory,
      level: participantProgress.candy_level,
      score: participantProgress.candy_score,
      reservedColors: progress.reservedColors,
      incomingOffer,
      pendingColor: ownPendingColor,
      partnerPendingColor,
      pendingExpiresAt,
      pendingElsewhere,
      partnerPendingElsewhere,
      waitingForPartner,
      hasSwappedWithPartner,
      gameComplete: progress.complete,
      partnerComplete: partnerProgress.complete,
      chatKind: chat.chat_kind,
      canPick: chat.chat_kind === 'talking_stage'
        && !progress.complete
        && !partnerProgress.complete
        && !waitingForPartner
        && !hasSwappedWithPartner
        && (replyingToOffer || (!pendingElsewhere && !partnerPendingElsewhere)),
      featuresUnlocked: Boolean(participantProgress.candy_completed_at),
    },
    error: null,
  }
}

export async function GET(request: NextRequest, { params }: CandyRouteProps) {
  try {
    const { chatId } = await params
    const auth = await authenticateChat(request, chatId)
    if ('response' in auth) return auth.response

    const { state, error } = await loadCandyState(auth.adminClient, auth.chat, auth.participant)
    if (!state) return NextResponse.json({ error }, { status: 500 })

    return NextResponse.json(state, {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    })
  } catch (error) {
    console.error('Candy game state request failed:', error)
    return NextResponse.json({ error: 'Could not load the candy game.' }, { status: 500 })
  }
}

export async function POST(request: NextRequest, { params }: CandyRouteProps) {
  try {
    const { chatId } = await params
    const auth = await authenticateChat(request, chatId)
    if ('response' in auth) return auth.response

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
    }

    if (!body || typeof body !== 'object' || !('color' in body)) {
      return NextResponse.json({ error: 'Choose a candy color.' }, { status: 400 })
    }

    const color = body.color
    if (typeof color !== 'string' || !CANDY_COLORS.includes(color as CandyColor)) {
      return NextResponse.json({ error: 'Choose a valid candy color.' }, { status: 400 })
    }

    const progress = await getCandyInventoryProgress(
      auth.adminClient,
      auth.participant.id,
    )
    if (progress.complete === null) {
      return NextResponse.json({ error: progress.error }, { status: 500 })
    }
    if (progress.complete) {
      return NextResponse.json({ error: 'Your candy game is complete.' }, { status: 409 })
    }
    if (auth.chat.chat_kind !== 'talking_stage') {
      return NextResponse.json({ error: 'Candy swaps are unavailable after Lock In.' }, { status: 409 })
    }
    if (auth.chat.expires_at && Date.parse(auth.chat.expires_at) <= Date.now()) {
      return NextResponse.json({ error: 'This CandySwap has ended.' }, { status: 409 })
    }

    const { state: currentState, error: stateError } = await loadCandyState(
      auth.adminClient,
      auth.chat,
      auth.participant,
    )
    if (!currentState) return NextResponse.json({ error: stateError }, { status: 500 })

    const submitFunction = currentState.partnerPendingColor
      ? 'respond_chat_candy_offer'
      : 'submit_chat_candy_pick'
    const { error: submitError } = await auth.adminClient.rpc(submitFunction, {
      p_chat_id: auth.chat.id,
      p_user_id: auth.participant.id,
      p_color: color,
    })

    if (submitError) {
      const errorMessage = submitError.message.replace(/TalkingStage/gi, 'CandySwap')
      if (submitError.code === 'P0001') {
        return NextResponse.json({ error: errorMessage }, { status: 409 })
      }
      if (submitError.code === '22023') {
        return NextResponse.json({ error: errorMessage }, { status: 400 })
      }
      if (submitError.code === 'P0002') {
        return NextResponse.json({ error: 'This chat is unavailable.' }, { status: 404 })
      }
      if (submitError.code === '42501') {
        return NextResponse.json({ error: 'Candy swaps are unavailable in this chat.' }, { status: 403 })
      }
      if (submitError.code === '42883' || submitError.code === 'PGRST202') {
        return NextResponse.json({
          error: 'Candy reply setup is incomplete. Apply scripts/038_allow_candy_offer_responses.sql in Supabase.',
        }, { status: 500 })
      }
      console.error('Candy choice submission failed:', submitError)
      return NextResponse.json({ error: 'Could not submit your candy choice.' }, { status: 500 })
    }

    const { state, error } = await loadCandyState(auth.adminClient, auth.chat, auth.participant)
    if (!state) return NextResponse.json({ error }, { status: 500 })

    return NextResponse.json(state, {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' },
    })
  } catch (error) {
    console.error('Candy choice submission request failed:', error)
    return NextResponse.json({ error: 'Could not submit your candy choice.' }, { status: 500 })
  }
}
