import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

export async function POST() {
  const supabase = createAdminClient()
  const nowDate = new Date()
  const now = nowDate.toISOString()
  const legacyFallbackTime = new Date(nowDate.getTime() - 15 * 60 * 60 * 1000).toISOString()

  const { data: endedData1, error: endError1 } = await supabase
    .from('events')
    .update({ status: 'ended' })
    .eq('status', 'live')
    .lt('ends_at', now)
    .select('id')

  if (endError1) {
    console.error('Could not end expired events:', endError1)
    return NextResponse.json({ error: 'Could not update expired events.' }, { status: 500 })
  }

  const { data: endedData2, error: endError2 } = await supabase
    .from('events')
    .update({ status: 'ended', ends_at: now })
    .eq('status', 'live')
    .is('ends_at', null)
    .not('starts_at', 'is', null)
    .lt('starts_at', legacyFallbackTime)
    .select('id')

  if (endError2) {
    console.error('Could not end legacy events:', endError2)
    return NextResponse.json({ error: 'Could not update expired events.' }, { status: 500 })
  }

  const { data: endedData3, error: endError3 } = await supabase
    .from('events')
    .update({ status: 'ended', ends_at: now })
    .eq('status', 'live')
    .is('ends_at', null)
    .is('starts_at', null)
    .lt('created_at', legacyFallbackTime)
    .select('id')

  if (endError3) {
    console.error('Could not end legacy events without start times:', endError3)
    return NextResponse.json({ error: 'Could not update expired events.' }, { status: 500 })
  }

  const { data: endedEvents, error: endedEventsError } = await supabase
    .from('events')
    .select('id')
    .eq('status', 'ended')
    .limit(1000)
  if (endedEventsError) {
    console.error('Could not load ended events for MOOD cleanup:', endedEventsError)
    return NextResponse.json({ error: 'Could not clean up expired MOODs.' }, { status: 500 })
  }

  const endedEventIds = (endedEvents ?? []).map((endedEvent) => endedEvent.id)
  if (endedEventIds.length) {
    const { data: expiredMoods, error: expiredMoodsError } = await supabase
      .from('event_moods')
      .select('id, storage_path')
      .in('event_id', endedEventIds)
    if (expiredMoodsError) {
      console.error('Could not load expired MOODs:', expiredMoodsError)
      return NextResponse.json({ error: 'Could not clean up expired MOODs.' }, { status: 500 })
    }

    const expiredMoodRows = expiredMoods ?? []
    for (let offset = 0; offset < expiredMoodRows.length; offset += 100) {
      const batch = expiredMoodRows.slice(offset, offset + 100)
      const { error: audioCleanupError } = await supabase.storage
        .from('event-mood-audio')
        .remove(batch.map((mood) => mood.storage_path))
      if (audioCleanupError) {
        console.error('Could not delete expired MOOD audio:', audioCleanupError)
        return NextResponse.json({ error: 'Could not delete expired MOOD audio.' }, { status: 500 })
      }

      const { error: moodDeleteError } = await supabase
        .from('event_moods')
        .delete()
        .in('id', batch.map((mood) => mood.id))
      if (moodDeleteError) {
        console.error('Could not delete expired MOOD records:', moodDeleteError)
        return NextResponse.json({ error: 'Could not delete expired MOOD records.' }, { status: 500 })
      }
    }
  }

  const { data: dueEvents, error: dueError } = await supabase
    .from('events')
    .select('id, duration_hours, scheduled_start_at')
    .eq('status', 'upcoming')
    .not('scheduled_start_at', 'is', null)
    .lte('scheduled_start_at', now)
    .gt('ends_at', now)

  if (dueError) {
    console.error('Could not load scheduled events:', dueError)
    return NextResponse.json({ error: 'Could not start scheduled events.' }, { status: 500 })
  }

  let started = 0
  for (const dueEvent of dueEvents ?? []) {
    const durationHours = Number(dueEvent.duration_hours)
    const scheduledStartAt = dueEvent.scheduled_start_at
      ? new Date(dueEvent.scheduled_start_at)
      : null
    if (
      !Number.isFinite(durationHours)
      || durationHours <= 0
      || !scheduledStartAt
      || Number.isNaN(scheduledStartAt.getTime())
    ) {
      console.error('Scheduled event has an invalid duration:', dueEvent.id)
      return NextResponse.json({ error: 'A scheduled event has an invalid duration.' }, { status: 500 })
    }

    const { data: startedEvent, error: startError } = await supabase
      .from('events')
      .update({
        status: 'live',
        starts_at: scheduledStartAt.toISOString(),
        ends_at: new Date(scheduledStartAt.getTime() + durationHours * 60 * 60 * 1000).toISOString(),
        scheduled_start_at: null,
      })
      .eq('id', dueEvent.id)
      .eq('status', 'upcoming')
      .select('id')
      .maybeSingle()

    if (startError) {
      console.error('Could not start scheduled event:', { eventId: dueEvent.id, error: startError })
      return NextResponse.json({ error: 'Could not start scheduled events.' }, { status: 500 })
    }
    if (startedEvent) started += 1
  }

  return NextResponse.json({
    started,
    ended: (endedData1?.length || 0) + (endedData2?.length || 0) + (endedData3?.length || 0),
  })
}
