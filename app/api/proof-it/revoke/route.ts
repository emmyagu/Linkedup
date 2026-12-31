import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient as createServerClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

export async function POST(request: Request) {
  let body: { recordId?: unknown }
  try {
    body = await request.json() as { recordId?: unknown }
  } catch {
    return noStore({ error: 'Invalid revoke request.' }, 400)
  }
  const recordId = typeof body.recordId === 'string' ? body.recordId : ''
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(recordId)) {
    return noStore({ error: 'Choose a valid proof to revoke.' }, 400)
  }

  try {
    const authClient = await createServerClient()
    const { data: { user }, error: authError } = await authClient.auth.getUser()
    if (authError) {
      console.error('Could not verify PROOF IT revoke owner:', authError)
      return noStore({ error: 'Could not verify your account.' }, 503)
    }
    if (!user) return noStore({ error: 'Sign in to revoke this proof.' }, 401)

    const adminClient = createAdminClient()
    const { data: requests, error: requestsError } = await adminClient
      .from('proof_requests')
      .select('id')
      .eq('requester_auth_user_id', user.id)
    if (requestsError) {
      console.error('Could not load owned PROOF IT requests:', requestsError)
      return noStore({ error: 'Could not verify proof ownership.' }, 503)
    }
    const requestIds = (requests ?? []).map((item) => item.id)
    if (requestIds.length === 0) return noStore({ error: 'This proof is not available to your account.' }, 404)

    const { data: proof, error: proofError } = await adminClient
      .from('proof_records')
      .select('id, storage_path')
      .eq('id', recordId)
      .in('request_id', requestIds)
      .is('revoked_at', null)
      .maybeSingle()
    if (proofError) {
      console.error('Could not load PROOF IT recording for revoke:', proofError)
      return noStore({ error: 'Could not verify proof ownership.' }, 503)
    }
    if (!proof) return noStore({ error: 'This proof is already revoked or unavailable.' }, 404)

    const { data: revoked, error: revokeError } = await adminClient
      .from('proof_records')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', recordId)
      .in('request_id', requestIds)
      .is('revoked_at', null)
      .select('id')
      .maybeSingle()
    if (revokeError) {
      console.error('Could not revoke PROOF IT video:', revokeError)
      return noStore({ error: 'Could not revoke this proof.' }, 503)
    }
    if (!revoked) return noStore({ error: 'This proof is already revoked or unavailable.' }, 404)

    const { error: storageError } = await adminClient.storage
      .from('proof-recordings')
      .remove([proof.storage_path])
    if (storageError) {
      console.error('Could not delete revoked PROOF IT video:', storageError)
      return noStore({ error: 'The proof is revoked, but its stored video could not be deleted.' }, 503)
    }
    return noStore({ revoked: true })
  } catch (error) {
    console.error('PROOF IT revoke failed:', error)
    return noStore({ error: 'Could not revoke this proof.' }, 500)
  }
}
