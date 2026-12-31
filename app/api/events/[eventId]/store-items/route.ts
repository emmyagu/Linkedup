import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canEventParticipantStay } from '@/lib/server/event-admission'

export const dynamic = 'force-dynamic'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BUCKET_NAME = 'event-store-items'
const MAX_PHOTO_BYTES = 5 * 1024 * 1024
const PHOTO_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
])

type StoreRouteProps = { params: Promise<{ eventId: string }> }
type Participant = {
  id: string
  event_id: string
  username: string
  selfie_url: string | null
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
  if (!UUID_PATTERN.test(eventId)) {
    return { response: noStore({ error: 'Event not found.' }, 404) }
  }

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
    console.error('STORE session lookup failed:', credentialsError)
    return { response: noStore({ error: 'Could not verify your event session.' }, 503) }
  }
  if (!credentials) return { response: noStore({ error: 'Your event session is invalid.' }, 401) }

  const { data: participant, error: participantError } = await adminClient
    .from('event_users')
    .select('id, event_id, username, selfie_url, is_active, is_approved, guest_state, guest_timer_started_at, guest_timer_paused_at, guest_timer_paused_seconds, created_at, stay_granted_at, stay_earned_at, candy_completed_at')
    .eq('id', credentials.event_user_id)
    .eq('event_id', eventId)
    .maybeSingle()
  if (participantError) {
    console.error('STORE participant lookup failed:', participantError)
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
    console.error('STORE event lookup failed:', eventError)
    return { response: noStore({ error: 'Could not verify this event.' }, 503) }
  }
  if (
    !event
    || event.status !== 'live'
    || (event.starts_at && Date.parse(event.starts_at) > Date.now())
    || (event.ends_at && Date.parse(event.ends_at) <= Date.now())
  ) {
    return { response: noStore({ error: 'STOREFRONT is only available during the live event.' }, 403) }
  }

  return { adminClient, participant: participant as Participant, event }
}

export async function GET(request: NextRequest, { params }: StoreRouteProps) {
  try {
    const { eventId } = await params
    const auth = await authenticate(request, eventId)
    if ('response' in auth) return auth.response

    const ownerId = request.nextUrl.searchParams.get('ownerId')
    if (ownerId && !UUID_PATTERN.test(ownerId)) {
      return noStore({ error: 'Choose a valid STORE owner.' }, 400)
    }

    const { data: blockRelations, error: blockError } = await auth.adminClient
      .from('blocked_users')
      .select('blocker_id, blocked_id')
      .eq('event_id', eventId)
      .or(`blocker_id.eq.${auth.participant.id},blocked_id.eq.${auth.participant.id}`)
    if (blockError) {
      console.error('STORE block lookup failed:', blockError)
      return noStore({ error: 'Could not load STOREFRONT.' }, 503)
    }
    const blockedIds = new Set<string>()
    for (const relation of blockRelations ?? []) {
      blockedIds.add(relation.blocker_id)
      blockedIds.add(relation.blocked_id)
    }

    let itemsQuery = auth.adminClient
      .from('event_store_items')
      .select('id, owner_id, name, price, description, storage_path, created_at')
      .eq('event_id', eventId)
      .order('created_at', { ascending: false })
      .limit(300)
    if (ownerId) itemsQuery = itemsQuery.eq('owner_id', ownerId)

    const { data: itemRows, error: itemsError } = await itemsQuery
    if (itemsError) {
      console.error('STORE items lookup failed:', itemsError)
      return noStore({ error: 'Could not load STOREFRONT items.' }, 503)
    }
    const visibleItems = (itemRows ?? []).filter((item) => !blockedIds.has(item.owner_id))
    const ownerIds = [...new Set(visibleItems.map((item) => item.owner_id))]
    const { data: owners, error: ownersError } = ownerIds.length
      ? await auth.adminClient
        .from('event_users')
        .select('id, username, selfie_url')
        .eq('event_id', eventId)
        .in('id', ownerIds)
      : { data: [], error: null }
    if (ownersError) {
      console.error('STORE owner lookup failed:', ownersError)
      return noStore({ error: 'Could not load STORE owners.' }, 503)
    }

    const ownersById = new Map((owners ?? []).map((owner) => [owner.id, owner]))
    const expiresIn = auth.event.ends_at
      ? Math.max(1, Math.min(60 * 60, Math.floor((Date.parse(auth.event.ends_at) - Date.now()) / 1000)))
      : 60 * 60
    const items = []
    for (const item of visibleItems) {
      const owner = ownersById.get(item.owner_id)
      if (!owner) {
        console.error('STORE owner record is missing:', item.owner_id)
        return noStore({ error: 'Could not load a STORE owner.' }, 503)
      }
      const { data: photo, error: photoError } = await auth.adminClient.storage
        .from(BUCKET_NAME)
        .createSignedUrl(item.storage_path, expiresIn)
      if (photoError || !photo?.signedUrl) {
        console.error('STORE photo signing failed:', photoError)
        return noStore({ error: 'Could not load a STORE photo.' }, 503)
      }
      items.push({
        id: item.id,
        name: item.name,
        price: item.price,
        description: item.description,
        photoUrl: photo.signedUrl,
        createdAt: item.created_at,
        owner: { id: owner.id, username: owner.username, selfieUrl: owner.selfie_url },
      })
    }

    return noStore({ items, isCreator: Boolean(auth.participant.candy_completed_at) })
  } catch (error) {
    console.error('STOREFRONT request failed:', error)
    return noStore({ error: 'Could not load STOREFRONT.' }, 500)
  }
}

