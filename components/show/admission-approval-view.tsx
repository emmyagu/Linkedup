'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { Building2, ChevronRight, MapPin, QrCode, ShieldCheck, Users, X } from 'lucide-react'
import { SelfieImage } from '@/components/show/user-card'
import { QrCodeReader } from '@/components/qr-code-reader'
import type { Event, EventUser, UserSession } from '@/lib/types'

type ApprovalDirectory = {
  role: 'guest' | 'ambassador'
  isApproved: boolean
  approvalRequired: boolean
  ambassadors: Array<{
    id: string
    username: string
    selfie_url: string | null
    title: string
    location: string
  }>
  spots: Array<{ id: string; name: string; location: string; spot_code: string }>
}

export function AdmissionApprovalView({
  event,
  currentUser,
  session,
  initialTab = 'ambassadors',
  onClose,
  onOpenChat,
}: {
  event: Event
  currentUser: EventUser
  session: UserSession
  initialTab?: 'ambassadors' | 'spots'
  onClose?: () => void
  onOpenChat: (userId: string) => Promise<boolean>
}) {
  const [directory, setDirectory] = useState<ApprovalDirectory | null>(null)
  const [tab, setTab] = useState<'ambassadors' | 'spots'>(initialTab)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedSpot, setSelectedSpot] = useState<ApprovalDirectory['spots'][number] | null>(null)
  const [spotScanError, setSpotScanError] = useState<string | null>(null)

  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])

  useEffect(() => {
    let cancelled = false

    async function loadDirectory() {
      setIsLoading(true)
      setError(null)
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
        const payload = await response.json() as ApprovalDirectory & { error?: string }
        if (!response.ok) throw new Error(payload.error || 'Could not load approval options.')
        if (!cancelled) setDirectory(payload)
      } catch (loadError) {
        if (cancelled) return
        console.error('Could not load approval options:', loadError)
        setError(loadError instanceof Error ? loadError.message : 'Could not load approval options.')
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    void loadDirectory()
    return () => {
      cancelled = true
    }
  }, [event.id, session.eventUserId, session.sessionToken])

  async function handleSpotScan(spot: ApprovalDirectory['spots'][number], contents: string) {
    setSpotScanError(null)

    let scannedUrl: URL
    try {
      scannedUrl = new URL(contents, window.location.origin)
    } catch {
      setSpotScanError('This QR code is not valid for this approval spot.')
      return
    }

    const scannedToken = scannedUrl.pathname.match(/^\/join\/(spot-[a-f0-9]{48})$/i)?.[1]
    if (!scannedToken || scannedToken !== spot.spot_code) {
      setSpotScanError(`Scan the QR code for ${spot.name}.`)
      return
    }

    try {
      const response = await fetch('/api/events/admission/spot-approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: event.id,
          eventUserId: session.eventUserId,
          sessionToken: session.sessionToken,
          entryToken: scannedToken,
        }),
        cache: 'no-store',
      })
      const payload = await response.json() as { approved?: boolean; spotName?: string; error?: string }
      if (!response.ok || payload.approved !== true) {
        throw new Error(payload.error || 'Could not approve this Spot check-in.')
      }
      window.location.reload()
    } catch (scanError) {
      console.error('Could not approve scanned Spot:', scanError)
      setSpotScanError(scanError instanceof Error ? scanError.message : 'Could not verify this Spot QR.')
    }
  }

  return (
    <section className="flex-1 overflow-y-auto px-3 py-5 sm:px-5 sm:py-7">
      <div className="mx-auto w-full max-w-xl space-y-5">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-emerald-300">
              {event.show_name}
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-white sm:text-3xl">Request Approval</h1>
            <p className="mt-1 text-sm text-white/50">
              {tab === 'ambassadors' ? 'Choose an Admin to chat with' : 'Choose a Spot to check in'}
            </p>
          </div>
          {onClose && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Close approval options"
              onClick={onClose}
              className="shrink-0 rounded-full border border-white/10 bg-white/[0.03] text-white/65 hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </header>

        {isLoading ? (
          <div className="flex justify-center rounded-2xl border border-white/10 bg-white/[0.025] p-10"><Spinner className="h-7 w-7" /></div>
        ) : error ? (
          <p className="rounded-xl border border-red-400/20 bg-red-400/[0.06] p-4 text-sm text-red-200" role="alert">
            {error}
          </p>
        ) : directory?.approvalRequired ? (
          <>
            {directory.isApproved && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-300/15 bg-emerald-300/[0.06] px-3 py-2.5 text-xs text-emerald-100/80">
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-300" />
                Your event entry is approved.
              </div>
            )}
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-white/[0.035] p-1" role="tablist" aria-label="Approval methods">
              <Button
                type="button"
                role="tab"
                aria-selected={tab === 'ambassadors'}
                variant="ghost"
                onClick={() => setTab('ambassadors')}
                className={`h-10 rounded-lg text-xs font-semibold transition-colors sm:text-sm ${
                  tab === 'ambassadors'
                    ? 'bg-emerald-400 text-[#03100a] shadow-[0_4px_16px_rgba(16,185,129,0.2)] hover:bg-emerald-300'
                    : 'text-white/55 hover:bg-white/[0.05] hover:text-white'
                }`}
              >
                ADMINS
              </Button>
              <Button
                type="button"
                role="tab"
                aria-selected={tab === 'spots'}
                variant="ghost"
                onClick={() => setTab('spots')}
                className={`h-10 rounded-lg text-xs font-semibold transition-colors sm:text-sm ${
                  tab === 'spots'
                    ? 'bg-emerald-400 text-[#03100a] shadow-[0_4px_16px_rgba(16,185,129,0.2)] hover:bg-emerald-300'
                    : 'text-white/55 hover:bg-white/[0.05] hover:text-white'
                }`}
              >
                SPOTS
              </Button>
            </div>

            {tab === 'ambassadors' ? (
              <div className="space-y-2">
                {directory.ambassadors.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-4 py-10 text-center">
                    <Users className="mx-auto h-6 w-6 text-white/35" />
                    <p className="mt-3 text-sm font-medium text-white/75">No Admins available</p>
                    <p className="mt-1 text-xs text-white/45">There are no claimed Admin invitations for this event yet.</p>
                  </div>
                ) : (
                  directory.ambassadors.map((ambassador) => (
                    <Card key={ambassador.id} className="overflow-hidden rounded-2xl border-white/[0.08] bg-gradient-to-r from-[#15191b] to-[#0d1012] transition-colors hover:border-emerald-300/20">
                      <CardContent className="flex items-center gap-3 p-3 sm:p-4">
                        <div className="h-12 w-12 shrink-0 overflow-hidden rounded-full ring-2 ring-emerald-400/30">
                          <SelfieImage
                            src={ambassador.selfie_url}
                            alt={ambassador.username}
                            className="h-full w-full object-cover"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-white">{ambassador.username}</p>
                          <p className="mt-0.5 truncate text-xs text-white/45">{ambassador.title}</p>
                          <p className="mt-1 flex min-w-0 items-center gap-1 text-xs text-white/50">
                            <MapPin className="h-3 w-3 shrink-0 text-emerald-300/80" />
                            <span className="truncate">{ambassador.location}</span>
                          </p>
                        </div>
                        {ambassador.id !== currentUser.id && (
                          <Button
                            type="button"
                            size="icon"
                            aria-label={`Chat with ${ambassador.username}`}
                            disabled={directory.isApproved || directory.role === 'ambassador'}
                            onClick={() => void onOpenChat(ambassador.id)}
                            className="h-10 w-10 shrink-0 rounded-full bg-emerald-400 text-[#03100a] hover:bg-emerald-300 disabled:bg-white/10 disabled:text-white/35"
                          >
                            <ChevronRight className="h-5 w-5" />
                          </Button>
                        )}
                      </CardContent>
                    </Card>
                  ))
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {directory.spots.length > 0 && (
                  <div className="space-y-2">
                    <p className="px-1 text-xs font-semibold uppercase tracking-wider text-white/45">Available spots</p>
                    {directory.spots.map((spot) => (
                      <Card key={spot.id} className="rounded-2xl border-white/[0.08] bg-gradient-to-r from-[#15191b] to-[#0d1012]">
                        <CardContent className="p-3 sm:p-4">
                          {selectedSpot?.id === spot.id ? (
                            <div className="space-y-3">
                              <div className="flex items-center justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-semibold text-white">{spot.name}</p>
                                  <p className="mt-1 flex min-w-0 items-center gap-1 text-xs text-white/50">
                                    <MapPin className="h-3 w-3 shrink-0 text-emerald-300/80" />
                                    <span className="truncate">{spot.location}</span>
                                  </p>
                                </div>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Close ${spot.name} scanner`}
                                  onClick={() => {
                                    setSelectedSpot(null)
                                    setSpotScanError(null)
                                  }}
                                  className="h-8 w-8 shrink-0 rounded-full border border-white/10"
                                >
                                  <X className="h-4 w-4" />
                                </Button>
                              </div>
                              <QrCodeReader
                                onScan={(contents) => void handleSpotScan(spot, contents)}
                                title={`Scan ${spot.name}`}
                                description={`Scan this Spot's QR code at ${spot.location}.`}
                                scanButtonLabel="TAP TO SCAN SPOT QR"
                              />
                              {spotScanError && (
                                <p className="text-center text-xs text-red-300" role="alert">{spotScanError}</p>
                              )}
                            </div>
                          ) : (
                            <div className="flex items-center gap-3">
                              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-emerald-300/15 bg-emerald-300/[0.08] text-emerald-300">
                                <Building2 className="h-5 w-5" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-semibold text-white">{spot.name}</p>
                                <p className="mt-1 flex min-w-0 items-center gap-1 text-xs text-white/50">
                                  <MapPin className="h-3 w-3 shrink-0 text-emerald-300/80" />
                                  <span className="truncate">{spot.location}</span>
                                </p>
                              </div>
                              <Button
                                type="button"
                                size="icon"
                                aria-label={`Open QR scanner for ${spot.name}`}
                                disabled={directory.isApproved}
                                onClick={() => {
                                  setSpotScanError(null)
                                  setSelectedSpot(spot)
                                }}
                                className="h-10 w-10 shrink-0 rounded-full border border-emerald-300/20 bg-emerald-300/10 text-emerald-300 hover:bg-emerald-300/20"
                              >
                                <QrCode className="h-5 w-5" />
                              </Button>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
                {directory.spots.length === 0 && (
                  <p className="rounded-2xl border border-dashed border-white/10 p-4 text-center text-sm text-white/50">
                    No approval spots are configured for this event.
                  </p>
                )}
              </div>
            )}
          </>
        ) : directory ? (
          <div className="flex items-start gap-3 rounded-2xl border border-emerald-300/15 bg-emerald-300/[0.06] p-4">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
            <div>
              <p className="font-semibold text-white">Approval is not required</p>
              <p className="mt-1 text-sm text-white/55">This event does not require separate admission approval.</p>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  )
}
