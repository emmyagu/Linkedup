'use client'

import { useState, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import Image from 'next/image'
import { ArrowRight, ArrowLeft, RefreshCw, UserCheck, MapPin, Copy, Check, KeyRound, Sparkles, MessageCircle, Compass } from 'lucide-react'
import { getLocalSession, setLocalSession, clearLocalSession } from '@/lib/utils/session'
import { generateEventUsernameClient } from '@/lib/utils/generate-username'
import { generateVibeKey } from '@/lib/utils/generate-vibe-key'
import { EventIdentityRequestError, requestEventIdentity } from '@/lib/utils/event-identity-client'
import { SelfieCapture } from '@/components/join/selfie-capture'
import type { Event, EventUser, UserSession } from '@/lib/types'

type Step = 'welcome' | 'code' | 'entry' | 'identity' | 'location' | 'selfie'

function getUserSession(eventUser: EventUser): UserSession {
  return {
    eventUserId: eventUser.id,
    eventId: eventUser.event_id,
    username: eventUser.username,
    vibeKey: eventUser.vibe_key,
    sessionToken: eventUser.session_token,
    selfieUrl: eventUser.selfie_url,
    isUpgraded: eventUser.is_upgraded,
    isVip: eventUser.is_vip,
    isActive: eventUser.is_active ?? true,
    joinedViaQr: eventUser.joined_via_qr === true,
  }
}

export function JoinFlow({ entryToken }: { entryToken?: string }) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const initialCode = searchParams.get('code') || ''
  const joinedViaQr = searchParams.get('source') === 'qr'
  
  const [step, setStep] = useState<Step>(entryToken ? 'entry' : initialCode ? 'code' : 'welcome')
  const [entryIntent, setEntryIntent] = useState<'new' | 'rejoin'>('new')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  
  // Event data
  const [eventCode, setEventCode] = useState(initialCode)
  const [event, setEvent] = useState<Event | null>(null)
  const [admissionEntry, setAdmissionEntry] = useState<{
    type: 'ambassador' | 'spot' | 'pass'
    title: string
    location: string
    claimed: boolean
  } | null>(null)
  
  // User data
  const [username, setUsername] = useState('')
  const [vibeKey, setVibeKey] = useState('')
  const [rejoinDetailsCopied, setRejoinDetailsCopied] = useState(false)
  const [selfieBlob, setSelfieBlob] = useState<Blob | null>(null)
  const [selectedLocation, setSelectedLocation] = useState<string>('')
  
  // Rejoin form
  const [rejoinUsername, setRejoinUsername] = useState('')
  const [rejoinVibeKey, setRejoinVibeKey] = useState('')
  const [vibeKeyAmbiguous, setVibeKeyAmbiguous] = useState(false)

  // Auto-validate code from URL and check for existing session
  useEffect(() => {
    if (initialCode && !entryToken) {
      // First check if there's an existing session for this event
      const existingSession = getLocalSession()
      
      if (existingSession) {
        // Validate code and check if session belongs to this event
        validateAndRejoin(initialCode, existingSession)
      } else {
        // No existing session, validate code normally
        validateCode(initialCode)
      }
    }
  }, [initialCode, entryToken])

  useEffect(() => {
    if (!entryToken) return
    const admissionToken = entryToken
    let cancelled = false

    async function validateAdmissionEntry() {
      setStep('entry')
      setIsLoading(true)
      setError(null)

      try {
        const startResponse = await fetch('/api/events/auto-start', { method: 'POST' })
        if (!startResponse.ok) {
          throw new Error('Could not check the scheduled event start. Please try again.')
        }
        const response = await fetch(`/api/events/admission/entry/${encodeURIComponent(admissionToken)}`, {
          cache: 'no-store',
        })
        const payload = await response.json() as {
          error?: string
          type?: 'ambassador' | 'spot' | 'pass'
          title?: string
          location?: string
          claimed?: boolean
          event?: Event
        }
        if (!response.ok || !payload.event || !payload.type) {
          throw new Error(payload.error || 'This admission link is not available.')
        }
        if (cancelled) return

        const entry = {
          type: payload.type,
          title: payload.title || '',
          location: payload.location || '',
          claimed: payload.claimed === true,
        }
        setEvent(payload.event)
        setEventCode(payload.event.event_code)
        setAdmissionEntry(entry)
        setUsername(generateEventUsernameClient(payload.event.show_name))
        setVibeKey(generateVibeKey())

        const existingSession = getLocalSession()
        if (entry.type === 'ambassador' && entry.claimed && existingSession?.eventId !== payload.event.id) {
          setError('This ambassador invite has already been claimed.')
          return
        }

        if (existingSession?.eventId === payload.event.id && entry.type !== 'pass') {
          const claimResponse = await fetch('/api/events/admission/claim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              eventId: payload.event.id,
              eventUserId: existingSession.eventUserId,
              sessionToken: existingSession.sessionToken,
              entryToken: admissionToken,
            }),
            cache: 'no-store',
          })
          const claimPayload = await claimResponse.json() as { user?: EventUser; error?: string }
          if (claimResponse.ok && claimPayload.user) {
            setLocalSession(getUserSession(claimPayload.user))
            router.push(`/show/${payload.event.id}`)
            return
          }
          if (claimResponse.status !== 401) {
            throw new Error(claimPayload.error || 'Could not use this admission link.')
          }
        }

        setStep('identity')
      } catch (entryError) {
        if (cancelled) return
        setError(entryError instanceof Error ? entryError.message : 'Could not verify this admission link.')
        setStep('entry')
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    void validateAdmissionEntry()
    return () => {
      cancelled = true
    }
  }, [entryToken, router])

  async function applyAdmissionEntry(user: EventUser): Promise<EventUser> {
    if (!entryToken || !event) return user
    const response = await fetch('/api/events/admission/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: event.id,
        eventUserId: user.id,
        sessionToken: user.session_token,
        entryToken,
      }),
      cache: 'no-store',
    })
    const payload = await response.json() as { user?: EventUser; error?: string }
    if (!response.ok || !payload.user) {
      throw new EventIdentityRequestError(payload.error || 'Could not use this admission link.', response.status)
    }
    return payload.user
  }

  // Check if existing session is valid for this event
  async function validateAndRejoin(code: string, existingSession: UserSession) {
    setIsLoading(true)
    setError(null)

    try {
      const startResponse = await fetch('/api/events/auto-start', { method: 'POST' })
      if (!startResponse.ok) throw new Error('Could not check the scheduled event start.')
    } catch (startError) {
      console.error('Could not start due CampusConnect events:', startError)
      setError(startError instanceof Error ? startError.message : 'Could not check the scheduled event start.')
      setIsLoading(false)
      return
    }

    const supabase = createClient()
    
    // Get the event by code
    const { data: event, error: eventError } = await supabase
      .from('events')
      .select('*')
      .eq('event_code', code.toUpperCase())
      .single()

    if (eventError || !event) {
      // Event not found, clear session and show join form
      clearLocalSession()
      setEvent(null)
      setStep('code')
      setIsLoading(false)
      return
    }

    // Check if event has ended
    if (event.status === 'ended') {
      clearLocalSession()
      setEvent(event)
      setStep('code')
      setIsLoading(false)
      return
    }

    if (event.status === 'upcoming') {
      setError('This event has not started yet.')
      setEvent(event)
      setIsLoading(false)
      return
    }

    // Check if the existing session belongs to this event
    if (existingSession.eventId === event.id) {
      // Session matches this event! Validate the session is still valid
      try {
        let eventUser = await requestEventIdentity('session', {
          action: 'session',
          eventId: event.id,
          eventUserId: existingSession.eventUserId,
          sessionToken: existingSession.sessionToken,
        })

        if (joinedViaQr) {
          eventUser = await requestEventIdentity('session', {
            action: 'vip',
            eventId: event.id,
            eventUserId: eventUser.id,
            sessionToken: existingSession.sessionToken,
            joinedViaQr: true,
          })
        }

        setLocalSession(getUserSession({ ...eventUser, vibe_key: existingSession.vibeKey }))
        setIsLoading(false)
        router.push(`/show/${event.id}`)
        return
      } catch (sessionError) {
        if (
          !(sessionError instanceof EventIdentityRequestError)
          || ![401, 404].includes(sessionError.status)
        ) {
          console.error('Could not validate your saved event identity:', sessionError)
          setError(sessionError instanceof Error ? sessionError.message : 'Could not verify your saved account.')
          setIsLoading(false)
          return
        }
      }
    }

    if (await rejoinAuthenticatedAccount(event)) return

    // Session not valid for this event, proceed to create new identity
    setEvent(event)
    if (event) {
      setUsername(generateEventUsernameClient(event.show_name))
    }
    setVibeKey(generateVibeKey())
    setStep('identity')
    setIsLoading(false)
  }

  async function rejoinAuthenticatedAccount(event: Event, authUserId?: string): Promise<boolean> {
    const supabase = createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && authError.name !== 'AuthSessionMissingError') {
      console.error('Could not identify the signed-in event user:', authError)
      setError('Could not verify your account. Please try again.')
      setIsLoading(false)
      return true
    }

    if (!user || (authUserId && user.id !== authUserId)) return false

    let existingUser: EventUser
    try {
      existingUser = await requestEventIdentity('session', { action: 'auth', eventId: event.id })
    } catch (requestError) {
      if (requestError instanceof EventIdentityRequestError && requestError.status === 404) {
        return false
      }
      console.error('Could not find your existing event account:', requestError)
      setError(requestError instanceof Error ? requestError.message : 'Could not find your existing account.')
      setIsLoading(false)
      return true
    }

    if (joinedViaQr) {
      try {
        existingUser = await requestEventIdentity('session', {
          action: 'vip',
          eventId: event.id,
          eventUserId: existingUser.id,
          sessionToken: existingUser.session_token,
          joinedViaQr: true,
        })
      } catch (vipError) {
        console.error('Could not apply the QR join badge:', vipError)
        setError('Could not apply the QR join badge. Please try scanning again.')
        setIsLoading(false)
        return true
      }
    }

    try {
      existingUser = await applyAdmissionEntry(existingUser)
    } catch (admissionError) {
      console.error('Could not apply event admission link to existing account:', admissionError)
      setError(admissionError instanceof Error ? admissionError.message : 'Could not use this admission link.')
      setIsLoading(false)
      return true
    }

    const savedSession = getLocalSession()
    if (savedSession?.eventUserId === existingUser.id) {
      existingUser.vibe_key = savedSession.vibeKey
    }

    setLocalSession(getUserSession(existingUser))
    setIsLoading(false)
    router.push(`/show/${event.id}`)
    return true
  }

  async function rejoinLocalEventSession(event: Event, session: UserSession): Promise<boolean> {
    if (session.eventId !== event.id) return false

    let existingUser: EventUser
    try {
      existingUser = await requestEventIdentity('session', {
        action: 'session',
        eventId: event.id,
        eventUserId: session.eventUserId,
        sessionToken: session.sessionToken,
      })
    } catch (requestError) {
      if (
        requestError instanceof EventIdentityRequestError
        && [401, 404].includes(requestError.status)
      ) {
        return false
      }
      console.error('Could not restore your event identity:', requestError)
      setError(requestError instanceof Error ? requestError.message : 'Could not restore your account. Please try again.')
      setIsLoading(false)
      return true
    }

    if (joinedViaQr) {
      try {
        existingUser = await requestEventIdentity('session', {
          action: 'vip',
          eventId: event.id,
          eventUserId: existingUser.id,
          sessionToken: session.sessionToken,
          joinedViaQr: true,
        })
      } catch (vipError) {
        console.error('Could not apply the QR join badge:', vipError)
        setError('Could not apply the QR join badge. Please try scanning again.')
        setIsLoading(false)
        return true
      }
    }

    try {
      existingUser = await applyAdmissionEntry(existingUser)
    } catch (admissionError) {
      console.error('Could not apply event admission link to saved account:', admissionError)
      setError(admissionError instanceof Error ? admissionError.message : 'Could not use this admission link.')
      setIsLoading(false)
      return true
    }

    setLocalSession(getUserSession({ ...existingUser, vibe_key: session.vibeKey }))
    setIsLoading(false)
    router.push(`/show/${event.id}`)
    return true
  }

  async function validateCode(code: string) {
    setIsLoading(true)
    setError(null)

    try {
      const startResponse = await fetch('/api/events/auto-start', { method: 'POST' })
      if (!startResponse.ok) throw new Error('Could not check the scheduled event start.')
    } catch (startError) {
      console.error('Could not start due CampusConnect events:', startError)
      setError(startError instanceof Error ? startError.message : 'Could not check the scheduled event start.')
      setIsLoading(false)
      return
    }
    
    const supabase = createClient()
    const { data: event, error } = await supabase
      .from('events')
      .select('*')
      .eq('event_code', code.toUpperCase())
      .single()

    if (error || !event) {
      setError('Event not found. Check the code and try again.')
      setIsLoading(false)
      return
    }

    if (event.status === 'ended') {
      setError('This event has ended.')
      setIsLoading(false)
      return
    }

    if (event.status === 'upcoming') {
      setError('This event has not started yet.')
      setIsLoading(false)
      return
    }

    const rememberedSession = getLocalSession()
    if (rememberedSession && await rejoinLocalEventSession(event, rememberedSession)) return
    if (await rejoinAuthenticatedAccount(event)) return

    setEvent(event)
    
    // Generate new identity
    if (event) {
      setUsername(generateEventUsernameClient(event.show_name))
    }
    setVibeKey(generateVibeKey())
    
    setStep('identity')
    setIsLoading(false)
  }

  function handleCodeSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (eventCode.trim()) {
      validateCode(eventCode.trim())
    }
  }

  function regenerateIdentity() {
    if (event) {
      setUsername(generateEventUsernameClient(event.show_name))
    }
    setVibeKey(generateVibeKey())
    setRejoinDetailsCopied(false)
    setError(null)
  }

  async function copyRejoinDetails() {
    try {
      await navigator.clipboard.writeText(
        `Event Code: ${event?.event_code ?? eventCode}\nUsername: ${username}\nVibe Key: ${vibeKey}`,
      )
      setRejoinDetailsCopied(true)
    } catch (copyError) {
      console.error('Could not copy the event rejoin details:', copyError)
      setError('Could not copy your rejoin details. Please write down the event code, username, and Vibe Key before continuing.')
    }
  }

  async function handleRejoin(e: React.FormEvent) {
    e.preventDefault()
    if (!event) return
    
    setIsLoading(true)
    setError(null)
    
    let existingUser: EventUser
    try {
      existingUser = await requestEventIdentity('rejoin', {
        eventCode: event.event_code,
        username: vibeKeyAmbiguous ? rejoinUsername.trim() : undefined,
        vibeKey: rejoinVibeKey.trim().toUpperCase(),
        joinedViaQr,
      })
    } catch (requestError) {
      console.error('Could not look up the event profile:', requestError)
      if (requestError instanceof EventIdentityRequestError && requestError.status === 409) {
        setVibeKeyAmbiguous(true)
      }
      setError(requestError instanceof Error
        ? requestError.message
        : 'We could not check your profile right now. Check your connection and try again.')
      setIsLoading(false)
      return
    }

    try {
      existingUser = await applyAdmissionEntry(existingUser)
    } catch (admissionError) {
      console.error('Could not apply event admission link to rejoined account:', admissionError)
      setError(admissionError instanceof Error ? admissionError.message : 'Could not use this admission link.')
      setIsLoading(false)
      return
    }

    // Restore session
    setLocalSession(getUserSession(existingUser))
    
    router.push(`/show/${event.id}`)
  }

  function proceedToLocation() {
    if (admissionEntry) {
      setSelectedLocation(admissionEntry.location)
      setStep('selfie')
      return
    }

    // If event has multiple locations, show location selection
    const eventLocations = event?.locations?.length ? event.locations : event?.location ? [event.location] : []
    if (eventLocations.length > 1) {
      setStep('location')
    } else {
      setSelectedLocation(eventLocations[0] || '')
      setStep('selfie')
    }
  }

  function proceedToSelfie() {
    setStep('selfie')
  }

  async function handleSelfieComplete(blob: Blob | null) {
    if (!event) return
    
    setIsLoading(true)
    setSelfieBlob(blob)

    try {
      const supabase = createClient()
      const { data: { user: authUser }, error: authError } = await supabase.auth.getUser()
      if (authError && authError.name !== 'AuthSessionMissingError') {
        console.error('Could not verify the signed-in user before joining:', authError)
        setError('Could not verify your account. Please try again.')
        setIsLoading(false)
        return
      }

      if (authUser && await rejoinAuthenticatedAccount(event, authUser.id)) return

      let selfieUrl = null

      // Upload selfie if provided
      if (blob) {
        const formData = new FormData()
        // Determine video extension from blob type
        const videoExt = blob.type.includes('webm') ? 'webm' : 'mp4'
        formData.append('file', blob, `clip.${videoExt}`)
        formData.append('eventId', event.id)
        formData.append('username', username)

        const uploadRes = await fetch('/api/upload', {
          method: 'POST',
          body: formData,
        })

        if (uploadRes.ok) {
          const { url } = await uploadRes.json()
          selfieUrl = url
        } else {
          const uploadErrorText = await uploadRes.text()
          setError(`Failed to upload video: ${uploadErrorText || uploadRes.statusText}`)
          setIsLoading(false)
          return
        }
      }

      let newUser: EventUser
      try {
        newUser = await requestEventIdentity('join', {
          eventId: event.id,
          username,
          vibeKey,
          selfieUrl,
          joinedViaQr,
          location: selectedLocation,
          authUserId: authUser?.id ?? null,
          entryToken,
        })
      } catch (joinError) {
        if (
          authUser
          && joinError instanceof EventIdentityRequestError
          && joinError.status === 409
          && await rejoinAuthenticatedAccount(event, authUser.id)
        ) {
          return
        }
        console.error('Could not create event profile:', joinError)
        setError(joinError instanceof Error ? joinError.message : 'Failed to join event. Please try again.')
        setIsLoading(false)
        return
      }

      // Save session
      setLocalSession(getUserSession(newUser))

      // Navigate to show
      router.push(`/show/${event.id}`)
    } catch (e) {
      console.error('handleSelfieComplete error:', e)
      setError('Something went wrong. Please try again.')
      setIsLoading(false)
    }
  }

  // Render steps
  if (step === 'entry') {
    return (
      <main className="min-h-dvh flex items-center justify-center bg-[#08020f] p-4 text-white">
        <Card className="w-full max-w-md border-white/10 bg-[#12091b]">
          <CardHeader className="text-center">
            <CardTitle>{isLoading ? 'Checking admission link' : 'Admission link unavailable'}</CardTitle>
            <CardDescription className="text-white/65">
              {isLoading ? 'Verifying the event and your access.' : error || 'This link cannot be used right now.'}
            </CardDescription>
          </CardHeader>
          {!isLoading && (
            <CardContent>
              <Button className="w-full" onClick={() => router.replace('/')}>
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back
              </Button>
            </CardContent>
          )}
        </Card>
      </main>
    )
  }

  if (step === 'welcome') {
    return (
      <main className="min-h-dvh bg-[#08020f] px-4 py-5 text-white">
        <div
          className="relative mx-auto flex min-h-[calc(100dvh-2.5rem)] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-white/5 px-4 pb-4 pt-3"
          style={{
            background:
              'radial-gradient(ellipse at 100% 30%, rgba(119, 0, 202, .32), transparent 44%), radial-gradient(ellipse at 0% 85%, rgba(93, 0, 180, .28), transparent 45%), #10071b',
          }}
        >
          <div className="relative z-10 flex justify-center">
            <div className="flex rounded-full bg-white/50 p-1 text-sm font-semibold text-[#30253b]">
              <button
                type="button"
                onClick={() => setEntryIntent('new')}
                className={`rounded-full px-5 py-2 transition-colors ${entryIntent === 'new' ? 'bg-[#a000f5] text-white shadow-lg shadow-purple-950/40' : ''}`}
              >
                I am new
              </button>
              <button
                type="button"
                onClick={() => setEntryIntent('rejoin')}
                className={`rounded-full px-5 py-2 transition-colors ${entryIntent === 'rejoin' ? 'bg-[#a000f5] text-white shadow-lg shadow-purple-950/40' : ''}`}
              >
                I am back
              </button>
            </div>
          </div>

          <div className="relative z-10 mt-6 rounded-xl border border-purple-300/10 bg-gradient-to-br from-[#4c087f]/90 to-[#260a48]/95 px-4 pb-4 pt-5 shadow-xl shadow-purple-950/30">
            <h1 className="text-[30px] font-bold leading-tight tracking-tight">I am new</h1>
            <p className="mt-1 text-sm text-purple-100/75">Tap to join event</p>
            <button
              type="button"
              onClick={() => {
                setEntryIntent('new')
                setError(null)
                setStep('code')
              }}
              className="mt-4 flex h-11 w-full items-center justify-between rounded-full bg-gradient-to-r from-[#bd00ff] to-[#8200ee] px-4 text-left font-semibold shadow-lg shadow-purple-950/40 transition hover:brightness-110"
            >
              Join Event
              <ArrowRight className="h-4 w-4" />
            </button>
            <div className="mt-4 flex flex-col items-center text-center">
              <Sparkles className="h-7 w-7 text-fuchsia-500" aria-hidden="true" />
              <p className="mt-1 max-w-44 text-[10px] leading-relaxed text-purple-100/70">
                Discover events, meet people,
                <br />
                start your journey
              </p>
            </div>
          </div>

          <div className="my-4 flex items-center gap-3 text-xs text-white/40" aria-hidden="true">
            <span className="h-px flex-1 bg-white/15" />
            or
            <span className="h-px flex-1 bg-white/15" />
          </div>

          <div className="relative z-10 rounded-xl border border-white/5 bg-[#0b0611]/95 px-4 pb-5 pt-5">
            <h2 className="text-[30px] font-bold leading-tight tracking-tight">I am back</h2>
            <p className="mt-1 text-sm text-purple-100/75">Continue with my vibe key</p>
            <button
              type="button"
              onClick={() => {
                setEntryIntent('rejoin')
                setError(null)
                setStep('code')
              }}
              className="mt-4 flex h-11 w-full items-center gap-2 rounded-full border border-purple-500/80 px-4 font-semibold text-fuchsia-500 transition hover:bg-purple-500/10"
            >
              <KeyRound className="h-4 w-4" />
              Continue
            </button>
          </div>

          <p className="relative z-10 mt-auto pt-5 text-center text-[9px] text-white/70">
            By continuing you agree to the Terms · Privacy Policy
          </p>
        </div>
      </main>
    )
  }

  if (step === 'code') {
    return (
      <main className="min-h-dvh flex flex-col items-center justify-center bg-[#08020f] p-4">
        <div className="w-full max-w-md space-y-6">
          {/* Logo */}
          <div className="flex flex-col items-center gap-2">
            <div className="w-16 h-16 rounded-2xl bg-primary/20 border border-primary/30 overflow-hidden p-2">
              <Image 
                src="/logo.png" 
                alt="CandySwap"
                width={48}
                height={48}
                className="object-contain"
              />
            </div>
            <h1 className="text-2xl font-bold text-foreground">Join Event</h1>
          </div>

          {/* Code Entry */}
          <Card className="border-border/50 bg-card/50 backdrop-blur-sm">
            <CardHeader className="text-center">
              <CardTitle className="text-foreground">Enter Event Code</CardTitle>
              <CardDescription>
                Enter the code displayed at your event
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCodeSubmit} className="space-y-4">
                <Input
                  placeholder="LNK-XXX-000"
                  value={eventCode}
                  onChange={(e) => setEventCode(e.target.value.toUpperCase())}
                  className="text-center font-mono text-lg uppercase bg-input tracking-wider"
                  maxLength={11}
                  autoFocus
                />
                {error && (
                  <p className="text-sm text-destructive text-center">{error}</p>
                )}
                <Button type="submit" className="w-full" disabled={isLoading || !eventCode.trim()}>
                  {isLoading ? (
                    <Spinner className="mr-2" />
                  ) : (
                    <ArrowRight className="mr-2 h-4 w-4" />
                  )}
                  Continue
                </Button>
              </form>
            </CardContent>
          </Card>

          <div className="text-center">
            <Button
              variant="ghost"
              className="text-muted-foreground"
              onClick={() => initialCode ? router.push('/') : setStep('welcome')}
            >
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back
            </Button>
          </div>
        </div>
      </main>
    )
  }

  if (step === 'identity') {
    return (
      <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-[#05020b] px-5 py-8 text-white">
        <div className="pointer-events-none absolute -left-32 top-12 h-80 w-80 rounded-full bg-fuchsia-700/20 blur-[100px]" />
        <div className="pointer-events-none absolute -right-32 bottom-0 h-96 w-96 rounded-full bg-violet-700/20 blur-[110px]" />
        <div className="relative z-10 mx-auto flex w-full max-w-md flex-col items-center text-center">
          <div className="flex items-center gap-2.5 self-start">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-fuchsia-500 to-violet-700 shadow-[0_0_24px_rgba(192,38,211,0.5)]">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="min-w-0 max-w-[calc(100%-3rem)] truncate text-lg font-semibold tracking-tight">
              {event?.show_name || 'Your Event'}
            </span>
          </div>

          <div className="relative mt-5 h-56 w-full max-w-sm sm:h-64" aria-hidden="true">
            <div className="absolute left-1/2 top-1/2 h-44 w-64 -translate-x-1/2 -translate-y-1/2 rotate-[-8deg] rounded-[45%] border border-fuchsia-400/30 bg-gradient-to-br from-fuchsia-600/30 via-violet-700/20 to-transparent shadow-[0_0_60px_rgba(168,85,247,0.45)]" />
            <div className="absolute left-1/2 top-1/2 h-36 w-72 -translate-x-1/2 -translate-y-1/2 rotate-[8deg] rounded-[45%] border border-violet-400/25 bg-gradient-to-r from-violet-600/15 via-fuchsia-500/25 to-transparent" />
            <div className="absolute left-[8%] top-[25%] h-20 w-20 rotate-[-12deg] overflow-hidden rounded-[26px] border-2 border-fuchsia-200/70 bg-violet-950 shadow-[0_0_28px_rgba(217,70,239,0.5)]">
              <Image src="/bg2.png" alt="" fill sizes="80px" className="object-cover" />
            </div>
            <div className="absolute right-[8%] top-[20%] h-24 w-24 rotate-[10deg] overflow-hidden rounded-[30px] border-2 border-violet-200/70 bg-violet-950 shadow-[0_0_28px_rgba(139,92,246,0.55)]">
              <Image src="/bg3.png" alt="" fill sizes="96px" className="object-cover" />
            </div>
            <div className="absolute bottom-[5%] left-1/2 h-[100px] w-[100px] -translate-x-1/2 rotate-[-3deg] overflow-hidden rounded-[32px] border-2 border-fuchsia-200/80 bg-violet-950 shadow-[0_0_32px_rgba(217,70,239,0.65)]">
              <Image src="/bg1.png" alt="" fill sizes="100px" className="object-cover" />
            </div>
            <div className="absolute left-0 top-[23%] flex items-center gap-1.5 rounded-full border border-fuchsia-300/25 bg-[#170a2a]/90 px-2.5 py-1 text-[10px] font-medium shadow-lg shadow-fuchsia-950/40">
              <MapPin className="h-3 w-3 text-fuchsia-300" />
              Near you
            </div>
            <div className="absolute right-0 top-[27%] flex items-center gap-1.5 rounded-full border border-fuchsia-300/25 bg-[#170a2a]/90 px-2.5 py-1 text-[10px] font-medium shadow-lg shadow-fuchsia-950/40">
              <MessageCircle className="h-3 w-3 text-fuchsia-300" />
              Chat
            </div>
            <div className="absolute bottom-[9%] right-[8%] flex items-center gap-1.5 rounded-full border border-fuchsia-300/25 bg-[#170a2a]/90 px-2.5 py-1 text-[10px] font-medium shadow-lg shadow-fuchsia-950/40">
              <Compass className="h-3 w-3 text-fuchsia-300" />
              Explore
            </div>
            <Sparkles className="absolute left-1/2 top-[12%] h-4 w-4 -translate-x-1/2 text-fuchsia-200" />
          </div>

          <h1 className="mt-1 max-w-full break-words text-[clamp(2rem,8vw,3rem)] font-medium leading-[1.05] tracking-tight">
            Welcome to
            <span className="block bg-gradient-to-r from-fuchsia-200 via-fuchsia-500 to-violet-400 bg-clip-text font-bold text-transparent">
              {event?.show_name || 'Your Event'}
            </span>
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-white/65 sm:text-base">
            SWAP - MEET - SELL
            <br />
            For Free
          </p>

          {event && (
            <div className="mt-4 flex max-w-full items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-white/65">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-fuchsia-300" />
              <span className="truncate">
                Joining {event.show_name}
                {(admissionEntry?.location || event.location) ? ` · ${admissionEntry?.location || event.location}` : ''}
              </span>
            </div>
          )}

          {entryIntent === 'new' ? (
            <div className="mt-6 w-full max-w-[320px]">
              {error && <p className="mb-3 text-sm text-red-300" role="alert">{error}</p>}
              <Button
                onClick={() => {
                  setEntryIntent('new')
                  proceedToLocation()
                }}
                className="h-14 w-full rounded-full border border-fuchsia-200/25 bg-gradient-to-r from-[#b900ff] via-[#a100f5] to-[#7900e8] text-base font-semibold text-white shadow-[0_0_34px_rgba(177,0,255,0.5)] transition hover:brightness-110"
                disabled={isLoading}
              >
                {isLoading ? <Spinner className="mr-2" /> : null}
                Join in as Guest
                {!isLoading && (
                  <span className="ml-auto flex h-8 w-8 items-center justify-center rounded-full bg-white/15">
                    <ArrowRight className="h-4 w-4" />
                  </span>
                )}
              </Button>
              <p className="mt-3 text-[10px] tracking-wide text-white/40">
                Get approved inside <span className="px-1 text-fuchsia-300">·</span> Me <span className="px-1 text-fuchsia-300">›</span> Get Approved
              </p>
              <button
                type="button"
                onClick={() => {
                  setError(null)
                  setEntryIntent('rejoin')
                }}
                className="mt-5 text-xs text-white/55 underline decoration-white/25 underline-offset-4 transition hover:text-white"
              >
                Already joined? Rejoin
              </button>

              <details className="mt-4 rounded-xl border border-white/10 bg-white/[0.035] p-3 text-left">
                <summary className="cursor-pointer text-xs font-medium text-white/75">
                  View identity and save instructions
                </summary>
                <div className="mt-3 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs text-white/45">Your username</p>
                      <p className="truncate text-sm font-semibold">{username}</p>
                    </div>
                    <Button type="button" variant="ghost" size="sm" onClick={regenerateIdentity} className="shrink-0 text-white/75 hover:bg-white/10 hover:text-white">
                      <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                      Regenerate
                    </Button>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs text-white/45">Your Vibe Key</p>
                      <p className="font-mono text-sm font-semibold text-fuchsia-300">{vibeKey}</p>
                    </div>
                    <Button type="button" variant="ghost" size="sm" onClick={copyRejoinDetails} className="shrink-0 text-white/75 hover:bg-white/10 hover:text-white">
                      {rejoinDetailsCopied ? <Check className="mr-1.5 h-4 w-4" /> : <Copy className="mr-1.5 h-4 w-4" />}
                      {rejoinDetailsCopied ? 'Copied' : 'Copy details'}
                    </Button>
                  </div>
                  <p className="text-xs leading-relaxed text-white/45">
                    Keep your event code and Vibe Key to rejoin on another device. Your browser saves this profile after you join.
                  </p>
                </div>
              </details>
            </div>
          ) : (
            <section className="mt-6 w-full max-w-sm rounded-3xl border border-white/10 bg-[#10071a]/90 p-5 text-left shadow-2xl shadow-fuchsia-950/25 backdrop-blur">
              <h2 className="text-xl font-semibold">Welcome back</h2>
              <p className="mt-1 text-sm text-white/55">Continue with your Vibe Key.</p>
              <form
                onSubmit={(formEvent) => {
                  setEntryIntent('rejoin')
                  handleRejoin(formEvent)
                }}
                className="mt-4 space-y-3"
              >
                <div className="space-y-1.5">
                  <Label htmlFor="rejoin-vibe" className="text-xs font-medium text-white/75">Vibe Key</Label>
                  <Input
                    id="rejoin-vibe"
                    placeholder="ENTER YOUR VIBE KEY"
                    value={rejoinVibeKey}
                    onChange={(e) => {
                      setRejoinVibeKey(e.target.value.toUpperCase())
                      setVibeKeyAmbiguous(false)
                      setRejoinUsername('')
                    }}
                    className="h-10 rounded-xl border-white/10 bg-[#09040f] font-mono uppercase placeholder:text-white/35"
                    maxLength={10}
                  />
                </div>
                {vibeKeyAmbiguous && (
                  <div className="space-y-1.5">
                    <Label htmlFor="rejoin-username" className="text-xs font-medium text-white/75">
                      Username (to distinguish matching profiles)
                    </Label>
                    <Input
                      id="rejoin-username"
                      placeholder="Your previous username"
                      value={rejoinUsername}
                      onChange={(e) => setRejoinUsername(e.target.value)}
                      className="h-10 rounded-xl border-white/10 bg-[#09040f]"
                      required
                    />
                  </div>
                )}
                {error && <p className="text-center text-sm text-red-300" role="alert">{error}</p>}
                <Button type="submit" className="h-11 w-full rounded-full bg-gradient-to-r from-[#b900ff] to-[#7900e8] text-white hover:brightness-110" disabled={isLoading}>
                  {isLoading ? <Spinner className="mr-2" /> : <UserCheck className="mr-2 h-4 w-4" />}
                  Rejoin Event
                </Button>
              </form>
              <button
                type="button"
                onClick={() => {
                  setError(null)
                  setEntryIntent('new')
                }}
                className="mt-4 w-full text-center text-xs text-white/55 transition hover:text-white"
              >
                Back to guest entry
              </button>
            </section>
          )}

          <Button variant="ghost" className="mt-3 text-white/45 hover:bg-white/5 hover:text-white" onClick={() => setStep('code')}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back
          </Button>
        </div>
      </main>
    )
  }

  if (step === 'location') {
    return (
      <main className="min-h-dvh flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md space-y-6">
          {/* Event Info */}
          <div className="text-center space-y-1">
            <p className="text-sm text-muted-foreground">Joining</p>
            <h1 className="text-2xl font-bold text-foreground">{event?.show_name}</h1>
            <p className="text-sm font-mono text-primary">{event?.event_code}</p>
            {event?.location && (
              <p className="flex items-center justify-center gap-1.5 pt-1 text-sm text-muted-foreground">
                <MapPin className="h-4 w-4 shrink-0" />
                <span>{event.location}</span>
              </p>
            )}
          </div>

          {/* Location Selection Card */}
          <Card className="border-border/50 bg-card/50 backdrop-blur-sm">
            <CardHeader className="text-center">
              <CardTitle className="text-foreground flex items-center justify-center gap-2">
                <MapPin className="h-5 w-5 text-primary" />
                Select Your Location
              </CardTitle>
              <CardDescription>
                Choose your location. Everyone at this event can see each other, and your location will be shown.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-3">
                {event?.locations?.map((loc) => (
                  <Button
                    key={loc}
                    variant={selectedLocation === loc ? 'default' : 'outline'}
                    className="w-full h-14 text-lg justify-start px-4"
                    onClick={() => setSelectedLocation(loc)}
                  >
                    <MapPin className="mr-3 h-5 w-5" />
                    {loc}
                  </Button>
                ))}
              </div>

              {error && (
                <p className="text-sm text-destructive text-center">{error}</p>
              )}

              <Button 
                onClick={proceedToSelfie} 
                className="w-full" 
                disabled={isLoading || !selectedLocation}
              >
                {isLoading ? (
                  <Spinner className="mr-2" />
                ) : (
                  <ArrowRight className="mr-2 h-4 w-4" />
                )}
                Continue to Selfie
              </Button>
            </CardContent>
          </Card>

          <div className="text-center">
            <Button variant="ghost" className="text-muted-foreground" onClick={() => setStep('identity')}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back
            </Button>
          </div>
        </div>
      </main>
    )
  }

  if (step === 'selfie') {
    return (
      <SelfieCapture
        variant="join"
        recordOnCameraChoice
        username={username}
        onCapture={handleSelfieComplete}
        onBack={() => setStep(event?.locations && event.locations.length > 1 ? 'location' : 'identity')}
        isLoading={isLoading}
        error={error}
      />
    )
  }

  return null
}