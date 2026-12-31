import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canEventParticipantStay } from '@/lib/server/event-admission'

export const dynamic = 'force-dynamic'

const MAX_AUDIO_BYTES = 1024 * 1024
const BUCKET_NAME = 'event-mood-audio'
const VIBE_TAGS = ['chill', 'hype', 'heartbroken', 'focused', 'romantic', 'party', 'grateful', 'lowkey']

type MoodRouteProps = { params: Promise<{ eventId: string }> }
type Participant = {
  id: string
  event_id: string
  username: string
  is_active: boolean
  is_approved: boolean
  guest_state: string
  guest_timer_started_at: string | null
  guest_timer_paused_at: string | null
  guest_timer_paused_seconds: number
  created_at: string
  stay_granted_at: string | null
  stay_earned_at: string | null
  candy_completed_at: string | null
}

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

async function authenticate(request: NextRequest, eventId: string) {
  const sessionToken = request.headers.get('x-event-session-token')?.trim()
  if (!sessionToken || sessionToken.length > 256) {
    return { response: noStore({ error: 'Your event session is unavailable.' }, 401) }
  }

  const adminClient = createAdminClient()
  const { data: credentials, error: credentialsError } = await adminClient
    .from('event_user_credentials')
    .select('event_user_id')
    .eq('event_id', eventId)
    .eq('session_token', sessionToken)
    .maybeSingle()
  if (credentialsError) {
    console.error('Could not verify MOOD session:', credentialsError)
    return { response: noStore({ error: 'Could not verify your event session.' }, 503) }
  }
  if (!credentials) return { response: noStore({ error: 'Your event session is invalid.' }, 401) }

  const { data: participant, error: participantError } = await adminClient
    .from('event_users')
    .select('id, event_id, username, is_active, is_approved, guest_state, guest_timer_started_at, guest_timer_paused_at, guest_timer_paused_seconds, created_at, stay_granted_at, stay_earned_at, candy_completed_at')
    .eq('id', credentials.event_user_id)
    .eq('event_id', eventId)
    .maybeSingle()
  if (participantError) {
    console.error('Could not load MOOD participant:', participantError)
    return { response: noStore({ error: 'Could not verify your event profile.' }, 503) }
  }
  if (!participant?.is_active) return { response: noStore({ error: 'Your event profile is unavailable.' }, 401) }
  if (!canEventParticipantStay(participant)) {
    return { response: noStore({ error: 'Your Guest time ended. Get APPROVED or receive STAY to remain in the event.' }, 403) }
  }

  const { data: event, error: eventError } = await adminClient
    .from('events')
    .select('status, starts_at, ends_at')
    .eq('id', eventId)
    .maybeSingle()
  if (eventError) {
    console.error('Could not load event for MOOD:', eventError)
    return { response: noStore({ error: 'Could not check this event.' }, 503) }
  }
  if (
    !event
    || event.status !== 'live'
    || (event.starts_at && Date.parse(event.starts_at) > Date.now())
    || (event.ends_at && Date.parse(event.ends_at) <= Date.now())
  ) {
    return { response: noStore({ error: 'MOOD is only available during the live event.' }, 403) }
  }

  return { adminClient, participant: participant as Participant, event }
}

