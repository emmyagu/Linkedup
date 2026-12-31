'use client'

import { useCallback, useEffect, useState } from 'react'
import { Candy, LoaderCircle, Sparkles } from 'lucide-react'

type ActiveRain = {
  id: string
  sender: string
  expiresAt: string
}

type CandyRainBannerProps = {
  eventId: string
  eventUserId: string
  sessionToken: string
}

function secondsLeft(expiresAt: string, now: number) {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000))
}

export function CandyRainBanner({
  eventId,
  eventUserId,
  sessionToken,
}: CandyRainBannerProps) {
  const [rains, setRains] = useState<ActiveRain[]>([])
  const [now, setNow] = useState(Date.now())
  const [claimingId, setClaimingId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadRains = useCallback(async () => {
    try {
      const response = await fetch(`/api/events/${eventId}/candy-rain`, {
        headers: {
          'x-event-session-token': sessionToken,
          'x-event-user-id': eventUserId,
        },
        cache: 'no-store',
      })
      const payload = await response.json() as { rains?: ActiveRain[]; error?: string }
      if (!response.ok) throw new Error(payload.error || 'Could not load Candy Rain.')
      setRains(payload.rains ?? [])
      setError(null)
    } catch (loadError) {
      console.error('Could not load Candy Rain:', loadError)
      setError(loadError instanceof Error ? loadError.message : 'Could not load Candy Rain.')
    }
  }, [eventId, eventUserId, sessionToken])

  useEffect(() => {
    void loadRains()
    const pollId = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadRains()
    }, 1000)
    const clockId = window.setInterval(() => setNow(Date.now()), 100)
    return () => {
      window.clearInterval(pollId)
      window.clearInterval(clockId)
    }
  }, [loadRains])

  useEffect(() => {
    setRains((current) => current.filter((rain) => secondsLeft(rain.expiresAt, now) > 0))
  }, [now])

  async function catchRain(rainId: string) {
    if (claimingId) return
    setClaimingId(rainId)
    setError(null)
    try {
      const response = await fetch(`/api/events/${eventId}/candy-rain`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-event-session-token': sessionToken,
          'x-event-user-id': eventUserId,
        },
        body: JSON.stringify({ rainId }),
      })
      const payload = await response.json() as { claimed?: boolean; error?: string }
      if (!response.ok || !payload.claimed) {
        throw new Error(payload.error || 'This Candy Rain is no longer available.')
      }
      setRains((current) => current.filter((rain) => rain.id !== rainId))
      setNotice('Candy Rain caught! You and your partner each earned +1 point.')
      window.setTimeout(() => setNotice(null), 3500)
    } catch (claimError) {
      console.error('Could not catch Candy Rain:', claimError)
      setError(claimError instanceof Error ? claimError.message : 'Could not catch Candy Rain.')
      setRains((current) => current.filter((rain) => rain.id !== rainId))
    } finally {
      setClaimingId(null)
    }
  }

  if (rains.length === 0 && !notice && !error) return null

  return (
    <aside className="shrink-0 space-y-1.5 px-3 pt-2" aria-live="polite">
      {rains.map((rain) => {
        const remaining = secondsLeft(rain.expiresAt, now)
        if (remaining <= 0) return null
        const isClaiming = claimingId === rain.id

        return (
          <button
            key={rain.id}
            type="button"
            onClick={() => void catchRain(rain.id)}
            disabled={Boolean(claimingId)}
            className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-gradient-to-r from-amber-500/20 via-yellow-500/10 to-amber-500/20 px-3 py-2 text-left text-amber-100 shadow-[0_0_20px_rgba(245,158,11,0.12)] transition hover:border-amber-300/70 hover:bg-amber-400/20 disabled:opacity-70 sm:px-4"
            aria-label={`Catch Candy Rain from ${rain.sender}, ${remaining} seconds remaining`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span className="relative grid h-7 w-7 shrink-0 place-items-center rounded-full bg-amber-300/15 text-amber-200">
                <Candy className="h-4 w-4" />
                <Sparkles className="absolute -right-1 -top-1 h-3 w-3 text-yellow-200" />
              </span>
              <span className="min-w-0">
                <span className="block text-[10px] font-extrabold tracking-wide sm:text-xs">
                  CANDY RAIN
                </span>
                <span className="block truncate text-[9px] text-amber-100/70 sm:text-[10px]">
                  {rain.sender} sent a candy · tap to catch
                </span>
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-amber-300/15 px-2 py-1 font-mono text-[10px] font-bold tabular-nums text-amber-200">
              {isClaiming ? <LoaderCircle className="h-3 w-3 animate-spin" /> : <>{remaining}s · +1</>}
            </span>
          </button>
        )
      })}

      {notice && (
        <p className="rounded-lg border border-emerald-400/25 bg-emerald-400/10 px-3 py-2 text-center text-[10px] font-semibold text-emerald-200" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="rounded-lg border border-red-400/20 bg-red-400/10 px-3 py-2 text-center text-[10px] text-red-200" role="alert">
          {error}
        </p>
      )}
    </aside>
  )
}
