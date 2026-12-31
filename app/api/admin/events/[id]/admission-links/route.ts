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

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params
  const authClient = await createServerClient()
  const { data: { user }, error: authError } = await authClient.auth.getUser()
  if (authError) {
    console.error('Could not verify admission link administrator:', authError)
    return noStore({ error: 'Could not verify your account. Please try again.' }, 503)
  }
  if (!user) return noStore({ error: 'Sign in to view event admission links.' }, 401)

  const { data: event, error: eventError } = await authClient
    .from('events')
    .select('id, host_id')
    .eq('id', id)
    .maybeSingle()
  if (eventError) {
    console.error('Could not check admission link event ownership:', eventError)
    return noStore({ error: 'Could not load this event. Please try again.' }, 503)
  }
  if (!event) return noStore({ error: 'Event not found.' }, 404)
  if (event.host_id !== user.id) return noStore({ error: 'You cannot manage this event.' }, 403)

  const adminClient = createAdminClient()
  const [
    { data: ambassadors, error: ambassadorsError },
    { data: spots, error: spotsError },
    { data: approvals, error: approvalsError },
  ] = await Promise.all([
    adminClient
      .from('event_ambassadors')
      .select('id, title, location, invite_code, claimed_user_id, claimed_at')
      .eq('event_id', id)
      .order('created_at', { ascending: true }),
    adminClient
      .from('event_spots')
      .select('id, name, location, spot_code')
      .eq('event_id', id)
      .order('created_at', { ascending: true }),
    adminClient
      .from('event_approval_logs')
      .select('id, approved_username, approver_username, approver_spot_name, approval_method, approved_at')
      .eq('event_id', id)
      .order('approved_at', { ascending: false }),
  ])
  if (ambassadorsError || spotsError || approvalsError) {
    console.error('Could not load event admission records:', { ambassadorsError, spotsError, approvalsError })
    return noStore({ error: 'Could not load event admission records. Apply the latest admission migration and try again.' }, 503)
  }

  return noStore({
    ambassadors: (ambassadors ?? []).map((entry) => ({
      ...entry,
      url: `/join/${entry.invite_code}`,
    })),
    spots: (spots ?? []).map((entry) => ({
      ...entry,
      url: `/join/${entry.spot_code}`,
    })),
    approvals: (approvals ?? []).map((entry) => ({
      ...entry,
      approver_name: entry.approval_method === 'spot_qr'
        ? entry.approver_spot_name ?? 'Unavailable spot'
        : entry.approver_username ?? 'Unavailable ambassador',
    })),
  })
}
