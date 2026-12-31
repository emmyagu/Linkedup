'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Mic, Share2, Square, Upload, Volume2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { SelfieImage } from '@/components/show/user-card'

const VIBE_TAGS = [
  'chill',
  'hype',
  'heartbroken',
  'focused',
  'romantic',
  'party',
  'grateful',
  'lowkey',
] as const

type Mood = {
  id: string
  vibeTag: (typeof VIBE_TAGS)[number]
  durationSeconds: number
  createdAt: string
  audioUrl: string
  owner: { id: string; username: string; selfieUrl: string | null }
}

export function MoodSwingFeed({
  eventId,
  sessionToken,
  currentUserId,
  canRecord,
  ownerId,
  ownerName,
  onClose,
}: {
  eventId: string
  sessionToken: string
  currentUserId: string
  canRecord: boolean
  ownerId?: string | null
  ownerName?: string | null
  onClose: () => void
}) {
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const startedAtRef = useRef<number | null>(null)
  const timerRef = useRef<number | null>(null)
  const [moods, setMoods] = useState<Mood[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isRecording, setIsRecording] = useState(false)
  const [isPublishing, setIsPublishing] = useState(false)
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const [recordedAudio, setRecordedAudio] = useState<Blob | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [vibeTag, setVibeTag] = useState<(typeof VIBE_TAGS)[number]>('chill')
  const [error, setError] = useState<string | null>(null)

  const loadMoods = useCallback(async () => {
    setIsLoading(true)
    setMoods([])
    try {
      const ownerQuery = ownerId ? `?ownerId=${encodeURIComponent(ownerId)}` : ''
      const response = await fetch(`/api/events/${eventId}/moods${ownerQuery}`, {
        headers: { 'x-event-session-token': sessionToken },
        cache: 'no-store',
      })
      const payload = await response.json() as { moods?: Mood[]; error?: string }
      if (!response.ok || !Array.isArray(payload.moods)) {
        throw new Error(payload.error || 'Could not load MOODSWING.')
      }
      setMoods(payload.moods)
      setError(null)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load MOODSWING.')
    } finally {
      setIsLoading(false)
    }
  }, [eventId, ownerId, sessionToken])

  useEffect(() => {
    void loadMoods()
  }, [loadMoods])

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current)
    streamRef.current?.getTracks().forEach((track) => track.stop())
    if (previewUrl) URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  function stopRecording() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
  }

  async function startRecording() {
    setError(null)
    setRecordedAudio(null)
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setPreviewUrl(null)

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
      streamRef.current = stream
      chunksRef.current = []
      const supportedTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']
      const mimeType = supportedTypes.find((type) => MediaRecorder.isTypeSupported(type))
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32_000 } : undefined)
      recorderRef.current = recorder
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data)
      }
      recorder.onstop = () => {
        const elapsed = Math.min(15, Math.round((Date.now() - (startedAtRef.current ?? Date.now())) / 1000))
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        stream.getTracks().forEach((track) => track.stop())
        streamRef.current = null
        setIsRecording(false)
        setRecordingSeconds(elapsed)
        if (elapsed < 2 || blob.size === 0) {
          setRecordedAudio(null)
          setError('Record at least 2 seconds of live audio before sending.')
          return
        }
        setRecordedAudio(blob)
        setPreviewUrl(URL.createObjectURL(blob))
      }
      recorder.start(100)
      startedAtRef.current = Date.now()
      setRecordingSeconds(0)
      setIsRecording(true)
      timerRef.current = window.setInterval(() => {
        const elapsed = Math.min(15, Math.floor((Date.now() - (startedAtRef.current ?? Date.now())) / 1000))
        setRecordingSeconds(elapsed)
        if (elapsed >= 15) stopRecording()
      }, 200)
    } catch (recordError) {
      console.error('Could not start live MOOD recording:', recordError)
      setError('Allow microphone access to record a live MOOD.')
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
  }

  async function publishMood() {
    if (!recordedAudio || isPublishing) return
    setIsPublishing(true)
    setError(null)
    try {
      const formData = new FormData()
      formData.set('file', recordedAudio, 'mood.webm')
      formData.set('vibeTag', vibeTag)
      formData.set('durationSeconds', String(recordingSeconds))
      const response = await fetch(`/api/events/${eventId}/moods`, {
        method: 'POST',
        headers: { 'x-event-session-token': sessionToken },
        body: formData,
      })
      const payload = await response.json() as { error?: string }
      if (!response.ok) throw new Error(payload.error || 'Could not publish your MOOD.')
      setRecordedAudio(null)
      if (previewUrl) URL.revokeObjectURL(previewUrl)
      setPreviewUrl(null)
      await loadMoods()
    } catch (publishError) {
      setError(publishError instanceof Error ? publishError.message : 'Could not publish your MOOD.')
    } finally {
      setIsPublishing(false)
    }
  }

  async function shareMood(mood: Mood) {
    try {
      if (navigator.share) {
        await navigator.share({
          title: `${mood.owner.username}'s MOOD`,
          text: `MOODSWING · ${mood.vibeTag}`,
          url: mood.audioUrl,
        })
      } else {
        await navigator.clipboard.writeText(mood.audioUrl)
      }
    } catch (shareError) {
      if (shareError instanceof DOMException && shareError.name === 'AbortError') return
      console.error('Could not share MOOD audio:', shareError)
      setError('Could not share this MOOD.')
    }
  }

  return (
    <section className="flex-1 overflow-y-auto px-3 py-4 sm:px-5 sm:py-6">
      <header className="mx-auto mb-5 flex w-full max-w-4xl items-center justify-between gap-3 sm:mb-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-emerald-400/20 bg-emerald-400/10 shadow-[0_0_24px_rgba(16,185,129,0.12)]">
            <Volume2 className="h-5 w-5 text-emerald-300" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-bold tracking-wide">{ownerId ? 'MOOD' : 'MOODSWING'}</h2>
              <span className="rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-300">
                Live
              </span>
            </div>
            <p className="text-xs text-white/55">Voices and vibes from this event</p>
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Close MOODSWING"
          onClick={onClose}
          className="shrink-0 rounded-full border border-white/10 bg-white/[0.03] hover:border-emerald-400/30 hover:bg-emerald-400/10"
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
      </header>

      {canRecord && (!ownerId || ownerId === currentUserId) && (
        <div className="mx-auto mb-5 w-full max-w-4xl overflow-hidden rounded-2xl border border-emerald-400/20 bg-[radial-gradient(ellipse_at_top_right,rgba(16,185,129,0.12),transparent_55%),linear-gradient(145deg,rgba(8,24,20,0.94),rgba(7,11,12,0.98))] p-4 shadow-[0_18px_50px_rgba(0,0,0,0.24)] sm:mb-6 sm:p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h3 className="font-semibold">Share your MOOD</h3>
              <p className="mt-1 text-xs text-white/50">Record a voice note up to 15 seconds.</p>
            </div>
            <label className="flex w-full items-center justify-between gap-3 text-xs text-white/65 sm:w-auto sm:justify-start">
              <span>Choose your vibe</span>
              <Select
                value={vibeTag}
                onValueChange={(value) => setVibeTag(value as (typeof VIBE_TAGS)[number])}
                disabled={isRecording || isPublishing}
              >
                <SelectTrigger className="h-9 w-36 border-white/15 bg-black/30 text-white focus:ring-emerald-400/30">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-white/10 bg-[#111519] text-white">
                  {VIBE_TAGS.map((tag) => (
                    <SelectItem key={tag} value={tag} className="capitalize focus:bg-emerald-400/15 focus:text-emerald-200">
                      {tag}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          </div>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
            {!isRecording && !recordedAudio && (
              <Button
                type="button"
                onClick={() => void startRecording()}
                className="w-full rounded-xl bg-fuchsia-600 text-white shadow-[0_8px_24px_rgba(192,38,211,0.2)] hover:bg-fuchsia-500 sm:w-auto"
              >
                <Mic className="mr-2 h-4 w-4" />
                Record MOOD
              </Button>
            )}
            {isRecording && (
              <Button type="button" variant="destructive" onClick={stopRecording} className="w-full rounded-xl sm:w-auto">
                <Square className="mr-2 h-4 w-4" />
                Stop recording · {Math.max(15 - recordingSeconds, 0)}s left
              </Button>
            )}
            {previewUrl && <audio src={previewUrl} controls className="h-10 w-full sm:max-w-sm" />}
            {recordedAudio && (
              <>
                <Button type="button" onClick={() => void publishMood()} disabled={isPublishing} className="w-full rounded-xl sm:w-auto">
                  {isPublishing ? <Spinner className="mr-2 h-4 w-4" /> : <Upload className="mr-2 h-4 w-4" />}
                  Send MOOD
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full rounded-xl border-white/15 sm:w-auto"
                  onClick={() => {
                    if (previewUrl) URL.revokeObjectURL(previewUrl)
                    setPreviewUrl(null)
                    setRecordedAudio(null)
                  }}
                  disabled={isPublishing}
                >
                  Retake
                </Button>
              </>
            )}
          </div>
        </div>
      )}
      {!ownerId && !canRecord && (
        <p className="mx-auto mb-5 w-full max-w-4xl rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm leading-relaxed text-white/60">
          Listen to MOODs from the event. Complete your Candy set to become a Creator and record your own.
        </p>
      )}

      {error && <p className="mx-auto mb-4 w-full max-w-4xl rounded-xl border border-red-400/20 bg-red-400/[0.06] p-3 text-sm text-red-300" role="alert">{error}</p>}
      {isLoading ? (
        <div className="flex justify-center py-12"><Spinner className="h-7 w-7" /></div>
      ) : moods.length ? (
        <div className="mx-auto grid w-full max-w-4xl gap-3 sm:grid-cols-2">
          {moods.map((mood) => (
            <article key={mood.id} className="group min-w-0 space-y-3 rounded-2xl border border-white/10 bg-gradient-to-br from-[#17181d] to-[#0d1012] p-4 shadow-[0_12px_35px_rgba(0,0,0,0.2)] transition-colors hover:border-emerald-400/20 sm:p-5">
              <div className="flex min-w-0 items-center gap-3">
                <div className="h-11 w-11 shrink-0 overflow-hidden rounded-full ring-2 ring-emerald-400/40">
                  <SelfieImage
                    src={mood.owner.selfieUrl}
                    alt={mood.owner.username}
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{mood.owner.username}</p>
                  <span className="mt-1 inline-flex max-w-full items-center rounded-full border border-emerald-400/20 bg-emerald-400/[0.08] px-2 py-0.5 text-[10px] capitalize text-emerald-200">
                    {mood.vibeTag}
                  </span>
                </div>
                {mood.owner.id === currentUserId && (
                  <span className="shrink-0 rounded-full bg-white/[0.06] px-2 py-1 text-[10px] text-white/50">You</span>
                )}
              </div>
              <audio className="h-10 w-full min-w-0" src={mood.audioUrl} controls preload="none" />
              <div className="flex items-center justify-between gap-2 text-xs text-white/45">
                <span>{mood.durationSeconds}s</span>
                <Button type="button" variant="ghost" size="sm" className="rounded-full text-white/60 hover:text-emerald-200" onClick={() => void shareMood(mood)}>
                  <Share2 className="mr-1.5 h-3.5 w-3.5" />
                  Share
                </Button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="mx-auto flex w-full max-w-4xl flex-col items-center rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-4 py-12 text-center">
          <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-emerald-400/10 text-emerald-300">
            <Volume2 className="h-5 w-5" />
          </div>
          <p className="font-medium text-white/75">
            {ownerId ? `${ownerName ? ownerName : 'This user'} has not recorded a MOOD yet` : 'No active MOODs yet'}
          </p>
          <p className="mt-1 text-xs text-white/45">
            {ownerId ? 'This person’s MOOD will appear here when they record one.' : 'When people share a voice note, it will show up here.'}
          </p>
        </div>
      )}
    </section>
  )
}
