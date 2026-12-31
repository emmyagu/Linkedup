'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent } from '@/components/ui/card'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { CalendarDays, CalendarPlus, Clock3, Crown, DoorClosed, DoorOpen, Eye, EyeOff, ExternalLink, Lock, MapPin, RefreshCw, RotateCcw, Save, ShieldCheck, Trash2, Users, Zap } from 'lucide-react'

type ManagedEvent = {
  id: string
  event_code: string
  show_name: string
  location: string | null
  locations: string[] | null
  status: string | null
  hidden_from_public: boolean
  starts_at: string | null
  ends_at: string | null
  duration_hours: number | null
  created_at: string
}

type LobbyOverride = 'auto' | 'open' | 'closed' | 'crown_rush' | 'wiped'
type LobbyState = 'unconfigured' | 'countdown' | 'open' | 'closed' | 'crown_rush' | 'wiped'

type ActiveLobby = {
  configured: boolean
  title: string
  day: string
  scheduleText: string
  accessLabel: string
  doorsOpenAt: string
  doorsCloseAt: string
  wipeAt: string
  override: LobbyOverride
  state: LobbyState
  linkUrl: string
  source: 'manual' | 'instant' | 'scheduled' | null
  countdownTargetAt: string | null
  nextTransitionAt: string | null
  serverNow: string
}

type LobbyForm = Pick<ActiveLobby, 'title' | 'day' | 'scheduleText' | 'accessLabel'> & {
  doorsOpenAt: string
  doorsCloseAt: string
  wipeAt: string
}

const emptyLobbyForm: LobbyForm = {
  title: 'GirlsHostel',
  day: 'FRIDAYS',
  scheduleText: '(request invite link from a friend inside)',
  accessLabel: 'Swap. Meet. Sell\nFor FREE!',
  doorsOpenAt: '',
  doorsCloseAt: '',
  wipeAt: '',
}

function toLocalDateTime(value: string) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function toTimestamp(value: string) {
  const date = new Date(value)
  if (!value || !Number.isFinite(date.getTime())) throw new Error('Choose a valid date and time for each schedule field.')
  return date.toISOString()
}

function getEventExpiry(event: ManagedEvent): number {
  if (event.ends_at) return new Date(event.ends_at).getTime()
  const start = event.starts_at
    ? new Date(event.starts_at).getTime()
    : new Date(event.created_at).getTime()
  return start + (event.duration_hours || 15) * 60 * 60 * 1000
}

function EventActions() {
  const [isOpen, setIsOpen] = useState(false)

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="h-10 rounded-xl border-fuchsia-400/25 bg-gradient-to-r from-zinc-900 via-[#17111e] to-[#1d1020] px-4 text-white shadow-[0_8px_24px_rgba(168,85,247,0.12)] transition hover:border-fuchsia-300/45 hover:bg-zinc-800 hover:text-white"
        onClick={() => setIsOpen(true)}
      >
        <CalendarDays className="mr-2 h-4 w-4 text-fuchsia-300" />
        EVENTS
      </Button>

      <Sheet open={isOpen} onOpenChange={setIsOpen}>
        <SheetContent
          side="bottom"
          className="rounded-t-3xl border-white/10 bg-zinc-950 px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3 text-white sm:px-8"
        >
          <SheetHeader className="px-0 text-left">
            <SheetTitle className="text-xl text-white">Events</SheetTitle>
            <SheetDescription className="text-zinc-400">
              Join an existing event or create a new one.
            </SheetDescription>
          </SheetHeader>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <Button
              className="h-auto min-h-20 justify-start rounded-2xl bg-gradient-to-r from-red-600 to-rose-500 px-5 py-4 text-left text-white shadow-lg shadow-red-950/30 hover:from-red-500 hover:to-rose-400"
              onClick={() => {
                setIsOpen(false)
                window.location.assign('/events')
              }}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15">
                <Users className="h-5 w-5" />
              </span>
              <span className="flex flex-col items-start gap-1">
                <span className="font-semibold">JOIN AN EVENT</span>
                <span className="text-xs font-normal text-white/80">Find and join an event</span>
              </span>
            </Button>
            <Button
              className="h-auto min-h-20 justify-start rounded-2xl border border-emerald-400/25 bg-gradient-to-r from-emerald-700 to-teal-600 px-5 py-4 text-left text-white shadow-lg shadow-emerald-950/30 hover:from-emerald-600 hover:to-teal-500"
              onClick={() => {
                setIsOpen(false)
                window.location.assign('/admin?next=%2Fadmin%2Fcreate')
              }}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15">
                <CalendarPlus className="h-5 w-5" />
              </span>
              <span className="flex flex-col items-start gap-1">
                <span className="font-semibold">CREATE AN EVENT</span>
                <span className="text-xs font-normal text-white/80">Set up your event</span>
              </span>
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}