export async function POST(request: NextRequest, { params }: StoreRouteProps) {
  try {
    const { eventId } = await params
    const auth = await authenticate(request, eventId)
    if ('response' in auth) return auth.response
    if (!auth.participant.candy_completed_at) {
      return noStore({ error: 'Complete your Candy set to become a Creator before adding STORE items.' }, 403)
    }
    const contentLength = Number(request.headers.get('content-length'))
    if (Number.isFinite(contentLength) && contentLength > MAX_PHOTO_BYTES + 512 * 1024) {
      return noStore({ error: 'Item photos must be 5 MB or smaller.' }, 413)
    }

    let formData: FormData
    try {
      formData = await request.formData()
    } catch {
      return noStore({ error: 'Invalid STORE item form.' }, 400)
    }
    const photo = formData.get('photo')
    const name = typeof formData.get('name') === 'string' ? String(formData.get('name')).trim() : ''
    const price = typeof formData.get('price') === 'string' ? String(formData.get('price')).trim() : ''
    const description = typeof formData.get('description') === 'string'
      ? String(formData.get('description')).trim()
      : ''

    if (name.length < 1 || name.length > 80) return noStore({ error: 'Item names must be 1–80 characters.' }, 400)
    if (price.length < 1 || price.length > 30) return noStore({ error: 'Enter a price of up to 30 characters.' }, 400)
    if (description.length < 1 || description.length > 500) {
      return noStore({ error: 'Descriptions must be 1–500 characters.' }, 400)
    }
    if (!(photo instanceof File) || photo.size === 0) return noStore({ error: 'Choose a photo for this item.' }, 400)
    if (photo.size > MAX_PHOTO_BYTES) return noStore({ error: 'Item photos must be 5 MB or smaller.' }, 413)

    const extension = PHOTO_TYPES.get(photo.type.toLowerCase())
    if (!extension) return noStore({ error: 'Use a JPEG, PNG, or WebP item photo.' }, 415)

    const { count, error: countError } = await auth.adminClient
      .from('event_store_items')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', eventId)
      .eq('owner_id', auth.participant.id)
    if (countError) {
      console.error('STORE item count lookup failed:', countError)
      return noStore({ error: 'Could not check your STORE capacity.' }, 503)
    }
    if ((count ?? 0) >= 3) return noStore({ error: 'Your STORE is full. Remove an item to add another.' }, 409)

    const id = randomUUID()
    const storagePath = `${eventId}/${auth.participant.id}/${id}.${extension}`
    const { error: uploadError } = await auth.adminClient.storage
      .from(BUCKET_NAME)
      .upload(storagePath, Buffer.from(await photo.arrayBuffer()), {
        contentType: photo.type.toLowerCase(),
        upsert: false,
      })
    if (uploadError) {
      console.error('STORE photo upload failed:', uploadError)
      return noStore({ error: 'Could not upload this item photo.' }, 503)
    }

    const { error: insertError } = await auth.adminClient
      .from('event_store_items')
      .insert({
        id,
        event_id: eventId,
        owner_id: auth.participant.id,
        name,
        price,
        description,
        storage_path: storagePath,
      })
    if (insertError) {
      const { error: cleanupError } = await auth.adminClient.storage.from(BUCKET_NAME).remove([storagePath])
      if (cleanupError) console.error('Could not clean up an unlisted STORE photo:', cleanupError)
      if (insertError.code === 'P0001') return noStore({ error: insertError.message }, 409)
      console.error('STORE item insert failed:', insertError)
      return noStore({ error: 'Could not add this STORE item.' }, 503)
    }

    return noStore({ id }, 201)
  } catch (error) {
    console.error('STORE item creation failed:', error)
    return noStore({ error: 'Could not add this STORE item.' }, 500)
  }
}

export async function DELETE(request: NextRequest, { params }: StoreRouteProps) {
  try {
    const { eventId } = await params
    const auth = await authenticate(request, eventId)
    if ('response' in auth) return auth.response

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return noStore({ error: 'Invalid STORE item request.' }, 400)
    }
    if (!body || typeof body !== 'object' || !('itemId' in body) || typeof body.itemId !== 'string' || !UUID_PATTERN.test(body.itemId)) {
      return noStore({ error: 'Choose a valid STORE item.' }, 400)
    }

    const { data: item, error: itemError } = await auth.adminClient
      .from('event_store_items')
      .select('id, storage_path')
      .eq('id', body.itemId)
      .eq('event_id', eventId)
      .eq('owner_id', auth.participant.id)
      .maybeSingle()
    if (itemError) {
      console.error('STORE item lookup failed:', itemError)
      return noStore({ error: 'Could not load this STORE item.' }, 503)
    }
    if (!item) return noStore({ error: 'This STORE item is unavailable.' }, 404)

    const { error: deleteError } = await auth.adminClient
      .from('event_store_items')
      .delete()
      .eq('id', item.id)
      .eq('owner_id', auth.participant.id)
    if (deleteError) {
      console.error('STORE item deletion failed:', deleteError)
      return noStore({ error: 'Could not remove this STORE item.' }, 503)
    }

    const { error: photoDeleteError } = await auth.adminClient.storage
      .from(BUCKET_NAME)
      .remove([item.storage_path])
    if (photoDeleteError) {
      console.error('STORE photo cleanup failed:', photoDeleteError)
      return noStore({ error: 'The STORE item was removed, but its photo could not be deleted.' }, 503)
    }

    return noStore({ removed: true })
  } catch (error) {
    console.error('STORE item removal failed:', error)
    return noStore({ error: 'Could not remove this STORE item.' }, 500)
  }
}
