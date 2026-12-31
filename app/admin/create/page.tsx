'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import {
  ArrowLeft,
  CalendarDays,
  Candy,
  Check,
  Clock3,
  MapPin,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react'
import Link from 'next/link'

type AmbassadorRow = { id: number; title: string; location: string }
type SpotRow = {
  id: number
  name: string
  location: string
}

export default function CreateEventPage() {
  const router = useRouter()
  const nextRowId = useRef(1)
  const [isCheckingAuth, setIsCheckingAuth] = useState(true)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showName, setShowName] = useState('')
  const [eventLocation, setEventLocation] = useState('')
  const [durationHours, setDurationHours] = useState<3 | 5>(5)
  const [countdownDelayHours, setCountdownDelayHours] = useState<0 | 1>(0)
  const [ambassadors, setAmbassadors] = useState<AmbassadorRow[]>([{ id: 0, title: '', location: '' }])
  const [spots, setSpots] = useState<SpotRow[]>([{ id: 0, name: '', location: '' }])

  useEffect(() => {
    async function checkAuth() {
      const supabase = createClient()
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession()
      if (!sessionError && sessionData.session?.user) {
        setIsCheckingAuth(false)
        return
      }

      const { data: refreshedSession, error: refreshError } = await supabase.auth.refreshSession()
      if (!refreshError && refreshedSession.session?.user) {
        setIsCheckingAuth(false)
        return
      }

      const { data: userData, error: authError } = await supabase.auth.getUser()
      if (authError?.name === 'AuthSessionMissingError' || (!authError && !userData.user)) {
        router.replace('/admin?next=%2Fadmin%2Fcreate')
        return
      }
      if (authError) {
        console.error('Could not verify event creator:', authError)
        setError('Your session could not be verified. Sign in again.')
        setIsCheckingAuth(false)
        return
      }
      setIsCheckingAuth(false)
    }
    void checkAuth()
  }, [router])

  function addAmbassador() {
    setAmbassadors((current) => [...current, { id: nextRowId.current++, title: '', location: '' }])
  }

  function addSpot() {
    setSpots((current) => [...current, {
      id: nextRowId.current++,
      name: '',
      location: '',
    }])
  }

  async function createEvent(event: React.FormEvent) {
    event.preventDefault()
    if (isLoading) return

    const eventLocations = [eventLocation.trim()].filter(Boolean)
    const adminEntries = ambassadors.map(({ title, location }) => ({
      title: title.trim(),
      location: location.trim(),
    }))
    const spotEntries = spots.map(({ name, location }) => ({
      name: name.trim(),
      location: location.trim(),
    }))

    if (!showName.trim()) {
      setError('Enter an event name.')
      return
    }
    if (!eventLocations.length) {
      setError('Enter at least one event location.')
      return
    }
    if (adminEntries.some((entry) => !entry.title || !entry.location)) {
      setError('Give every admin a title and location.')
      return
    }
    if (spotEntries.some((entry) => !entry.name || !entry.location)) {
      setError('Give every spot a name and location.')
      return
    }

    setIsLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/admin/events/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          showName: showName.trim(),
          locations: eventLocations,
          ambassadors: adminEntries,
          spots: spotEntries,
          durationHours,
          countdownDelayHours,
        }),
      })
      const payload = await response.json() as { event?: { id: string }; error?: string }
      if (!response.ok || !payload.event?.id) {
        throw new Error(payload.error || 'Could not create the event. Please try again.')
      }
      router.push(`/admin/event/${payload.event.id}`)
    } catch (createError) {
      console.error('Could not create event:', createError)
      setError(createError instanceof Error ? createError.message : 'Could not create the event.')
    } finally {
      setIsLoading(false)
    }
  }

  if (isCheckingAuth) {
    return (
      <main className="flex min-h-dvh items-center justify-center">
        <Spinner className="h-8 w-8" />
      </main>
    )
  }

  return (
    <main className="min-h-dvh overflow-x-hidden bg-[#070709] px-3 py-4 pb-10 text-white sm:px-6 sm:py-7">
      <div className="mx-auto w-full max-w-4xl space-y-5 sm:space-y-6">
        <header className="space-y-5 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-500">
          <div className="flex items-center justify-between">
            <Link href="/admin-page" aria-label="Back to admin page">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-9 rounded-full border-white/10 bg-white/[0.04] text-white hover:bg-white/10"
              >
                <ArrowLeft className="h-4 w-4" />
              </Button>
            </Link>
            <div className="flex items-center gap-2 text-sm font-bold tracking-tight">
              <Candy className="h-5 w-5 text-red-500" aria-hidden="true" />
              <span>CandySwap</span>
            </div>
            <span className="size-9" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-white/50">Create</p>
            <h1 className="text-2xl font-extrabold uppercase tracking-tight sm:text-3xl">
              Physical <span className="text-red-500">event</span>
            </h1>
            <p className="max-w-2xl text-xs leading-relaxed text-white/55 sm:text-sm">
              Set up your event and invite your team to manage it on the ground.
            </p>
          </div>
        </header>

        <form onSubmit={createEvent} className="space-y-4 sm:space-y-5">
            <section className="space-y-3 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:delay-75 motion-safe:duration-500">
              <div className="space-y-1">
                <Label htmlFor="event-name" className="flex items-center gap-1.5 text-[11px] font-semibold">
                  <CalendarDays className="h-3.5 w-3.5 text-red-500" />
                  Event Name
                </Label>
                <Input
                  className="h-9 rounded-lg border-red-500/25 bg-[#100a12] px-2.5 text-xs transition-colors duration-200 placeholder:text-[10px] focus-visible:ring-red-500 motion-reduce:transition-none"
                  id="event-name"
                  value={showName}
                  onChange={(event) => setShowName(event.target.value)}
                  placeholder="e.g. UNILAG Freshers Rave 2025"
                  maxLength={120}
                  required
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="event-location" className="flex items-center gap-1.5 text-[11px] font-semibold">
                  <MapPin className="h-3.5 w-3.5 text-red-500" />
                  Event Locations
                </Label>
                <div className="relative">
                  <Input
                    className="h-9 rounded-lg border-white/10 bg-[#100a12] px-2.5 pr-9 text-xs transition-colors duration-200 placeholder:text-[10px] focus-visible:ring-red-500 motion-reduce:transition-none"
                    id="event-location"
                    aria-label="Event location"
                    placeholder="Search or enter location"
                    value={eventLocation}
                    onChange={(event) => setEventLocation(event.target.value)}
                    maxLength={120}
                    required
                  />
                  <MapPin className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-red-500" aria-hidden="true" />
                </div>
              </div>

            </section>

            <section className="space-y-3 rounded-xl border border-red-500/25 bg-[#100a12] p-3 sm:p-4 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:delay-100 motion-safe:duration-500">
              <div className="flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-md bg-red-600/20 text-red-500">
                  <Clock3 className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-[10px] font-bold uppercase tracking-[0.14em]">Event Timing</h2>
                  <p className="text-[9px] leading-tight text-white/50">Choose the event duration and when it starts.</p>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <fieldset className="min-w-0 space-y-1.5">
                  <legend className="text-[9px] font-semibold text-white/70">Event Duration</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {([3, 5] as const).map((hours) => (
                      <Button
                        key={hours}
                        type="button"
                        aria-pressed={durationHours === hours}
                        variant={durationHours === hours ? 'default' : 'outline'}
                        className={`h-9 min-w-0 ${durationHours === hours ? 'bg-red-600 text-white hover:bg-red-500' : 'border-white/10 bg-black/20'}`}
                        onClick={() => setDurationHours(hours)}
                      >
                        {hours} hrs
                      </Button>
                    ))}
                  </div>
                </fieldset>
                <fieldset className="min-w-0 space-y-1.5">
                  <legend className="text-[9px] font-semibold text-white/70">Countdown Delay</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {([{ label: 'No Delay', hours: 0 }, { label: '1 hour', hours: 1 }] as const).map((delay) => (
                      <Button
                        key={delay.hours}
                        type="button"
                        aria-pressed={countdownDelayHours === delay.hours}
                        variant={countdownDelayHours === delay.hours ? 'default' : 'outline'}
                        className={`h-9 min-w-0 px-2 text-xs ${countdownDelayHours === delay.hours ? 'bg-red-600 text-white hover:bg-red-500' : 'border-white/10 bg-black/20'}`}
                        onClick={() => setCountdownDelayHours(delay.hours)}
                      >
                        {delay.label}
                      </Button>
                    ))}
                  </div>
                </fieldset>
              </div>
            </section>

            <section className="space-y-1.5 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:delay-150 motion-safe:duration-500">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-red-600/20 text-red-500">
                    <Users className="h-3.5 w-3.5" />
                  </span>
                  <h2 className="text-[10px] font-bold uppercase tracking-[0.14em]">Event Admins</h2>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 shrink-0 rounded-full border-red-500/30 bg-red-600/10 px-2.5 text-[9px] text-white transition-all duration-200 hover:-translate-y-px hover:bg-red-600/20 active:scale-[0.98] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                  onClick={addAmbassador}
                  disabled={ambassadors.length >= 30}
                >
                  <Plus className="h-3 w-3" />
                  Add Admin
                </Button>
              </div>
              <p className="text-[9px] leading-tight text-white/50">People who can manage this event.</p>
              <Card className="gap-0 rounded-xl border-red-500/20 bg-[#0d0b10] py-0 shadow-none">
                <CardContent className="space-y-2 px-2.5 py-2.5 sm:px-3">
                  {ambassadors.map((row, index) => (
                    <div key={row.id} className="grid min-w-0 gap-3 rounded-lg border border-red-500/20 bg-black/20 p-2.5 sm:grid-cols-2 sm:items-end">
                      <div className="flex min-w-0 items-center justify-between gap-2 sm:col-span-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-red-600/20 text-red-400">
                            <Users className="h-3.5 w-3.5" />
                          </span>
                          <div className="min-w-0">
                            <p className="text-[10px] font-semibold">Admin {index + 1}</p>
                            <p className="truncate text-[8px] text-white/45">Invite link &amp; QR for on-ground access</p>
                          </div>
                        </div>
                        {ambassadors.length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Remove admin entry ${index + 1}`}
                            onClick={() => setAmbassadors((current) => current.filter((item) => item.id !== row.id))}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <Label htmlFor={`ambassador-title-${row.id}`} className="text-[9px]">Admin Title</Label>
                        <Input
                          className="h-8 min-w-0 border-white/10 bg-[#111114] px-2 text-[10px] placeholder:text-[9px] focus-visible:ring-red-500"
                          id={`ambassador-title-${row.id}`}
                          value={row.title}
                          onChange={(event) => setAmbassadors((current) => current.map((item) =>
                            item.id === row.id ? { ...item, title: event.target.value } : item))}
                          placeholder="e.g. North entrance"
                          maxLength={60}
                          required
                        />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <Label htmlFor={`ambassador-location-${row.id}`} className="text-[9px]">Location</Label>
                        <Input
                          className="h-8 min-w-0 border-white/10 bg-[#111114] px-2 text-[10px] placeholder:text-[9px] focus-visible:ring-red-500"
                          id={`ambassador-location-${row.id}`}
                          value={row.location}
                          onChange={(event) => setAmbassadors((current) => current.map((item) =>
                            item.id === row.id ? { ...item, location: event.target.value } : item))}
                          placeholder="e.g. Main entrance"
                          maxLength={120}
                          required
                        />
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </section>

            <section className="space-y-1.5 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:delay-200 motion-safe:duration-500">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-amber-400/15 text-amber-300">
                    <MapPin className="h-3.5 w-3.5" />
                  </span>
                  <h2 className="text-[10px] font-bold uppercase tracking-[0.14em]">Event Spots</h2>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 shrink-0 rounded-full border-red-500/30 bg-red-600/10 px-2.5 text-[9px] text-white transition-all duration-200 hover:-translate-y-px hover:bg-red-600/20 active:scale-[0.98] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                  onClick={addSpot}
                  disabled={spots.length >= 30}
                >
                  <Plus className="h-3 w-3" />
                  Add Spot
                </Button>
              </div>
              <p className="text-[9px] leading-tight text-white/50">Places where guests scan a QR code to check in.</p>
              <Card className="gap-0 rounded-xl border-amber-400/20 bg-[#0d0b10] py-0 shadow-none">
                <CardContent className="space-y-2 px-2.5 py-2.5 sm:px-3">
                  {spots.map((row, index) => (
                    <div key={row.id} className="grid min-w-0 gap-3 rounded-lg border border-amber-400/20 bg-black/20 p-2.5 sm:grid-cols-2">
                      <div className="flex min-w-0 items-center justify-between gap-2 sm:col-span-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-amber-400/15 text-amber-300">
                            <MapPin className="h-3.5 w-3.5" />
                          </span>
                          <div className="min-w-0">
                            <p className="text-[10px] font-semibold">Spot {index + 1}</p>
                              <p className="truncate text-[8px] text-white/45">Spot check-in QR</p>
                          </div>
                        </div>
                        {spots.length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Remove spot ${index + 1}`}
                            onClick={() => setSpots((current) => current.filter((item) => item.id !== row.id))}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <Label htmlFor={`spot-name-${row.id}`} className="text-[9px]">Spot Name</Label>
                        <Input
                          className="h-8 min-w-0 border-white/10 bg-[#111114] px-2 text-[10px] placeholder:text-[9px] focus-visible:ring-amber-400"
                          id={`spot-name-${row.id}`}
                          value={row.name}
                          onChange={(event) => setSpots((current) => current.map((item) =>
                            item.id === row.id ? { ...item, name: event.target.value } : item))}
                          placeholder="e.g. Main Entrance Gate"
                          maxLength={60}
                          required
                        />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <Label htmlFor={`spot-location-${row.id}`} className="text-[9px]">Location</Label>
                        <Input
                          className="h-8 min-w-0 border-white/10 bg-[#111114] px-2 text-[10px] placeholder:text-[9px] focus-visible:ring-amber-400"
                          id={`spot-location-${row.id}`}
                          value={row.location}
                          onChange={(event) => setSpots((current) => current.map((item) =>
                            item.id === row.id ? { ...item, location: event.target.value } : item))}
                          placeholder="Main Gate"
                          maxLength={120}
                          required
                        />
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </section>

            {error && (
              <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
            <Button
              type="submit"
              className="h-10 w-full rounded-lg bg-red-600 px-3 text-xs font-bold uppercase tracking-wide text-white shadow-lg shadow-red-950/40 transition-all duration-200 hover:-translate-y-0.5 hover:bg-red-500 active:translate-y-0 active:scale-[0.99] motion-reduce:transition-none motion-reduce:hover:translate-y-0 sm:h-12 sm:text-sm"
              disabled={isLoading}
            >
              {isLoading ? <Spinner className="mr-2 h-4 w-4" /> : <Check className="mr-2 h-4 w-4" />}
              {isLoading ? 'Creating event…' : 'Create Event'}
            </Button>
        </form>
      </div>
    </main>
  )
}
