'use client'

import { Suspense, use } from 'react'
import { JoinFlow } from '@/components/join/join-flow'
import { Spinner } from '@/components/ui/spinner'

export default function AdmissionJoinPage({
  params,
}: {
  params: Promise<{ entryToken: string }>
}) {
  const { entryToken } = use(params)

  return (
    <Suspense fallback={
      <main className="min-h-dvh flex items-center justify-center">
        <Spinner className="w-8 h-8" />
      </main>
    }>
      <JoinFlow entryToken={entryToken} />
    </Suspense>
  )
}
