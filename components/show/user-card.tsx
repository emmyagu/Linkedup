'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ArrowLeft, ArrowLeftRight, ArrowRight, Candy, Check, Crown, MapPin, MessageCircle, Music2, Store, User, Users } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { EventUser } from '@/lib/types'
import { getSavedUserName } from '@/lib/utils/user-names'

type ProfileStats = {
  level: number
  score: number
  squadCount: number
}

type UserMood = {
  vibeTag: string
  durationSeconds: number
  audioUrl: string
}

interface SelfieImageProps {
  src: string | null | undefined
  alt: string
  className?: string
  fallbackClassName?: string
}

export function SelfieImage({ src, alt, className, fallbackClassName }: SelfieImageProps) {
  const [mediaFailed, setMediaFailed] = useState(false)
  const [retryCount, setRetryCount] = useState(0)
  const [isLoaded, setIsLoaded] = useState(false)
  const [retryPending, setRetryPending] = useState(false)

  const raw = (src || '').trim()

  // Render/Supabase robustness:
  // - If src is already an absolute URL => use it.
  // - If src looks like a Supabase storage path (e.g. "selfies/<...>/<file>.jpg"),
  //   convert it to a public URL using NEXT_PUBLIC_SUPABASE_URL.
  const selfieUrl = (() => {
    if (!raw) return ''
    if (/^https?:\/\//i.test(raw)) return raw

    // normalize: allow both with and without leading slash
    const path = raw.startsWith('/') ? raw.slice(1) : raw
    if (!path.startsWith('selfies/')) return raw

    const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim()
    if (!supabaseUrl) return raw

    // prevent duplicated slashes
    return `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/public/${path}`
  })()
  const isVideo = /\.(webm|mp4)(?:[?#]|$)/i.test(selfieUrl)
  const imageUrl = (() => {
    if (isVideo) return selfieUrl

    try {
      const url = new URL(selfieUrl)
      if (/\/storage\/v1\/object\/public\//.test(url.pathname)) {
        url.searchParams.set('width', '512')
        url.searchParams.set('height', '512')
        url.searchParams.set('resize', 'cover')
        url.searchParams.set('quality', '75')
      }
      return url.toString()
    } catch {
      return selfieUrl
    }
  })()

  useEffect(() => {
    setMediaFailed(false)
    setRetryCount(0)
    setIsLoaded(false)
    setRetryPending(false)
  }, [selfieUrl])

  useEffect(() => {
    if (!retryPending) return

    let timeoutId: number | undefined
    const retry = () => {
      timeoutId = window.setTimeout(() => {
        setRetryCount((count) => count + 1)
        setRetryPending(false)
      }, Math.min(1000 * 2 ** retryCount, 8000))
    }

    if (navigator.onLine) {
      retry()
    } else {
      window.addEventListener('online', retry, { once: true })
    }

    return () => {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId)
      window.removeEventListener('online', retry)
    }
  }, [retryCount, retryPending])

  const showFallback = mediaFailed || selfieUrl.length === 0

  function handleMediaError() {
    setIsLoaded(false)
    if (retryCount < 3) {
      setRetryPending(true)
    } else {
      setMediaFailed(true)
    }
  }

  const retryUrl = retryCount === 0
    ? imageUrl
    : `${imageUrl}${imageUrl.includes('?') ? '&' : '?'}retry=${retryCount}`

  function retryImage() {
    setIsLoaded(false)
    setRetryPending(false)
    setRetryCount(0)
    setMediaFailed(false)
  }

  if (showFallback) {
    return (
      <div
        className={`relative ${fallbackClassName || 'w-full h-full flex items-center justify-center bg-gradient-to-br from-muted to-muted-foreground/10'}`}
      >
        <User className="h-10 w-10 text-muted-foreground" />
        {selfieUrl && (
          <button
            type="button"
            className="absolute bottom-1 rounded bg-background/80 px-2 py-1 text-[10px] text-foreground"
            onClick={(event) => {
              event.stopPropagation()
              retryImage()
            }}
            aria-label={`Retry loading ${alt}'s photo`}
          >
            Retry
          </button>
        )}
      </div>
    )
  }

  if (isVideo) {
    return (
      <div className="relative h-full w-full overflow-hidden">
        {!isLoaded && (
          <div
            className="absolute inset-0 animate-pulse bg-gradient-to-br from-muted to-muted-foreground/10"
            aria-hidden="true"
          />
        )}
        <video
          key={retryUrl}
          src={retryUrl}
          autoPlay
          loop
          muted
          playsInline
          className={className || 'w-full h-full object-cover'}
          onLoadedData={() => setIsLoaded(true)}
          onError={handleMediaError}
        />
      </div>
    )
  }

  return (
    <div className="relative h-full w-full overflow-hidden">
      {!isLoaded && (
        <div
          className="absolute inset-0 animate-pulse bg-gradient-to-br from-muted to-muted-foreground/10"
          aria-hidden="true"
        />
      )}
      <img
        key={`${selfieUrl}-${retryCount}`}
        src={retryUrl}
        alt={alt}
        className={className || 'w-full h-full object-cover'}
        loading="lazy"
        decoding="async"
        onLoad={() => {
          setIsLoaded(true)
          setRetryPending(false)
        }}
        onError={handleMediaError}
      />
    </div>
  )
}

interface UserCardProps {
  user: EventUser
  eventId: string
  viewerUserId: string
  sessionToken: string
  onChat: () => void
  onPass: () => void
  onOpenMood: () => void
  onOpenStore: () => void
  onOpenCrown: () => void
  onOpenSquad: () => void
  squadCount: number
  unreadSocialCount?: number
  unreadStoreCount?: number
  crownBadgeActive?: boolean
  canChat: boolean
  canGiveStay: boolean
  canReclaimStay: boolean
  isStayActionPending: boolean
  onGiveStay: () => Promise<void>
  onReclaimStay: () => Promise<void>
}

export function UserCard({
  user,
  eventId,
  viewerUserId,
  sessionToken,
  onChat,
  onPass,
  onOpenMood,
  onOpenStore,
  onOpenCrown,
  onOpenSquad,
  squadCount,
  unreadSocialCount = 0,
  unreadStoreCount = 0,
  crownBadgeActive = false,
  canChat,
  canGiveStay,
  canReclaimStay,
  isStayActionPending,
  onGiveStay,
  onReclaimStay,
}: UserCardProps) {
  const [isProfileOpen, setIsProfileOpen] = useState(false)
  const [isProfileLoading, setIsProfileLoading] = useState(false)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [profileStats, setProfileStats] = useState<ProfileStats | null>(null)
  const [mood, setMood] = useState<UserMood | null>(null)
  const [stayError, setStayError] = useState<string | null>(null)
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null)
  const isCreator = Boolean(user.candy_completed_at)
  const hasStay = Boolean(user.stay_granted_at || user.stay_earned_at)
  const isOnline = user.is_active && !user.last_seen
  const isApproved = user.is_approved === true && user.guest_state === 'approved'
  const displayName = getSavedUserName(eventId, viewerUserId, user.id, user.username)
  const userStatus = isOnline
    ? 'Online'
    : user.last_seen
      ? `Last seen ${new Date(user.last_seen).toLocaleTimeString()}`
      : 'Offline'
  const profileStatus = isApproved ? 'APPROVED' : hasStay ? 'GUEST · STAY' : 'GUEST'

  useEffect(() => {
    if (!isProfileOpen) return
    let cancelled = false

    async function loadProfileDetails() {
      setIsProfileLoading(true)
      setProfileError(null)
      const headers = { 'x-event-session-token': sessionToken }
      const profileUrl = new URL(`/api/events/${eventId}/crown`, window.location.origin)
      profileUrl.searchParams.set('userId', viewerUserId)
      profileUrl.searchParams.set('profileUserId', user.id)

      try {
        const [profileResponse, moodResponse] = await Promise.all([
          fetch(profileUrl, { headers, cache: 'no-store' }),
          fetch(`/api/events/${eventId}/moods?ownerId=${encodeURIComponent(user.id)}`, {
            headers,
            cache: 'no-store',
          }),
        ])
        const profilePayload = await profileResponse.json() as {
          profile?: ProfileStats | null
          error?: string
        }
        const moodPayload = await moodResponse.json() as {
          moods?: Array<UserMood>
          error?: string
        }
        if (!profileResponse.ok) {
          throw new Error(profilePayload.error || 'Could not load profile stats.')
        }
        if (!moodResponse.ok || !Array.isArray(moodPayload.moods)) {
          throw new Error(moodPayload.error || 'Could not load this profile’s MOOD.')
        }
        if (cancelled) return
        setProfileStats(profilePayload.profile ?? null)
        setMood(moodPayload.moods[0] ?? null)
      } catch (loadError) {
        if (cancelled) return
        console.error('Could not load live profile details:', loadError)
        setProfileError(loadError instanceof Error ? loadError.message : 'Could not load live profile details.')
      } finally {
        if (!cancelled) setIsProfileLoading(false)
      }
    }

    void loadProfileDetails()
    return () => {
      cancelled = true
    }
  }, [eventId, isProfileOpen, sessionToken, user.id, viewerUserId])

  function openProfile() {
    setProfileStats(null)
    setMood(null)
    setProfileError(null)
    setIsProfileLoading(true)
    setIsProfileOpen(true)
  }

  function handleTouchStart(event: React.TouchEvent<HTMLDivElement>) {
    const touch = event.changedTouches[0]
    swipeStartRef.current = { x: touch.clientX, y: touch.clientY }
  }

  function handleTouchEnd(event: React.TouchEvent<HTMLDivElement>) {
    const start = swipeStartRef.current
    swipeStartRef.current = null
    if (!start) return
    const touch = event.changedTouches[0]
    const deltaX = touch.clientX - start.x
    const deltaY = touch.clientY - start.y
    if (Math.abs(deltaX) < 70 || Math.abs(deltaX) < Math.abs(deltaY)) return
    if (deltaX < 0) onPass()
    else if (canChat) onChat()
  }

  return (
    <div
      className="flex h-full items-center justify-center px-3 py-4 sm:px-6 sm:py-6"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => {
        swipeStartRef.current = null
      }}
    >
      <div className="w-full max-w-sm space-y-2.5">
        <div className="rounded-[1.75rem] border border-white/10 bg-gradient-to-b from-[#101719] via-[#080b0c] to-[#050708] p-3 shadow-[0_24px_70px_rgba(0,0,0,0.45)] sm:p-4">
        <div className="mb-2 space-y-1.5 text-center">
          <h2 className="max-w-full truncate text-xl font-bold tracking-tight text-white sm:text-2xl">
            {displayName}
          </h2>
          <div className="mx-auto inline-flex max-w-full items-center gap-1 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2.5 py-1 text-[9px] font-semibold text-emerald-300">
            {isApproved ? <Check className="size-3 shrink-0" /> : <User className="size-3 shrink-0" />}
            <span className="truncate">{profileStatus}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={openProfile}
          aria-label={`View ${displayName}'s profile`}
          className="relative mx-auto block aspect-square w-full max-w-56 overflow-hidden rounded-full bg-[#07130f] shadow-[0_0_34px_rgba(0,255,140,0.25)] ring-[3px] ring-emerald-400 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200 sm:max-w-64"
        >
          <SelfieImage
            src={user.selfie_url}
            alt={displayName}
            className="h-full w-full rounded-full object-cover"
          />
          {isOnline && (
            <span className="absolute bottom-2.5 right-2.5 size-4 rounded-full border-[3px] border-[#07130f] bg-emerald-400" aria-label="Online" />
          )}
          {isCreator && (
            <Candy className="absolute left-1/2 top-3 h-7 w-7 -translate-x-1/2 text-emerald-200 drop-shadow-[0_0_8px_rgba(16,185,129,0.9)]" />
          )}
        </button>

        <div className="mt-3 space-y-2.5 text-center sm:mt-3">
          <div className="flex items-center justify-center gap-4 text-[10px] font-medium tracking-wide text-white/55">
            <span className="inline-flex items-center gap-1">
              <ArrowLeft className="size-3.5" />
              Swipe to Pass
            </span>
            <span className="inline-flex items-center gap-1">
              Swipe to Chat
              <ArrowRight className="size-3.5" />
            </span>
          </div>

          <div className="flex justify-center gap-2">
            <Button
              type="button"
              onClick={onOpenMood}
              className="h-8 rounded-full px-5 bg-gradient-to-r from-emerald-500 to-green-400 text-[10px] font-bold text-black shadow-[0_0_18px_rgba(16,185,129,0.2)] hover:brightness-110 sm:h-9 sm:px-6 sm:text-xs"
            >
              <Music2 className="size-3.5" />
              MOOD
            </Button>
            <Button
              type="button"
              onClick={onOpenStore}
              className="h-10 rounded-full border border-emerald-200/30 bg-gradient-to-r from-emerald-500 to-green-400 px-6 text-xs font-black text-black shadow-[0_0_24px_rgba(16,185,129,0.38)] hover:brightness-110 sm:h-11 sm:px-8 sm:text-sm"
            >
              <Store className="size-3.5" />
              STORE
            </Button>
          </div>

          {(canGiveStay || canReclaimStay) && !isApproved && (
            <div className="space-y-2">
              {canGiveStay && !user.stay_granted_at && !user.stay_earned_at && (
                <Button
                  type="button"
                  disabled={isStayActionPending}
                  onClick={async () => {
                    setStayError(null)
                    try {
                      await onGiveStay()
                    } catch (actionError) {
                      setStayError(actionError instanceof Error ? actionError.message : 'Could not give STAY.')
                    }
                  }}
                  className="h-9 w-full rounded-xl bg-emerald-400 font-bold text-[#03100a] hover:bg-emerald-300"
                >
                  {isStayActionPending ? 'Giving STAY…' : 'Give STAY'}
                </Button>
              )}
              {canReclaimStay && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={isStayActionPending || Boolean(user.stay_locked_at)}
                  onClick={async () => {
                    setStayError(null)
                    try {
                      await onReclaimStay()
                    } catch (actionError) {
                      setStayError(actionError instanceof Error ? actionError.message : 'Could not reclaim STAY.')
                    }
                  }}
                  className="h-9 w-full rounded-xl border-amber-300/25 text-amber-200 hover:bg-amber-300/10"
                >
                  {user.stay_locked_at
                    ? 'STAY locked by Candy Swap'
                    : isStayActionPending
                      ? 'Reclaiming STAY…'
                      : 'Reclaim STAY'}
                </Button>
              )}
              {stayError && <p className="text-xs text-red-300" role="alert">{stayError}</p>}
            </div>
          )}

        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 text-left">
          <button
            type="button"
            onClick={onOpenCrown}
          className="relative min-w-0 min-h-[76px] rounded-xl border border-amber-300/25 bg-gradient-to-br from-amber-500/20 to-yellow-500/5 p-3 text-left transition-colors hover:border-amber-200/50 hover:bg-amber-400/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 sm:min-h-20 sm:p-3.5"
          >
          {crownBadgeActive && (
            <span className="absolute right-2 top-2 grid h-6 w-6 place-items-center rounded-full border-2 border-[#07130f] bg-amber-300 text-[#07130f]">
              <ArrowLeftRight className="h-3 w-3" />
            </span>
          )}
            <div className="flex items-center gap-1.5 text-amber-200">
              <Crown className="size-4 shrink-0 sm:size-[18px]" />
              <span className="text-[11px] font-bold tracking-wide sm:text-xs">CROWN</span>
            </div>
            <p className="mt-1 truncate text-[10px] text-white/60 sm:text-[11px]">Tap to see race</p>
          </button>
          <button
            type="button"
            onClick={onOpenSquad}
            className="relative min-w-0 min-h-[76px] rounded-xl border border-emerald-400/25 bg-gradient-to-br from-emerald-500/20 to-green-500/5 p-3 text-left transition-colors hover:border-emerald-300/50 hover:bg-emerald-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 sm:min-h-20 sm:p-3.5"
          >
            {unreadSocialCount > 0 && (
              <span className="absolute right-2 top-2 grid h-6 min-w-6 place-items-center rounded-full border-2 border-[#07130f] bg-red-500 px-1 text-[10px] font-black text-white">
                {unreadSocialCount > 99 ? '99+' : unreadSocialCount}
              </span>
            )}
            <div className="flex items-center gap-1.5 text-emerald-200">
              <Users className="size-4 shrink-0 sm:size-[18px]" />
              <span className="text-[11px] font-bold tracking-wide sm:text-xs">SQUAD</span>
            </div>
            <p className="mt-1 truncate text-[10px] text-white/60 sm:text-[11px]">
              {squadCount ? `${squadCount} active chats` : 'Tap to see chats'}
            </p>
          </button>
        </div>
      </div>

      <Dialog open={isProfileOpen} onOpenChange={setIsProfileOpen}>
        <DialogContent className="max-h-[85dvh] w-[calc(100%-1.5rem)] max-w-sm overflow-y-auto rounded-3xl border-white/10 bg-[#100d15] p-4 text-white sm:p-5">
          <DialogHeader className="sr-only">
            <DialogTitle>{displayName}</DialogTitle>
            <DialogDescription>Live profile details for {displayName}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center text-center">
            <div className="h-20 w-20 overflow-hidden rounded-full ring-[3px] ring-emerald-400 shadow-[0_0_26px_rgba(16,185,129,0.45)]">
              <SelfieImage
                src={user.selfie_url}
                alt={displayName}
                className="h-full w-full object-cover"
              />
            </div>
            <h2 className="mt-2 text-lg font-bold">{displayName}</h2>
            <Badge className="mt-1 border-emerald-400/25 bg-emerald-400/10 text-[10px] text-emerald-300 hover:bg-emerald-400/10">
              {profileStatus}
            </Badge>
          </div>

          {isProfileLoading && (
            <div className="flex items-center justify-center gap-2 py-4 text-xs text-white/55" role="status">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-emerald-300" />
              Loading live profile details
            </div>
          )}
          {profileError && <p className="text-center text-xs text-red-300" role="alert">{profileError}</p>}

          {profileStats && (
            <div className="grid grid-cols-3 gap-1.5">
              <ProfileStat label="Level" value={profileStats.level} accent="text-fuchsia-300" />
              <ProfileStat label="Points" value={`${profileStats.score} pts`} accent="text-amber-300" />
              <ProfileStat label="SQUAD" value={profileStats.squadCount} accent="text-emerald-300" />
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5">
            {user.location && <ProfileStat label="Campus" value={user.location} accent="text-emerald-300" />}
            <ProfileStat label="Status" value={userStatus} accent={isOnline ? 'text-emerald-300' : 'text-white/70'} />
            {mood && <ProfileStat label="MOOD" value={mood.vibeTag} accent="text-fuchsia-300" />}
          </div>

          {mood && (
            <div className="space-y-2 rounded-xl border border-fuchsia-400/20 bg-fuchsia-400/[0.06] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Music2 className="h-4 w-4 shrink-0 text-fuchsia-300" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold">Voice Note</p>
                    <p className="text-[10px] text-white/45">{mood.durationSeconds}s · {mood.vibeTag}</p>
                  </div>
                </div>
              </div>
              <audio
                controls
                preload="none"
                src={mood.audioUrl}
                className="h-9 w-full"
                aria-label={`${displayName}'s MOOD voice note`}
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setIsProfileOpen(false)}>
              Close
            </Button>
            <Button
              type="button"
              onClick={() => {
                setIsProfileOpen(false)
                if (canChat) onChat()
              }}
              disabled={!canChat}
              className="bg-emerald-500 text-black hover:bg-emerald-400"
            >
              <MessageCircle className="mr-1.5 h-4 w-4" />
              Chat
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function ProfileStat({ label, value, accent }: { label: string; value: string | number; accent: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-white/5 bg-white/[0.035] px-2 py-2 text-center">
      <p className="text-[9px] text-white/45">{label}</p>
      <p className={`mt-0.5 break-words text-xs font-semibold ${accent}`}>{value}</p>
    </div>
  )
}
