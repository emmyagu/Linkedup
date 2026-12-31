'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  ArrowLeft,
  Camera,
  Check,
  Clock3,
  Eye,
  Link2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Video,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

type Proof = {
  id: string
  created_at: string
  expires_at: string
  view_count: number
}

export default function ProofItPage() {
  const [isCreatingRequest, setIsCreatingRequest] = useState(false)
  const [isStartingLiveProof, setIsStartingLiveProof] = useState(false)
  const [proofs, setProofs] = useState<Proof[]>([])
  const [isLoadingProofs, setIsLoadingProofs] = useState(true)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadProofs = useCallback(async () => {
    setIsLoadingProofs(true)
    try {
      const response = await fetch('/api/proof-it/requests', { cache: 'no-store' })
      const payload = await response.json() as { proofs?: Proof[]; error?: string }
      if (!response.ok || !payload.proofs) {
        if (response.status !== 401) throw new Error(payload.error || 'Could not load your proofs.')
        setProofs([])
        return
      }
      setProofs(payload.proofs)
      setError(null)
    } catch (loadError) {
      console.error('Could not load PROOF IT recordings:', loadError)
      setError(loadError instanceof Error ? loadError.message : 'Could not load your proofs.')
    } finally {
      setIsLoadingProofs(false)
    }
  }, [])

  useEffect(() => {
    void loadProofs()
  }, [loadProofs])

  async function requestProof() {
    if (isCreatingRequest) return
    setIsCreatingRequest(true)
    setError(null)
    try {
      const response = await fetch('/api/peep-requests', { method: 'POST' })
      const payload = await response.json() as { id?: string; error?: string }
      if (!response.ok || !payload.id) {
        throw new Error(payload.error || 'Could not create a PROOF request link.')
      }
      window.location.assign(`/peep/request/${encodeURIComponent(payload.id)}`)
    } catch (requestError) {
      console.error('Could not create PROOF request:', requestError)
      setError(requestError instanceof Error ? requestError.message : 'Could not create a PROOF request link.')
      setIsCreatingRequest(false)
    }
  }

  async function startLiveProof() {
    if (isStartingLiveProof) return
    setIsStartingLiveProof(true)
    setError(null)
    try {
      const response = await fetch('/api/proof-it/requests', { method: 'POST' })
      const payload = await response.json() as { url?: string; error?: string }
      if (!response.ok || !payload.url) {
        throw new Error(payload.error || 'Could not start a live PROOF.')
      }
      const liveProofUrl = new URL(payload.url, window.location.origin)
      liveProofUrl.searchParams.set('proactive', '1')
      window.location.assign(liveProofUrl.toString())
    } catch (startError) {
      console.error('Could not start live PROOF:', startError)
      setError(startError instanceof Error ? startError.message : 'Could not start a live PROOF.')
      setIsStartingLiveProof(false)
    }
  }

  async function revokeProof(proofId: string) {
    setRevokingId(proofId)
    setError(null)
    try {
      const response = await fetch('/api/proof-it/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recordId: proofId }),
      })
      const payload = await response.json() as { error?: string }
      if (!response.ok) throw new Error(payload.error || 'Could not revoke this proof.')
      setProofs((current) => current.filter((proof) => proof.id !== proofId))
    } catch (revokeError) {
      console.error('Could not revoke PROOF IT recording:', revokeError)
      setError(revokeError instanceof Error ? revokeError.message : 'Could not revoke this proof.')
    } finally {
      setRevokingId(null)
    }
  }

  return (
    <main className="relative min-h-dvh overflow-y-auto bg-[radial-gradient(ellipse_at_50%_0%,rgba(55,28,95,0.28),transparent_48%),radial-gradient(ellipse_at_100%_60%,rgba(90,10,28,0.17),transparent_45%),#070812] px-3 py-4 text-white sm:px-5 sm:py-7">
      <div className="mx-auto w-full max-w-md space-y-3 pb-[env(safe-area-inset-bottom)]">
        <header className="flex items-center gap-3 px-1">
          <button
            type="button"
            onClick={() => window.location.assign('/')}
            aria-label="Back home"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/10 bg-white/[0.04] text-white/75 hover:border-red-400/40 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-red-500/30 bg-red-500/10">
            <Check className="h-5 w-5 text-red-400" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-black tracking-tight sm:text-2xl">PROOF IT</h1>
            <p className="text-[10px] text-white/55">Make me believe you. Record live for up to 15 seconds.</p>
          </div>
          <span className="flex shrink-0 items-center gap-1 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2 py-1 text-[9px] font-bold text-emerald-300">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-300" />
            LIVE
          </span>
        </header>

        <section className="relative overflow-hidden rounded-2xl border border-red-500/40 bg-[linear-gradient(145deg,rgba(42,8,21,0.96),rgba(12,10,20,0.98)_58%,rgba(22,10,30,0.95))] p-4 shadow-[0_0_34px_rgba(239,16,56,0.12)] sm:p-5">
          <div className="pointer-events-none absolute -right-3 top-4 opacity-[0.08]" aria-hidden="true">
            <ShieldCheck className="h-24 w-24" />
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-red-500/40 bg-red-500/10 px-2 py-1 text-[9px] font-bold uppercase tracking-wider text-red-300">
            <span className="h-1 w-1 rounded-full bg-red-400" />
            Request Proof
          </span>
          <h2 className="relative mt-3 max-w-xs text-3xl font-black leading-[0.98] tracking-tight sm:text-4xl">
            Ask someone to <span className="text-red-500">prove it.</span>
          </h2>
          <p className="mt-2 text-xs text-white/60">Ask someone to record a live selfie or back-camera Proof for you.</p>
          <p className="mt-1 text-[10px] text-white/45">Your private request link is valid for 24 hours.</p>
          <Button
            type="button"
            onClick={() => void requestProof()}
            disabled={isCreatingRequest || isStartingLiveProof}
            className="mt-4 h-11 w-full rounded-full bg-gradient-to-r from-red-600 to-rose-500 text-xs font-extrabold tracking-wide text-white shadow-[0_8px_24px_rgba(239,16,56,0.24)] hover:from-red-500 hover:to-rose-400"
          >
            {isCreatingRequest ? <Spinner className="mr-2 h-4 w-4" /> : <Link2 className="mr-2 h-4 w-4" />}
            {isCreatingRequest ? 'CREATING REQUEST LINK…' : 'REQUEST PROOF'}
            {!isCreatingRequest && <ArrowLeft className="ml-auto h-4 w-4 rotate-180" />}
          </Button>
          <p className="mt-2 text-center text-[9px] text-white/40">
            They get a secure link · No app needed
          </p>
        </section>

        <section className="relative isolate overflow-hidden rounded-3xl border border-red-400/55 bg-[linear-gradient(135deg,rgba(49,10,26,0.98),rgba(17,12,25,0.98)_60%,rgba(24,11,28,0.98))] p-4 shadow-[0_16px_48px_rgba(239,16,56,0.18)] ring-1 ring-red-300/10 sm:p-5">
          <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-red-500/10 blur-2xl" aria-hidden="true" />
          <div className="flex items-center gap-3">
            <div className="relative grid h-14 w-14 shrink-0 place-items-center rounded-2xl border border-red-300/45 bg-red-500/15 shadow-inner shadow-red-300/10">
              <Video className="h-6 w-6 text-rose-200" />
              <span className="absolute -bottom-1.5 rounded-full border border-[#3b1825] bg-[#32131f] px-1.5 py-0.5 text-[9px] font-black text-white">15s</span>
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[9px] font-bold uppercase tracking-wider text-rose-200/80">Live camera · up to 15 seconds</p>
              <h2 className="mt-1 text-base font-extrabold leading-tight text-white sm:text-lg">Record live and send proof</h2>
              <p className="mt-1 text-[11px] leading-relaxed text-white/65">Stop whenever you are ready, or let the timer finish.</p>
            </div>
          </div>
          <Button
            type="button"
            onClick={() => void startLiveProof()}
            disabled={isCreatingRequest || isStartingLiveProof}
            className="relative mt-4 h-12 w-full justify-start rounded-xl bg-gradient-to-r from-red-600 via-rose-500 to-rose-600 px-4 text-xs font-extrabold tracking-wide text-white shadow-[0_8px_24px_rgba(239,16,56,0.3)] hover:from-red-500 hover:via-rose-400 hover:to-rose-500"
          >
            {isStartingLiveProof ? <Spinner className="mr-2 h-4 w-4" /> : <Camera className="mr-2 h-4 w-4" />}
            {isStartingLiveProof ? 'OPENING LIVE CAMERA…' : 'START 15s LIVE PROOF'}
            <ArrowLeft className="ml-auto h-4 w-4 rotate-180" />
          </Button>
        </section>

        <section className="grid grid-cols-3 divide-x divide-white/10 rounded-2xl border border-white/10 bg-white/[0.025] py-3">
          <div className="flex flex-col items-center gap-1 text-center">
            <Video className="h-4 w-4 text-red-400" />
            <span className="text-[9px] text-white/55">Live camera only</span>
          </div>
          <div className="flex flex-col items-center gap-1 text-center">
            <Clock3 className="h-4 w-4 text-red-400" />
            <span className="text-[9px] text-white/55">Max 15 seconds</span>
          </div>
          <div className="flex flex-col items-center gap-1 text-center">
            <Eye className="h-4 w-4 text-emerald-300" />
            <span className="text-[9px] text-white/55">Proof expires in 60 min</span>
          </div>
        </section>

        <section className="rounded-2xl border border-white/10 bg-[#0c0d16]/90 p-3.5 sm:p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-300" />
              <h2 className="text-xs font-semibold">Your active live proofs</h2>
            </div>
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => void loadProofs()} disabled={isLoadingProofs} aria-label="Refresh proofs">
              {isLoadingProofs ? <Spinner className="h-4 w-4" /> : <RefreshCw className="h-3.5 w-3.5" />}
            </Button>
          </div>
          {isLoadingProofs ? (
            <div className="flex justify-center py-4"><Spinner className="h-5 w-5" /></div>
          ) : proofs.length === 0 ? (
            <p className="pt-2 text-[10px] text-white/40">No active live proofs to manage.</p>
          ) : (
            <ul className="mt-2 divide-y divide-white/10">
              {proofs.map((proof) => (
                <li key={proof.id} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                  <div className="min-w-0 text-[10px]">
                    <p className="truncate font-medium">Expires {new Date(proof.expires_at).toLocaleString()}</p>
                    <p className="text-white/45">{proof.view_count} of 3 views used</p>
                  </div>
                  <Button type="button" size="sm" variant="ghost" onClick={() => void revokeProof(proof.id)} disabled={revokingId !== null} className="h-8 shrink-0 px-2 text-[10px] text-red-300 hover:bg-red-400/10">
                    {revokingId === proof.id ? <Spinner className="mr-1 h-3.5 w-3.5" /> : <Trash2 className="mr-1 h-3.5 w-3.5" />}
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
        {error && <p className="rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-200" role="alert">{error}</p>}
      </div>
    </main>
  )
}