export default function AdminPage() {
  const [isUnlocked, setIsUnlocked] = useState(false)
  const [password, setPassword] = useState('')
  const [passwordError, setPasswordError] = useState(false)

  const [url, setUrl] = useState('')
  const [savedUrl, setSavedUrl] = useState('')
  const [instantUrl, setInstantUrl] = useState('')
  const [isSaved, setIsSaved] = useState(false)
  const [isActivating, setIsActivating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [managedEvents, setManagedEvents] = useState<ManagedEvent[]>([])
  const [isLoadingEvents, setIsLoadingEvents] = useState(false)
  const [isUpdatingEventId, setIsUpdatingEventId] = useState<string | null>(null)
  const [eventError, setEventError] = useState<string | null>(null)
  const [eventNotice, setEventNotice] = useState<string | null>(null)
  const [currentTime, setCurrentTime] = useState(Date.now())
  const [lobby, setLobby] = useState<ActiveLobby | null>(null)
  const [lobbyForm, setLobbyForm] = useState<LobbyForm>(emptyLobbyForm)
  const [isLoadingLobby, setIsLoadingLobby] = useState(false)
  const [isSavingLobby, setIsSavingLobby] = useState(false)
  const [isChangingOverride, setIsChangingOverride] = useState(false)
  const [isWipeConfirmOpen, setIsWipeConfirmOpen] = useState(false)
  const [lobbyError, setLobbyError] = useState<string | null>(null)
  const [lobbyNotice, setLobbyNotice] = useState<string | null>(null)

  useEffect(() => {
    const interval = window.setInterval(() => setCurrentTime(Date.now()), 15_000)
    return () => window.clearInterval(interval)
  }, [])

  async function loadManagedEvents(adminPassword: string) {
    setIsLoadingEvents(true)
    setEventError(null)
    try {
      const response = await fetch('/api/admin/events/manage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list', password: adminPassword }),
      })
      const result = await response.json() as {
        events?: ManagedEvent[]
        error?: string
        details?: string
      }
      if (!response.ok || !result.events) {
        throw new Error(result.details || result.error || 'Could not load events.')
      }
      setManagedEvents(result.events)
    } catch (loadError) {
      setEventError(loadError instanceof Error ? loadError.message : 'Could not load events.')
    } finally {
      setIsLoadingEvents(false)
    }
  }

  async function loadLobby() {
    setIsLoadingLobby(true)
    setLobbyError(null)
    try {
      const response = await fetch('/events/active-lobby', { cache: 'no-store' })
      const result = await response.json() as ActiveLobby & { error?: string }
      if (!response.ok) throw new Error(result.error || 'Could not load lobby settings.')
      setLobby(result)
      setLobbyForm({
        title: result.title,
        day: result.day,
        scheduleText: result.scheduleText,
        accessLabel: result.accessLabel,
        doorsOpenAt: toLocalDateTime(result.doorsOpenAt),
        doorsCloseAt: toLocalDateTime(result.doorsCloseAt),
        wipeAt: toLocalDateTime(result.wipeAt),
      })
    } catch (loadError) {
      setLobbyError(loadError instanceof Error ? loadError.message : 'Could not load lobby settings.')
    } finally {
      setIsLoadingLobby(false)
    }
  }

  async function handleUnlock() {
    setError(null)
    try {
      const response = await fetch('/api/admin/pullup-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify', password }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not verify admin password.')
      setUrl(result.scheduledUrl || '')
      setSavedUrl(result.scheduledUrl || '')
      setInstantUrl(result.instantUrl || '')
      setIsUnlocked(true)
      setPasswordError(false)
      await Promise.all([loadManagedEvents(password), loadLobby()])
    } catch (unlockError) {
      setPasswordError(true)
      setError(unlockError instanceof Error ? unlockError.message : 'Could not verify admin password.')
    }
  }

  async function handleToggleEventVisibility(event: ManagedEvent) {
    const hidden = !event.hidden_from_public
    const actionMessage = hidden
      ? `Hide "${event.show_name}" from the public Live Events page? The event will not be deleted or ended, and current attendees can continue.`
      : `Show "${event.show_name}" on the public Live Events page again?`
    if (!window.confirm(actionMessage)) return

    setIsUpdatingEventId(event.id)
    setEventError(null)
    setEventNotice(null)
    try {
      const response = await fetch('/api/admin/events/manage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set-visibility',
          password,
          eventId: event.id,
          hidden,
        }),
      })
      const result = await response.json() as {
        event?: { id: string; hidden_from_public: boolean }
        error?: string
        details?: string
      }
      if (!response.ok || !result.event) {
        throw new Error(result.details || result.error || 'Could not update event visibility.')
      }

      const hiddenFromPublic = result.event.hidden_from_public
      setManagedEvents((current) => current.map((item) => (
        item.id === event.id
          ? { ...item, hidden_from_public: hiddenFromPublic }
          : item
      )))
      setEventNotice(hidden
        ? `"${event.show_name}" is hidden from the public Live Events page.`
        : `"${event.show_name}" is visible on the public Live Events page again.`)
    } catch (updateError) {
      setEventError(updateError instanceof Error ? updateError.message : 'Could not update event visibility.')
    } finally {
      setIsUpdatingEventId(null)
    }
  }

  function normalizeUrl(value: string) {
    const candidate = value.trim()
    const withProtocol = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`
    const parsed = new URL(withProtocol)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Please enter a valid HTTP or HTTPS URL.')
    }
    return parsed.href
  }

  async function handleSave() {
    try {
      const finalUrl = normalizeUrl(url)
      const response = await fetch('/api/admin/pullup-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save', password, url: finalUrl }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not save URL.')
      setSavedUrl(result.url)
      setUrl(result.url)
      setIsSaved(true)
      setError(null)
      setNotice('Lobby destination saved. Door times control when it is available.')
      window.setTimeout(() => setIsSaved(false), 2000)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save URL.')
    }
  }

  async function handleReset() {
    try {
      const response = await fetch('/api/admin/pullup-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', password }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not clear URL.')
      setUrl('')
      setSavedUrl('')
      setError(null)
      setNotice('Lobby destination cleared.')
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : 'Could not clear URL.')
    }
  }

  async function handleActivateNow() {
    setIsActivating(true)
    try {
      const finalUrl = normalizeUrl(instantUrl)
      const response = await fetch('/api/admin/pullup-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'activate', password, url: finalUrl }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not activate link.')
      setInstantUrl(result.url)
      setError(null)
      setNotice('Link activated now. It will stay available for one hour.')
    } catch (activationError) {
      setError(activationError instanceof Error ? activationError.message : 'Could not activate link.')
    } finally {
      setIsActivating(false)
    }
  }

  async function handleSaveLobby() {
    setIsSavingLobby(true)
    setLobbyError(null)
    setLobbyNotice(null)
    try {
      const response = await fetch('/events/active-lobby', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save',
          password,
          title: lobbyForm.title,
          day: lobbyForm.day,
          scheduleText: lobbyForm.scheduleText,
          accessLabel: lobbyForm.accessLabel,
          doorsOpenAt: toTimestamp(lobbyForm.doorsOpenAt),
          doorsCloseAt: toTimestamp(lobbyForm.doorsCloseAt),
          wipeAt: toTimestamp(lobbyForm.wipeAt),
        }),
      })
      const result = await response.json() as { lobby?: ActiveLobby; error?: string }
      if (!response.ok || !result.lobby) {
        throw new Error(result.error || 'Could not save the lobby screen.')
      }
      setLobby(result.lobby)
      setLobbyNotice('Lobby screen saved and published.')
    } catch (saveError) {
      setLobbyError(saveError instanceof Error ? saveError.message : 'Could not save the lobby screen.')
    } finally {
      setIsSavingLobby(false)
    }
  }

  async function handleLobbyOverride(override: LobbyOverride) {
    setIsChangingOverride(true)
    setLobbyError(null)
    setLobbyNotice(null)
    try {
      const response = await fetch('/events/active-lobby', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'override', password, override }),
      })
      const result = await response.json() as { lobby?: ActiveLobby; error?: string }
      if (!response.ok || !result.lobby) {
        throw new Error(result.error || 'Could not change the lobby state.')
      }
      setLobby(result.lobby)
      setLobbyNotice(override === 'auto'
        ? 'Lobby returned to the automatic server-time schedule.'
        : override === 'wiped'
          ? 'Lobby reset. Event data has been preserved.'
          : `Lobby override applied: ${override.replace('_', ' ')}.`)
    } catch (overrideError) {
      setLobbyError(overrideError instanceof Error ? overrideError.message : 'Could not change the lobby state.')
    } finally {
      setIsChangingOverride(false)
    }
  }

  const activeEvents = managedEvents.filter((event) => getEventExpiry(event) > currentTime)

  // Lock screen
  if (!isUnlocked) {
    return (
      <main className="min-h-dvh flex items-center justify-center p-4 bg-black">
        <div className="w-full max-w-sm space-y-6">
          <div className="text-center space-y-2">
            <div className="flex justify-center">
              <div className="w-14 h-14 rounded-full bg-zinc-900 border border-zinc-700 flex items-center justify-center">
                <Lock className="h-6 w-6 text-zinc-400" />
              </div>
            </div>
            <h1 className="text-xl font-bold text-white">Admin Access</h1>
            <p className="text-sm text-zinc-400">Enter password to continue</p>
          </div>

          <Card className="bg-zinc-900 border-zinc-800">
            <CardContent className="p-6 space-y-4">
              <div className="space-y-2">
                <Label htmlFor="admin-password" className="text-zinc-300">Password</Label>
                <Input
                  id="admin-password"
                  type="password"
                  placeholder="Enter password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    setPasswordError(false)
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && handleUnlock()}
                  className="bg-zinc-800 border-zinc-700 text-white placeholder:text-zinc-500"
                  autoFocus
                />
                {passwordError && (
                  <p className="text-sm text-red-400">{error || 'Wrong password'}</p>
                )}
              </div>
              <Button onClick={handleUnlock} className="w-full bg-white text-black hover:bg-zinc-200">
                Unlock
              </Button>
            </CardContent>
          </Card>
        </div>
      </main>
    )
  }

  // URL settings form
  return (
    <main className="min-h-dvh p-4 pb-24 bg-black">
      <div className={`${isUnlocked ? 'max-w-3xl' : 'max-w-md'} mx-auto space-y-6`}>
        <header className="flex flex-col gap-4 rounded-2xl border border-zinc-800 bg-[linear-gradient(125deg,rgba(24,18,31,0.98),rgba(14,14,18,0.98))] p-4 shadow-[0_14px_40px_rgba(0,0,0,0.28)] sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="min-w-0 space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-fuchsia-300/80">CandySwap control center</p>
            <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">Admin Dashboard</h1>
            <p className="text-sm text-zinc-400">Manage events and your live lobby screen.</p>
          </div>
          <EventActions />
        </header>

        <Card className="bg-zinc-900 border-zinc-800">
          <CardContent className="p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-lg font-semibold text-white">Manage active event visibility</h2>
                <p className="text-sm text-zinc-400">
                  Hide an active event and its QR code from the public Live Events page without removing current attendees.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="shrink-0 border-zinc-700 text-zinc-200"
                onClick={() => loadManagedEvents(password)}
                disabled={isLoadingEvents || Boolean(isUpdatingEventId)}
                aria-label="Refresh events"
              >
                <RefreshCw className={`h-4 w-4 ${isLoadingEvents ? 'animate-spin' : ''}`} />
              </Button>
            </div>

            {eventError && (
              <p className="rounded-md bg-red-400/10 p-3 text-sm text-red-300" role="alert">{eventError}</p>
            )}
            {eventNotice && (
              <p className="rounded-md bg-emerald-400/10 p-3 text-sm text-emerald-300" role="status">{eventNotice}</p>
            )}

            {isLoadingEvents ? (
              <p className="text-sm text-zinc-400">Loading events...</p>
            ) : activeEvents.length === 0 ? (
              <p className="text-sm text-zinc-400">No active events found.</p>
            ) : (
              <div className="max-h-[60vh] space-y-3 overflow-y-auto overscroll-contain pr-2">
                {activeEvents.map((event) => {
                  const eventLocations = event.locations?.length
                    ? event.locations
                    : [event.location || 'Location coming soon']

                  return (
                    <div
                      key={event.id}
                      className="flex flex-col gap-4 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="font-semibold text-white">{event.show_name}</p>
                        <p className="font-mono text-xs text-zinc-500">{event.event_code}</p>
                        {eventLocations.map((location, index) => (
                          <p key={`${location}-${index}`} className="flex items-start gap-1.5 text-sm text-zinc-400">
                            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>{location}</span>
                          </p>
                        ))}
                        <div className="flex flex-wrap gap-2 pt-1 text-xs">
                          <span className="rounded-full bg-zinc-800 px-2 py-1 text-zinc-300">
                            {(event.status || 'unknown').toUpperCase()}
                          </span>
                          {event.hidden_from_public && (
                            <span className="rounded-full bg-amber-400/10 px-2 py-1 text-amber-300">
                              HIDDEN FROM PUBLIC
                            </span>
                          )}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant={event.hidden_from_public ? 'secondary' : 'outline'}
                        className="shrink-0"
                        onClick={() => handleToggleEventVisibility(event)}
                        disabled={Boolean(isUpdatingEventId)}
                      >
                        {isUpdatingEventId === event.id ? (
                          <span className="mr-2 h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                        ) : event.hidden_from_public ? (
                          <Eye className="mr-2 h-4 w-4" />
                        ) : (
                          <EyeOff className="mr-2 h-4 w-4" />
                        )}
                        {event.hidden_from_public ? 'Restore public listing' : 'Hide from public listing'}
                      </Button>
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-zinc-900 border-zinc-800">
          <CardContent className="p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-lg font-semibold text-white">Public lobby screen</h2>
                <p className="text-sm text-zinc-400">
                  Edit the live landing screen. Its countdown and door state use server time.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="shrink-0 border-zinc-700 text-zinc-200"
                onClick={() => void loadLobby()}
                disabled={isLoadingLobby || isSavingLobby || isChangingOverride}
                aria-label="Refresh lobby settings"
              >
                <RefreshCw className={`h-4 w-4 ${isLoadingLobby ? 'animate-spin' : ''}`} />
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 text-sm">
              <ShieldCheck className="h-4 w-4 text-emerald-300" />
              <span className="text-zinc-400">Current screen state:</span>
              <strong className="text-white">{(lobby?.state || 'unavailable').replace('_', ' ').toUpperCase()}</strong>
              <span className="text-xs text-zinc-500">
                {lobby?.override === 'auto' ? 'Automatic server schedule' : 'Manual override'}
              </span>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="lobby-title" className="text-zinc-300">Event title</Label>
                <Input
                  id="lobby-title"
                  value={lobbyForm.title}
                  maxLength={120}
                  placeholder="Enter the title shown inside the ring"
                  onChange={(event) => setLobbyForm((current) => ({ ...current, title: event.target.value }))}
                  className="border-zinc-700 bg-zinc-800 text-white placeholder:text-zinc-500"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="lobby-day" className="text-zinc-300">Day / date label</Label>
                <Input
                  id="lobby-day"
                  value={lobbyForm.day}
                  maxLength={60}
                  placeholder="e.g. SUNDAY, JANUARY 10"
                  onChange={(event) => setLobbyForm((current) => ({ ...current, day: event.target.value }))}
                  className="border-zinc-700 bg-zinc-800 text-white placeholder:text-zinc-500"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="lobby-access" className="text-zinc-300">Access label</Label>
                <Input
                  id="lobby-access"
                  value={lobbyForm.accessLabel}
                  maxLength={80}
                  placeholder="e.g. STUDENTS ONLY"
                  onChange={(event) => setLobbyForm((current) => ({ ...current, accessLabel: event.target.value }))}
                  className="border-zinc-700 bg-zinc-800 text-white placeholder:text-zinc-500"
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="lobby-schedule" className="text-zinc-300">Schedule text</Label>
                <Input
                  id="lobby-schedule"
                  value={lobbyForm.scheduleText}
                  maxLength={120}
                  placeholder="e.g. DOORS 3PM · MAIN STAGE 4PM WAT"
                  onChange={(event) => setLobbyForm((current) => ({ ...current, scheduleText: event.target.value }))}
                  className="border-zinc-700 bg-zinc-800 text-white placeholder:text-zinc-500"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="lobby-doors-open" className="flex items-center gap-2 text-zinc-300">
                  <DoorOpen className="h-4 w-4 text-emerald-300" />
                  Doors open
                </Label>
                <Input
                  id="lobby-doors-open"
                  type="datetime-local"
                  value={lobbyForm.doorsOpenAt}
                  onChange={(event) => setLobbyForm((current) => ({ ...current, doorsOpenAt: event.target.value }))}
                  className="border-zinc-700 bg-zinc-800 text-white"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="lobby-doors-close" className="flex items-center gap-2 text-zinc-300">
                  <DoorClosed className="h-4 w-4 text-zinc-300" />
                  Doors close
                </Label>
                <Input
                  id="lobby-doors-close"
                  type="datetime-local"
                  value={lobbyForm.doorsCloseAt}
                  onChange={(event) => setLobbyForm((current) => ({ ...current, doorsCloseAt: event.target.value }))}
                  className="border-zinc-700 bg-zinc-800 text-white"
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="lobby-wipe" className="flex items-center gap-2 text-zinc-300">
                  <Clock3 className="h-4 w-4 text-rose-300" />
                  Hard wipe / lobby reset time
                </Label>
                <Input
                  id="lobby-wipe"
                  type="datetime-local"
                  value={lobbyForm.wipeAt}
                  onChange={(event) => setLobbyForm((current) => ({ ...current, wipeAt: event.target.value }))}
                  className="border-zinc-700 bg-zinc-800 text-white"
                />
              </div>
            </div>

            <p className="text-xs leading-relaxed text-zinc-500">
              Times use this device&apos;s local timezone and are stored as absolute timestamps. The final 15 minutes before wipe show Crown Rush. A wipe resets the public lobby only; event data is preserved.
            </p>

            <Button
              type="button"
              onClick={() => void handleSaveLobby()}
              disabled={isLoadingLobby || isSavingLobby || isChangingOverride}
              className="w-full bg-white text-black hover:bg-zinc-200"
            >
              <Save className="mr-2 h-4 w-4" />
              {isSavingLobby ? 'Saving screen…' : 'Save lobby screen'}
            </Button>

            <div className="space-y-2">
              <p className="text-sm font-medium text-zinc-300">Manual overrides</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isChangingOverride || isSavingLobby}
                  onClick={() => void handleLobbyOverride('open')}
                  className="border-emerald-700 text-emerald-200 hover:bg-emerald-950"
                >
                  <DoorOpen className="mr-2 h-4 w-4" /> Open doors
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isChangingOverride || isSavingLobby}
                  onClick={() => void handleLobbyOverride('closed')}
                  className="border-zinc-700 text-zinc-200 hover:bg-zinc-800"
                >
                  <DoorClosed className="mr-2 h-4 w-4" /> Close doors
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isChangingOverride || isSavingLobby}
                  onClick={() => void handleLobbyOverride('crown_rush')}
                  className="border-amber-700 text-amber-200 hover:bg-amber-950"
                >
                  <Crown className="mr-2 h-4 w-4" /> Crown Rush
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={isChangingOverride || isSavingLobby}
                  onClick={() => setIsWipeConfirmOpen(true)}
                >
                  {isChangingOverride ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}
                  Wipe / reset
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isChangingOverride || isSavingLobby}
                  onClick={() => void handleLobbyOverride('auto')}
                  className="col-span-2 border-zinc-700 text-zinc-300 hover:bg-zinc-800 sm:col-span-1"
                >
                  Automatic
                </Button>
              </div>
            </div>

            {lobbyError && (
              <p className="rounded-md bg-red-400/10 p-3 text-sm text-red-300" role="alert">{lobbyError}</p>
            )}
            {lobbyNotice && (
              <p className="rounded-md bg-emerald-400/10 p-3 text-sm text-emerald-300" role="status">{lobbyNotice}</p>
            )}
          </CardContent>
        </Card>

        <Card className="bg-zinc-900 border-zinc-800">
          <CardContent className="p-6 space-y-5">
            <div className="space-y-2">
              <Label htmlFor="redirect-url" className="text-zinc-300 flex items-center gap-2">
                <ExternalLink className="h-4 w-4" />
                Lobby destination URL
              </Label>
              <Input
                id="redirect-url"
                type="url"
                placeholder="https://example.com/sunday"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value)
                  setIsSaved(false)
                  setError(null)
                }}
                className="bg-zinc-800 border-zinc-700 text-white placeholder:text-zinc-500"
                autoFocus
              />
              <p className="text-xs text-zinc-500">
                This is the link opened by the lobby during Open Doors and Crown Rush. Set door timing in the lobby screen above.
              </p>
            </div>
            <div className="flex gap-2">
              <Button onClick={handleSave} className="flex-1 bg-white text-black hover:bg-zinc-200" disabled={!url.trim()}>
                <Save className="mr-2 h-4 w-4" />
                {isSaved ? 'Saved!' : 'Save lobby destination'}
              </Button>
              {savedUrl && (
                <Button variant="destructive" onClick={handleReset} className="flex-shrink-0" aria-label="Clear scheduled URL">
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>

            {savedUrl && (
              <div className="p-3 rounded-md bg-zinc-800 border border-zinc-700">
                <p className="text-sm text-zinc-400">
                  <span className="text-zinc-200 font-medium">Scheduled:</span>
                  <br />
                  <a href={savedUrl} target="_blank" rel="noopener noreferrer" className="text-blue-400 underline break-all">
                    {savedUrl}
                  </a>
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-zinc-900 border-zinc-800">
          <CardContent className="p-6 space-y-5">
            <div className="space-y-2">
              <Label htmlFor="instant-url" className="text-zinc-300 flex items-center gap-2">
                <Zap className="h-4 w-4" />
                Activate a link now
              </Label>
              <Input
                id="instant-url"
                type="url"
                placeholder="https://example.com/available-now"
                value={instantUrl}
                onChange={(e) => {
                  setInstantUrl(e.target.value)
                  setError(null)
                }}
                className="bg-zinc-800 border-zinc-700 text-white placeholder:text-zinc-500"
              />
              <p className="text-xs text-zinc-500">
                Activating temporarily opens the lobby destination now for one hour, unless the screen is manually closed or wiped.
              </p>
            </div>
            <Button
              onClick={handleActivateNow}
              className="w-full bg-emerald-600 text-white hover:bg-emerald-500"
              disabled={!instantUrl.trim() || isActivating}
            >
              <Zap className="mr-2 h-4 w-4" />
              {isActivating ? 'Activating...' : 'Activate now for 1 hour'}
            </Button>
          </CardContent>
        </Card>

        {error && (
          <p className="text-sm font-medium text-red-400 bg-red-400/10 p-3 rounded-md" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="text-sm font-medium text-emerald-300 bg-emerald-400/10 p-3 rounded-md" role="status">
            {notice}
          </p>
        )}
      </div>

      <AlertDialog open={isWipeConfirmOpen} onOpenChange={setIsWipeConfirmOpen}>
        <AlertDialogContent className="border border-rose-400/25 bg-[linear-gradient(145deg,#181016,#09090b_72%)] text-white shadow-[0_24px_80px_rgba(0,0,0,0.7),0_0_40px_rgba(244,63,94,0.12)] sm:max-w-md">
          <AlertDialogHeader className="text-left">
            <div className="mb-1 flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-400/25 bg-rose-500/10 text-rose-300">
              <RotateCcw className="h-5 w-5" />
            </div>
            <AlertDialogTitle className="text-xl font-bold text-white">
              Reset the public lobby?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm leading-relaxed text-zinc-300">
              The landing screen will close and show as reset. Your event, participants, chats, points, and media will be preserved.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="rounded-xl border border-emerald-400/15 bg-emerald-400/[0.06] px-3.5 py-3 text-xs leading-relaxed text-emerald-100/80">
            This only resets the lobby screen. Nothing from the event is deleted.
          </div>
          <AlertDialogFooter className="gap-2 sm:gap-2">
            <AlertDialogCancel
              disabled={isChangingOverride}
              className="border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-white"
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={isChangingOverride}
              onClick={() => void handleLobbyOverride('wiped')}
              className="bg-rose-600 text-white hover:bg-rose-500 focus-visible:ring-rose-400"
            >
              {isChangingOverride ? 'Resetting…' : 'Reset lobby'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  )
}