export async function GET(request: NextRequest, { params }: MoodRouteProps) {
  try {
    const { eventId } = await params
    const auth = await authenticate(request, eventId)
    if ('response' in auth) return auth.response

    let moodsQuery = auth.adminClient
      .from('event_moods')
      .select('id, owner_id, vibe_tag, duration_seconds, storage_path, created_at')
      .eq('event_id', eventId)
      .eq('is_active', true)
      .order('created_at', { ascending: false })
    const ownerId = new URL(request.url).searchParams.get('ownerId')
    if (ownerId) moodsQuery = moodsQuery.eq('owner_id', ownerId)
    const { data: moods, error: moodsError } = await moodsQuery.limit(ownerId ? 1 : 1000)
    if (moodsError) {
      console.error('Could not load MOODSWING feed:', moodsError)
      return noStore({ error: 'Could not load MOODSWING.' }, 503)
    }

    const ownerIds = [...new Set((moods ?? []).map((mood) => mood.owner_id))]
    const { data: owners, error: ownersError } = ownerIds.length
      ? await auth.adminClient
        .from('event_users')
        .select('id, username, selfie_url')
        .eq('event_id', eventId)
        .in('id', ownerIds)
      : { data: [], error: null }
    if (ownersError) {
      console.error('Could not load MOOD owners:', ownersError)
      return noStore({ error: 'Could not load MOOD creators.' }, 503)
    }

    const ownersById = new Map((owners ?? []).map((owner) => [owner.id, owner]))
    const expiresIn = auth.event.ends_at
      ? Math.max(1, Math.min(60 * 60, Math.floor((Date.parse(auth.event.ends_at) - Date.now()) / 1000)))
      : 60 * 60
    const feed = []
    for (const mood of moods ?? []) {
      const owner = ownersById.get(mood.owner_id)
      if (!owner) {
        console.error('MOOD owner record is missing:', mood.owner_id)
        return noStore({ error: 'Could not load a MOOD creator.' }, 503)
      }
      const { data: audio, error: audioError } = await auth.adminClient.storage
        .from(BUCKET_NAME)
        .createSignedUrl(mood.storage_path, expiresIn)
      if (audioError || !audio?.signedUrl) {
        console.error('Could not create MOOD audio link:', audioError)
        return noStore({ error: 'Could not play a MOOD.' }, 503)
      }
      feed.push({
        id: mood.id,
        vibeTag: mood.vibe_tag,
        durationSeconds: mood.duration_seconds,
        createdAt: mood.created_at,
        audioUrl: audio.signedUrl,
        owner: { id: owner.id, username: owner.username, selfieUrl: owner.selfie_url },
      })
    }

    return noStore({
      moods: feed,
      isCreator: Boolean(auth.participant.candy_completed_at),
    })
  } catch (error) {
    console.error('MOODSWING request failed:', error)
    return noStore({ error: 'Could not load MOODSWING.' }, 500)
  }
}

export async function POST(request: NextRequest, { params }: MoodRouteProps) {
  try {
    const { eventId } = await params
    const auth = await authenticate(request, eventId)
    if ('response' in auth) return auth.response
    if (!auth.participant.candy_completed_at) {
      return noStore({ error: 'Complete your Candy set to become a Creator before recording a MOOD.' }, 403)
    }

    const contentLength = Number(request.headers.get('content-length'))
    if (Number.isFinite(contentLength) && contentLength > MAX_AUDIO_BYTES + 128 * 1024) {
      return noStore({ error: 'MOOD audio is too large. Maximum size is 1 MB.' }, 413)
    }

    let formData: FormData
    try {
      formData = await request.formData()
    } catch {
      return noStore({ error: 'Invalid MOOD audio recording.' }, 400)
    }
    const file = formData.get('file')
    const vibeTag = formData.get('vibeTag')
    const durationSeconds = Number(formData.get('durationSeconds'))
    if (!(file instanceof File) || file.size === 0 || file.size > MAX_AUDIO_BYTES) {
      return noStore({ error: 'Record a MOOD no longer than 15 seconds and below 1 MB.' }, 413)
    }
    if (typeof vibeTag !== 'string' || !VIBE_TAGS.includes(vibeTag)) {
      return noStore({ error: 'Choose a MOOD vibe tag.' }, 400)
    }
    if (!Number.isInteger(durationSeconds) || durationSeconds < 2 || durationSeconds > 15) {
      return noStore({ error: 'MOOD recordings must be between 2 and 15 seconds.' }, 400)
    }

    const contentType = file.type.toLowerCase()
    const normalizedContentType = contentType.startsWith('audio/webm')
      ? 'audio/webm'
      : contentType.startsWith('audio/mp4')
        ? 'audio/mp4'
        : contentType.startsWith('audio/ogg')
          ? 'audio/ogg'
          : contentType.startsWith('audio/mpeg')
            ? 'audio/mpeg'
            : null
    if (!normalizedContentType) return noStore({ error: 'Use a supported live audio recording.' }, 415)

    const { data: existingMood, error: existingError } = await auth.adminClient
      .from('event_moods')
      .select('id, storage_path')
      .eq('event_id', eventId)
      .eq('owner_id', auth.participant.id)
      .eq('is_active', true)
      .maybeSingle()
    if (existingError) {
      console.error('Could not load existing MOOD:', existingError)
      return noStore({ error: 'Could not replace your MOOD.' }, 503)
    }
    const id = randomUUID()
    const extension = normalizedContentType === 'audio/mp4' ? 'm4a' : normalizedContentType.slice('audio/'.length)
    const storagePath = `${eventId}/${auth.participant.id}/${id}.${extension}`
    const { error: uploadError } = await auth.adminClient.storage
      .from(BUCKET_NAME)
      .upload(storagePath, Buffer.from(await file.arrayBuffer()), {
        contentType: normalizedContentType,
        upsert: false,
      })
    if (uploadError) {
      console.error('Could not save MOOD audio:', uploadError)
      return noStore({ error: 'Could not save your MOOD.' }, 503)
    }

    const writeResult = existingMood
      ? await auth.adminClient
        .from('event_moods')
        .update({
          vibe_tag: vibeTag,
          duration_seconds: durationSeconds,
          storage_path: storagePath,
          created_at: new Date().toISOString(),
        })
        .eq('id', existingMood.id)
        .eq('owner_id', auth.participant.id)
      : await auth.adminClient.from('event_moods').insert({
        id,
        event_id: eventId,
        owner_id: auth.participant.id,
        vibe_tag: vibeTag,
        duration_seconds: durationSeconds,
        storage_path: storagePath,
      })
    if (writeResult.error) {
      const { error: cleanupError } = await auth.adminClient.storage.from(BUCKET_NAME).remove([storagePath])
      if (cleanupError) console.error('Could not clean up unlisted MOOD audio:', cleanupError)
      console.error('Could not publish MOOD:', writeResult.error)
      return noStore({ error: 'Could not publish your MOOD.' }, 503)
    }

    if (existingMood) {
      const { error: removeError } = await auth.adminClient.storage
        .from(BUCKET_NAME)
        .remove([existingMood.storage_path])
      if (removeError) {
        console.error('Could not delete replaced MOOD audio:', removeError)
        return noStore({ error: 'Your new MOOD is live, but the previous audio could not be deleted.' }, 503)
      }
    }

    return noStore({ id: existingMood?.id ?? id }, existingMood ? 200 : 201)
  } catch (error) {
    console.error('MOOD publish request failed:', error)
    return noStore({ error: 'Could not publish your MOOD.' }, 500)
  }
}

