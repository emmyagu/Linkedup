import { createHash, randomUUID, randomBytes } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

const MAX_VIDEO_BYTES = 4 * 1024 * 1024
const BUCKET_NAME = 'proof-recordings'

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ requestToken: string }> },
) {
  try {
    const { requestToken } = await context.params
    if (!/^[A-Za-z0-9_-]{32,64}$/.test(requestToken)) {
      return noStore({ error: 'This proof request is not valid.' }, 404)
    }

    const contentLength = Number(request.headers.get('content-length'))
    if (Number.isFinite(contentLength) && contentLength > MAX_VIDEO_BYTES + 128 * 1024) {
      return noStore({ error: 'The proof video is too large. Maximum size is 4 MB.' }, 413)
    }
    let formData: FormData
    try {
      formData = await request.formData()
    } catch {
      return noStore({ error: 'Invalid proof recording.' }, 400)
    }

    const file = formData.get('file')
    const durationSeconds = Number(formData.get('durationSeconds'))
    if (!(file instanceof File) || file.size === 0 || file.size > MAX_VIDEO_BYTES) {
      return noStore({ error: 'A live proof video up to 15 seconds and below 4 MB is required.' }, 413)
    }
    if (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 15) {
      return noStore({ error: 'Proof recordings must be between 1 and 15 seconds.' }, 400)
    }
    const contentType = file.type.toLowerCase()
    const normalizedContentType = contentType.startsWith('video/webm')
      ? 'video/webm'
      : contentType.startsWith('video/mp4')
        ? 'video/mp4'
        : null
    if (!normalizedContentType) return noStore({ error: 'Use a supported live video recording.' }, 415)

    const adminClient = createAdminClient()
    const tokenHash = createHash('sha256').update(requestToken).digest('hex')
    const { data: proofRequest, error: requestError } = await adminClient
      .from('proof_requests')
      .select('id')
      .eq('token_hash', tokenHash)
      .is('used_at', null)
      .is('revoked_at', null)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle()
    if (requestError) {
      console.error('Could not load PROOF IT request:', requestError)
      return noStore({ error: 'Could not verify this proof request.' }, 503)
    }
    if (!proofRequest) return noStore({ error: 'This proof request has expired or was already used.' }, 409)

    const recordId = randomUUID()
    const viewToken = randomBytes(32).toString('base64url')
    const viewTokenHash = createHash('sha256').update(viewToken).digest('hex')
    const extension = normalizedContentType === 'video/mp4' ? 'mp4' : 'webm'
    const storagePath = `${proofRequest.id}/${recordId}.${extension}`
    const { error: uploadError } = await adminClient.storage
      .from(BUCKET_NAME)
      .upload(storagePath, Buffer.from(await file.arrayBuffer()), {
        contentType: normalizedContentType,
        upsert: false,
      })
    if (uploadError) {
      console.error('Could not save PROOF IT video:', uploadError)
      return noStore({ error: 'Could not save this proof video.' }, 503)
    }

    const now = new Date()
    const { data: claimedRequest, error: claimError } = await adminClient
      .from('proof_requests')
      .update({ used_at: now.toISOString() })
      .eq('id', proofRequest.id)
      .is('used_at', null)
      .gt('expires_at', now.toISOString())
      .is('revoked_at', null)
      .select('id')
      .maybeSingle()
    if (claimError || !claimedRequest) {
      const { error: cleanupError } = await adminClient.storage.from(BUCKET_NAME).remove([storagePath])
      if (cleanupError) console.error('Could not clean up an unused PROOF IT recording:', cleanupError)
      if (claimError) console.error('Could not claim PROOF IT request:', claimError)
      return noStore({ error: 'This proof request expired or was already used.' }, 409)
    }

    const { error: insertError } = await adminClient.from('proof_records').insert({
      id: recordId,
      request_id: proofRequest.id,
      view_token_hash: viewTokenHash,
      storage_path: storagePath,
      duration_seconds: durationSeconds,
      expires_at: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
    })
    if (insertError) {
      const [{ error: fileCleanupError }, { error: requestResetError }] = await Promise.all([
        adminClient.storage.from(BUCKET_NAME).remove([storagePath]),
        adminClient.from('proof_requests').update({ used_at: null }).eq('id', proofRequest.id),
      ])
      if (fileCleanupError) console.error('Could not remove unlisted PROOF IT video:', fileCleanupError)
      if (requestResetError) console.error('Could not restore unused PROOF IT request:', requestResetError)
      console.error('Could not create PROOF IT record:', insertError)
      return noStore({ error: 'Could not publish this proof video.' }, 503)
    }

    return noStore({ viewUrl: `/proof-it/view/${viewToken}` }, 201)
  } catch (error) {
    console.error('PROOF IT upload failed:', error)
    return noStore({ error: 'Could not upload this proof video.' }, 500)
  }
}
