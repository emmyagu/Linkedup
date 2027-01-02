'use client'

import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, MessageCircle, Store, Video } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { SelfieCapture } from '@/components/join/selfie-capture'
import { createClient } from '@/lib/supabase/client'
import { markChatRead } from '@/lib/utils/notification-badges'

type StorePost = {
  id: string
  durationSeconds: number
  createdAt: string
  videoUrl: string
  recordingMode: 'selfie' | 'back'
  owner: { id: string; username: string; selfieUrl: string | null }
}

type StoreChat = {
  id: string
  partner: { id: string; username: string; selfieUrl: string | null } | null
  lastMessage: string
  lastMessageAt: string
}

export function StorefrontFeed({
  eventId,
  sessionToken,
  currentUserId,
  ownerId,
  ownerName,
  canManage,
  onTalk,
  onClose,
}: {
  eventId: string
  sessionToken: string
  currentUserId: string
  ownerId: string | null
  ownerName?: string | null
  canManage: boolean
  onTalk: (ownerId: string) => Promise<void>
  onClose: () => void
}) {
  const router = useRouter()
  const [tab, setTab] = useState<'wall' | 'chats'>('wall')
  const [posts, setPosts] = useState<StorePost[]>([])
  const [chats, setChats] = useState<StoreChat[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isPublishing, setIsPublishing] = useState(false)
  const [showCapture, setShowCapture] = useState(false)
  const [talkingToId, setTalkingToId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadPosts = useCallback(async () => {
    setIsLoading(true)
    try {
      const ownerQuery = ownerId ? `&ownerId=${encodeURIComponent(ownerId)}` : ''
      const response = await fetch(`/api/events/${eventId}/posts?type=storefront${ownerQuery}`, {
        headers: { 'x-event-session-token': sessionToken },
        cache: 'no-store',
      })
      const payload = await response.json() as { posts?: StorePost[]; error?: string }
      if (!response.ok || !Array.isArray(payload.posts)) {
        throw new Error(payload.error || 'Could not load the Store Wall.')
      }
      setPosts(payload.posts)
      setError(null)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load the Store Wall.')
    } finally {
      setIsLoading(false)
    }
  }, [eventId, ownerId, sessionToken])

  const loadChats = useCallback(async () => {
    setIsLoading(true)
    try {
      const supabase = createClient()
      const { data: chatRows, error: chatError } = await supabase
        .from('chats')
        .select('id, user1_id, user2_id, created_at')
        .eq('event_id', eventId)
        .eq('chat_kind', 'store_chat')
        .eq('is_active', true)
        .or(`user1_id.eq.${currentUserId},user2_id.eq.${currentUserId}`)
        .order('created_at', { ascending: false })

      if (chatError) throw chatError

      const rows = chatRows ?? []
      const partnerIds = rows.map((chat) =>
        chat.user1_id === currentUserId ? chat.user2_id : chat.user1_id,
      )
      const { data: partners } = partnerIds.length
        ? await supabase
          .from('event_users')
          .select('id, username, selfie_url')
          .eq('event_id', eventId)
          .in('id', partnerIds)
        : { data: [] }

      const partnerById = new Map((partners ?? []).map((partner) => [partner.id, partner]))
      const detailed = await Promise.all(rows.map(async (chat) => {
        const partnerId = chat.user1_id === currentUserId ? chat.user2_id : chat.user1_id
        const partner = partnerById.get(partnerId)
        const { data: message } = await supabase
          .from('messages')
          .select('content, created_at, message_type')
          .eq('chat_id', chat.id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        return {
          id: chat.id,
          partner: partner ? {
            id: partner.id,
            username: partner.username,
            selfieUrl: partner.selfie_url,
          } : null,
          lastMessage: message
            ? message.message_type === 'video'
              ? 'Video message'
              : message.message_type === 'audio'
                ? 'Voice message'
                : message.content
            : 'No messages yet',
          lastMessageAt: message?.created_at || chat.created_at,
        } as StoreChat
      }))
      setChats(detailed)
      setError(null)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load STORECHAT.')
    } finally {
      setIsLoading(false)
    }
  }, [currentUserId, eventId])

  useEffect(() => {
    if (tab === 'wall') void loadPosts()
    else void loadChats()
  }, [loadChats, loadPosts, tab])

  async function publishPost(blob: Blob | null, recordingMode: 'selfie' | 'back', durationSeconds: number) {
    if (!blob) {
      setError('A live STOREFRONT recording is required.')
      return
    }
    setIsPublishing(true)
    setError(null)
    try {
      const formData = new FormData()
      formData.set('file', blob, 'storefront.webm')
      formData.set('postType', 'storefront')
      formData.set('recordingMode', recordingMode)
      formData.set('durationSeconds', String(durationSeconds))
      const response = await fetch(`/api/events/${eventId}/posts`, {
        method: 'POST',
        headers: { 'x-event-session-token': sessionToken },
        body: formData,
      })
      const payload = await response.json() as { error?: string }
      if (!response.ok) throw new Error(payload.error || 'Could not publish your STOREFRONT video.')
      setShowCapture(false)
      await loadPosts()
    } catch (publishError) {
      setError(publishError instanceof Error ? publishError.message : 'Could not publish your STOREFRONT video.')
    } finally {
      setIsPublishing(false)
    }
  }

  async function openChat(ownerId: string) {
    setTalkingToId(ownerId)
    setError(null)
    try {
      await onTalk(ownerId)
    } catch (chatError) {
      setError(chatError instanceof Error ? chatError.message : 'Could not open STORECHAT.')
    } finally {
      setTalkingToId(null)
    }
  }

  if (showCapture) {
    return (
      <SelfieCapture
        variant="peep"
        purpose="storefront"
        recordOnCameraChoice
        onCapture={publishPost}
        onBack={() => setShowCapture(false)}
        isLoading={isPublishing}
        error={error}
      />
    )
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="mx-auto flex w-full max-w-md items-center justify-between gap-3 px-3 py-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-emerald-400/20 bg-emerald-400/10 text-emerald-300">
            <Store className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold tracking-wide text-white">STOREFRONT</h2>
            {ownerId && <p className="truncate text-[10px] text-white/45">{ownerName || 'Personal store'}</p>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {canManage && (
            <Button
              type="button"
              size="sm"
              onClick={() => setShowCapture(true)}
              className="h-9 rounded-full bg-emerald-400 px-3 text-xs font-bold text-[#03100a] hover:bg-emerald-300"
            >
              <Video className="mr-1.5 h-4 w-4" />
              Record
            </Button>
          )}
          <Button type="button" variant="ghost" size="icon" aria-label="Close STOREFRONT" onClick={onClose}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-md grid-cols-2 px-3 pb-3 sm:px-4">
        <button
          type="button"
          onClick={() => setTab('wall')}
          className={`h-9 rounded-l-xl border text-[11px] font-bold tracking-wide ${
            tab === 'wall'
              ? 'border-emerald-400/30 bg-emerald-400/15 text-emerald-200'
              : 'border-white/10 bg-white/[0.03] text-white/45'
          }`}
        >
          STORE WALL
        </button>
        <button
          type="button"
          onClick={() => setTab('chats')}
          className={`h-9 rounded-r-xl border border-l-0 text-[11px] font-bold tracking-wide ${
            tab === 'chats'
              ? 'border-emerald-400/30 bg-emerald-400/15 text-emerald-200'
              : 'border-white/10 bg-white/[0.03] text-white/45'
          }`}
        >
          STORECHAT
        </button>
      </div>

      {error && (
        <p className="mx-3 mb-3 rounded-xl border border-red-400/20 bg-red-400/[0.06] p-3 text-xs text-red-300" role="alert">
          {error}
        </p>
      )}

      {isLoading ? (
        <div className="flex flex-1 items-center justify-center"><Spinner className="h-8 w-8 text-emerald-300" /></div>
      ) : tab === 'wall' ? (
        posts.length ? (
          <div className="scrollbar-hidden flex-1 overflow-y-auto px-3 pb-4 sm:px-4">
            <div className="mx-auto w-full max-w-md space-y-3">
              {posts.map((post) => (
                <article key={post.id} className="overflow-hidden rounded-2xl border border-white/10 bg-[#111518]">
                  <div className="relative aspect-[4/5] max-h-[65dvh] w-full overflow-hidden bg-black">
                    <video
                      src={post.videoUrl}
                      muted
                      loop
                      playsInline
                      autoPlay
                      controls
                      preload="metadata"
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="p-3">
                    <div className="mb-3 flex items-center gap-2">
                      <Avatar className="h-9 w-9 border border-white/10">
                        <AvatarImage src={post.owner.selfieUrl || undefined} alt="" />
                        <AvatarFallback className="bg-[#25252d] text-xs text-white/80">
                          {post.owner.username.slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-white">{post.owner.username}</p>
                        <p className="text-[10px] text-white/45">{post.durationSeconds}s · {post.recordingMode === 'back' ? 'Back camera' : 'Front camera'}</p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      onClick={() => void openChat(post.owner.id)}
                      disabled={post.owner.id === currentUserId || talkingToId !== null}
                      className="h-10 w-full rounded-full bg-emerald-400 text-sm font-black text-[#03100a] hover:bg-emerald-300"
                    >
                      <MessageCircle className="mr-2 h-4 w-4" />
                      {talkingToId === post.owner.id ? 'Opening...' : post.owner.id === currentUserId ? 'Your video' : 'CHAT UP'}
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center px-5 text-center">
            <Video className="mb-3 h-10 w-10 text-emerald-300/60" />
            <p className="font-semibold text-white/80">No Store Wall videos yet</p>
            {canManage && (
              <Button type="button" onClick={() => setShowCapture(true)} className="mt-4 rounded-full bg-emerald-400 text-[#03100a]">
                <Video className="mr-2 h-4 w-4" />
                Record your first video
              </Button>
            )}
          </div>
        )
      ) : (
        <div className="scrollbar-hidden flex-1 overflow-y-auto px-3 pb-4 sm:px-4">
          <div className="mx-auto w-full max-w-md space-y-2">
            {chats.length === 0 ? (
              <div className="flex flex-col items-center py-12 text-center">
                <MessageCircle className="mb-3 h-8 w-8 text-white/25" />
                <p className="text-sm font-semibold text-white/75">No store chats yet</p>
                <p className="mt-1 text-xs text-white/40">Chats started from Store Wall appear here.</p>
              </div>
            ) : chats.map((chat) => (
              <button
                type="button"
                key={chat.id}
                onClick={() => {
                  markChatRead(eventId, currentUserId, chat.id, 'store')
                  router.push(`/show/${eventId}/chat/${chat.id}`)
                }}
                className="flex w-full items-center gap-3 rounded-xl border border-white/[0.07] bg-[#14141b] px-3 py-3 text-left hover:border-emerald-400/25"
              >
                <Avatar className="h-10 w-10 border border-white/10">
                  <AvatarImage src={chat.partner?.selfieUrl || undefined} alt="" />
                  <AvatarFallback className="bg-[#25252d] text-xs text-white/80">
                    {chat.partner?.username.slice(0, 2).toUpperCase() || 'ST'}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-white">{chat.partner?.username || 'Store member'}</p>
                  <p className="mt-1 truncate text-[10px] text-white/45">{chat.lastMessage}</p>
                </div>
                <MessageCircle className="h-4 w-4 shrink-0 text-emerald-300" />
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
