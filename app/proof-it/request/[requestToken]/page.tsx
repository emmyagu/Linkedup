'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, Camera, Check, Copy, RotateCcw, Send, Square, Video } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

type CameraMode = 'selfie' | 'back'

export default function ProofRequestPage() {
  const params = useParams<{ requestToken: string }>()
  const router = useRouter()
  const videoRef = useRef<HTMLVideoElement>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const timerRef = useRef<number | null>(null)
  const startedAtRef = useRef<number | null>(null)

  const [cameraMode, setCameraMode] = useState<CameraMode>('selfie')
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const [isRecording, setIsRecording] = useState(false)
  const [recording, setRecording] = useState<Blob | null>(null)
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null)
  const [viewUrl, setViewUrl] = useState<string | null>(null)
  const [isSending, setIsSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const stopRecording = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
  }, [])

  const beginRecording = useCallback(async (mode: CameraMode = cameraMode) => {
    if (isRecording || isSending) return

    setCameraMode(mode)
    setError(null)
    setRecording(null)
    setViewUrl(null)
    if (recordingUrl) URL.revokeObjectURL(recordingUrl)
    setRecordingUrl(null)

    const duration = 15

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: mode === 'back' ? 'environment' : 'user',
          width: { ideal: 480, max: 480 },
          height: { ideal: 480, max: 480 },
        },
        audio: true,
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
      }

      chunksRef.current = []
      const types = [
        'video/webm;codecs=vp8,opus',
        'video/webm',
        'video/mp4',
      ]
      const mimeType = types.find((type) => MediaRecorder.isTypeSupported(type))
      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: 200_000,
        audioBitsPerSecond: 32_000,
      })
      recorderRef.current = recorder

      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data)
      }
      recorder.onstop = () => {
        const elapsed = Math.max(
          1,
          Math.min(duration, Math.round((Date.now() - (startedAtRef.current ?? Date.now())) / 1000)),
        )
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'video/webm' })
        stream.getTracks().forEach((track) => track.stop())
        streamRef.current = null
        setIsRecording(false)
        setRecordingSeconds(elapsed)
        if (blob.size === 0) {
          setError('No video was captured. Allow camera access and try again.')
          return
        }
        setRecording(blob)
        setRecordingUrl(URL.createObjectURL(blob))
      }

      recorder.start(100)
      startedAtRef.current = Date.now()
      setRecordingSeconds(0)
      setIsRecording(true)
      timerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - (startedAtRef.current ?? Date.now())) / 1000)
        setRecordingSeconds(Math.min(duration, elapsed))
        if (elapsed >= duration) stopRecording()
      }, 100)
    } catch (recordError) {
      console.error('Could not start PROOF IT camera recording:', recordError)
      setError('Allow camera and microphone access to record this proof.')
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
      setIsRecording(false)
    }
  }, [cameraMode, isRecording, isSending, recordingUrl, stopRecording])

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current)
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    streamRef.current?.getTracks().forEach((track) => track.stop())
    if (recordingUrl) URL.revokeObjectURL(recordingUrl)
  }, [recordingUrl])

  async function sendProof() {
    if (!recording || isSending) return
    setIsSending(true)
    setError(null)

    try {
      const formData = new FormData()
      formData.set('file', recording, recording.type.includes('mp4') ? 'proof.mp4' : 'proof.webm')
      formData.set('durationSeconds', String(recordingSeconds))

      const response = await fetch(`/api/proof-it/requests/${encodeURIComponent(params.requestToken)}`, {
        method: 'POST',
        body: formData,
      })
      const payload = await response.json() as { viewUrl?: string; error?: string }
      if (!response.ok || !payload.viewUrl) {
        throw new Error(payload.error || 'Could not publish this proof.')
      }

      const absoluteUrl = new URL(payload.viewUrl, window.location.origin).toString()
      setViewUrl(absoluteUrl)
    } catch (sendError) {
      console.error('Could not publish PROOF IT video:', sendError)
      setError(sendError instanceof Error ? sendError.message : 'Could not publish this proof.')
    } finally {
      setIsSending(false)
    }
  }

  async function copyViewLink() {
    if (!viewUrl) return
    try {
      await navigator.clipboard.writeText(viewUrl)
      setError(null)
    } catch (copyError) {
      console.error('Could not copy PROOF IT link:', copyError)
      setError('Could not copy the proof link. Check clipboard permissions and try again.')
    }
  }

  const duration = 15
  const secondsRemaining = Math.max(0, duration - recordingSeconds)

  return (
    <main className="relative flex min-h-dvh flex-col overflow-y-auto bg-[radial-gradient(ellipse_at_50%_0%,rgba(55,28,95,0.28),transparent_48%),radial-gradient(ellipse_at_100%_75%,rgba(90,10,28,0.18),transparent_45%),#070812] px-4 py-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] text-white">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col">
        <header className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => router.push('/proof-it')}
            aria-label="Back to PROOF IT"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/10 bg-white/[0.04] text-white/75 hover:border-red-400/40 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-red-500/30 bg-red-500/10">
            <Video className="h-5 w-5 text-red-400" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-black">PROOF IT</h1>
            <p className="text-[10px] text-white/50">Record something live. Make me believe you.</p>
          </div>
          <span className="rounded-full border border-red-400/25 bg-red-400/10 px-2 py-1 text-[9px] font-bold text-red-300">LIVE CAMERA</span>
        </header>

        {!viewUrl ? (
          <section className="flex flex-1 flex-col items-center justify-center py-4 sm:py-6">
            <div className="w-full rounded-3xl border border-red-400/25 bg-[linear-gradient(145deg,rgba(28,14,22,0.94),rgba(13,13,22,0.98))] p-4 shadow-[0_18px_56px_rgba(0,0,0,0.42),0_0_34px_rgba(239,16,56,0.08)] sm:p-6">
              <div className="mb-5 text-center">
                <div className="mx-auto flex w-fit items-center gap-2 rounded-full border border-red-400/30 bg-black/30 px-3 py-1.5">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" />
                  <span className="text-[9px] font-bold uppercase tracking-[0.16em] text-rose-100">
                    {isRecording ? `00:${String(secondsRemaining).padStart(2, '0')} remaining` : '15-second maximum'}
                  </span>
                </div>
                <h2 className="mt-1 text-xl font-bold">Record your proof</h2>
                <p className="mt-1 text-xs text-white/50">Timer starts with the camera. Stop early or let it reach zero.</p>
              </div>

              <div className="relative mx-auto grid aspect-square w-full max-w-[min(74vw,20rem)] place-items-center overflow-hidden rounded-full border-[3px] border-rose-400/80 bg-black shadow-[0_0_0_5px_rgba(244,63,94,0.08),0_0_42px_rgba(239,16,56,0.16)]">
                {recordingUrl ? (
                  <video
                    src={recordingUrl}
                    autoPlay
                    loop
                    muted
                    playsInline
                    className="h-full w-full rounded-full bg-black object-cover"
                  />
                ) : (
                  <video
                    ref={videoRef}
                    autoPlay
                    muted
                    playsInline
                    className={`h-full w-full rounded-full bg-black object-cover ${cameraMode === 'selfie' ? 'scale-x-[-1]' : ''} ${isRecording ? '' : 'hidden'}`}
                  />
                )}
                {!isRecording && !recordingUrl && (
                  <div className="absolute inset-0 grid place-items-center bg-black/70 px-8 text-center">
                    <div>
                      <Camera className="mx-auto h-8 w-8 text-red-400" />
                      <p className="mt-2 text-xs text-white/55">Choose a camera to start.</p>
                    </div>
                  </div>
                )}
                {isRecording && (
                  <span className="absolute left-1/2 top-4 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-red-300/50 bg-black/85 px-3 py-1.5 font-mono text-[10px] font-bold tabular-nums text-white shadow-lg shadow-black/30">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" />
                    <span className="font-sans uppercase tracking-wider text-red-200">REC</span>
                    00:{String(secondsRemaining).padStart(2, '0')}
                  </span>
                )}
              </div>

              {!recording && !isRecording && (
                <div className="mx-auto mt-5 grid grid-cols-2 gap-3">
                  <Button
                    type="button"
                    onClick={() => void beginRecording('selfie')}
                    className="h-12 rounded-xl bg-white/[0.07] font-semibold text-white hover:bg-white/[0.12]"
                    aria-label="Record a selfie for up to 15 seconds"
                  >
                    <Camera className="mr-2 h-4 w-4" />
                    Selfie · 15s
                  </Button>
                  <Button
                    type="button"
                    onClick={() => void beginRecording('back')}
                    className="h-12 rounded-xl bg-white/[0.07] font-semibold text-white hover:bg-white/[0.12]"
                    aria-label="Record a back-camera video for up to 15 seconds"
                  >
                    <Camera className="mr-2 h-4 w-4" />
                    Back cam · 15s
                  </Button>
                </div>
              )}

              {isRecording && (
                <Button type="button" onClick={stopRecording} className="mt-5 h-12 w-full rounded-xl border border-red-300/45 bg-red-500/15 font-semibold text-white shadow-[0_8px_24px_rgba(239,16,56,0.12)] hover:bg-red-500/25">
                  <Square className="mr-2 h-4 w-4 fill-current" />
                  Stop recording · {recordingSeconds}s
                </Button>
              )}

              {recording && (
                <div className="mt-5 grid gap-2">
                  <Button type="button" onClick={() => void sendProof()} disabled={isSending} className="h-11 rounded-xl bg-gradient-to-r from-red-600 to-rose-500 font-bold text-white hover:from-red-500 hover:to-rose-400">
                    {isSending ? <Spinner className="mr-2 h-4 w-4" /> : <Send className="mr-2 h-4 w-4" />}
                    {isSending ? 'GENERATING LINK…' : 'GENERATE LINK & SHARE'}
                  </Button>
                  <Button type="button" onClick={() => void beginRecording(cameraMode)} disabled={isSending} variant="outline" className="h-10 rounded-xl border-white/15 bg-white/[0.03] text-white/75 hover:bg-white/[0.08]">
                    <RotateCcw className="mr-2 h-4 w-4" />
                    Retake
                  </Button>
                </div>
              )}
            </div>
          </section>
        ) : (
          <section className="flex flex-1 flex-col items-center justify-center py-6">
            <div className="w-full rounded-3xl border border-emerald-400/20 bg-[#11121b]/95 p-5 text-center shadow-[0_20px_70px_rgba(0,0,0,0.3)] sm:p-7">
              <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-400/10 text-emerald-300">
                <Check className="h-7 w-7" />
              </div>
              <h2 className="mt-3 text-lg font-bold">Your proof link is ready</h2>
              <p className="mt-1 text-xs leading-relaxed text-white/55">
                Share this link. The live video expires after 60 minutes or 3 views.
              </p>
              <div className="mt-4 break-all rounded-xl border border-white/10 bg-black/30 p-3 text-left text-[11px] text-emerald-100">
                {viewUrl}
              </div>
              <Button type="button" onClick={() => void copyViewLink()} variant="outline" className="mt-3 h-10 w-full rounded-xl border-white/15 bg-white/[0.03]">
                <Copy className="mr-2 h-4 w-4" />
                Copy link
              </Button>
              <Button type="button" onClick={() => router.push('/proof-it')} variant="ghost" className="mt-1 h-9 w-full text-white/60 hover:text-white">
                Back to PROOF IT
              </Button>
            </div>
          </section>
        )}

        {error && (
          <p className="mb-2 rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-200" role="alert">
            {error}
          </p>
        )}
      </div>
    </main>
  )
}
