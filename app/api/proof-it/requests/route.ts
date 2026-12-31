import { createHash, randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient as createServerClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

type ActiveProof = {
  id: string
  created_at: string
  expires_at: string
  view_count: number
}

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

export async function GET() {
  try {
    const authClient = await createServerClient()
    const { data: { user }, error: authError } = await authClient.auth.getUser()
    if (authError) {
      console.error('Could not verify PROOF IT owner:', authError)
      return noStore({ error: 'Could not verify your account.' }, 503)
    }
    if (!user) return noStore({ error: 'Sign in to view your proofs.' }, 401)

    const adminClient = createAdminClient()
    const { data: requests, error: requestsError } = await adminClient
      .from('proof_requests')
      .select('id')
      .eq('requester_auth_user_id', user.id)
    if (requestsError) {
      console.error('Could not load owned PROOF IT requests:', requestsError)
      return noStore({ error: 'Could not load your proofs.' }, 503)
    }
    const requestIds = (requests ?? []).map((request) => request.id)
    if (requestIds.length === 0) return noStore({ proofs: [] })

    const { data: proofs, error: proofsError } = await adminClient
      .from('proof_records')
      .select('id, created_at, expires_at, view_count')
      .in('request_id', requestIds)
      .is('revoked_at', null)
      .gt('expires_at', new Date().toISOString())
      .lt('view_count', 3)
      .order('created_at', { ascending: false })
      .limit(50)
    if (proofsError) {
      console.error('Could not load active PROOF IT recordings:', proofsError)
      return noStore({ error: 'Could not load your proofs.' }, 503)
    }
    return noStore({ proofs: (proofs ?? []) as ActiveProof[] })
  } catch (error) {
    console.error('PROOF IT owner listing failed:', error)
    return noStore({ error: 'Could not load your proofs.' }, 500)
  }
}

export async function POST() {
  try {
    const authClient = await createServerClient()
    const { data: { user }, error: authError } = await authClient.auth.getUser()
    if (authError) {
      console.error('Could not verify PROOF IT requester:', authError)
      return noStore({ error: 'Could not verify your account.' }, 503)
    }
    if (!user) return noStore({ error: 'Sign in to create a PROOF IT request.' }, 401)

    const token = randomBytes(32).toString('base64url')
    const tokenHash = createHash('sha256').update(token).digest('hex')
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    const adminClient = createAdminClient()
    const { error: insertError } = await adminClient.from('proof_requests').insert({
      requester_auth_user_id: user.id,
      token_hash: tokenHash,
      expires_at: expiresAt,
    })
    if (insertError) {
      console.error('Could not save PROOF IT request:', insertError)
      return noStore({ error: 'Could not create a proof request.' }, 503)
    }

    return noStore({ url: `/proof-it/request/${token}`, expiresAt }, 201)
  } catch (error) {
    console.error('PROOF IT request creation failed:', error)
    return noStore({ error: 'Could not create a proof request.' }, 500)
  }
}
