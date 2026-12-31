import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ viewToken: string }> },
) {
  try {
    const { viewToken } = await context.params
    if (!/^[A-Za-z0-9_-]{32,64}$/.test(viewToken)) {
      return noStore({ error: 'This proof link is not valid.' }, 404)
    }

    const tokenHash = createHash('sha256').update(viewToken).digest('hex')
    const adminClient = createAdminClient()
    const { data: consumed, error: consumeError } = await adminClient.rpc('consume_proof_view', {
      target_view_token_hash: tokenHash,
    })
    if (consumeError) {
      console.error('Could not consume PROOF IT view:', consumeError)
      return noStore({ error: 'Could not verify this proof link.' }, 503)
    }
    const record = Array.isArray(consumed) ? consumed[0] : consumed
    if (!record?.record_id || !record.storage_path) {
      return noStore({ error: 'This proof is stale, revoked, or has reached its view limit.' }, 410)
    }

    const { data: signedVideo, error: signError } = await adminClient.storage
      .from('proof-recordings')
      .createSignedUrl(record.storage_path, 60 * 60)
    if (signError || !signedVideo?.signedUrl) {
      console.error('Could not create PROOF IT replay link:', signError)
      return noStore({ error: 'Could not load this proof video.' }, 503)
    }

    return noStore({
      recordId: record.record_id,
      videoUrl: signedVideo.signedUrl,
    })
  } catch (error) {
    console.error('PROOF IT replay request failed:', error)
    return noStore({ error: 'Could not load this proof video.' }, 500)
  }
}