export async function DELETE(request: NextRequest, { params }: MoodRouteProps) {
  try {
    const { eventId } = await params
    const auth = await authenticate(request, eventId)
    if ('response' in auth) return auth.response

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return noStore({ error: 'Invalid MOOD removal request.' }, 400)
    }
    if (
      !body
      || typeof body !== 'object'
      || !('moodId' in body)
      || typeof body.moodId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.moodId)
    ) {
      return noStore({ error: 'Choose a valid MOOD recording.' }, 400)
    }

    const { data: mood, error: moodError } = await auth.adminClient
      .from('event_moods')
      .select('id, storage_path')
      .eq('id', body.moodId)
      .eq('event_id', eventId)
      .eq('owner_id', auth.participant.id)
      .eq('is_active', true)
      .maybeSingle()
    if (moodError) {
      console.error('Could not load MOOD for removal:', moodError)
      return noStore({ error: 'Could not load your MOOD.' }, 503)
    }
    if (!mood) return noStore({ error: 'This MOOD is unavailable.' }, 404)

    const { error: deleteError } = await auth.adminClient
      .from('event_moods')
      .delete()
      .eq('id', mood.id)
      .eq('owner_id', auth.participant.id)
    if (deleteError) {
      console.error('Could not remove MOOD:', deleteError)
      return noStore({ error: 'Could not remove your MOOD.' }, 503)
    }

    const { error: audioError } = await auth.adminClient.storage
      .from(BUCKET_NAME)
      .remove([mood.storage_path])
    if (audioError) {
      console.error('MOOD was removed but audio cleanup failed:', audioError)
      return noStore({ removed: true, error: 'Your MOOD was removed, but its audio file could not be cleaned up.' }, 503)
    }

    return noStore({ removed: true })
  } catch (error) {
    console.error('MOOD removal failed:', error)
    return noStore({ error: 'Could not remove your MOOD.' }, 500)
  }
}
