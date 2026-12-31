'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Award, Coins, Crown, RefreshCw, Users, X, Zap } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import type { UserSession } from '@/lib/types'

type RankedPerson = {
  id: string
  username: string
  selfieUrl: string | null
  level: number
  score: number
  squadCount: number
  rank: number
}

type Standings = {
  top: RankedPerson | null
  next: RankedPerson[]
  current: RankedPerson | null
}

export function CrownPanel({
  eventId,
  session,
  onClose,
  timeRemaining,
  compact = false,
}: {
  eventId: string
  session: UserSession
  onClose?: () => void
  timeRemaining?: string
  compact?: boolean
}) {
  const [standings, setStandings] = useState<Standings | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestSequence = useRef(0)

  const loadStandings = useCallback(async () => {
    const requestId = ++requestSequence.current
    setIsRefreshing(true)
    try {
      const response = await fetch(
        `/api/events/${eventId}/crown?userId=${encodeURIComponent(session.eventUserId)}`,
        {
          headers: { 'x-event-session-token': session.sessionToken },
          cache: 'no-store',
        },
      )
      const payload = await response.json() as Standings & { error?: string }
      if (!response.ok) throw new Error(payload.error || 'Could not load Crown standings.')
      if (requestId !== requestSequence.current) return
      setStandings(payload)
      setError(null)
    } catch (loadError) {
      if (requestId !== requestSequence.current) return
      setError(loadError instanceof Error ? loadError.message : 'Could not load Crown standings.')
    } finally {
      if (requestId === requestSequence.current) {
        setIsLoading(false)
        setIsRefreshing(false)
      }
    }
  }, [eventId, session.eventUserId, session.sessionToken])

  useEffect(() => {
    void loadStandings()

    const supabase = createClient()
    const channel = supabase
      .channel(`crown-standings-${eventId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'event_users', filter: `event_id=eq.${eventId}` },
        () => void loadStandings(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chats', filter: `event_id=eq.${eventId}` },
        () => void loadStandings(),
      )
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn(`Crown realtime subscription ${status.toLowerCase()}; polling will keep standings current.`)
        }
      })

    const intervalId = window.setInterval(() => void loadStandings(), 15_000)
    return () => {
      window.clearInterval(intervalId)
      requestSequence.current += 1
      supabase.removeChannel(channel)
    }
  }, [eventId, loadStandings])

  return (
    <section className={`mx-auto w-full overflow-hidden rounded-3xl border border-emerald-400/20 bg-[#080b0c] shadow-[0_20px_70px_rgba(0,0,0,0.35)] ${compact ? 'max-w-xl p-3 sm:p-4' : 'max-w-2xl p-4 sm:p-6'}`}>
      <header className="mb-4 flex items-center justify-between gap-3 border-b border-white/[0.07] pb-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-amber-300/25 bg-amber-300/10 text-amber-200">
            <Crown className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-extrabold tracking-[0.12em] text-white">CROWN</h2>
            <p className="text-[9px] font-semibold tracking-[0.18em] text-emerald-300">LIVE RACE</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {timeRemaining && (
            <div className="rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-right">
              <p className="text-[8px] text-white/45">EVENT ENDS IN</p>
              <p className="font-mono text-[10px] font-semibold tabular-nums text-white">{timeRemaining}</p>
            </div>
          )}
          {isRefreshing && <RefreshCw className="h-3.5 w-3.5 animate-spin text-emerald-300" aria-label="Refreshing standings" />}
          {onClose && (
            <Button type="button" variant="ghost" size="icon" aria-label="Close Crown standings" onClick={onClose}>
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
      </header>

      {isLoading ? (
        <div className="space-y-3" role="status" aria-label="Loading Crown standings">
          <div className="h-28 animate-pulse rounded-2xl bg-white/[0.05]" />
          <div className="h-16 animate-pulse rounded-xl bg-white/[0.04]" />
          <div className="h-20 animate-pulse rounded-2xl bg-white/[0.05]" />
        </div>
      ) : error && !standings ? (
        <div className="rounded-xl border border-red-400/20 bg-red-400/[0.06] p-4 text-center">
          <p className="text-sm text-red-200" role="alert">{error}</p>
          <Button type="button" variant="outline" className="mt-3" onClick={() => void loadStandings()}>
            Try again
          </Button>
        </div>
      ) : !standings?.top ? (
        <p className="py-8 text-center text-sm text-white/55">No Approved student is ranked yet.</p>
      ) : (
        <div className="space-y-4">
          {error && <p className="text-center text-[10px] text-amber-200/80" role="status">{error}</p>}

          <article className="rounded-2xl border border-amber-300/30 bg-gradient-to-br from-amber-300/[0.12] via-emerald-400/[0.05] to-transparent p-3 shadow-[0_0_30px_rgba(16,185,129,0.08)] sm:p-4">
            <div className="mb-2 flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-[0.14em] text-amber-200">
              <Crown className="h-3.5 w-3.5" />
              TOP 1 · CROWN HOLDER
            </div>
            <div className="flex items-center gap-3">
              <Avatar className="h-14 w-14 shrink-0 border-2 border-emerald-400 ring-2 ring-emerald-400/20 sm:h-16 sm:w-16">
                <AvatarImage src={standings.top.selfieUrl || undefined} alt="" />
                <AvatarFallback className="bg-[#1b2722] text-sm font-bold text-emerald-100">
                  {standings.top.username.slice(0, 2).toUpperCase()}
                </AvatarFallback>
              </Avatar>

              <div className="min-w-0 flex-1">
                <h3 className="truncate text-sm font-bold text-white sm:text-base">{standings.top.username}</h3>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                  <Metric icon={Award} label="LEVEL" value={standings.top.level} />
                  <Metric icon={Users} label="SQUAD" value={standings.top.squadCount} />
                </div>
              </div>

              <div className="shrink-0 text-right">
                <Coins className="ml-auto h-4 w-4 text-amber-200" />
                <p className="mt-0.5 text-2xl font-black leading-none tabular-nums text-amber-100 sm:text-3xl">
                  {standings.top.score}
                </p>
                <p className="text-[9px] font-bold tracking-wide text-amber-200/70">POINTS</p>
              </div>
            </div>
          </article>

          <section aria-label="Next two Crown contenders">
            <h3 className="mb-2 flex items-center gap-2 text-[9px] font-bold uppercase tracking-[0.15em] text-white/55">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              NEXT 2 · CHASING THE CROWN
            </h3>
            {standings.next.length > 0 ? (
              <ol className="space-y-1.5">
                {standings.next.map((contender) => (
                  <li
                    key={contender.id}
                    className="flex items-center gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.025] px-2.5 py-2"
                  >
                    <span className="w-5 shrink-0 text-center font-mono text-xs font-bold text-emerald-300">
                      #{contender.rank}
                    </span>
                    <Avatar className="h-8 w-8 shrink-0">
                      <AvatarImage src={contender.selfieUrl || undefined} alt="" />
                      <AvatarFallback className="bg-[#20252a] text-[10px] font-semibold text-white/80">
                        {contender.username.slice(0, 2).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-white">{contender.username}</p>
                      <div className="mt-0.5 flex items-center gap-2.5">
                        <Metric icon={Award} label="LEVEL" value={contender.level} />
                        <Metric icon={Users} label="SQUAD" value={contender.squadCount} />
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-sm font-bold tabular-nums text-white">{contender.score}</p>
                      <p className="text-[8px] text-white/40">POINTS</p>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="rounded-xl border border-white/[0.07] px-3 py-3 text-xs text-white/45">
                The Crown race is waiting for more Approved students.
              </p>
            )}
          </section>

          {standings.current ? (
            <article className="rounded-2xl border border-emerald-400/30 bg-gradient-to-br from-emerald-400/[0.12] to-emerald-400/[0.03] p-3 sm:p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-[9px] font-bold uppercase tracking-[0.15em] text-emerald-200">YOU</h3>
                <span className="rounded-lg border border-emerald-300/20 bg-emerald-300/10 px-2 py-1 font-mono text-xs font-bold text-emerald-100">
                  #{standings.current.rank}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <Avatar className="h-11 w-11 shrink-0 border border-emerald-300/60">
                  <AvatarImage src={standings.current.selfieUrl || undefined} alt="" />
                  <AvatarFallback className="bg-[#123027] text-xs font-bold text-emerald-100">
                    {standings.current.username.slice(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-white">{standings.current.username}</p>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                    <Metric icon={Award} label="LEVEL" value={standings.current.level} />
                    <Metric icon={Users} label="SQUAD" value={standings.current.squadCount} />
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-xl font-black leading-none tabular-nums text-emerald-100">
                    {standings.current.score}
                  </p>
                  <p className="mt-0.5 text-[8px] font-bold tracking-wide text-emerald-200/70">POINTS</p>
                </div>
              </div>
            </article>
          ) : (
            <p className="rounded-xl border border-white/[0.07] px-3 py-3 text-xs text-white/45">
              Your rank appears here after you are Approved.
            </p>
          )}

          {onClose && (
            <Button
              type="button"
              onClick={onClose}
              className="w-full bg-emerald-500 font-bold tracking-wide text-[#030506] hover:bg-emerald-400"
            >
              <Zap className="mr-2 h-4 w-4" />
              EARN POINTS
            </Button>
          )}
        </div>
      )}
    </section>
  )
}

function Metric({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Award
  label: string
  value: number
}) {
  return (
    <span className="inline-flex items-center gap-1 text-[9px] text-white/60">
      <Icon className="h-3 w-3 text-emerald-300" aria-hidden="true" />
      <span className="text-white/40">{label}</span>
      <span className="font-semibold tabular-nums text-white/85">{value}</span>
    </span>
  )
}
