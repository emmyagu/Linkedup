'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { CircleAlert, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

export default function ProofViewPage() {
  const params = useParams<{ viewToken: string }>()
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isStale, setIsStale] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const viewToken = params.viewToken
    if (!viewToken) {
      setError('This proof link is not valid.')
      setIsLoading(false)
      return
    }

    let cancelled = false
    async function loadProof() {
      try {
        const response = await fetch(`/api/proof-it/view/${encodeURIComponent(viewToken)}`, {
          cache: 'no-store',
        })
        const payload = await response.json() as { videoUrl?: string; error?: string }
        if (!response.ok || !payload.videoUrl) {
          if (!cancelled) {
            setIsStale(response.status === 410)
            setError(payload.error || 'Could not load this proof.')
          }
          return
        }
        if (!cancelled) setVideoUrl(payload.videoUrl)
      } catch (loadError) {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Could not load this proof.')
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    void loadProof()
    return () => {
      cancelled = true
    }
  }, [params.viewToken])

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#080B14] px-4 py-8 text-white">
      <section className="w-full max-w-xl space-y-4 rounded-2xl border border-white/10 bg-[#141418] p-5 sm:p-7">
        <div className="flex items-center gap-2 text-red-300">
          <ShieldCheck className="h-5 w-5" />
          <h1 className="text-xl font-bold">PROOF IT</h1>
        </div>
        {isLoading ? (
          <div className="flex justify-center py-8"><Spinner className="h-7 w-7" /></div>
        ) : videoUrl ? (
          <video src={videoUrl} controls playsInline className="aspect-video w-full rounded-xl bg-black" />
        ) : (
          <div className="space-y-3">
            <CircleAlert className="h-6 w-6 text-red-300" />
            <p className="text-sm text-white/70">{isStale ? 'This proof is stale. Request fresh proof.' : error}</p>
            {isStale && <Link href="/proof-it"><Button>Request fresh proof</Button></Link>}
          </div>
        )}
        {error && videoUrl && <p className="text-sm text-red-300" role="alert">{error}</p>}
      </section>
    </main>
  )
}
