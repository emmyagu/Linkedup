import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getEventUserForSession } from '@/lib/server/event-admission'

export const dynamic = 'force-dynamic'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BUCKET = 'event-billboard'

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

async function authenticate(request: NextRequest, eventId: string) {
  if (!UUID_PATTERN.test(eventId)) return { response: noStore({ error: 'Event not found.' }, 404) }
  const sessionToken = request.headers.get('x-event-session-token')?.trim() || ''
  const eventUserId = request.headers.get('x-event-user-id')?.trim() || ''
  if (!sessionToken || !UUID_PATTERN.test(eventUserId)) {
    return { response: noStore({ error: 'Your event session could not be verified.' }, 401) }
  }

  const admin = createAdminClient()
  const { user, error } = await getEventUserForSession(admin, eventId, eventUserId, sessionToken)
  if (error) return { response: noStore({ error: 'Could not verify your event session.' }, 503) }
  if (!user) return { response: noStore({ error: 'Your event session is invalid.' }, 401) }
  return { admin, user }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ eventId: string }> }) {
  try {
    const { eventId } = await params
    const auth = await authenticate(request, eventId)
    if ('response' in auth) return auth.response
    const { admin, user } = auth

    const { data: rows, error } = await admin
      .from('event_billboard_posts')
      .select('id, sender_id, kind, title, content, audio_url, scope_type, scope_id, created_at, expires_at')
      .eq('event_id', eventId)
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
      .order('created_at', { ascending: false })
      .limit(50)
    if (error) return noStore({ error: 'Could not load the Billboard.' }, 503)

    const { data: scopeApproval } = await admin
      .from('event_approval_logs')
      .select('approval_method, approver_spot_id, approver_event_user_id')
      .eq('event_id', eventId)
      .eq('approved_user_id', user.id)
      .order('approved_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    const scopeId = scopeApproval?.approval_method === 'spot_qr'
      ? scopeApproval.approver_spot_id
      : scopeApproval?.approver_event_user_id
    const visible = (rows ?? []).filter((post) => {
      if (post.kind === 'shoutout' || post.scope_type === 'global') return true
      return scopeId && post.scope_id === scopeId
    })

    const senderIds = [...new Set(visible.map((post) => post.sender_id))]
    const { data: senders } = senderIds.length
      ? await admin.from('event_users').select('id, username, selfie_url').eq('event_id', eventId).in('id', senderIds)
      : { data: [] }
    const senderById = new Map((senders ?? []).map((sender) => [sender.id, sender]))

    const posts = visible.map((post) => ({
      ...post,
      sender: senderById.get(post.sender_id) ?? { id: post.sender_id, username: 'Event member', selfie_url: null },
    }))
    return noStore({ posts })
  } catch (error) {
    console.error('Billboard load failed:', error)
    return noStore({ error: 'Could not load the Billboard.' }, 500)
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ eventId: string }> }) {
  try {
    const { eventId } = await params
    const auth = await authenticate(request, eventId)
    if ('response' in auth) return auth.response
    const { admin, user } = auth

    const form = await request.formData()
    const kind = String(form.get('kind') || '')
    const title = String(form.get('title') || '').trim().slice(0, 60)
    const content = String(form.get('content') || '').trim().slice(0, 60)
    const audio = form.get('audio')

    if (kind !== 'shoutout' && kind !== 'notice') {
      return noStore({ error: 'Choose a Billboard post type.' }, 400)
    }

    if (kind === 'shoutout') {
      if (!content) return noStore({ error: 'Enter a Shout-Out.' }, 400)
      const { data: recent } = await admin
        .from('event_billboard_posts')
        .select('created_at')
        .eq('event_id', eventId)
        .eq('sender_id', user.id)
        .eq('kind', 'shoutout')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (recent) {
        const remaining = Date.parse(recent.created_at) + 5 * 60 * 1000 - Date.now()
        if (remaining > 0) {
          return noStore({
            error: 'Your next Shout-Out is locked.',
            remainingSeconds: Math.ceil(remaining / 1000),
          }, 429)
        }
      }
    } else {
      if (!title) return noStore({ error: 'Enter a notice title.' }, 400)
      if (!content && !(audio instanceof File)) return noStore({ error: 'Add text or a voice note.' }, 400)
      if (audio instanceof File && audio.size > 4 * 1024 * 1024) {
        return noStore({ error: 'Voice notes must be 4 MB or smaller.' }, 413)
      }
      if (!user.event_role || user.event_role !== 'ambassador') {
        return noStore({ error: 'Only Admins can post Billboard notices.' }, 403)
      }
      const { data: recent } = await admin
        .from('event_billboard_posts')
        .select('created_at')
        .eq('event_id', eventId)
        .eq('sender_id', user.id)
        .eq('kind', 'notice')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (recent) {
        const remaining = Date.parse(recent.created_at) + 5 * 60 * 1000 - Date.now()
        if (remaining > 0) {
          return noStore({
            error: 'Your next notice is locked.',
            remainingSeconds: Math.ceil(remaining / 1000),
          }, 429)
        }
      }
    }

    let audioUrl: string | null = null
    if (kind === 'notice' && audio instanceof File && audio.size > 0) {
      const type = audio.type.toLowerCase()
      if (!type.startsWith('audio/') && !type.startsWith('video/webm')) {
        return noStore({ error: 'Use a supported voice-note format.' }, 415)
      }
      const id = randomUUID()
      const extension = type.includes('mp4') ? 'm4a' : 'webm'
      const path = `${eventId}/${user.id}/${id}.${extension}`
      const { error: uploadError } = await admin.storage
        .from(BUCKET)
        .upload(path, Buffer.from(await audio.arrayBuffer()), { contentType: type, upsert: false })
      if (uploadError) return noStore({ error: 'Could not upload the voice note.' }, 500)
      const { data: signed } = await admin.storage.from(BUCKET).createSignedUrl(path, 60 * 60)
      audioUrl = signed?.signedUrl ?? null
    }

    const scopeType = kind === 'notice' && user.event_role === 'ambassador' ? 'ambassador' : 'global'
    const { data: post, error } = await admin
      .from('event_billboard_posts')
      .insert({
        event_id: eventId,
        sender_id: user.id,
        kind,
        title: kind === 'notice' ? title : 'Shout-Out',
        content: content || null,
        audio_url: audioUrl,
        scope_type: scopeType,
        scope_id: scopeType === 'ambassador' ? user.id : null,
        expires_at: kind === 'notice' ? new Date(Date.now() + 5 * 60 * 1000).toISOString() : null,
      })
      .select('id')
      .single()
    if (error) return noStore({ error: 'Could not publish to the Billboard.' }, 500)
    return noStore({ postId: post.id, published: true }, 201)
  } catch (error) {
    console.error('Billboard post failed:', error)
    return noStore({ error: 'Could not publish to the Billboard.' }, 500)
  }
}
