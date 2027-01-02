'use client'

import { useEffect, useState, useRef } from 'react'
import { Clock, Mic, Video, X, Square, Send, ArrowLeft, Sticker, MoreVertical, Crown, LockKeyhole, ShieldCheck, ShoppingBag, MessageCircle } from 'lucide-react'
import type { Chat, EventUser, Message, UserSession, Event } from '@/lib/types'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useRouter, useParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { getLocalSession, clearLocalSession } from '@/lib/utils/session'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { CandyMatchGame } from '@/components/chat/candy-match-game'
import { CandyRainBanner } from '@/components/chat/candy-rain-banner'
import { SelfieImage } from '@/components/show/user-card'
import { SelfieCapture } from '@/components/join/selfie-capture'
import { useCallback } from 'react'
import EmojiPicker from 'emoji-picker-react'
import { Textarea } from '@/components/ui/textarea'
import { getSavedUserName, saveUserName } from '@/lib/utils/user-names'
import { markChatRead } from '@/lib/utils/notification-badges'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'

export default function ChatPage() {
  const params = useParams()
  const eventId = params.eventId as string
  const chatId = params.chatId as string

  const router = useRouter()
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const expiryRequestRef = useRef<string | null>(null)

  // Recording refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const recordingTimerRef = useRef<NodeJS.Timeout | null>(null)

  const [session, setSession] = useState<UserSession | null>(null)
  const [chat, setChat] = useState<Chat | null>(null)
  const [partner, setPartner] = useState<EventUser | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [newMessage, setNewMessage] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [isSending, setIsSending] = useState(false)
  const [replyTo, setReplyTo] = useState<Message | null>(null)
  const [event, setEvent] = useState<Event | null>(null)
  const [timeRemaining, setTimeRemaining] = useState('')
  const [chatRemainingSeconds, setChatRemainingSeconds] = useState<number | null>(null)
  const [chatClosed, setChatClosed] = useState(false)
  const [chatSendError, setChatSendError] = useState<string | null>(null)
  const [showEmojiPicker, setShowEmojiPicker] = useState(false)
  const [selectedEmojis, setSelectedEmojis] = useState<string[]>([])
  const [isMultiSelectMode, setIsMultiSelectMode] = useState(false)
  const [showReportDialog, setShowReportDialog] = useState(false)
  const [showBlockDialog, setShowBlockDialog] = useState(false)
  const [showVideoOptions, setShowVideoOptions] = useState(false)
  const [showChatVideoCapture, setShowChatVideoCapture] = useState(false)
  const [postCaptureType, setPostCaptureType] = useState<'dump' | 'shop' | null>(null)
  const [candyGameComplete, setCandyGameComplete] = useState(false)
  const [isCreator, setIsCreator] = useState(false)
  const [levelUpNotice, setLevelUpNotice] = useState<string | null>(null)
  const [isPublishingPost, setIsPublishingPost] = useState(false)
  const [isSendingChatVideo, setIsSendingChatVideo] = useState(false)
  const [chatVideoError, setChatVideoError] = useState<string | null>(null)
  const [postError, setPostError] = useState<string | null>(null)
  const [postNotice, setPostNotice] = useState<string | null>(null)
  const [reportReason, setReportReason] = useState('')
  const [isProcessingAction, setIsProcessingAction] = useState(false)
  const [approvalState, setApprovalState] = useState<{
    viewerRole: 'guest' | 'ambassador'
    isApproved: boolean
    request: { id: string; status: 'pending' | 'approved'; created_at: string } | null
  } | null>(null)
  const [approvalError, setApprovalError] = useState<string | null>(null)
  const [isApprovalProcessing, setIsApprovalProcessing] = useState(false)
  const [showSaveNameDialog, setShowSaveNameDialog] = useState(false)
  const [savedName, setSavedName] = useState('')
  const [savedNameDraft, setSavedNameDraft] = useState('')
  const [savedNameError, setSavedNameError] = useState('')
  const [showSellUpPrompt, setShowSellUpPrompt] = useState(false)
  const [sellUpSeconds, setSellUpSeconds] = useState(5)
  const [sellUpSellerId, setSellUpSellerId] = useState<string | null>(null)
  const [sellUpSellerName, setSellUpSellerName] = useState('')
  const [sellUpVideo, setSellUpVideo] = useState<{
    id: string
    videoUrl: string
    durationSeconds: number
  } | null>(null)
  const [sellUpError, setSellUpError] = useState<string | null>(null)
  const [sellUpCooldownSeconds, setSellUpCooldownSeconds] = useState(0)

  // Latest broadcast popup (admin -> all attendees). Keep only one.
  const [broadcastMsg, setBroadcastMsg] = useState<{ id: string; content: string; sender_name: string; created_at: string } | null>(null)


  const [blockedPopupOpen, setBlockedPopupOpen] = useState(false)
  const [blockedPopupText, setBlockedPopupText] = useState('')


  // Recording states
  const [isRecording, setIsRecording] = useState(false)
  const [recordingType, setRecordingType] = useState<'video' | 'audio' | null>(null)
  const [recordingTime, setRecordingTime] = useState(0)
  const isLockedIn = chat?.chat_kind === 'lock_in'
  const isStoreChat = chat?.chat_kind === 'store_chat'
  const canUseDumpAndShop = isLockedIn && (isCreator || session?.joinedViaQr === true)
  const partnerDisplayName = partner && session
    ? getSavedUserName(eventId, session.eventUserId, partner.id, partner.username)
    : partner?.username || 'Partner'

  useEffect(() => {
    if (!chat || !session) return
    const kind = chat.chat_kind === 'store_chat'
      ? 'store'
      : 'social'
    markChatRead(eventId, session.eventUserId, chat.id, kind)
  }, [chat, eventId, session])

  useEffect(() => {
    if (!isLockedIn || !partner || !session) {
      setSavedName('')
      setSavedNameDraft('')
      return
    }

    const name = getSavedUserName(eventId, session.eventUserId, partner.id, partner.username)
    setSavedName(name === partner.username ? '' : name)
  }, [eventId, isLockedIn, partner, session])

  useEffect(() => {
    if (!chatId || !session || !isLockedIn) return

    const supabase = createClient()
    const channel = supabase
      .channel(`chat-${chatId}-sellup`)
      .on('broadcast', { event: 'sellup' }, (payload) => {
        const senderId = String(payload.payload?.sellerId || '')
        if (!senderId || senderId === session.eventUserId) return

        setSellUpSellerId(senderId)
        setSellUpSellerName(String(payload.payload?.sellerName || 'Seller'))
        setSellUpVideo(null)
        setSellUpError(null)
        setSellUpSeconds(5)
        setShowSellUpPrompt(true)
      })
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [chatId, isLockedIn, session])

  useEffect(() => {
    if (!showSellUpPrompt) return
    setSellUpSeconds(5)
    const interval = window.setInterval(() => {
      setSellUpSeconds((seconds) => {
        if (seconds <= 1) {
          window.clearInterval(interval)
          setShowSellUpPrompt(false)
          return 0
        }
        return seconds - 1
      })
    }, 1000)
    return () => window.clearInterval(interval)
  }, [showSellUpPrompt])

  function openSaveNameDialog() {
    if (!isLockedIn || !partner || !session) return
    setSavedNameDraft(savedName)
    setSavedNameError('')
    setShowSaveNameDialog(true)
  }

  function savePartnerName() {
    if (!partner || !session) return
    if (!savedNameDraft.trim()) {
      setSavedNameError('Enter a name to save.')
      return
    }

    const didSave = saveUserName(eventId, session.eventUserId, partner.id, savedNameDraft)
    if (!didSave) {
      setSavedNameError('Enter a name to save.')
      return
    }

    const nextName = savedNameDraft.trim().slice(0, 40)
    setSavedName(nextName)
    setShowSaveNameDialog(false)
  }

  useEffect(() => {
    if (sellUpCooldownSeconds <= 0) return
    const interval = window.setInterval(() => {
      setSellUpCooldownSeconds((seconds) => Math.max(0, seconds - 1))
    }, 1000)
    return () => window.clearInterval(interval)
  }, [sellUpCooldownSeconds])

  async function activateSellUp() {
    if (!session || !chat || !isLockedIn || sellUpCooldownSeconds > 0) return
    setSellUpError(null)
    try {
      const response = await fetch('/api/chats/sellup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId,
          eventUserId: session.eventUserId,
          sessionToken: session.sessionToken,
          chatId: chat.id,
        }),
      })
      const payload = await response.json() as {
        activated?: boolean
        remainingSeconds?: number
        error?: string
      }
      if (!response.ok || !payload.activated) {
        if (payload.remainingSeconds) setSellUpCooldownSeconds(payload.remainingSeconds)
        throw new Error(payload.error || 'Could not activate SELLUP.')
      }

      setSellUpCooldownSeconds(15 * 60)
      const supabase = createClient()
      const channel = supabase.channel(`chat-${chat.id}-sellup`)
      channel.subscribe(async (status) => {
        if (status !== 'SUBSCRIBED') return
        await channel.send({
          type: 'broadcast',
          event: 'sellup',
          payload: {
            sellerId: session.eventUserId,
            sellerName: partnerDisplayName,
          },
        })
        void supabase.removeChannel(channel)
      })
    } catch (activationError) {
      setSellUpError(activationError instanceof Error ? activationError.message : 'Could not activate SELLUP.')
    }
  }

  async function openRandomSellUpVideo() {
    if (!sellUpSellerId) return
    setSellUpError(null)
    try {
      const response = await fetch(
        `/api/events/${eventId}/posts?type=storefront&ownerId=${encodeURIComponent(sellUpSellerId)}`,
        {
          headers: { 'x-event-session-token': session?.sessionToken || '' },
          cache: 'no-store',
        },
      )
      const payload = await response.json() as {
        posts?: Array<{ id: string; videoUrl: string; durationSeconds: number }>
        error?: string
      }
      if (!response.ok || !Array.isArray(payload.posts) || payload.posts.length === 0) {
        throw new Error(payload.error || 'This seller has no active STORE video.')
      }
      const randomPost = payload.posts[Math.floor(Math.random() * payload.posts.length)]
      setSellUpVideo(randomPost)
      setShowSellUpPrompt(false)
    } catch (videoError) {
      setSellUpError(videoError instanceof Error ? videoError.message : 'Could not open this STORE video.')
      setShowSellUpPrompt(false)
    }
  }

  async function chatUpFromSellUp() {
    if (!sellUpSellerId || !session) return
    setSellUpError(null)
    try {
      const response = await fetch('/api/chats/store-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId,
          eventUserId: session.eventUserId,
          sessionToken: session.sessionToken,
          sellerId: sellUpSellerId,
        }),
      })
      const payload = await response.json() as { chatId?: string; error?: string }
      if (!response.ok || !payload.chatId) throw new Error(payload.error || 'Could not open STORECHAT.')
      setSellUpVideo(null)
      router.push(`/show/${eventId}/chat/${payload.chatId}`)
    } catch (chatError) {
      setSellUpError(chatError instanceof Error ? chatError.message : 'Could not open STORECHAT.')
    }
  }

  const handleCandyLevelUp = useCallback((level: number, score: number) => {
    setLevelUpNotice(`Level ${level} unlocked · +5 points · ${score} total points`)
    window.setTimeout(() => setLevelUpNotice(null), 6000)
  }, [])

  useEffect(() => {
    if (!chat || chat.chat_kind !== 'talking_stage' || !chat.expires_at) {
      setChatRemainingSeconds(null)
      setChatClosed(false)
      return
    }

    const updateRemaining = () => {
      const remaining = Math.max(0, Math.ceil((Date.parse(chat.expires_at!) - Date.now()) / 1000))
      setChatRemainingSeconds(remaining)
      setChatClosed(remaining === 0)
      if (
        remaining !== 0
        || !session
        || expiryRequestRef.current === chat.id
        || expiryRequestRef.current === `closed:${chat.id}`
      ) return

      expiryRequestRef.current = chat.id
      void (async () => {
        try {
          const response = await fetch(`/api/chats/${chat.id}/expire`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              eventId,
              eventUserId: session.eventUserId,
              sessionToken: session.sessionToken,
            }),
            cache: 'no-store',
          })
          const payload = await response.json() as { closed?: boolean; error?: string }
          if (!response.ok || !payload.closed) {
            throw new Error(payload.error || 'Could not close this timed-out conversation.')
          }
          expiryRequestRef.current = `closed:${chat.id}`
          setChat((current) => current?.id === chat.id ? { ...current, is_active: false } : current)
        } catch (expiryError) {
          console.error('Could not close expired CandySwap:', expiryError)
          setChatSendError('This conversation timed out but could not be closed on the server.')
        }
      })()
    }

    updateRemaining()
    const interval = window.setInterval(updateRemaining, 1000)
    return () => window.clearInterval(interval)
  }, [chat, session, eventId])

  const loadApprovalStatus = useCallback(async () => {
    if (!session || !chat) return
    try {
      const response = await fetch('/api/events/admission/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'status',
          eventId,
          eventUserId: session.eventUserId,
          sessionToken: session.sessionToken,
          chatId: chat.id,
        }),
        cache: 'no-store',
      })
      const payload = await response.json() as {
        viewerRole?: 'guest' | 'ambassador'
        isApproved?: boolean
        request?: { id: string; status: 'pending' | 'approved'; created_at: string } | null
        error?: string
      }
      if (!response.ok) throw new Error(payload.error || 'Could not load approval status.')
      if (payload.viewerRole !== 'guest' && payload.viewerRole !== 'ambassador') {
        setApprovalState(null)
        return
      }
      setApprovalState({
        viewerRole: payload.viewerRole,
        isApproved: payload.isApproved === true,
        request: payload.request ?? null,
      })
      setApprovalError(null)
    } catch (statusError) {
      console.error('Could not load chat approval status:', statusError)
      setApprovalError(statusError instanceof Error ? statusError.message : 'Could not load approval status.')
    }
  }, [session, chat, eventId])

  useEffect(() => {
    if (!session || !chat || !partner) return
    void loadApprovalStatus()
    const interval = window.setInterval(() => void loadApprovalStatus(), 5000)
    return () => window.clearInterval(interval)
  }, [session, chat, partner, loadApprovalStatus])

  useEffect(() => {
    if (
      !session
      || !event?.approval_required
      || approvalState?.viewerRole !== 'guest'
      || partner?.event_role !== 'ambassador'
      || approvalState.isApproved
    ) return

    let cancelled = false
    let paused = false
    const updateTimer = async (action: 'pause' | 'resume') => {
      const response = await fetch('/api/events/admission/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          eventId,
          eventUserId: session.eventUserId,
          sessionToken: session.sessionToken,
        }),
        cache: 'no-store',
      })
      const payload = await response.json() as { error?: string }
      if (!response.ok) throw new Error(payload.error || `Could not ${action} your Guest timer.`)
    }

    void updateTimer('pause').then(() => {
      paused = true
      if (cancelled) return updateTimer('resume')
      return undefined
    }).catch((timerError: unknown) => {
      console.error('Could not pause Guest timer in Ambassador chat:', timerError)
      setApprovalError(timerError instanceof Error ? timerError.message : 'Could not pause your Guest timer.')
    })

    return () => {
      cancelled = true
      if (paused) {
        void updateTimer('resume').catch((timerError: unknown) => {
          console.error('Could not resume Guest timer after Ambassador chat:', timerError)
          setApprovalError(timerError instanceof Error ? timerError.message : 'Could not resume your Guest timer.')
        })
      }
    }
  }, [approvalState, event?.approval_required, eventId, partner?.event_role, session])

  async function submitApprovalAction(action: 'request' | 'approve') {
    if (!session || !chat || !approvalState || isApprovalProcessing) return
    setIsApprovalProcessing(true)
    setApprovalError(null)
    try {
      const response = await fetch('/api/events/admission/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          eventId,
          eventUserId: session.eventUserId,
          sessionToken: session.sessionToken,
          chatId: chat.id,
          requestId: approvalState.request?.id,
        }),
      })
      const payload = await response.json() as { error?: string }
      if (!response.ok) throw new Error(payload.error || 'Could not update approval.')
      await loadApprovalStatus()
    } catch (actionError) {
      console.error('Could not update chat approval:', actionError)
      setApprovalError(actionError instanceof Error ? actionError.message : 'Could not update approval.')
    } finally {
      setIsApprovalProcessing(false)
    }
  }

  async function hasBlockedRelation(supabase: ReturnType<typeof createClient>, user1Id: string, user2Id: string) {
    const { data } = await supabase
      .from('blocked_users')
      .select('id')
      .eq('event_id', eventId)
      .or(
        `and(blocker_id.eq.${user1Id},blocked_id.eq.${user2Id}),and(blocker_id.eq.${user2Id},blocked_id.eq.${user1Id})`
      )
      .limit(1)
      .maybeSingle()

    return Boolean(data)
  }

  // Load initial data
  useEffect(() => {
    async function loadData() {
      if (!eventId || !chatId) {
        router.push('/')
        return
      }

      const localSession = getLocalSession()
      if (!localSession || localSession.eventId !== eventId) {
        router.push('/')
        return
      }
      setSession(localSession)

      const supabase = createClient()

      // Load chat
      const { data: chatData } = await supabase
        .from('chats')
        .select('*')
        .eq('id', chatId)
        .single()

      if (!chatData) {
        router.push(`/show/${eventId}`)
        return
      }
      if (!chatData.is_active) {
        router.push(`/show/${eventId}`)
        return
      }

      // Access control: only participants can view this chat (prevents seeing other users' chats)
      const isParticipant =
        chatData.user1_id === localSession.eventUserId ||
        chatData.user2_id === localSession.eventUserId

      if (!isParticipant) {
        router.push(`/show/${eventId}`)
        return
      }

      setChat(chatData)



      // Load partner
      const partnerId = chatData.user1_id === localSession.eventUserId
        ? chatData.user2_id
        : chatData.user1_id

      const isBlocked = await hasBlockedRelation(supabase, localSession.eventUserId, partnerId)
      if (isBlocked) {
        setChat(chatData)
        setBlockedPopupText('This conversation is blocked. You cannot send messages.')
        setBlockedPopupOpen(true)
        setIsLoading(false)
        return
      }


      const { data: partnerData } = await supabase
        .from('event_users')
        .select('*')
        .eq('id', partnerId)
        .single()

      setPartner(partnerData)

      // Load messages
      const { data: messagesData } = await supabase
        .from('messages')
        .select('*')
        .eq('chat_id', chatId)
        .order('created_at', { ascending: true })

      setMessages(messagesData || [])

      // Load event
      const { data: eventData } = await supabase
        .from('events')
        .select('*')
        .eq('id', eventId)
        .single()

      if (!eventData || eventData.status === 'ended') {
        // Event already ended => block chat and logout user
        clearLocalSession()
        router.push('/')
        return
      }


      setEvent(eventData)
      setIsLoading(false)
    }

    loadData()
  }, [eventId, chatId, router])

  useEffect(() => {
    if (!chat) return

    const supabase = createClient()
    const channel = supabase
      .channel(`chat-${chatId}-lifecycle`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'chats', filter: `id=eq.${chatId}` },
        (payload) => setChat(payload.new as Chat),
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [chat?.id, chatId])

  // Real-time broadcast popup (admin -> all attendees). Keep only latest.
  useEffect(() => {
    if (!eventId) return

    const supabase = createClient()
    let mounted = true

    async function loadExistingLatest() {
      try {
        const { data } = await supabase
          .from('broadcast_messages')
          .select('id, content, sender_id, created_at')
          .eq('event_id', eventId)
          .order('created_at', { ascending: false })
          .limit(1)

        const msg = (data && data[0]) as any
        if (!msg || !mounted) return

        let sender_name = 'ADMIN'
        if (msg.sender_id) {
          const { data: sender } = await supabase
            .from('event_users')
            .select('username')
            .eq('event_id', eventId)
            .eq('id', msg.sender_id)
            .single()
          if (sender?.username) sender_name = sender.username
        }

        setBroadcastMsg({
          id: msg.id,
          content: msg.content,
          sender_name,
          created_at: msg.created_at,
        })
      } catch {
        // ignore
      }
    }

    loadExistingLatest()

    const channel = supabase
      .channel(`event-${eventId}-broadcast-chat-${chatId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'broadcast_messages',
          filter: `event_id=eq.${eventId}`,
        },
        async (payload) => {
          const msg = payload.new as any
          if (!msg?.id) return

          let sender_name = 'ADMIN'
          try {
            if (msg.sender_id) {
              const { data: sender } = await supabase
                .from('event_users')
                .select('username')
                .eq('event_id', eventId)
                .eq('id', msg.sender_id)
                .single()
              if (sender?.username) sender_name = sender.username
            }
          } catch {
            // ignore
          }

          setBroadcastMsg({
            id: msg.id,
            content: msg.content,
            sender_name,
            created_at: msg.created_at,
          })
        }
      )
      .subscribe()

    return () => {
      mounted = false
      supabase.removeChannel(channel)
    }
  }, [eventId, chatId])

  // Real-time subscription for new messages
  useEffect(() => {
    if (!chat) return


    const supabase = createClient()
    const channel = supabase
      .channel(`chat-${chatId}-messages`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `chat_id=eq.${chatId}` },
        (payload) => {
          const newMsg = payload.new as Message
          if (session) {
            markChatRead(
              eventId,
              session.eventUserId,
              chatId,
              chat?.chat_kind === 'store_chat' ? 'store' : 'social',
            )
          }

          if (newMsg.sender_id !== session?.eventUserId && session) {
            playBeep()
            showNotification(
              newMsg.message_type === 'candy_missed' ? 'A candy offer expired.' : newMsg.content,
              partnerDisplayName,
            )
          }


          setMessages(prev => {
            if (prev.some(m => m.id === newMsg.id)) return prev
            return [...prev, newMsg]
          })
        }
      )
      .subscribe()

return () => {
       supabase.removeChannel(channel)
     }
   }, [chat, chatId, session?.eventUserId, partnerDisplayName])

   // Real-time subscription for partner presence
   useEffect(() => {
     if (!partner) return

     const supabase = createClient()
     const channel = supabase
       .channel(`partner-${partner.id}-presence`)
       .on(
         'postgres_changes',
         { event: 'UPDATE', schema: 'public', table: 'event_users', filter: `id=eq.${partner.id}` },
         (payload) => {
           const updatedPartner = payload.new as EventUser
           setPartner(updatedPartner)
         }
       )
       .subscribe()

     return () => {
       supabase.removeChannel(channel)
     }
   }, [partner?.id])



  // Cleanup recording on unmount
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop())
      }
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current)
      }
    }
  }, [])


  // Live camera preview (video recording)
  const [isCameraReady, setIsCameraReady] = useState(false)
  const previewVideoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    if (!isRecording || recordingType !== 'video') {
      setIsCameraReady(false)
      return
    }

    const interval = setInterval(() => {
      const stream = streamRef.current
      const el = previewVideoRef.current
      if (stream && el) {
        try {
          el.srcObject = stream
          el.muted = true
          el.playsInline = true
          el.play().catch(() => {})
          setIsCameraReady(true)
          clearInterval(interval)
        } catch {
          // keep trying
        }
      }
    }, 200)

    return () => clearInterval(interval)
  }, [isRecording, recordingType])

  // Live event timer
  useEffect(() => {
    let interval: NodeJS.Timeout


      const updateTimer = (): void => {

      if (!event) {
        setTimeRemaining('')
        return
      }

      const now = Date.now()
      let endTime = 0

      if (event.ends_at) {
        endTime = new Date(event.ends_at).getTime()
      } else {
        const createdTime = new Date(event.created_at).getTime()
        endTime = createdTime + (event.duration_hours * 60 * 60 * 1000)
      }

      const remaining = endTime - now
      if (remaining <= 0) {
        // Event ended while user is still on the chat => show message and logout
        setTimeRemaining('Event ended')
        clearLocalSession()
        router.push('/')
        return
      }


      const hours = Math.floor(remaining / (1000 * 60 * 60))
      const minutes = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60))
      const seconds = Math.floor((remaining % (1000 * 60)) / 1000)
      setTimeRemaining(`${hours}h ${minutes}m ${seconds}s`)
    }

    if (event) {
      updateTimer()
      interval = setInterval(updateTimer, 1000)
    }

    return () => {
      if (interval) clearInterval(interval)
    }
  }, [event])

  // Scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  async function sendMessage(content: string, type: 'text' | 'video' | 'audio' = 'text'): Promise<boolean> {
    if (!session || !chat || !partner || isSending || chatClosed) return false
    if (type !== 'text' && !isLockedIn) {
      setChatSendError('Voice and video unlock after you Lock In.')
      return false
    }

    setChatSendError(null)
    const supabase = createClient()
    const isBlocked = await hasBlockedRelation(supabase, session.eventUserId, partner.id)
    if (isBlocked) {
      router.push(`/show/${eventId}`)
      return false
    }

    setIsSending(true)
    const replyToId = replyTo?.id || null
    setReplyTo(null)

    const { data, error } = await supabase
      .from('messages')
      .insert({
        chat_id: chatId,
        sender_id: session.eventUserId,
        content: content,
        reply_to_id: replyToId,
        message_type: type
      })
      .select()
      .single()

    if (error) {
      console.error('Send error:', error)
      const candySwapEnded = ['talkingstage has ended', 'candyswap has ended']
        .some((message) => error.message.toLowerCase().includes(message))
      setChatSendError(candySwapEnded ? 'This CandySwap has ended.' : error.message || 'Could not send this message.')
      if (candySwapEnded) {
        setChatClosed(true)
        setChatRemainingSeconds(0)
      }
    } else if (data) {
      // Add message to state immediately
      setMessages(prev => {
        if (prev.some(m => m.id === data.id)) return prev
        return [...prev, data]
      })
    }

    setIsSending(false)
    inputRef.current?.focus()
    return !error && Boolean(data)
  }

  async function handleTextSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (chatClosed) return
    if (isMultiSelectMode && selectedEmojis.length > 0) {
      const emojiMessage = selectedEmojis.join('')
      const sent = await sendMessage(emojiMessage, 'text')
      if (!sent) return
      setSelectedEmojis([])
      setIsMultiSelectMode(false)
      setShowEmojiPicker(false)
      return
    }
    if (!newMessage.trim() || isSending) return
    const sent = await sendMessage(newMessage.trim(), 'text')
    if (sent) setNewMessage('')
  }

  function onEmojiClick(emojiObject: any) {
    const emoji = emojiObject.emoji
    if (isMultiSelectMode) {
      setSelectedEmojis(prev => {
        if (prev.includes(emoji)) {
          return prev.filter(e => e !== emoji)
        }
        return [...prev, emoji]
      })
    } else {
      setNewMessage(prev => prev + emoji)
      setShowEmojiPicker(false)
    }
  }

  function toggleMultiSelectMode() {
    setIsMultiSelectMode(!isMultiSelectMode)
    if (!isMultiSelectMode) {
      setSelectedEmojis([])
    }
  }

  async function sendSelectedEmojis() {
    if (selectedEmojis.length === 0) return
    const emojiMessage = selectedEmojis.join('')
    await sendMessage(emojiMessage, 'text')
    setSelectedEmojis([])
    setIsMultiSelectMode(false)
    setShowEmojiPicker(false)
  }

  function setReply(message: Message) {
    setReplyTo(message)
  }

function cancelReply() {
     setReplyTo(null)
   }

   async function reportUser() {
     if (!partner || !reportReason.trim() || !chat || isProcessingAction) return

     setIsProcessingAction(true)
     const supabase = createClient()

     const { error: reportError } = await supabase.from('reports').insert({
       event_id: eventId,
       reporter_id: session?.eventUserId,
       reported_id: partner.id,
       reason: reportReason,
     })

     if (!reportError && session) {
       const { data: hostData } = await supabase
         .from('event_users')
         .select('id')
         .eq('event_id', eventId)
         .eq('username', 'HOST')
         .single()

       if (hostData) {
         const findHostChat = () => supabase
           .from('chats')
           .select('id, is_active')
           .eq('event_id', eventId)
           .or(
             `and(user1_id.eq.${session.eventUserId},user2_id.eq.${hostData.id}),and(user1_id.eq.${hostData.id},user2_id.eq.${session.eventUserId})`
           )
           .order('is_active', { ascending: false })
           .order('created_at', { ascending: true })
           .limit(1)
           .maybeSingle()

         const { data: existingHostChat, error: lookupError } = await findHostChat()
         if (lookupError) console.error('Could not look up report host chat:', lookupError)

         let hostChatId = existingHostChat?.id

         if (existingHostChat && !existingHostChat.is_active) {
           const { error: reactivateError } = await supabase
             .from('chats')
             .update({ is_active: true })
             .eq('id', existingHostChat.id)
           if (reactivateError) {
             console.error('Could not reopen report host chat:', reactivateError)
             const { data: activeChat, error: reloadError } = await findHostChat()
             if (reloadError) console.error('Could not reload report host chat:', reloadError)
             hostChatId = activeChat?.is_active ? activeChat.id : null
           }
         }

         if (!hostChatId) {
           const { data: newHostChat, error: createError } = await supabase
             .from('chats')
             .insert({
               event_id: eventId,
               user1_id: session.eventUserId,
               user2_id: hostData.id,
               is_active: true,
             })
             .select('id')
             .single()

           hostChatId = newHostChat?.id || null
           if (!hostChatId && createError?.code === '23505') {
             const { data: raceWinner, error: raceError } = await findHostChat()
             if (raceError) console.error('Could not reload report host chat after a concurrent create:', raceError)
             hostChatId = raceWinner?.is_active ? raceWinner.id : null
           } else if (createError) {
             console.error('Could not create report host chat:', createError)
           }
         }

         if (hostChatId) {
           await supabase.from('messages').insert({
             chat_id: hostChatId,
             sender_id: session.eventUserId,
             content: JSON.stringify({
               type: 'user_report',
               reported_id: partner.id,
               reason: reportReason.trim(),
             }),
             message_type: 'text',
           })
         }
       }
     }

     setShowReportDialog(false)
     setReportReason('')
     setIsProcessingAction(false)
   }

   async function blockUser() {
     if (!partner || !chat || !session || isProcessingAction) return

     setIsProcessingAction(true)
     const supabase = createClient()

     await supabase.from('blocked_users').insert({
       event_id: eventId,
       blocker_id: session.eventUserId,
       blocked_id: partner.id,
     })

     await supabase.from('chats').update({ is_active: false }).eq('id', chat.id)

     setShowBlockDialog(false)
     setIsProcessingAction(false)
     router.push(`/show/${eventId}`)
   }

  async function publishSocialVideo(
    blob: Blob | null,
    recordingMode: 'selfie' | 'back',
    durationSeconds: number,
  ) {
    if (!blob || !postCaptureType || !session || !isLockedIn || chatClosed) {
      setPostError('Could not identify this video post. Please record it again.')
      return
    }

    setIsPublishingPost(true)
    setPostError(null)
    setPostNotice(null)
    try {
      const formData = new FormData()
      formData.append('file', blob, blob.type.includes('mp4') ? 'video.mp4' : 'video.webm')
      formData.append('postType', postCaptureType)
      formData.append('recordingMode', recordingMode)
      formData.append('durationSeconds', String(durationSeconds))

      const response = await fetch(`/api/events/${eventId}/posts`, {
        method: 'POST',
        headers: { 'x-event-session-token': session.sessionToken },
        body: formData,
      })
      const result = await response.json() as { error?: string }
      if (!response.ok) throw new Error(result.error || `Could not post to ${postCaptureType.toUpperCase()}.`)

      setPostNotice(`Posted to ${postCaptureType.toUpperCase()}.`)
      setPostCaptureType(null)
    } catch (publishError) {
      setPostError(publishError instanceof Error ? publishError.message : 'Could not publish your video.')
    } finally {
      setIsPublishingPost(false)
    }
  }

  async function sendChatVideo(blob: Blob | null) {
    if (!blob || !session || !isLockedIn || chatClosed) {
      setChatVideoError('Could not prepare this video. Please record it again.')
      return
    }

    setIsSendingChatVideo(true)
    setChatVideoError(null)
    try {
      const formData = new FormData()
      formData.append('file', blob, blob.type.includes('mp4') ? 'video.mp4' : 'video.webm')
      formData.append('eventId', eventId)
      formData.append('chatId', chatId)

      const response = await fetch('/api/upload-message-media', {
        method: 'POST',
        body: formData,
      })
      if (!response.ok) {
        throw new Error('Could not upload this video. Please try again.')
      }

      const result = await response.json() as { url?: string; type?: 'video' | 'audio' }
      if (!result.url) throw new Error('The video upload returned no file URL.')

      if (await sendMessage(result.url, result.type || 'video')) {
        setShowChatVideoCapture(false)
      } else {
        setChatVideoError('Could not send this video. Please try again.')
      }
    } catch (error) {
      console.error('Could not send chat video:', error)
      setChatVideoError(error instanceof Error ? error.message : 'Could not send this video.')
    } finally {
      setIsSendingChatVideo(false)
    }
  }

  // Start audio recording
  async function startAudioRecording() {
    if (!isLockedIn || chatClosed || !session) return

    let recordingStream: MediaStream | null = null
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Audio recording is not supported by this browser.')
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      recordingStream = stream
      streamRef.current = stream

      const mediaRecorder = new MediaRecorder(stream)
      mediaRecorderRef.current = mediaRecorder

      const chunks: BlobPart[] = []

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunks.push(event.data)
        }
      }

      mediaRecorder.onstop = async () => {
        try {
          const blob = new Blob(chunks, { type: mediaRecorder.mimeType || 'audio/webm' })
          if (!blob.size) throw new Error('No audio was recorded. Please try again.')

          const formData = new FormData()
          formData.append('file', blob, 'audio.webm')
          formData.append('eventId', eventId)
          formData.append('chatId', chatId)

          const uploadRes = await fetch('/api/upload-message-media', {
            method: 'POST',
            body: formData,
          })
          const result = await uploadRes.json() as { url?: string; type?: 'video' | 'audio'; error?: string }
          if (!uploadRes.ok || !result.url || result.type !== 'audio') {
            throw new Error(result.error || 'Could not upload this voice note. Please try again.')
          }
          if (!(await sendMessage(result.url, 'audio'))) {
            throw new Error('Could not send this voice note. Please try again.')
          }
        } catch (error) {
          console.error('Audio upload failed:', error)
          setChatSendError(error instanceof Error ? error.message : 'Could not send this voice note.')
        } finally {
          stream.getTracks().forEach(track => track.stop())
          if (streamRef.current === stream) streamRef.current = null
        }
      }

      mediaRecorder.start(1000)
      setIsRecording(true)
      setRecordingType('audio')
      setRecordingTime(0)

      recordingTimerRef.current = setInterval(() => {
        setRecordingTime(prev => {
          const next = prev + 1
          if (next >= 15) {
            window.setTimeout(stopRecording, 0)
            return 15
          }
          return next
        })
      }, 1000)

    } catch (error) {
      console.error('Audio recording error:', error)
      recordingStream?.getTracks().forEach(track => track.stop())
      if (streamRef.current === recordingStream) streamRef.current = null
      setChatSendError(error instanceof Error ? error.message : 'Could not start audio recording.')
    }
  }

  function stopRecording() {
    // Stop the recorder even if React state hasn't updated yet.
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop()
    }
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current)
      recordingTimerRef.current = null
    }
    setIsRecording(false)
    setRecordingType(null)
    setRecordingTime(0)
  }

  // Beep sound
  const playBeep = useCallback(() => {
    try {
      const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)()
      const oscillator = audioContext.createOscillator()
      const gainNode = audioContext.createGain()

      oscillator.connect(gainNode)
      gainNode.connect(audioContext.destination)

      oscillator.frequency.value = 800
      oscillator.type = 'sine'

      gainNode.gain.setValueAtTime(0.3, audioContext.currentTime)
      gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.2)

      oscillator.start(audioContext.currentTime)
      oscillator.stop(audioContext.currentTime + 0.2)
      setTimeout(() => audioContext.close(), 300)
    } catch (e) {
      console.warn('Audio not supported', e)
    }
  }, [])

  // Browser notification
  const showNotification = useCallback((content: string, username: string) => {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('New message from ' + username, {
        body: content.length > 50 ? content.slice(0, 50) + '...' : content,
        icon: '/logo.png',
        tag: 'chat-' + chatId,
      })
    }
  }, [chatId])

  if (isLoading || !session) {
    return (
      <main className="min-h-dvh flex items-center justify-center bg-background">
        <Spinner className="w-8 h-8" />
      </main>
    )
  }

  if (showChatVideoCapture) {
    return (
      <SelfieCapture
        variant="peep"
        purpose="chat"
        recordOnCameraChoice
        onCapture={sendChatVideo}
        onBack={() => {
          setShowChatVideoCapture(false)
          setChatVideoError(null)
        }}
        isLoading={isSendingChatVideo}
        error={chatVideoError}
      />
    )
  }

  if (postCaptureType) {
    return (
      <SelfieCapture
        variant="peep"
        purpose={postCaptureType}
        recordOnCameraChoice
        onCapture={publishSocialVideo}
        onBack={() => {
          setPostCaptureType(null)
          setPostError(null)
        }}
        isLoading={isPublishingPost}
        error={postError}
      />
    )
  }

  return (
    <main className="min-h-dvh flex flex-col bg-background">
      {/* Broadcast popup */}
      {broadcastMsg && (
        <div className="fixed top-20 right-4 left-4 md:right-auto md:left-auto md:max-w-sm z-50">
          <div className="bg-black/95 backdrop-blur-lg border border-red-500/40 rounded-2xl shadow-2xl p-4">
            <div className="flex items-start gap-3">
              <div className="shrink-0">
                <div className="w-10 h-10 rounded-full bg-amber-400/15 flex items-center justify-center">
                  <Crown className="w-5 h-5 text-amber-300" />
                </div>
              </div>
              <div className="flex-1">
                <div className="flex items-center justify-between">
                  <p className="text-red-300 font-bold text-sm">{broadcastMsg.sender_name}</p>
                  <p className="text-white/40 text-xs">{new Date(broadcastMsg.created_at).toLocaleTimeString()}</p>
                </div>
                <p className="text-white text-sm mt-1">{broadcastMsg.content}</p>
              </div>
              <button className="text-white/50 hover:text-white/80" onClick={() => setBroadcastMsg(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      <Dialog open={showVideoOptions} onOpenChange={setShowVideoOptions}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Choose a video type</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Button
              className="w-full justify-start"
              disabled={!isLockedIn || chatClosed}
              onClick={() => {
                setShowVideoOptions(false)
                setChatVideoError(null)
                setShowChatVideoCapture(true)
              }}
            >
              <Video className="mr-2 h-4 w-4" />
              Send a chat video · 3s front or 9s back camera
            </Button>
            <Button
              variant="outline"
              className="w-full justify-start"
              disabled={!canUseDumpAndShop}
              onClick={() => {
                setShowVideoOptions(false)
                setPostError(null)
                setPostCaptureType('dump')
              }}
            >
              {!canUseDumpAndShop
                ? <LockKeyhole className="mr-2 h-4 w-4" />
                : <Video className="mr-2 h-4 w-4" />}
              DUMP video · 3s selfie or 9s back camera
            </Button>
            <Button
              variant="outline"
              className="w-full justify-start"
              disabled={!canUseDumpAndShop}
              onClick={() => {
                setShowVideoOptions(false)
                setPostError(null)
                setPostCaptureType('shop')
              }}
            >
              {!canUseDumpAndShop
                ? <LockKeyhole className="mr-2 h-4 w-4" />
                : <Video className="mr-2 h-4 w-4" />}
              SHOP video · 9s back camera only
            </Button>
            {!canUseDumpAndShop && (
              <p className="text-center text-xs text-muted-foreground">
                Complete a Candy set to unlock DUMP and SHOP.
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>


      {/* Stylish blocked popup */}
      {blockedPopupOpen && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-black/80 backdrop-blur-md shadow-2xl">
            <div className="p-5 border-b border-white/10">
              <p className="text-sm font-semibold text-white/80">Conversation</p>
              <h2 className="text-lg font-bold text-white">Blocked</h2>
            </div>
            <div className="p-5">
              <p className="text-white/70 text-sm leading-relaxed">{blockedPopupText}</p>
            </div>
            <div className="p-5 flex justify-end">
              <Button
                onClick={() => {
                  setBlockedPopupOpen(false)
                  router.push(`/show/${eventId}`)
                }}
                className="rounded-full bg-red-600 text-white hover:bg-red-500"
              >
                Back to chat list
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <header className="sticky top-0 z-40 bg-background/95 backdrop-blur-lg border-b border-border/50 shadow-lg">
        {event && timeRemaining && (
          <div className="w-full p-3 bg-linear-to-r from-primary/20 to-primary/10 border-b border-primary/30">
            <div className="flex items-center justify-center gap-2 font-mono font-bold text-lg">
              <Clock className="h-5 w-5" />
              <span>{timeRemaining}</span>
            </div>
          </div>
        )}
        <div className="flex items-center gap-3 p-4">
<Button variant="ghost" size="icon" onClick={() => router.push(`/show/${eventId}`)}>
            <ArrowLeft className="h-5 w-5" />
          </Button>

          <div className="relative h-10 w-10 shrink-0">
            <SelfieImage
              src={partner?.selfie_url}
               alt={partnerDisplayName}
              className="h-10 w-10 rounded-full object-cover"
              fallbackClassName="h-10 w-10 rounded-full bg-secondary flex items-center justify-center"
            />
            {partner?.is_active && !partner?.last_seen && (
              <div className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-background bg-green-500" />
            )}
          </div>

           <div className="flex-1 min-w-0">
             {isLockedIn ? (
               <button
                 type="button"
                 onClick={openSaveNameDialog}
                 className="max-w-full truncate text-left font-semibold text-foreground hover:text-primary"
                 aria-label={`Rename ${partnerDisplayName}`}
               >
                 {partnerDisplayName}
               </button>
             ) : (
               <h1 className="truncate font-semibold text-foreground">{partnerDisplayName}</h1>
             )}
             <p className="text-xs text-muted-foreground">
                {partner?.event_role === 'ambassador'
                  ? 'Ambassador'
                  : partner?.is_active && !partner?.last_seen
                 ? 'Online'
                 : partner?.last_seen
                 ? `Last seen ${new Date(partner.last_seen).toLocaleTimeString()}`
                 : 'Offline'}
             </p>
             {chat?.chat_kind === 'talking_stage' && chat.expires_at && (
               <p className={`text-xs ${chatClosed ? 'text-destructive' : 'text-muted-foreground'}`} role="status">
                 {chatClosed
                   ? 'CandySwap ended'
                   : `CandySwap · ${Math.floor((chatRemainingSeconds ?? 0) / 60)}:${String((chatRemainingSeconds ?? 0) % 60).padStart(2, '0')} left`}
               </p>
             )}
             {isLockedIn && (
               <p className="text-xs font-semibold text-emerald-600" role="status">
                 LOCKED IN · CandySwap complete
               </p>
             )}
             {isStoreChat && (
               <p className="text-xs font-semibold text-emerald-600" role="status">
                 STORECHAT · Sales conversation
               </p>
             )}
           </div>

          {isLockedIn && isCreator && session?.joinedViaQr !== true && (
              <Button
                type="button"
                size="sm"
                onClick={() => void activateSellUp()}
                disabled={sellUpCooldownSeconds > 0}
                className="h-9 shrink-0 rounded-full bg-emerald-400 px-3 text-[10px] font-black text-[#03100a] hover:bg-emerald-300 disabled:bg-white/10 disabled:text-white/35"
              >
                <ShoppingBag className="mr-1.5 h-4 w-4" />
                {sellUpCooldownSeconds > 0
                  ? `${Math.floor(sellUpCooldownSeconds / 60)}:${String(sellUpCooldownSeconds % 60).padStart(2, '0')}`
                  : 'SELLUP'}
              </Button>
          )}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="w-8 h-8 p-0">
                <div className="flex flex-col gap-1">
                  <div className="w-1 h-1 bg-white rounded-full"></div>
                  <div className="w-1 h-1 bg-white rounded-full"></div>
                  <div className="w-1 h-1 bg-white rounded-full"></div>
                </div>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {isLockedIn && (
                <DropdownMenuItem onClick={openSaveNameDialog}>
                  Save As
                </DropdownMenuItem>
              )}
              {isStoreChat && (
                <DropdownMenuItem
                  onClick={async () => {
                    if (!session) return
                    const response = await fetch('/api/chats/store-chat', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        eventId,
                        eventUserId: session.eventUserId,
                        sessionToken: session.sessionToken,
                        action: 'end',
                        chatId,
                      }),
                    })
                    if (response.ok) router.push(`/show/${eventId}`)
                  }}
                  className="text-destructive"
                >
                  End Chat
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => setShowReportDialog(true)}>
                Report User
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setShowBlockDialog(true)} className="text-destructive">
                Block User
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {levelUpNotice && (
        <p className="shrink-0 border-b border-emerald-400/20 bg-emerald-400/10 px-3 py-2 text-center text-xs font-semibold text-emerald-200" role="status">
          {levelUpNotice}
        </p>
      )}

      {session && (
        <CandyRainBanner
          eventId={eventId}
          eventUserId={session.eventUserId}
          sessionToken={session.sessionToken}
        />
      )}

      {sellUpError && (
        <p className="shrink-0 border-b border-red-400/20 bg-red-400/[0.08] px-3 py-2 text-center text-xs text-red-300" role="alert">
          {sellUpError}
        </p>
      )}

      {showSellUpPrompt && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <button
            type="button"
            onClick={() => void openRandomSellUpVideo()}
            className="relative w-[min(21rem,calc(100%-1.5rem))] overflow-hidden rounded-[1.75rem] border border-cyan-300/60 bg-[#07191a] p-5 text-center shadow-[0_0_45px_rgba(34,211,238,0.28)]"
          >
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-cyan-300">SELLUP · Store prompt</p>
            <ShoppingBag className="mx-auto mt-5 h-16 w-16 text-cyan-300" strokeWidth={1.5} />
            <p className="mt-4 text-xl font-black leading-tight text-white">
              Tap to see what I am selling
            </p>
            <p className="mt-2 text-xs text-white/55">{sellUpSellerName} is promoting a STORE video</p>
            <span className="mt-4 inline-flex h-9 items-center gap-2 rounded-full border border-cyan-300/35 bg-cyan-300/10 px-4 text-xs font-bold text-cyan-200">
              <Clock className="h-4 w-4" />
              Vanishing in {sellUpSeconds}s
            </span>
          </button>
        </div>
      )}

      {sellUpVideo && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/90 p-3 backdrop-blur-md">
          <div className="w-full max-w-sm overflow-hidden rounded-2xl border border-emerald-400/25 bg-[#0d1413] shadow-[0_24px_90px_rgba(16,185,129,0.20)]">
            <div className="flex items-center justify-between px-3 py-2">
              <p className="truncate text-xs font-bold text-white">{sellUpSellerName}</p>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close STORE video"
                onClick={() => setSellUpVideo(null)}
                className="h-8 w-8 rounded-full"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <video
              src={sellUpVideo.videoUrl}
              autoPlay
              muted={false}
              controls
              playsInline
              className="aspect-[4/5] max-h-[65dvh] w-full bg-black object-cover"
            />
            <div className="p-3">
              <Button
                type="button"
                onClick={() => void chatUpFromSellUp()}
                className="h-11 w-full rounded-full bg-emerald-400 text-sm font-black text-[#03100a] hover:bg-emerald-300"
              >
                <MessageCircle className="mr-2 h-4 w-4" />
                CHAT UP
              </Button>
            </div>
          </div>
        </div>
      )}

      {isLockedIn && partner && (
        <Dialog open={showSaveNameDialog} onOpenChange={setShowSaveNameDialog}>
          <DialogContent className="w-[calc(100%-1.5rem)] max-w-sm rounded-2xl">
            <DialogHeader>
              <DialogTitle>Save As</DialogTitle>
            </DialogHeader>
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Save a private name for {partner.username}. Only you will see it for this event.
              </p>
              <Input
                value={savedNameDraft}
                onChange={(event) => {
                  setSavedNameDraft(event.target.value.slice(0, 40))
                  setSavedNameError('')
                }}
                placeholder="Name you know them as"
                maxLength={40}
                autoFocus
                onKeyDown={(event) => {
                  if (event.key === 'Enter') savePartnerName()
                }}
              />
              {savedNameError && (
                <p className="text-xs text-destructive" role="alert">{savedNameError}</p>
              )}
              <div className="flex gap-2">
                <Button type="button" variant="outline" className="flex-1" onClick={() => setShowSaveNameDialog(false)}>
                  Cancel
                </Button>
                <Button type="button" className="flex-1" onClick={savePartnerName}>
                  Save
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Report Dialog */}
      <Dialog open={showReportDialog} onOpenChange={setShowReportDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Report {partnerDisplayName}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <Textarea
              placeholder="Why are you reporting this user?"
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              rows={3}
            />
            <Button onClick={reportUser} disabled={!reportReason.trim() || isProcessingAction} className="w-full">
              Submit Report
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Block Dialog */}
      <Dialog open={showBlockDialog} onOpenChange={setShowBlockDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Block {partnerDisplayName}?</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              This will end the conversation and prevent future messages from this user.
            </p>

            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => setShowBlockDialog(false)}
                className="flex-1"
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={blockUser}
                disabled={isProcessingAction}
                className="flex-1"
              >
                Block
              </Button>
            </div>
          </div>
        </DialogContent>
         </Dialog>

         {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
           {approvalState && partner && (
             (approvalState.viewerRole === 'guest' && partner.event_role === 'ambassador')
             || (approvalState.viewerRole === 'ambassador' && partner.event_role === 'guest')
           ) && (
             <div className="mx-auto w-full max-w-2xl rounded-xl border border-primary/25 bg-primary/5 p-3">
               <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                 <div className="flex items-start gap-2">
                   <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                   <div>
                     <p className="text-sm font-semibold">Event admission</p>
                     <p className="text-xs text-muted-foreground">
                       {approvalState.viewerRole === 'guest'
                         ? approvalState.isApproved
                           ? 'Your entry is approved.'
                           : approvalState.request?.status === 'pending'
                             ? 'Approval requested. Waiting for the Ambassador.'
                             : 'Request approval from this Ambassador in this chat.'
                         : partner.is_approved
                           ? `${partnerDisplayName} is already approved.`
                           : approvalState.request?.status === 'pending'
                             ? `${partnerDisplayName} requested approval to join.`
                             : 'No approval request is waiting.'}
                     </p>
                     {approvalError && (
                       <p className="mt-1 text-xs text-destructive" role="alert">{approvalError}</p>
                     )}
                   </div>
                 </div>
                 {approvalState.viewerRole === 'guest' && !approvalState.isApproved && (
                   <Button
                     type="button"
                     size="sm"
                     disabled={isApprovalProcessing || approvalState.request?.status === 'pending'}
                     onClick={() => void submitApprovalAction('request')}
                   >
                     {approvalState.request?.status === 'pending' ? 'Request sent' : 'Request approval'}
                   </Button>
                 )}
                 {approvalState.viewerRole === 'ambassador'
                   && !partner.is_approved
                   && approvalState.request?.status === 'pending' && (
                     <Button
                       type="button"
                       size="sm"
                       disabled={isApprovalProcessing}
                       onClick={() => void submitApprovalAction('approve')}
                     >
                       {isApprovalProcessing ? <Spinner className="mr-2 h-4 w-4" /> : <ShieldCheck className="mr-2 h-4 w-4" />}
                       Approve guest
                     </Button>
                   )}
               </div>
             </div>
           )}
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center p-8">
            <p className="text-muted-foreground">
              Start the conversation! Say hi to {partnerDisplayName}.
            </p>
          </div>
        ) : (
          messages.map((message) => {
            const isOwn = message.sender_id === session.eventUserId
            const messageType = message.message_type
              || 'text'

            if (messageType === 'candy_missed') {
              return (
                <div key={message.id} className="flex justify-center">
                  <div
                    className="max-w-[85%] rounded-full border border-amber-400/20 bg-amber-950/30 px-4 py-2 text-center text-xs text-amber-100/80"
                    role="note"
                  >
                    {isOwn
                      ? `Your ${message.content} candy offer to ${partnerDisplayName} expired.`
                      : `You missed a ${message.content} candy from ${partnerDisplayName}.`}
                    <span className="ml-2 text-[10px] text-amber-100/50">
                      {new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                </div>
              )
            }

            return (
              <div
                key={message.id}
                className={`flex ${isOwn ? 'justify-end' : 'justify-start'} group`}
              >
                <div
                  className={`max-w-[70%] px-4 py-2 rounded-2xl relative ${isOwn
                    ? 'bg-primary text-primary-foreground rounded-br-md'
                    : 'bg-secondary text-secondary-foreground rounded-bl-md'
                    }`}
                >
                  {messageType === 'video' && message.content && (
                    <video
                      src={message.content}
                      controls
                      playsInline
                      className="max-w-full rounded-lg max-h-75"
                    />
                  )}

                  {messageType === 'audio' && message.content && (
                    <audio
                      src={message.content}
                      controls
                      className="max-w-full"
                      controlsList="nodownload"
                    />
                  )}

                  {messageType === 'text' && (
                    <p className="text-sm whitespace-pre-wrap wrap-break-word">{message.content}</p>
                  )}

                  <p className={`text-xs mt-1 ${isOwn ? 'text-primary-foreground/60' : 'text-muted-foreground'}`}>
                    {new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </p>

                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="absolute top-1 right-1 h-7 w-7 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-accent/50 rounded-full"
                        aria-label="Chat message options"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent sideOffset={5} align="end" className="w-32 p-1">
                      <DropdownMenuItem
                        onClick={() => setReply(message)}
                        className="cursor-pointer text-xs py-1.5"
                      >
                        Reply
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>

                </div>
              </div>
            )
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="sticky bottom-0 bg-background border-t border-border/50 p-4">
        {chatSendError && <p className="mb-2 text-sm text-destructive" role="alert">{chatSendError}</p>}
        {chatClosed && (
          <p className="mb-3 text-center text-sm text-muted-foreground" role="status">
            This five-minute CandySwap has ended.
          </p>
        )}
        {isLockedIn && (
          <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-center" role="status">
            <p className="text-sm font-semibold text-emerald-800">You are Locked In</p>
            <p className="mt-1 text-xs text-emerald-700">CandySwap is complete with this person. Voice and video are now unlocked.</p>
          </div>
        )}
        {!chatClosed && isLockedIn === false && isStoreChat === false && session && partner && chat && !candyGameComplete && (
          <CandyMatchGame
            chatId={chat.id}
            sessionToken={session.sessionToken}
            partnerName={partnerDisplayName}
            hasQrFeedAccess={session.joinedViaQr === true}
            onOpenChat={(offerChatId) => router.push(`/show/${eventId}/chat/${offerChatId}`)}
            onCompletionChange={setCandyGameComplete}
            onCreatorStatusChange={setIsCreator}
            onLevelUp={handleCandyLevelUp}
          />
        )}
        {candyGameComplete && (
          <p className="mb-3 text-center text-xs text-emerald-400" role="status">
            Candy set complete! You earned +5 points and a new level.
          </p>
        )}
        {postNotice && (
          <p className="mb-2 text-center text-xs text-emerald-400" role="status">{postNotice}</p>
        )}

        {replyTo && (
          <div className="mb-3 p-3 bg-accent/50 rounded-lg border flex items-start gap-2">
            <button onClick={cancelReply} className="text-muted-foreground hover:text-foreground">
              <X className="h-3 w-3" />
            </button>
            <p className="text-xs text-muted-foreground flex-1">
              Replying to: {replyTo.content.length > 50 ? replyTo.content.slice(0, 50) + '...' : replyTo.content}
            </p>
          </div>
        )}

        <div className="flex gap-2">
          {isLockedIn && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-10 w-10 shrink-0"
              onClick={() => setShowVideoOptions(true)}
              title="Choose where to post a video"
              disabled={chatClosed}
              aria-label="Record or send a video"
            >
              <Video className="h-5 w-5" />
            </Button>
          )}

          {isLockedIn && (
            <Button
              type="button"
              variant={isRecording && recordingType === 'audio' ? 'destructive' : 'outline'}
              size="icon"
              className="h-10 w-10 shrink-0"
              onClick={() => {
                if (isRecording && recordingType === 'audio') stopRecording()
                else void startAudioRecording()
              }}
              disabled={chatClosed || (isRecording && recordingType === 'video')}
              aria-label={isRecording && recordingType === 'audio' ? 'Stop and send voice note' : 'Record a voice note up to 15 seconds'}
              title={isRecording && recordingType === 'audio' ? `Stop and send · ${recordingTime}s` : 'Voice note · up to 15 seconds'}
            >
              {isRecording && recordingType === 'audio' ? (
                <>
                  <Square className="mr-2 h-4 w-4" />
                  Stop · {recordingTime}s
                </>
              ) : (
                <>
                  <Mic className="mr-2 h-4 w-4" />
                  Voice · 15s
                </>
              )}
            </Button>
          )}

          <form onSubmit={handleTextSubmit} className="flex-1 flex gap-2">
            <Input
              ref={inputRef}
              placeholder="Type a message..."
              value={newMessage}
              onChange={(e) => setNewMessage(e.target.value)}
              className="flex-1 bg-input"
              autoComplete="off"
              disabled={chatClosed}
            />
            <Button
              type="submit"
              size="icon"
              disabled={!newMessage.trim() || isSending || chatClosed}
            >
              {isSending ? <Spinner className="h-4 w-4" /> : <Send className="h-4 w-4" />}
            </Button>
          </form>
        </div>
      </div>

    </main>
  )
}