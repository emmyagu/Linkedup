'use client'

import { useCallback, useEffect, useState } from 'react'
import Image from 'next/image'
import {
  Award,
  Candy,
  Clock3,
  Coins,
  Copy,
  Crown,
  Lock,
  Link2,
  LoaderCircle,
  MapPin,
  Music2,
  Share2,
  ShieldCheck,
  Store,
  Trash2,
  Users,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SelfieImage } from '@/components/show/user-card'
import type { Event, EventUser, UserSession } from '@/lib/types'

type Mood = {
  id: string
  vibeTag: string
  durationSeconds: number
  audioUrl: string
}

type StoreItem = {
  id: string
  name: string
  price: string
  photoUrl: string
}

type AdminProfile = {
  title: string
  location: string
}

export function MeDashboard({
  event,
  user,
  session,
  squadCount,
  guestRemainingSeconds,
  hasStay,
  onOpenProfile,
  onOpenMood,
  onOpenStore,
  onOpenSquad,
  onOpenCrown,
}: {
  event: Event
  user: EventUser
  session: UserSession
  squadCount: number
  guestRemainingSeconds: number | null
  hasStay: boolean
  onOpenProfile: () => void
  onOpenMood: () => void
  onOpenStore: () => void
  onOpenSquad: () => void
  onOpenCrown: () => void
}) {
  const [mood, setMood] = useState<Mood | null>(null)
  const [storeItems, setStoreItems] = useState<StoreItem[]>([])
  const [isLoadingContent, setIsLoadingContent] = useState(true)
  const [contentError, setContentError] = useState<string | null>(null)
  const [passLink, setPassLink] = useState<string | null>(null)
  const [passLinkExpiresAt, setPassLinkExpiresAt] = useState<number | null>(null)
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null)
  const [now, setNow] = useState(Date.now())
  const [isGeneratingLink, setIsGeneratingLink] = useState(false)
  const [passLinkError, setPassLinkError] = useState<string | null>(null)
  const [busyItemId, setBusyItemId] = useState<string | null>(null)
  const [isDeletingMood, setIsDeletingMood] = useState(false)
  const [adminProfile, setAdminProfile] = useState<AdminProfile | null>(null)
  const [adminProfileError, setAdminProfileError] = useState<string | null>(null)

  const isApproved = user.is_approved === true && user.guest_state === 'approved'
  const isCreator = Boolean(user.candy_completed_at)
  const level = user.candy_level ?? 1
  const score = user.candy_score ?? 0
  const cooldownSeconds = cooldownUntil ? Math.max(0, Math.ceil((cooldownUntil - now) / 1000)) : 0
  const passLinkSeconds = passLinkExpiresAt ? Math.max(0, Math.ceil((passLinkExpiresAt - now) / 1000)) : 0

  const loadContent = useCallback(async () => {
    setIsLoadingContent(true)
    try {
      const headers = { 'x-event-session-token': session.sessionToken }
      const [moodResponse, storeResponse] = await Promise.all([
        fetch(`/api/events/${event.id}/moods?ownerId=${encodeURIComponent(user.id)}`, {
          headers,
          cache: 'no-store',
        }),
        fetch(`/api/events/${event.id}/store-items?ownerId=${encodeURIComponent(user.id)}`, {
          headers,
          cache: 'no-store',
        }),
      ])
      const [moodPayload, storePayload] = await Promise.all([
        moodResponse.json() as Promise<{ moods?: Mood[]; error?: string }>,
        storeResponse.json() as Promise<{ items?: StoreItem[]; error?: string }>,
      ])
      if (!moodResponse.ok || !Array.isArray(moodPayload.moods)) {
        throw new Error(moodPayload.error || 'Could not load your MOOD.')
      }
      if (!storeResponse.ok || !Array.isArray(storePayload.items)) {
        throw new Error(storePayload.error || 'Could not load your STORE.')
      }
      setMood(moodPayload.moods[0] ?? null)
      setStoreItems(storePayload.items)
      setContentError(null)
    } catch (loadError) {
      console.error('Could not load ME dashboard content:', loadError)
      setContentError(loadError instanceof Error ? loadError.message : 'Could not load your ME content.')
    } finally {
      setIsLoadingContent(false)
    }
  }, [event.id, session.sessionToken, user.id])

  useEffect(() => {
    void loadContent()
  }, [loadContent])

  useEffect(() => {
    if (user.event_role !== 'ambassador') {
      setAdminProfile(null)
      setAdminProfileError(null)
      return
    }

    let cancelled = false

    async function loadAdminProfile() {
      try {
        const response = await fetch('/api/events/admission/directory', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            eventId: event.id,
            eventUserId: session.eventUserId,
            sessionToken: session.sessionToken,
          }),
          cache: 'no-store',
        })
        const payload = await response.json() as {
          ambassadors?: Array<{ id: string; title: string; location: string }>
          error?: string
        }
        if (!response.ok) {
          throw new Error(payload.error || 'Could not load your admin title and location.')
        }

        const entry = payload.ambassadors?.find((ambassador) => ambassador.id === user.id)
        if (!entry) throw new Error('Your admin title and location could not be found.')
        if (!cancelled) {
          setAdminProfile({ title: entry.title, location: entry.location })
          setAdminProfileError(null)
        }
      } catch (loadError) {
        if (cancelled) return
        console.error('Could not load admin profile details:', loadError)
        setAdminProfileError(
          loadError instanceof Error ? loadError.message : 'Could not load your admin title and location.',
        )
      }
    }

    void loadAdminProfile()
    return () => {
      cancelled = true
    }
  }, [event.id, session.eventUserId, session.sessionToken, user.event_role, user.id])

  useEffect(() => {
    if (!cooldownUntil && !passLinkExpiresAt) return
    const timerId = window.setInterval(() => {
      const currentTime = Date.now()
      setNow(currentTime)
      if (
        (!cooldownUntil || currentTime >= cooldownUntil)
        && (!passLinkExpiresAt || currentTime >= passLinkExpiresAt)
      ) {
        window.clearInterval(timerId)
      }
    }, 1000)
    return () => window.clearInterval(timerId)
  }, [cooldownUntil, passLinkExpiresAt])

  async function generatePassLink() {
    if (isGeneratingLink || cooldownSeconds > 0) return
    setIsGeneratingLink(true)
    setPassLinkError(null)
    try {
      const response = await fetch('/api/events/admission/linkup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: event.id,
          eventUserId: session.eventUserId,
          sessionToken: session.sessionToken,
        }),
        cache: 'no-store',
      })
      const payload = await response.json() as {
        url?: string
        expiresAt?: string
        cooldownSeconds?: number
        error?: string
      }
      if (!response.ok || !payload.url || !payload.expiresAt) {
        throw new Error(payload.error || 'Could not create a PASS LINK.')
      }
      const absoluteUrl = new URL(payload.url, window.location.origin).toString()
      setPassLink(absoluteUrl)
      setPassLinkExpiresAt(Date.parse(payload.expiresAt))
      setCooldownUntil(Date.now() + (payload.cooldownSeconds ?? 30) * 1000)

      try {
        if (navigator.share) {
          await navigator.share({ title: 'CampusConnect PASS LINK', url: absoluteUrl })
        } else {
          await navigator.clipboard.writeText(absoluteUrl)
        }
      } catch (shareError) {
        if (!(shareError instanceof DOMException && shareError.name === 'AbortError')) {
          console.error('PASS LINK created but could not be shared:', shareError)
          setPassLinkError('PASS LINK created. Use Copy to share it.')
        }
      }
    } catch (linkError) {
      console.error('Could not create PASS LINK:', linkError)
      setPassLinkError(linkError instanceof Error ? linkError.message : 'Could not create a PASS LINK.')
    } finally {
      setIsGeneratingLink(false)
    }
  }

  async function copyPassLink() {
    if (!passLink) return
    try {
      await navigator.clipboard.writeText(passLink)
      setPassLinkError(null)
    } catch (copyError) {
      console.error('Could not copy PASS LINK:', copyError)
      setPassLinkError('Could not copy the PASS LINK. Check clipboard permissions and try again.')
    }
  }

  async function removeMood() {
    if (!mood || isDeletingMood) return
    setIsDeletingMood(true)
    setContentError(null)
    try {
      const response = await fetch(`/api/events/${event.id}/moods`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'x-event-session-token': session.sessionToken,
        },
        body: JSON.stringify({ moodId: mood.id }),
      })
      const payload = await response.json() as { error?: string; removed?: boolean }
      if (payload.removed) setMood(null)
      if (!response.ok) throw new Error(payload.error || 'Could not remove your MOOD.')
    } catch (removeError) {
      console.error('Could not remove MOOD from ME:', removeError)
      setContentError(removeError instanceof Error ? removeError.message : 'Could not remove your MOOD.')
    } finally {
      setIsDeletingMood(false)
    }
  }

  async function removeStoreItem(itemId: string) {
    if (busyItemId) return
    setBusyItemId(itemId)
    setContentError(null)
    try {
      const response = await fetch(`/api/events/${event.id}/store-items`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'x-event-session-token': session.sessionToken,
        },
        body: JSON.stringify({ itemId }),
      })
      const payload = await response.json() as { error?: string }
      if (!response.ok) throw new Error(payload.error || 'Could not remove this STORE item.')
      setStoreItems((current) => current.filter((item) => item.id !== itemId))
    } catch (removeError) {
      console.error('Could not remove STORE item from ME:', removeError)
      setContentError(removeError instanceof Error ? removeError.message : 'Could not remove this STORE item.')
    } finally {
      setBusyItemId(null)
    }
  }

  const formatCountdown = (seconds: number) => {
    const minutes = Math.floor(seconds / 60)
    return `${minutes}:${String(seconds % 60).padStart(2, '0')}`
  }

  return (
    <section className="scrollbar-hidden min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 sm:px-5 sm:py-5">
      <div className="mx-auto w-full max-w-2xl space-y-3">
        <header className="flex items-center justify-between px-1">
          <h1 className="text-xl font-black tracking-tight">ME<span className="text-emerald-300">.</span></h1>
          <p className="truncate text-[10px] text-white/45">{event.show_name}</p>
        </header>

        {!isApproved && hasStay && (
          <div className="rounded-xl border border-emerald-400/25 bg-emerald-400/[0.08] p-3 text-xs text-emerald-100">
            STAY secured · your Guest timer no longer applies.
          </div>
        )}
        {!isApproved && !hasStay && guestRemainingSeconds !== null && (
          <div className="flex items-center justify-between rounded-xl border border-red-500/25 bg-red-500/10 p-3 text-xs text-red-200">
            <span>GUEST · time left to stay</span>
            <span className="font-mono font-bold tabular-nums">
              {formatCountdown(guestRemainingSeconds)}
            </span>
          </div>
        )}

        <article className="rounded-2xl border border-white/10 bg-[#111518] p-3.5 shadow-lg sm:p-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onOpenProfile}
              className="h-16 w-16 shrink-0 overflow-hidden rounded-full ring-2 ring-emerald-400/80 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300/40"
              aria-label={`Open ${user.username}'s profile`}
            >
              <SelfieImage
                src={user.selfie_url}
                alt={user.username}
                className="h-full w-full object-cover"
              />
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h2 className="truncate text-base font-bold">{adminProfile?.title ?? user.username}</h2>
                {!adminProfile && isApproved && <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-300" />}
              </div>
              <p className="mt-1 truncate text-[10px] text-emerald-200">
                {adminProfile
                  ? adminProfile.location
                  : isApproved
                    ? 'APPROVED'
                    : hasStay
                      ? 'STAY'
                      : 'GUEST'}
              </p>
              <p className="mt-1 flex items-center gap-1 truncate text-[10px] text-white/45">
                <MapPin className="h-3 w-3 shrink-0" />
                {event.show_name} · {isCreator ? 'Creator' : 'Complete a Candy set to unlock Creator'}
              </p>
              {isApproved && (
                <p className="mt-1 text-[9px] text-emerald-200/75">
                  {user.stay_gifts_remaining ?? 0} STAY to give
                </p>
              )}
              {adminProfileError && (
                <p className="mt-1 text-[9px] text-red-300" role="alert">{adminProfileError}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onOpenProfile}
              className="shrink-0 rounded-full border border-white/10 px-2.5 py-1 text-[10px] text-white/70 hover:border-emerald-400/40 hover:text-emerald-200"
            >
              Profile
            </button>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-1.5">
            <div className="rounded-xl border border-fuchsia-400/15 bg-white/[0.025] px-2 py-2 text-center">
              <Award className="mx-auto h-3.5 w-3.5 text-fuchsia-300" />
              <p className="mt-1 text-[9px] text-white/50">Level</p>
              <p className="text-xs font-bold text-fuchsia-200">{level}</p>
            </div>
            <div className="rounded-xl border border-amber-300/15 bg-white/[0.025] px-2 py-2 text-center">
              <Coins className="mx-auto h-3.5 w-3.5 text-amber-300" />
              <p className="mt-1 text-[9px] text-white/50">Points</p>
              <p className="text-xs font-bold text-amber-200">{score}</p>
            </div>
            <div className="rounded-xl border border-emerald-300/15 bg-white/[0.025] px-2 py-2 text-center">
              <Users className="mx-auto h-3.5 w-3.5 text-emerald-300" />
              <p className="mt-1 text-[9px] text-white/50">SQUAD</p>
              <p className="text-xs font-bold text-emerald-200">{squadCount}</p>
            </div>
          </div>
        </article>

        <section className="rounded-2xl border border-emerald-400/15 bg-[#101518] p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-[10px] font-bold tracking-wide text-white/80">
              <Music2 className="h-3.5 w-3.5 text-emerald-300" />
              YOUR MOOD
            </h3>
            <span className="text-[9px] text-white/40">{mood ? mood.durationSeconds + 's' : '1 MOOD'}</span>
          </div>
          {isLoadingContent ? (
            <div className="flex justify-center py-3"><LoaderCircle className="h-4 w-4 animate-spin text-emerald-300" /></div>
          ) : mood ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-semibold uppercase text-emerald-200">{mood.vibeTag}</span>
                <span className="text-white/40">Live voice note</span>
              </div>
              <audio controls preload="none" src={mood.audioUrl} className="h-8 w-full" aria-label="Your MOOD voice note" />
              <div className="grid grid-cols-2 gap-2">
                <Button type="button" size="sm" onClick={onOpenMood} disabled={!isCreator} className="h-8 text-[10px]">
                  {!isCreator && <Lock className="mr-1 h-3 w-3" />}
                  SWING MOOD
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => void removeMood()} disabled={isDeletingMood} className="h-8 border-red-400/20 text-[10px] text-red-300 hover:bg-red-400/10">
                  {isDeletingMood ? <LoaderCircle className="mr-1 h-3 w-3 animate-spin" /> : <Trash2 className="mr-1 h-3 w-3" />}
                  Delete
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] text-white/45">No MOOD recorded yet.</p>
              <Button type="button" size="sm" onClick={onOpenMood} disabled={!isCreator} className="h-8 text-[10px]">
                {!isCreator && <Lock className="mr-1 h-3 w-3" />}
                Record MOOD
              </Button>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-emerald-400/15 bg-[#101518] p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-[10px] font-bold tracking-wide text-white/80">
              <Store className="h-3.5 w-3.5 text-emerald-300" />
              YOUR STORE
            </h3>
            <span className="text-[9px] text-emerald-200">{storeItems.length} / 3</span>
          </div>
          {isLoadingContent ? (
            <div className="flex justify-center py-3"><LoaderCircle className="h-4 w-4 animate-spin text-emerald-300" /></div>
          ) : storeItems.length ? (
            <>
              <div className="grid grid-cols-3 gap-2">
                {storeItems.map((item) => (
                  <article key={item.id} className="min-w-0 overflow-hidden rounded-xl border border-white/10 bg-black/20">
                    <div className="relative aspect-square">
                      <Image src={item.photoUrl} alt={item.name} fill unoptimized className="object-cover" />
                    </div>
                    <div className="flex items-start justify-between gap-1 p-1.5">
                      <div className="min-w-0">
                        <p className="truncate text-[9px] font-semibold">{item.name}</p>
                        <p className="truncate text-[9px] text-emerald-200">{item.price}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void removeStoreItem(item.id)}
                        disabled={Boolean(busyItemId)}
                        className="shrink-0 rounded p-1 text-red-300 hover:bg-red-400/10 disabled:opacity-50"
                        aria-label={`Delete ${item.name}`}
                      >
                        {busyItemId === item.id
                          ? <LoaderCircle className="h-3 w-3 animate-spin" />
                          : <Trash2 className="h-3 w-3" />}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
              <Button type="button" size="sm" variant="outline" onClick={onOpenStore} disabled={!isCreator} className="mt-2 h-8 w-full text-[10px]">
                {!isCreator && <Lock className="mr-1 h-3 w-3" />}
                FRONT STORE
              </Button>
            </>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] text-white/45">Your STORE is empty.</p>
              <Button type="button" size="sm" variant="outline" onClick={onOpenStore} disabled={!isCreator} className="h-8 text-[10px]">
                {!isCreator && <Lock className="mr-1 h-3 w-3" />}
                Add an item
              </Button>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-emerald-400/20 bg-emerald-400/[0.035] p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-[10px] font-bold tracking-wide text-white/85">
              <Link2 className="h-3.5 w-3.5 text-emerald-300" />
              PASS LINK
            </h3>
            <span className="text-[9px] text-emerald-200/70">Guest entry · one use</span>
          </div>
          <p className="mt-1.5 text-[10px] leading-relaxed text-white/50">
            Invite one friend. They record a 3-second entry video and enter as a Guest with 15 minutes. This does not grant APPROVED or STAY. Link expires after 15 minutes.
          </p>
          <Button
            type="button"
            size="sm"
            onClick={() => void generatePassLink()}
            disabled={isGeneratingLink || cooldownSeconds > 0}
            className="mt-2 h-9 w-full bg-emerald-500 text-[10px] font-bold text-black hover:bg-emerald-400 disabled:opacity-60"
          >
            {isGeneratingLink ? (
              <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Link2 className="mr-1.5 h-3.5 w-3.5" />
            )}
            {isGeneratingLink
              ? 'Generating PASS LINK…'
              : cooldownSeconds > 0
                ? `Generate another in ${cooldownSeconds}s`
                : 'Generate PASS LINK'}
          </Button>
          {passLink && passLinkSeconds > 0 && (
            <div className="mt-2 rounded-xl border border-white/10 bg-black/25 p-2.5">
              <p className="break-all text-[10px] text-emerald-100">{passLink}</p>
              <div className="mt-2 flex items-center justify-between gap-2">
                <p className="flex items-center gap-1 text-[9px] text-white/45">
                  <Clock3 className="h-3 w-3" />
                  Expires in {formatCountdown(passLinkSeconds)}
                </p>
                <Button type="button" size="sm" variant="ghost" onClick={() => void copyPassLink()} className="h-7 px-2 text-[10px]">
                  <Copy className="mr-1 h-3 w-3" />
                  Copy
                </Button>
              </div>
            </div>
          )}
          {passLink && passLinkSeconds === 0 && (
            <p className="mt-2 text-[10px] text-amber-200">This PASS LINK expired. Generate a new one to invite a friend.</p>
          )}
          {passLinkError && <p className="mt-2 text-[10px] text-red-300" role="alert">{passLinkError}</p>}
        </section>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onOpenCrown}
            disabled={!isApproved}
            className="flex min-h-14 items-center gap-2 rounded-xl border border-amber-300/15 bg-[#111518] px-3 text-left hover:border-amber-300/35 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isApproved
              ? <Crown className="h-5 w-5 shrink-0 text-amber-300" />
              : <Lock className="h-5 w-5 shrink-0 text-amber-300" />}
            <span>
              <span className="block text-[10px] font-bold">CROWN</span>
              <span className="block text-[9px] text-white/45">
                {isApproved ? 'View the live race' : 'Unlock after approval'}
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={onOpenSquad}
            disabled={!isApproved}
            className="flex min-h-14 items-center gap-2 rounded-xl border border-emerald-300/15 bg-[#111518] px-3 text-left hover:border-emerald-300/35 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isApproved
              ? <Users className="h-5 w-5 shrink-0 text-emerald-300" />
              : <Lock className="h-5 w-5 shrink-0 text-emerald-300" />}
            <span>
              <span className="block text-[10px] font-bold">SQUAD · {squadCount}</span>
              <span className="block text-[9px] text-white/45">
                {isApproved ? 'Your chats' : 'Unlock after approval'}
              </span>
            </span>
          </button>
        </div>
        {contentError && <p className="text-[10px] text-red-300" role="alert">{contentError}</p>}
        {!isApproved && hasStay && (
          <p className="flex items-center justify-center gap-1 pb-1 text-[9px] text-emerald-200/70">
            <Candy className="h-3 w-3" />
            You have STAY. Complete your Candy set to unlock Creator tools.
          </p>
        )}
      </div>
    </section>
  )
}
