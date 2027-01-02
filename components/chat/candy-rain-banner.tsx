'use client'

import { useCallback, useEffect, useState } from 'react'
import { Candy, LoaderCircle, Sparkles } from 'lucide-react'

type ActiveRain = {
  id: string
  sender: string
  senderLevel: number
  senderPoints: number
  senderRank: number | null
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
      if (!response.ok) throw new Error(payload.error || 'Could not load Candy Splash.')
      setRains(payload.rains ?? [])
      setError(null)
    } catch (loadError) {
      console.error('Could not load Candy Splash:', loadError)
      setError(loadError instanceof Error ? loadError.message : 'Could not load Candy Splash.')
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
        throw new Error(payload.error || 'This Candy Splash is no longer available.')
      }
      setRains((current) => current.filter((rain) => rain.id !== rainId))
      setNotice('Candy Splash caught! You and the leveling player each earned +1 point.')
      window.setTimeout(() => setNotice(null), 3500)
    } catch (claimError) {
      console.error('Could not catch Candy Splash:', claimError)
      setError(claimError instanceof Error ? claimError.message : 'Could not catch Candy Splash.')
      setRains((current) => current.filter((rain) => rain.id !== rainId))
    } finally {
      setClaimingId(null)
    }
  }

  if (rains.length === 0 && !notice && !error) return null

  return (
    <>
      {rains.map((rain) => {
        const remaining = secondsLeft(rain.expiresAt, now)
        if (remaining <= 0) return null
        const isClaiming = claimingId === rain.id

        return (
          <div
            key={rain.id}
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label="Candy Splash"
          >
            <button
              type="button"
              onClick={() => void catchRain(rain.id)}
              disabled={Boolean(claimingId)}
              className="relative w-[min(21rem,calc(100%-1.5rem))] overflow-hidden rounded-[1.75rem] border-2 border-amber-300/90 bg-gradient-to-b from-[#2a2208] via-[#17130a] to-[#080a08] p-5 text-center text-amber-100 shadow-[0_0_55px_rgba(251,191,36,0.28)] disabled:opacity-80"
              aria-label={`Catch Candy Splash from ${rain.sender}, ${remaining} seconds remaining`}
            >
              <div className="absolute inset-x-0 top-0 h-20 bg-amber-300/[0.08]" />
              <p className="relative text-lg font-black tracking-wide text-amber-200">CANDY SPLASH</p>
              <p className="relative mt-1 text-[10px] font-bold uppercase tracking-[0.16em] text-amber-100/70">
                Level-up celebration
              </p>

              <div className="relative mx-auto mt-5 grid h-16 w-16 place-items-center rounded-full border-2 border-amber-300/80 bg-amber-300/10 shadow-[0_0_24px_rgba(251,191,36,0.22)]">
                <Candy className="h-9 w-9 text-amber-200" />
                <Sparkles className="absolute -right-2 -top-2 h-5 w-5 text-yellow-200" />
              </div>

              <p className="relative mt-4 text-base font-black text-white">
                {rain.sender} reached Level {rain.senderLevel}
              </p>
              <p className="relative mt-1 text-sm font-bold text-amber-200">
                {rain.senderPoints} points
                {rain.senderRank ? ` · #${rain.senderRank} in Race` : ''}
              </p>

              <div className="relative mt-5 rounded-2xl border border-amber-300/25 bg-black/25 px-3 py-3">
                <p className="text-sm font-black text-amber-100">
                  {isClaiming ? 'CANDY CAUGHT!' : 'TAP TO CATCH · +1 PT'}
                </p>
                <div className="mx-auto mt-3 grid h-14 w-14 place-items-center rounded-full border-2 border-amber-300/70 bg-amber-300/10 font-mono text-xl font-black text-amber-100">
                  {isClaiming ? <LoaderCircle className="h-5 w-5 animate-spin" /> : `${remaining}s`}
                </div>
              </div>
            </button>
          </div>
        )
      })}

      {notice && (
        <p className="fixed bottom-20 left-1/2 z-[95] -translate-x-1/2 rounded-lg border border-emerald-400/25 bg-[#07130f]/95 px-3 py-2 text-center text-[10px] font-semibold text-emerald-200" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="fixed bottom-20 left-1/2 z-[95] -translate-x-1/2 rounded-lg border border-red-400/20 bg-[#160909]/95 px-3 py-2 text-center text-[10px] text-red-200" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
