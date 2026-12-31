'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { Check, Copy, Link2, MapPin, QrCode, Share2, ShieldCheck, Users } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'

type LinkEntry = {
  id: string
  title?: string
  name?: string
  location: string
  claimed_user_id?: string | null
  claimed_at?: string | null
  url: string
}

type ApprovalEntry = {
  id: string
  approved_username: string
  approver_name: string
  approval_method: 'ambassador_chat' | 'spot_qr'
  approved_at: string
}

type AdmissionRecords = {
  ambassadors: LinkEntry[]
  spots: LinkEntry[]
  approvals: ApprovalEntry[]
}

export function EventAdmissionPanel({ eventId }: { eventId: string }) {
  const [records, setRecords] = useState<AdmissionRecords | null>(null)
  const [origin, setOrigin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [copiedEntryId, setCopiedEntryId] = useState<string | null>(null)

  useEffect(() => {
    setOrigin(window.location.origin)
    let cancelled = false

    async function loadRecords() {
      try {
        const response = await fetch(`/api/admin/events/${eventId}/admission-links`, { cache: 'no-store' })
        const payload = await response.json() as AdmissionRecords & { error?: string }
        if (!response.ok) throw new Error(payload.error || 'Could not load event admission links.')
        if (!cancelled) setRecords(payload)
      } catch (loadError) {
        if (cancelled) return
        console.error('Could not load event admission links:', loadError)
        setError(loadError instanceof Error ? loadError.message : 'Could not load event admission links.')
      }
    }

    void loadRecords()
    return () => {
      cancelled = true
    }
  }, [eventId])

  async function copy(url: string, entryId: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(`${origin}${url}`)
      setCopiedEntryId(entryId)
      window.setTimeout(() => {
        setCopiedEntryId((current) => current === entryId ? null : current)
      }, 2000)
      setError(null)
      return true
    } catch (copyError) {
      console.error('Could not copy event admission link:', copyError)
      setError('Could not copy the link. Copy it from the displayed address.')
      return false
    }
  }

  async function share(url: string, title: string) {
    const href = new URL(url, origin).toString()
    if (!navigator.share) {
      const shareUrl = `https://wa.me/?text=${encodeURIComponent(`Join ${title}: ${href}`)}`
      window.open(shareUrl, '_blank', 'noopener,noreferrer')
      return
    }

    try {
      await navigator.share({ title, text: `Join ${title}`, url: href })
    } catch (shareError) {
      if (shareError instanceof Error && shareError.name === 'AbortError') return
      console.error('Could not share event admission link:', shareError)
      setError('Could not share this link. Copy it and share it manually.')
    }
  }

  return (
    <Card className="gap-4 py-4 sm:gap-6 sm:py-6">
      <CardHeader className="px-4 sm:px-6">
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-primary" />
          Admins &amp; Spots
        </CardTitle>
        <CardDescription>
          Share the admin invitation links and Spot QR codes created for this event.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 px-4 sm:space-y-6 sm:px-6">
        {(!records || !origin) && !error && <Spinner className="h-6 w-6" />}
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        {records && origin && (
          <>
            <LinkSection
              heading="Admins"
              icon={<Users className="h-4 w-4 text-primary" />}
              entries={records.ambassadors}
              copiedEntryId={copiedEntryId}
              origin={origin}
              onCopy={copy}
              onShare={share}
              kind="ambassador"
            />
            <LinkSection
              heading="Spots"
              icon={<QrCode className="h-4 w-4 text-primary" />}
              entries={records.spots}
              copiedEntryId={copiedEntryId}
              origin={origin}
              onCopy={copy}
              onShare={share}
              kind="spot"
            />
            <section className="space-y-3">
              <h3 className="font-semibold">Approval history</h3>
              {records.approvals.length === 0 ? (
                <p className="text-sm text-muted-foreground">No approvals have been recorded yet.</p>
              ) : (
                <div className="divide-y divide-border rounded-lg border">
                  {records.approvals.map((approval) => (
                    <div key={approval.id} className="grid gap-1 p-3 sm:grid-cols-[1fr_auto] sm:items-center">
                      <div>
                        <p className="font-medium">{approval.approved_username}</p>
                        <p className="text-xs text-muted-foreground">
                          Approved by {approval.approver_name} · {approval.approval_method === 'spot_qr' ? 'Spot QR' : 'Admin chat'}
                        </p>
                      </div>
                      <time className="text-xs text-muted-foreground" dateTime={approval.approved_at}>
                        {new Date(approval.approved_at).toLocaleString()}
                      </time>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </CardContent>
    </Card>
  )
}

function LinkSection({
  heading,
  icon,
  entries,
  copiedEntryId,
  origin,
  onCopy,
  onShare,
  kind,
}: {
  heading: string
  icon: React.ReactNode
  entries: LinkEntry[]
  copiedEntryId: string | null
  origin: string
  onCopy: (url: string, entryId: string) => Promise<boolean>
  onShare: (url: string, title: string) => Promise<void>
  kind: 'ambassador' | 'spot'
}) {
  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2 font-semibold">
        {icon}
        {heading}
        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">{entries.length}</span>
      </h3>
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">No links configured.</p>
      ) : (
        <div className="grid gap-2">
          {entries.map((entry) => {
            const href = new URL(entry.url, origin).toString()
            const hasCopied = copiedEntryId === entry.id
            return (
              <div
                key={entry.id}
                className="grid min-w-0 grid-cols-[minmax(0,1fr)_60px] gap-x-2 gap-y-2 rounded-xl border border-border/70 bg-card/60 p-2.5"
              >
                <div className="flex min-w-0 items-center gap-2 self-center">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-violet-500/15 text-violet-400">
                    {kind === 'spot' ? <MapPin className="h-4 w-4" /> : <Users className="h-4 w-4" />}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{entry.title || entry.name}</p>
                    <p className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                      <MapPin className="h-3 w-3 shrink-0" />
                      <span className="truncate">{entry.location}</span>
                    </p>
                    {kind === 'ambassador' && (
                      <p className="mt-0.5 text-[10px] text-muted-foreground">
                        {entry.claimed_user_id ? 'Claimed' : 'Not claimed'}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex flex-col items-center justify-self-end">
                  <div className="flex h-14 w-14 items-center justify-center rounded-md bg-white p-1">
                    <QRCodeSVG value={href} size={48} level="M" />
                  </div>
                  <span className="mt-0.5 text-[8px] leading-none text-muted-foreground">Scan to join</span>
                </div>
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="col-span-2 flex min-w-0 items-center gap-1.5 rounded-full bg-muted/50 px-2.5 py-1.5 font-mono text-[10px] hover:bg-muted"
                >
                  <Link2 className="h-3 w-3 shrink-0" />
                  <span className="min-w-0 truncate">{href}</span>
                </a>
                <div className="col-span-2 grid grid-cols-2 gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="default"
                    className="min-w-0 gap-1 whitespace-nowrap border border-white bg-white px-1 text-xs text-slate-950 hover:bg-slate-100 hover:text-slate-950 sm:px-2 sm:text-sm dark:bg-white dark:text-slate-950 dark:hover:bg-slate-100 dark:hover:text-slate-950"
                    onClick={() => void onCopy(entry.url, entry.id)}
                  >
                    {hasCopied
                      ? <Check className="h-3.5 w-3.5" />
                      : <Copy className="h-3.5 w-3.5" />}
                    {hasCopied ? 'Copied' : 'Copy Link'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="default"
                    className="min-w-0 gap-1 whitespace-nowrap border border-violet-600 bg-violet-600 px-1 text-xs text-white hover:bg-violet-500 sm:px-2 sm:text-sm dark:bg-violet-600 dark:text-white dark:hover:bg-violet-500"
                    onClick={() => void onShare(entry.url, entry.title || entry.name || 'Event admission link')}
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    Share
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
