'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Activity, Award, Candy, Clock, Coins, MapPin, Crown, X, Eye, Store, Home, Music2, UserRound, ShieldCheck, Users, QrCode, MessageCircle, Flame } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import Image from 'next/image'

import { UserCard, SelfieImage } from '@/components/show/user-card'
import { ChatList } from '@/components/chat/chat-list'
import { StorefrontFeed } from '@/components/show/storefront-feed'
import { QrCodeReader } from '@/components/qr-code-reader'
import { AdmissionApprovalView } from '@/components/show/admission-approval-view'
import { MoodSwingFeed } from '@/components/show/mood-swing-feed'
import { MeDashboard } from '@/components/show/me-dashboard'
import { CrownPanel } from '@/components/show/crown-panel'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

import type { Event, EventUser, UserSession, Chat } from '@/lib/types'
import { clearLocalSession } from '@/lib/utils/session'
import { getSavedUserName } from '@/lib/utils/user-names'
import {
  addUnreadMessage,
  clearExpiredTalkingStageUnread,
  getChatReadTimestamp,
  getCrownBadgeState,
  getUnreadBadgeCount,
  markChatRead,
  setCrownBadgeState,
  updateCrownBadgeSnapshot,
} from '@/lib/utils/notification-badges'

interface BroadcastMessage {
  id: string
  content: string
  sender_name: string
  created_at: string
}

interface BillboardPost {
  id: string
  sender_id: string
  kind: 'shoutout' | 'notice'
  title: string | null
  content: string | null
  audio_url: string | null
  scope_type: 'global' | 'ambassador'
  scope_id: string | null
  created_at: string
  expires_at: string | null
  sender: { id: string; username: string; selfie_url: string | null }
}

interface BlockedUserRelation {
  blocker_id: string
  blocked_id: string
}

const BLOCKED_USERS_CACHE_DURATION_MS = 30_000

interface QrAttendee {
  id: string
  username: string
  selfie_url: string | null
  location: string | null
}

interface ShowFeedProps {
  event: Event
  currentUser: EventUser
  session: UserSession
}

export function ShowFeed({ event, currentUser, session }: ShowFeedProps) {
  const router = useRouter()

  const [users, setUsers] = useState<EventUser[]>([])
  const [liveCurrentUser, setLiveCurrentUser] = useState(currentUser)
  const [currentIndex, setCurrentIndex] = useState(0)
  const [userCount, setUserCount] = useState(0)
  const usersFetchIdRef = useRef(0)
  const eventCleanupInFlightRef = useRef(false)
  const lastEventCleanupAttemptRef = useRef(0)

  const [showLocations, setShowLocations] = useState(false)

  const [showQrAttendees, setShowQrAttendees] = useState(false)
  const [showApprovals, setShowApprovals] = useState(false)
  const [waitingRoomApprovalTab, setWaitingRoomApprovalTab] = useState<'ambassadors' | 'spots'>('ambassadors')
  const [qrAttendees, setQrAttendees] = useState<QrAttendee[]>([])
  const [isLoadingQrAttendees, setIsLoadingQrAttendees] = useState(false)
  const [qrAttendeesError, setQrAttendeesError] = useState<string | null>(null)
  const [qrScanError, setQrScanError] = useState<string | null>(null)

  const [hostUser, setHostUser] = useState<EventUser | null>(null)

  const [timeRemaining, setTimeRemaining] = useState<string>('')
  const [guestRemainingSeconds, setGuestRemainingSeconds] = useState<number | null>(null)
  const [guestHasStay, setGuestHasStay] = useState(false)
  const [guestTimerPaused, setGuestTimerPaused] = useState(false)
  const [guestState, setGuestState] = useState(currentUser.guest_state ?? 'guest')
  const [guestTimerError, setGuestTimerError] = useState<string | null>(null)
  const [showReenterPrompt, setShowReenterPrompt] = useState(false)
  const [showChats, setShowChats] = useState(false)
  const [showMe, setShowMe] = useState(false)
  const [showProfileDialog, setShowProfileDialog] = useState(false)
  const [showCrown, setShowCrown] = useState(false)
  const [activeSocialFeed, setActiveSocialFeed] = useState<'mood' | 'storefront' | null>(null)
  const [moodOwnerId, setMoodOwnerId] = useState<string | null>(null)
  const [storefrontOwnerId, setStorefrontOwnerId] = useState<string | null>(null)
  const [chats, setChats] = useState<Chat[]>([])
  const [chatsWithMessages, setChatsWithMessages] = useState<Set<string>>(new Set())
  const [unreadSocialCount, setUnreadSocialCount] = useState(0)
  const [unreadStoreCount, setUnreadStoreCount] = useState(0)
  const [crownBadgeActive, setCrownBadgeActive] = useState(false)
  const [profileLoading, setProfileLoading] = useState(false)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [profileStats, setProfileStats] = useState<{ level: number; score: number; squadCount: number } | null>(null)
  const [profileMood, setProfileMood] = useState<{
    vibeTag: string
    durationSeconds: number
    audioUrl: string
  } | null>(null)
  const [stayActionUserId, setStayActionUserId] = useState<string | null>(null)
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set())
  const blockedUsersCacheRef = useRef<{ relations: BlockedUserRelation[]; expiresAt: number } | null>(null)
  const blockedUsersQueryRef = useRef<Promise<BlockedUserRelation[] | null> | null>(null)
  const blockedUsersTableMissingRef = useRef(false)
  const blockedUsersWarningShownRef = useRef(false)

  const [notificationPermission] = useState<'default' | 'granted' | 'denied'>('default')
  const notificationPermissionRef = useRef(notificationPermission)

  const [broadcastMessages, setBroadcastMessages] = useState<BroadcastMessage[]>([])
  const [billboardPosts, setBillboardPosts] = useState<BillboardPost[]>([])

  const getDisplayName = useCallback((targetUserId: string, fallback: string) => {
    return getSavedUserName(event.id, currentUser.id, targetUserId, fallback)
  }, [event.id, currentUser.id])

  useEffect(() => {
    notificationPermissionRef.current = notificationPermission
  }, [notificationPermission])

  useEffect(() => {
    if (!showProfileDialog) return

    let cancelled = false
    async function loadOwnProfile() {
      setProfileLoading(true)
      setProfileError(null)
      setProfileStats(null)
      setProfileMood(null)

      try {
        const headers = { 'x-event-session-token': session.sessionToken }
        const crownUrl = new URL(`/api/events/${event.id}/crown`, window.location.origin)
        crownUrl.searchParams.set('userId', currentUser.id)
        crownUrl.searchParams.set('profileUserId', currentUser.id)

        const [crownResponse, moodResponse] = await Promise.all([
          fetch(crownUrl, { headers, cache: 'no-store' }),
          fetch(`/api/events/${event.id}/moods?ownerId=${encodeURIComponent(currentUser.id)}`, {
            headers,
            cache: 'no-store',
          }),
        ])
        const crownPayload = await crownResponse.json() as {
          profile?: { level: number; score: number; squadCount: number } | null
          error?: string
        }
        const moodPayload = await moodResponse.json() as {
          moods?: Array<{ vibeTag: string; durationSeconds: number; audioUrl: string }>
          error?: string
        }

        if (cancelled) return
        setProfileStats(crownResponse.ok && crownPayload.profile
          ? crownPayload.profile
          : {
              level: liveCurrentUser.candy_level ?? 1,
              score: liveCurrentUser.candy_score ?? 0,
              squadCount: chatsWithMessages.size,
            })
        setProfileMood(moodResponse.ok && Array.isArray(moodPayload.moods) ? moodPayload.moods[0] ?? null : null)
        if (!crownResponse.ok && crownPayload.error) {
          setProfileError(crownPayload.error)
        }
      } catch (loadError) {
        if (cancelled) return
        console.error('Could not load own profile details:', loadError)
        setProfileError(loadError instanceof Error ? loadError.message : 'Could not load profile details.')
      } finally {
        if (!cancelled) setProfileLoading(false)
      }
    }

    void loadOwnProfile()
    return () => {
      cancelled = true
    }
  }, [showProfileDialog, event.id, session.sessionToken, currentUser.id, liveCurrentUser, chatsWithMessages.size])

  const loadBlockedRelations = useCallback(async (): Promise<BlockedUserRelation[] | null> => {
    if (blockedUsersTableMissingRef.current) return []

    const cachedRelations = blockedUsersCacheRef.current
    if (cachedRelations && cachedRelations.expiresAt > Date.now()) {
      return cachedRelations.relations
    }
    if (blockedUsersQueryRef.current) return blockedUsersQueryRef.current

    const request = (async () => {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('blocked_users')
        .select('blocker_id, blocked_id')
        .eq('event_id', event.id)
        .or(`blocker_id.eq.${currentUser.id},blocked_id.eq.${currentUser.id}`)

      if (error) {
        if (error.code === 'PGRST205') {
          blockedUsersTableMissingRef.current = true
          if (!blockedUsersWarningShownRef.current) {
            blockedUsersWarningShownRef.current = true
            console.warn('Blocked-user filtering is unavailable. Apply scripts/019_create_blocked_users.sql in Supabase.', error)
          }
          return []
        }

        console.error('Could not load blocked event users:', error)
        return null
      }

      const relations = data ?? []
      blockedUsersCacheRef.current = {
        relations,
        expiresAt: Date.now() + BLOCKED_USERS_CACHE_DURATION_MS,
      }
      return relations
    })()

    blockedUsersQueryRef.current = request
    try {
      return await request
    } finally {
      if (blockedUsersQueryRef.current === request) blockedUsersQueryRef.current = null
    }
  }, [event.id, currentUser.id])

  async function handleStartChat(targetUser: Pick<EventUser, 'id'>, chatKind: 'talking_stage' | 'store_chat' = 'talking_stage'): Promise<boolean> {
    const blockedRelations = await loadBlockedRelations()
    if (!blockedRelations) return false
    const blockedRelation = blockedRelations.find((relation) =>
      (relation.blocker_id === currentUser.id && relation.blocked_id === targetUser.id)
      || (relation.blocker_id === targetUser.id && relation.blocked_id === currentUser.id)
    )
    if (blockedRelation) {
      return false
    }

    const supabase = createClient()
    const findExistingChat = () => supabase
      .from('chats')
      .select('id, is_active')
      .eq('event_id', event.id)
      .eq('chat_kind', chatKind)
      .eq('is_active', true)
      .or(
        `and(user1_id.eq.${currentUser.id},user2_id.eq.${targetUser.id}),and(user1_id.eq.${targetUser.id},user2_id.eq.${currentUser.id})`
      )
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    const openExistingChat = async (existingChat: { id: string; is_active: boolean | null }) => {
      router.push(`/show/${event.id}/chat/${existingChat.id}`)
      return true
    }

    const { data: existingChat, error: existingChatError } = await findExistingChat()

    if (existingChatError) {
      console.error('Could not look up existing chat:', existingChatError)
      return false
    }
    if (existingChat) {
      return openExistingChat(existingChat)
    }

    const { data: newChat, error } = await supabase
      .from('chats')
      .insert({
        event_id: event.id,
        user1_id: currentUser.id,
        user2_id: targetUser.id,
        chat_kind: chatKind,
        expires_at: chatKind === 'store_chat' ? null : undefined,
      })
      .select('id')
      .single()

    if (!error && newChat) {
      router.push(`/show/${event.id}/chat/${newChat.id}`)
      return true
    }

    if (error?.code === '23505') {
      const { data: raceWinner, error: raceError } = await findExistingChat()
      if (raceError) {
        console.error('Could not reload chat after a concurrent create:', raceError)
        return false
      }
      if (raceWinner) return openExistingChat(raceWinner)
    }

    console.error('Could not start chat from STOREFRONT:', error)
    return false
  }

  async function handleTalkToStoreOwner(ownerId: string) {
    const supabase = createClient()
    const { data: owner, error } = await supabase
      .from('event_users')
      .select('*')
      .eq('event_id', event.id)
      .eq('id', ownerId)
      .maybeSingle()

    if (error) {
      console.error('Could not load STORE seller:', error)
      throw new Error("Could not open this seller's chat.")
    }
    if (!owner) throw new Error('This seller is no longer available.')

    const opened = await handleStartChat(owner, 'store_chat')
    if (!opened) throw new Error('Could not start this chat.')
  }

  const loadUsers = useCallback(async () => {
    const fetchId = ++usersFetchIdRef.current
    const supabase = createClient()
    const { data, error } = await supabase
      .from('event_users')
      .select('*')
      .eq('event_id', event.id)
      .eq('is_active', true)
      .neq('id', currentUser.id)
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Could not load event users:', error)
      return
    }

    const blockedRelations = await loadBlockedRelations()
    if (!blockedRelations) return
    if (fetchId !== usersFetchIdRef.current) return

    const hiddenIds = new Set<string>()
    ;(blockedRelations || []).forEach((relation: BlockedUserRelation) => {
      hiddenIds.add(relation.blocker_id)
      hiddenIds.add(relation.blocked_id)
    })

    const visibleUsers = (data || []).filter((user) => !hiddenIds.has(user.id))
    setBlockedIds(hiddenIds)
    setUsers(visibleUsers)
    setUserCount(visibleUsers.length + 1)
  }, [event.id, currentUser.id, loadBlockedRelations])

  const loadQrAttendees = useCallback(async () => {
    setIsLoadingQrAttendees(true)
    setQrAttendeesError(null)

    const supabase = createClient()
    const { data, error } = await supabase
      .from('event_users')
      .select('id, username, selfie_url, location')
      .eq('event_id', event.id)
      .eq('is_active', true)
      .eq('joined_via_qr', true)
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Could not load QR attendees:', error)
      setQrAttendeesError('Could not load people who joined by QR code.')
      setIsLoadingQrAttendees(false)
      return
    }

    const blockedRelations = await loadBlockedRelations()
    if (!blockedRelations) {
      setQrAttendeesError('Could not verify which QR attendees are visible.')
      setIsLoadingQrAttendees(false)
      return
    }

    const hiddenIds = new Set<string>()
    for (const relation of blockedRelations ?? []) {
      hiddenIds.add(relation.blocker_id)
      hiddenIds.add(relation.blocked_id)
    }

    setQrAttendees(
      ((data ?? []) as QrAttendee[]).filter(
        (attendee) => attendee.id === currentUser.id || !hiddenIds.has(attendee.id),
      ),
    )
    setIsLoadingQrAttendees(false)
  }, [event.id, currentUser.id, loadBlockedRelations])

  function handleVenueQrScan(contents: string) {
    let scannedUrl: URL
    try {
      scannedUrl = new URL(contents)
    } catch {
      setQrScanError('That QR code is not a valid event check-in code. Please scan the QR code at this event.')
      return
    }

    const spotToken = scannedUrl.pathname.match(/^\/join\/(spot-[a-f0-9]{48})$/i)?.[1]
    if (spotToken) {
      setQrScanError(null)
      void (async () => {
        try {
          const response = await fetch('/api/events/admission/spot-approve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              eventId: event.id,
              eventUserId: session.eventUserId,
              sessionToken: session.sessionToken,
              entryToken: spotToken,
            }),
            cache: 'no-store',
          })
          const payload = await response.json() as { approved?: boolean; error?: string }
          if (!response.ok || payload.approved !== true) {
            setQrScanError(payload.error || 'Could not approve this Spot check-in.')
            return
          }
          window.location.reload()
        } catch (scanError) {
          console.error('Could not check in at scanned Spot:', scanError)
          setQrScanError('Could not verify this Spot QR. Please try again.')
        }
      })()
      return
    }

    const scannedEventCode = scannedUrl.searchParams.get('code')?.toUpperCase()
    if (
      scannedUrl.pathname !== '/join'
      || scannedUrl.searchParams.get('source') !== 'qr'
      || scannedEventCode !== event.event_code.toUpperCase()
    ) {
      setQrScanError('That QR code is for a different event. Please scan this event’s QR code.')
      return
    }

    setQrScanError(null)
    router.push(`/join?code=${encodeURIComponent(event.event_code)}&source=qr`)
  }

  useEffect(() => {
    async function loadHost() {
      if (!event.host_id) return
      const supabase = createClient()
      const { data, error } = await supabase
        .from('event_users')
        .select('*')
        .eq('event_id', event.id)
        .eq('auth_user_id', event.host_id)
        .eq('is_active', true)
        .maybeSingle()

      if (error) {
        console.error('Could not load event host:', error)
        return
      }
      if (data) setHostUser(data)
    }

    loadHost()
  }, [event.id, event.host_id])

  const loadChats = useCallback(async () => {
    const supabase = createClient()

    const blockedRelations = await loadBlockedRelations()
    if (!blockedRelations) return

    const blockedPartnerIds = new Set<string>()
    const hiddenIds = new Set<string>()

    ;(blockedRelations || []).forEach((relation: BlockedUserRelation) => {
      hiddenIds.add(relation.blocker_id)
      hiddenIds.add(relation.blocked_id)

      if (relation.blocker_id === currentUser.id) {
        blockedPartnerIds.add(relation.blocked_id)
      }
      if (relation.blocked_id === currentUser.id) {
        blockedPartnerIds.add(relation.blocker_id)
      }
    })

    setBlockedIds(hiddenIds)

    const { data } = await supabase
      .from('chats')
      .select('*')
      .eq('event_id', event.id)
      .or(`user1_id.eq.${currentUser.id},user2_id.eq.${currentUser.id}`)
      .eq('is_active', true)

    const myChats = (data || []).filter((chat) => {
      const partnerId = chat.user1_id === currentUser.id ? chat.user2_id : chat.user1_id
      return !blockedPartnerIds.has(partnerId)
    })

    setChats(myChats)

    const unreadChatIds = myChats.map((chat) => chat.id)
    if (unreadChatIds.length > 0) {
      const { data: unreadMessages } = await supabase
        .from('messages')
        .select('id, chat_id, sender_id, created_at')
        .in('chat_id', unreadChatIds)
        .neq('sender_id', currentUser.id)
        .order('created_at', { ascending: false })
        .limit(500)

      const chatById = new Map(myChats.map((chat) => [chat.id, chat]))
      for (const message of unreadMessages ?? []) {
        const chat = chatById.get(message.chat_id)
        if (!chat) continue
        if (chat.chat_kind === 'talking_stage') {
          if (!chat.expires_at || Date.parse(chat.expires_at) <= Date.now()) {
            clearExpiredTalkingStageUnread(event.id, currentUser.id, chat.id)
            continue
          }
        }
        const timestamp = getChatReadTimestamp(event.id, currentUser.id, chat.id)
        if (timestamp && Date.parse(message.created_at) <= Date.parse(timestamp)) continue
        const kind = chat.chat_kind === 'store_chat' ? 'store' : 'social'
        addUnreadMessage(event.id, currentUser.id, chat.id, message.id, kind)
      }
    }

    setUnreadSocialCount(getUnreadBadgeCount(event.id, currentUser.id, 'social'))
    setUnreadStoreCount(getUnreadBadgeCount(event.id, currentUser.id, 'store'))

    // Check which chats have at least one message
    const chatIds = myChats.map(c => c.id)
    if (chatIds.length > 0) {
      const { data: msgData } = await supabase
        .from('messages')
        .select('chat_id')
        .in('chat_id', chatIds)
      
      const chatsWithMsgIds = new Set((msgData || []).map(m => m.chat_id))
      setChatsWithMessages(chatsWithMsgIds)
    } else {
      setChatsWithMessages(new Set())
    }
  }, [event.id, currentUser.id, loadBlockedRelations])

  async function handleStayAction(targetUserId: string, action: 'give' | 'reclaim') {
    setStayActionUserId(targetUserId)
    try {
      const response = await fetch(`/api/events/${event.id}/stay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-event-session-token': session.sessionToken,
        },
        body: JSON.stringify({
          action,
          eventUserId: session.eventUserId,
          targetUserId,
        }),
        cache: 'no-store',
      })
      const payload = await response.json() as { stayGiftsRemaining?: number; error?: string }
      if (!response.ok || typeof payload.stayGiftsRemaining !== 'number') {
        throw new Error(payload.error || `Could not ${action} STAY.`)
      }

      setLiveCurrentUser((user) => ({
        ...user,
        stay_gifts_remaining: payload.stayGiftsRemaining,
      }))
      await loadUsers()
    } finally {
      setStayActionUserId(null)
    }
  }

  useEffect(() => {
    loadUsers()
    loadChats()
  }, [loadUsers, loadChats])

  useEffect(() => {
    const supabase = createClient()
    const syncChatsWhenVisible = () => {
      if (document.visibilityState === 'visible') void loadChats()
    }
    const channel = supabase
      .channel(`event-chats-${event.id}-${currentUser.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chats', filter: `event_id=eq.${event.id}` },
        () => void loadChats(),
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          syncChatsWhenVisible()
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn(`Event chat realtime subscription ${status.toLowerCase()}; polling will keep Squad current.`)
        }
      })

    const pollingInterval = window.setInterval(syncChatsWhenVisible, 10_000)
    window.addEventListener('online', syncChatsWhenVisible)
    document.addEventListener('visibilitychange', syncChatsWhenVisible)
    return () => {
      window.clearInterval(pollingInterval)
      window.removeEventListener('online', syncChatsWhenVisible)
      document.removeEventListener('visibilitychange', syncChatsWhenVisible)
      supabase.removeChannel(channel)
    }
  }, [event.id, currentUser.id, loadChats])

  useEffect(() => {
    if (chats.length === 0) return

    const supabase = createClient()
    const chatById = new Map(chats.map((chat) => [chat.id, chat]))
    const channel = supabase
      .channel(`event-messages-${event.id}-${currentUser.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        (payload) => {
          const message = payload.new as { id: string; chat_id: string; sender_id: string; created_at: string }
          if (message.sender_id === currentUser.id) return
          const chat = chatById.get(message.chat_id)
          if (!chat || !chat.is_active) return
          if (chat.chat_kind === 'talking_stage' && chat.expires_at && Date.parse(chat.expires_at) <= Date.now()) {
            clearExpiredTalkingStageUnread(event.id, currentUser.id, chat.id)
            setUnreadSocialCount(getUnreadBadgeCount(event.id, currentUser.id, 'social'))
            return
          }

          if (window.location.pathname.includes(`/chat/${chat.id}`)) {
            markChatRead(
              event.id,
              currentUser.id,
              chat.id,
              chat.chat_kind === 'store_chat' ? 'store' : 'social',
            )
          } else {
            addUnreadMessage(
              event.id,
              currentUser.id,
              chat.id,
              message.id,
              chat.chat_kind === 'store_chat' ? 'store' : 'social',
            )
          }
          setUnreadSocialCount(getUnreadBadgeCount(event.id, currentUser.id, 'social'))
          setUnreadStoreCount(getUnreadBadgeCount(event.id, currentUser.id, 'store'))
        },
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [chats, event.id, currentUser.id])

  useEffect(() => {
    setUnreadSocialCount(getUnreadBadgeCount(event.id, currentUser.id, 'social'))
    setUnreadStoreCount(getUnreadBadgeCount(event.id, currentUser.id, 'store'))
    setCrownBadgeActive(getCrownBadgeState(event.id, currentUser.id))

    const syncCrown = async () => {
      try {
        const response = await fetch(
          `/api/events/${event.id}/crown?userId=${encodeURIComponent(currentUser.id)}`,
          {
            headers: { 'x-event-session-token': session.sessionToken },
            cache: 'no-store',
          },
        )
        const payload = await response.json() as {
          top?: { id: string } | null
          current?: { rank: number } | null
        }
        if (!response.ok) return
        updateCrownBadgeSnapshot(
          event.id,
          currentUser.id,
          payload.current?.rank ?? null,
          payload.top?.id ?? null,
        )
        setCrownBadgeActive(getCrownBadgeState(event.id, currentUser.id))
      } catch {
        // Badge updates remain local if standings are temporarily unavailable.
      }
    }

    void syncCrown()
    const interval = window.setInterval(syncCrown, 10_000)
    return () => window.clearInterval(interval)
  }, [event.id, currentUser.id, session.sessionToken])

  useEffect(() => {
    if (!showCrown) return
    setCrownBadgeState(event.id, currentUser.id, false)
    setCrownBadgeActive(false)
  }, [showCrown, event.id, currentUser.id])

  useEffect(() => {
    const supabase = createClient()
    const syncCurrentUser = async () => {
      const { data, error } = await supabase
        .from('event_users')
        .select('*')
        .eq('event_id', event.id)
        .eq('id', currentUser.id)
        .maybeSingle()
      if (error) {
        console.error('Could not refresh current event profile:', error)
        return
      }
      if (data) setLiveCurrentUser(data as EventUser)
    }
    const syncUsersWhenVisible = () => {
      if (document.visibilityState === 'visible') {
        void loadUsers()
        void syncCurrentUser()
      }
    }
    const channel = supabase
      .channel(`event-users-${event.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'event_users', filter: `event_id=eq.${event.id}` },
        (payload) => {
          if (payload.new && 'id' in payload.new && payload.new.id === currentUser.id) {
            setLiveCurrentUser(payload.new as EventUser)
          }
          void loadUsers()
          if (showQrAttendees) void loadQrAttendees()
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          syncUsersWhenVisible()
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn(`Event user realtime subscription ${status.toLowerCase()}; polling will keep the list current.`)
        }
      })

    const pollingInterval = window.setInterval(syncUsersWhenVisible, 10_000)
    window.addEventListener('online', syncUsersWhenVisible)
    document.addEventListener('visibilitychange', syncUsersWhenVisible)
    return () => {
      window.clearInterval(pollingInterval)
      window.removeEventListener('online', syncUsersWhenVisible)
      document.removeEventListener('visibilitychange', syncUsersWhenVisible)
      supabase.removeChannel(channel)
    }
  }, [event.id, currentUser.id, loadUsers, loadQrAttendees, showQrAttendees])

  useEffect(() => {
    if (users.length > 0 && currentIndex >= users.length) {
      setCurrentIndex(0)
    }
  }, [users.length, currentIndex])

  useEffect(() => {
    if (!showQrAttendees) return
    void loadQrAttendees()
  }, [showQrAttendees, loadQrAttendees])

  const broadcastMsgIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    const supabase = createClient()

    async function loadBillboard() {
      try {
        const response = await fetch(`/api/events/${event.id}/billboard`, {
          headers: {
            'x-event-session-token': session.sessionToken,
            'x-event-user-id': session.eventUserId,
          },
          cache: 'no-store',
        })
        const payload = await response.json() as { posts?: BillboardPost[] }
        if (response.ok && Array.isArray(payload.posts)) setBillboardPosts(payload.posts)
      } catch {
        // The Billboard will retry with the realtime subscription.
      }
    }

    void loadBillboard()
    const channel = supabase
      .channel(`event-${event.id}-billboard`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'event_billboard_posts', filter: `event_id=eq.${event.id}` },
        () => void loadBillboard(),
      )
      .subscribe()
    const interval = window.setInterval(loadBillboard, 15_000)
    return () => {
      window.clearInterval(interval)
      void supabase.removeChannel(channel)
    }
  }, [event.id, session.eventUserId, session.sessionToken])

  useEffect(() => {
    const supabase = createClient()

    async function fetchLatestBroadcast() {
      try {
        const { data: latest } = await supabase
          .from('broadcast_messages')
          .select('id, content, sender_id, created_at')
          .eq('event_id', event.id)
          .order('created_at', { ascending: false })
          .limit(1)

        const msg = latest?.[0] as any
        if (!msg) {
          setBroadcastMessages([])
          return
        }

        // reset so the UI always shows only one
        broadcastMsgIdsRef.current = new Set([msg.id])

        let senderName = 'ADMIN'
        if (msg.sender_id) {
          const { data: sender } = await supabase
            .from('event_users')
            .select('username')
            .eq('event_id', event.id)
            .eq('id', msg.sender_id)
            .single()
          if (sender?.username) {
            senderName = msg.sender_id
              ? getDisplayName(msg.sender_id, sender.username)
              : sender.username
          }
        }

        setBroadcastMessages([
          {
            id: msg.id,
            content: msg.content,
            sender_name: senderName,
            created_at: msg.created_at,
          },
        ])
      } catch {
        // ignore
      }
    }

    // Always fetch on mount (reliable across locations)
    fetchLatestBroadcast()


    const channel = supabase
      .channel(`event-${event.id}-broadcast`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'broadcast_messages',
          filter: `event_id=eq.${event.id}`,
        },
        async (payload) => {
          const msg = payload.new as any
          if (!msg?.id) return
          if (broadcastMsgIdsRef.current.has(msg.id)) return
          broadcastMsgIdsRef.current.add(msg.id)

          let senderName = 'ADMIN'
          try {
            if (msg.sender_id) {
              const { data: sender } = await supabase
                .from('event_users')
                .select('username')
                .eq('event_id', event.id)
                .eq('id', msg.sender_id)
                .single()
              if (sender?.username) {
                senderName = msg.sender_id
                  ? getDisplayName(msg.sender_id, sender.username)
                  : sender.username
              }
            }
          } catch {
            // ignore
          }

          const nextMsg: BroadcastMessage = {
            id: msg.id,
            content: msg.content,
            sender_name: senderName,
            created_at: msg.created_at,
          }

          // Force everyone to converge to the latest message by re-fetching the latest row.
          // This avoids timing issues caused by host deleting + inserting broadcast_messages.
          // If for any reason latest is not found yet, we keep the previous state.
          const before = broadcastMessages
          await fetchLatestBroadcast()
          if (broadcastMessages.length === 0) {
            // restore previous state (rare race)
            setBroadcastMessages(before)
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [event.id])

  useEffect(() => {
    function requestExpiredEventCleanup() {
      if (eventCleanupInFlightRef.current || Date.now() - lastEventCleanupAttemptRef.current < 30_000) return
      eventCleanupInFlightRef.current = true
      lastEventCleanupAttemptRef.current = Date.now()
      void fetch('/api/events/auto-start', { method: 'POST' })
        .then(async (response) => {
          if (!response.ok) throw new Error('Could not clean up expired event content.')
        })
        .catch((cleanupError) => {
          console.error('Expired event cleanup request failed:', cleanupError)
        })
        .finally(() => {
          eventCleanupInFlightRef.current = false
        })
    }

    function updateTimer() {
      const now = Date.now()
      let endTime = 0

      if (event.status !== 'live') {
        setTimeRemaining(event.status === 'ended' ? 'Event ended' : 'Not live yet')
        if (event.status === 'ended') requestExpiredEventCleanup()
        return
      }

      if (event.ends_at) {
        endTime = new Date(event.ends_at).getTime()
      } else {
        const createdTime = new Date(event.created_at).getTime()
        endTime = createdTime + event.duration_hours * 60 * 60 * 1000
      }

      const remaining = endTime - now
      if (remaining <= 0) {
        setTimeRemaining('Event ended')
        requestExpiredEventCleanup()
        return
      }

      const hours = Math.floor(remaining / (1000 * 60 * 60))
      const minutes = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60))
      const seconds = Math.floor((remaining % (1000 * 60)) / 1000)
      setTimeRemaining(`${hours}h ${minutes}m ${seconds}s`)
    }

    updateTimer()
    const interval = setInterval(updateTimer, 1000)
    return () => clearInterval(interval)
  }, [event])

  function handleNext() {
    setCurrentIndex((prev) => (prev < users.length - 1 ? prev + 1 : 0))
  }

  const currentViewUser = users[currentIndex]
  const previousGuestStateRef = useRef(guestState)

  const syncGuestTimer = useCallback(async (action: 'status' | 'pause' | 'resume' = 'status') => {
    if (!event.approval_required || currentUser.is_approved || currentUser.guest_state === 'approved') return

    try {
      const response = await fetch('/api/events/admission/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          eventId: event.id,
          eventUserId: session.eventUserId,
          sessionToken: session.sessionToken,
        }),
        cache: 'no-store',
      })
      const payload = await response.json() as {
        state?: 'guest' | 'approved' | 'waiting_room' | 'paused'
        remainingSeconds?: number | null
        hasStay?: boolean
        location?: string | null
        error?: string
      }
      if (!response.ok || !payload.state) {
        throw new Error(payload.error || 'Could not load your Guest timer.')
      }
      setGuestState(payload.state === 'paused' ? 'guest' : payload.state)
      if (payload.state === 'approved') {
        setLiveCurrentUser((user) => ({
          ...user,
          is_approved: true,
          guest_state: 'approved',
          location: payload.location ?? user.location,
        }))
      }
      setGuestTimerPaused(payload.state === 'paused')
      setGuestRemainingSeconds(
        typeof payload.remainingSeconds === 'number' ? payload.remainingSeconds : null,
      )
      setGuestHasStay(payload.hasStay === true)
      setGuestTimerError(null)
    } catch (timerError) {
      console.error('Could not synchronize Guest timer:', timerError)
      setGuestTimerError(timerError instanceof Error ? timerError.message : 'Could not load your Guest timer.')
    }
  }, [currentUser.guest_state, currentUser.is_approved, event.approval_required, event.id, session.eventUserId, session.sessionToken])

  useEffect(() => {
    if (!event.approval_required || currentUser.is_approved || currentUser.guest_state === 'approved') return
    void syncGuestTimer()
    const intervalId = window.setInterval(() => void syncGuestTimer(), 15_000)
    return () => window.clearInterval(intervalId)
  }, [currentUser.guest_state, currentUser.is_approved, event.approval_required, syncGuestTimer])

  useEffect(() => {
    if (guestRemainingSeconds === null || guestTimerPaused || guestHasStay || guestState === 'waiting_room') return
    const intervalId = window.setInterval(() => {
      setGuestRemainingSeconds((remaining) => remaining === null ? null : Math.max(remaining - 1, 0))
    }, 1000)
    return () => window.clearInterval(intervalId)
  }, [guestRemainingSeconds, guestState, guestTimerPaused, guestHasStay])

  useEffect(() => {
    if (guestRemainingSeconds === 0 && guestState !== 'waiting_room' && !guestTimerPaused) {
      void syncGuestTimer()
    }
  }, [guestRemainingSeconds, guestState, guestTimerPaused, syncGuestTimer])

  useEffect(() => {
    if (!showApprovals) return
    void syncGuestTimer('pause')
    return () => {
      void syncGuestTimer('resume')
    }
  }, [showApprovals, syncGuestTimer])

  useEffect(() => {
    if (previousGuestStateRef.current === 'waiting_room' && guestState === 'approved') {
      setShowReenterPrompt(true)
    }
    previousGuestStateRef.current = guestState
  }, [guestState])

  return (
    <main className={`${showChats || showCrown ? 'h-dvh min-h-0 overflow-hidden' : 'min-h-dvh'} flex flex-col bg-[#030506] text-white`}>
      {(() => {
        const latestNotice = billboardPosts.find(
          (post) => post.kind === 'notice'
            && Date.now() - Date.parse(post.created_at) < 5_000,
        )
        const shoutOuts = billboardPosts
          .filter((post) => post.kind === 'shoutout')
          .slice(0, 6)

        return (
          <>
            {latestNotice && (
              <div
                className="fixed inset-0 z-[75] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
                role="dialog"
                aria-modal="true"
                aria-label={latestNotice.title || 'Notice'}
              >
                <div className="w-[min(24rem,calc(100%-1.5rem))] rounded-[1.75rem] border border-cyan-300/60 bg-[#07191a] p-5 text-center shadow-[0_0_55px_rgba(34,211,238,0.24)]">
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] text-cyan-300">Billboard Notice</p>
                  <h2 className="mt-3 text-2xl font-black text-white">{latestNotice.title || 'Notice'}</h2>
                  {latestNotice.content && (
                    <p className="mt-3 text-sm leading-relaxed text-white/80">{latestNotice.content}</p>
                  )}
                  {latestNotice.audio_url && (
                    <audio
                      className="mt-4 h-10 w-full"
                      src={latestNotice.audio_url}
                      controls
                      autoPlay
                      preload="metadata"
                    />
                  )}
                  <p className="mt-4 text-xs text-cyan-200/70">
                    {Math.max(1, 5 - Math.floor((Date.now() - Date.parse(latestNotice.created_at)) / 1000))}s
                  </p>
                </div>
              </div>
            )}

            {!latestNotice && !showChats && !showCrown && shoutOuts.length > 0 && (
              <div className="pointer-events-none fixed left-1/2 top-[5.75rem] z-30 w-[calc(100%-1.5rem)] max-w-md space-y-1">
                {shoutOuts.slice(0, 3).map((post) => (
                  <div
                    key={post.id}
                    className="rounded-xl border border-cyan-300/20 bg-[#07191a]/95 px-3 py-2 shadow-lg backdrop-blur-md"
                  >
                    <p className="text-[9px] font-black uppercase tracking-wide text-cyan-300">Shout-Out · {post.sender.username}</p>
                    <p className="mt-0.5 truncate text-xs text-white/85">{post.content}</p>
                  </div>
                ))}
              </div>
            )}
          </>
        )
      })()}

      {/* Broadcast Messages Popup Stack */}
      {broadcastMessages.length > 0 && (
        <div className="fixed top-20 right-4 left-4 md:right-auto md:left-auto md:max-w-sm z-50 space-y-2">
          {broadcastMessages.map((msg) => (
            <div
              key={msg.id}
              className="bg-black/95 backdrop-blur-lg border border-red-500/40 rounded-2xl shadow-2xl p-4"
            >
              <div className="flex items-start gap-3">
                <div className="shrink-0">
                  <div className="w-10 h-10 rounded-full bg-amber-400/15 flex items-center justify-center">
                    <Crown className="w-5 h-5 text-amber-300" />
                  </div>
                </div>
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <p className="text-red-300 font-bold text-sm">{msg.sender_name}</p>
                    <p className="text-white/40 text-xs">{new Date(msg.created_at).toLocaleTimeString()}</p>
                  </div>
                  <p className="text-white text-sm mt-1">{msg.content}</p>
                </div>
                <button className="text-white/50 hover:text-white/80" onClick={() => setBroadcastMessages([])}>
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {!showChats && !showCrown && (
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#040708]/95 backdrop-blur-xl">
        <div className="flex flex-col items-center px-3 py-2.5 sm:px-4 sm:py-3">
          <h1 className="max-w-full truncate text-center text-xs font-extrabold uppercase tracking-[0.2em] text-emerald-300 sm:text-sm">
            {event.show_name}
          </h1>
          <div className="relative mt-2 flex flex-wrap items-center justify-center gap-2">
            <div className="z-10 flex items-center justify-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/5 px-3 py-1.5 text-emerald-300 shadow-[0_0_16px_rgba(16,185,129,0.08)]">
              <Clock className="h-3.5 w-3.5" />
              <span className="text-[10px] font-semibold tracking-wide sm:text-xs">
                {event.status === 'live' ? 'Ends in ' : ''}{timeRemaining}
              </span>
            </div>
            <Button
              type="button"
              variant="ghost"
              className="h-9 shrink-0 whitespace-nowrap rounded-full border border-red-500 bg-white px-3 text-[10px] font-bold text-red-600 shadow-sm transition-colors hover:border-red-600 hover:bg-red-50 hover:text-red-700 sm:h-8 sm:px-3.5 sm:text-xs"
              onClick={() => {
                clearLocalSession()
                router.replace('/')
              }}
            >
              Leave Event
            </Button>
          </div>

          <div className="flex w-full justify-end">
            <div className="flex flex-col sm:flex-row sm:items-center sm:gap-0">
              {event.locations && event.locations.length > 1 && (
                <Button
                  variant="secondary"
                  className="mt-2 sm:mt-0 ml-0 sm:ml-3 rounded-full cursor-pointer border border-primary/30"
                  onClick={() => {
                    setActiveSocialFeed(null)
                    setShowChats(false)
                    setShowQrAttendees(false)
                    setShowApprovals(false)
                    setShowLocations(true)
                  }}
                >
                  <Eye className="h-4 w-4 mr-2" />
                  People
                </Button>
              )}
            </div>
          </div>
        </div>

      </header>
      )}

      {/* Main content */}
      {guestState === 'guest' && guestRemainingSeconds !== null && (
        <div
          className={`border-b px-4 py-2 text-center text-xs font-semibold ${
            guestRemainingSeconds <= 120
              ? 'animate-pulse border-red-500/30 bg-red-500/10 text-red-300'
              : guestRemainingSeconds <= 300
                ? 'border-amber-400/30 bg-amber-400/10 text-amber-200'
                : 'border-white/10 bg-white/[0.03] text-white/70'
          }`}
          role="status"
          aria-live={guestRemainingSeconds <= 30 ? 'assertive' : 'polite'}
        >
          Guest approval time: {Math.floor(guestRemainingSeconds / 60)}:
          {String(guestRemainingSeconds % 60).padStart(2, '0')}
          {guestRemainingSeconds <= 30
            ? ' — Get approved now.'
            : guestRemainingSeconds <= 120
              ? ' — 2 minutes remaining.'
              : guestRemainingSeconds <= 300
                ? ' — 5 minutes remaining.'
                : ''}
        </div>
      )}
      {guestTimerError && guestState === 'guest' && (
        <p className="border-b border-red-500/20 bg-red-500/5 px-4 py-2 text-center text-xs text-red-200" role="alert">
          {guestTimerError}
        </p>
      )}

      {guestState === 'waiting_room' && !showApprovals && !activeSocialFeed ? (
        <section className="relative flex flex-1 items-center justify-center overflow-y-auto px-4 py-6 sm:px-6 sm:py-8">
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
            <div className="absolute left-1/2 top-1/4 h-64 w-64 -translate-x-1/2 rounded-full bg-emerald-500/[0.07] blur-3xl" />
            <div className="absolute bottom-0 right-0 h-48 w-48 rounded-full bg-cyan-500/[0.04] blur-3xl" />
          </div>
          <div className="relative grid w-full max-w-4xl gap-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(18rem,0.95fr)] lg:items-center lg:gap-8">
            <div className="space-y-5 text-center lg:text-left">
              <div className="flex flex-col items-center gap-3 lg:items-start">
                <div className="grid h-14 w-14 place-items-center rounded-2xl border border-emerald-300/20 bg-emerald-300/[0.08] shadow-[0_0_38px_rgba(16,185,129,0.12)]">
                  <ShieldCheck className="h-7 w-7 text-emerald-300" />
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-emerald-300/80">
                    {event.show_name}
                  </p>
                  <h2 className="mt-1 text-4xl font-black uppercase leading-[0.95] tracking-tight text-white sm:text-5xl">
                    Waiting<br className="sm:hidden" /> Room
                  </h2>
                </div>
              </div>

              <div className="mx-auto flex max-w-xl items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.035] p-3 text-left lg:mx-0">
                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-full ring-2 ring-emerald-400/40">
                  <SelfieImage
                    src={liveCurrentUser.selfie_url}
                    alt={liveCurrentUser.username}
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-white">{liveCurrentUser.username}</p>
                  <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-white/50">
                    <MapPin className="h-3 w-3 shrink-0" />
                    {liveCurrentUser.location || event.location || 'Location unavailable'}
                  </p>
                </div>
                <span className="shrink-0 rounded-full border border-amber-300/20 bg-amber-300/[0.08] px-2.5 py-1 text-[10px] font-semibold text-amber-200">
                  Guest
                </span>
              </div>

              <div className="mx-auto max-w-xl rounded-2xl border border-emerald-300/15 bg-gradient-to-br from-emerald-400/[0.08] to-white/[0.02] p-4 text-left lg:mx-0 sm:p-5">
                <div className="flex items-center gap-3">
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-300/10 text-emerald-300">
                    <Clock className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-semibold">Guest time ended</h3>
                    <p className="mt-0.5 text-xs leading-relaxed text-white/55">
                      Your event access is paused until an admin or Spot QR approves you.
                    </p>
                  </div>
                  <p className="shrink-0 font-mono text-lg font-bold tabular-nums text-emerald-200">
                    {guestRemainingSeconds === null
                      ? '--:--'
                      : `${String(Math.floor(guestRemainingSeconds / 60)).padStart(2, '0')}:${String(guestRemainingSeconds % 60).padStart(2, '0')}`}
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <CrownPanel eventId={event.id} session={session} timeRemaining={timeRemaining} compact />

              <div className="rounded-2xl border border-white/10 bg-[#101317]/90 p-4 shadow-[0_20px_60px_rgba(0,0,0,0.28)] sm:p-5">
                <h3 className="font-semibold">Get approved to join</h3>
                <p className="mt-1 text-xs leading-relaxed text-white/50">
                  Choose an available approval option. Your profile remains in the waiting room until approval is confirmed.
                </p>
                <div className="mt-4 grid gap-2.5">
                  <Button
                    type="button"
                    onClick={() => {
                      setWaitingRoomApprovalTab('ambassadors')
                      setShowApprovals(true)
                    }}
                    className="h-11 rounded-xl bg-gradient-to-r from-emerald-500 to-green-400 font-semibold text-black shadow-[0_8px_24px_rgba(16,185,129,0.2)] hover:brightness-110"
                  >
                    <Users className="mr-2 h-4 w-4" />
                    Request admin approval
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setWaitingRoomApprovalTab('spots')
                      setShowApprovals(true)
                    }}
                    className="h-11 rounded-xl border-white/10 bg-white/[0.03] hover:border-emerald-300/25 hover:bg-emerald-300/[0.06]"
                  >
                    <QrCode className="mr-2 h-4 w-4" />
                    Scan Spot QR
                  </Button>
                </div>
              </div>
              <p className="px-2 text-center text-[11px] leading-relaxed text-white/40">
                PASS LINK gives one Guest entry after a 3-second video. It does not approve the profile or grant STAY.
              </p>
            </div>
          </div>
        </section>
      ) : showReenterPrompt ? (
        <section className="flex flex-1 items-center justify-center p-4">
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-emerald-400/25 bg-emerald-400/5 p-6 text-center">
            <ShieldCheck className="mx-auto h-9 w-9 text-emerald-300" />
            <h2 className="text-xl font-bold">You are Approved</h2>
            <p className="text-sm text-white/60">Your CampusConnect access is ready.</p>
            <Button type="button" onClick={() => setShowReenterPrompt(false)}>
              Re-enter CampusConnect
            </Button>
          </div>
        </section>
      ) : showCrown ? (
        <div className="scrollbar-hidden min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
          <div className="mx-auto w-full max-w-md">
            <CrownPanel eventId={event.id} session={session} timeRemaining={timeRemaining} onClose={() => setShowCrown(false)} />
          </div>
        </div>
      ) : showMe ? (
        <MeDashboard
          event={event}
          user={liveCurrentUser}
          session={session}
          squadCount={chatsWithMessages.size}
          guestRemainingSeconds={guestRemainingSeconds}
          hasStay={guestHasStay}
          onOpenProfile={() => setShowProfileDialog(true)}
          onOpenMood={() => {
            setShowMe(false)
            setMoodOwnerId(liveCurrentUser.id)
            setActiveSocialFeed('mood')
          }}
          onOpenStore={() => {
            setShowMe(false)
            setStorefrontOwnerId(liveCurrentUser.id)
            setActiveSocialFeed('storefront')
          }}
          onOpenSquad={() => {
            setShowMe(false)
            setShowChats(true)
          }}
          onOpenCrown={() => {
            setShowMe(false)
            setShowCrown(true)
          }}
        />
      ) : activeSocialFeed === 'mood' ? (
        <MoodSwingFeed
          eventId={event.id}
          sessionToken={session.sessionToken}
          currentUserId={currentUser.id}
          canRecord={Boolean(liveCurrentUser.candy_completed_at)}
          ownerId={moodOwnerId}
          ownerName={
            moodOwnerId === liveCurrentUser.id
              ? liveCurrentUser.username
              : getDisplayName(moodOwnerId || '', users.find((user) => user.id === moodOwnerId)?.username || 'Event member')
          }
          onClose={() => {
            setActiveSocialFeed(null)
            setMoodOwnerId(null)
          }}
        />
      ) : activeSocialFeed ? (
        <StorefrontFeed
          eventId={event.id}
          sessionToken={session.sessionToken}
          currentUserId={currentUser.id}
          ownerId={storefrontOwnerId}
          ownerName={
            storefrontOwnerId === liveCurrentUser.id
              ? liveCurrentUser.username
              : getDisplayName(storefrontOwnerId || '', users.find((user) => user.id === storefrontOwnerId)?.username || 'Event member')
          }
          canManage={
            Boolean(liveCurrentUser.candy_completed_at)
            && liveCurrentUser.is_approved === true
            && (!storefrontOwnerId || storefrontOwnerId === currentUser.id)
          }
          onTalk={handleTalkToStoreOwner}
          onClose={() => {
            setActiveSocialFeed(null)
            setStorefrontOwnerId(null)
          }}
        />
      ) : showApprovals ? (
        <AdmissionApprovalView
          event={event}
          currentUser={liveCurrentUser}
          session={session}
          initialTab={waitingRoomApprovalTab}
          onClose={() => setShowApprovals(false)}
          onOpenChat={(userId) => handleStartChat({ id: userId })}
        />
      ) : showQrAttendees ? (
        <div className="flex-1 flex flex-col">
          <div className="flex items-center justify-end border-b border-border/50 bg-background/80 p-2 backdrop-blur sticky top-0 z-10">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close QR attendees"
              onClick={() => setShowQrAttendees(false)}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          {qrAttendeesError ? (
            <div className="p-4">
              <p className="text-sm text-destructive" role="alert">{qrAttendeesError}</p>
            </div>
          ) : isLoadingQrAttendees ? (
            <div className="p-4">
              <p className="text-sm text-muted-foreground">Loading QR attendees...</p>
            </div>
          ) : qrAttendees.length === 0 ? (
            <div className="flex flex-1 flex-col p-4">
              <p className="w-full text-center text-base font-semibold text-foreground sm:text-lg">
                PEOPLE PRESENT AT THE VENUE
              </p>
              <div className="flex flex-1 flex-col items-center justify-center gap-6 py-6 text-center">
                <div className="max-w-md space-y-3">
                  <h3 className="text-2xl font-bold">Be the first to join in!</h3>
                  <p className="text-sm text-muted-foreground">
                    Are you at the location? Scan the QR code at the event venue to check in physically.
                  </p>
                </div>
                <div className="w-full max-w-sm">
                  <QrCodeReader
                    onScan={handleVenueQrScan}
                    title="Scan the event QR code"
                    description="Use your camera to scan the QR code at this event."
                    scanButtonLabel="TAP TO SCAN QR"
                  />
                </div>
                {qrScanError && <p className="text-sm text-destructive" role="alert">{qrScanError}</p>}
              </div>
            </div>
          ) : (
            <div className="p-4 space-y-3 overflow-y-auto">
              {qrAttendees.map((attendee) => (
                <div
                  key={attendee.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border/50 bg-card/50 p-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <SelfieImage
                      src={attendee.selfie_url}
                      alt={attendee.username}
                      className="h-10 w-10 rounded-full object-cover"
                      fallbackClassName="flex h-10 w-10 items-center justify-center rounded-full bg-muted/50"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-semibold">
                          {attendee.id === currentUser.id ? attendee.username : getDisplayName(attendee.id, attendee.username)}
                        </span>
                        {attendee.id === currentUser.id && (
                          <span className="text-xs text-muted-foreground">You</span>
                        )}
                      </div>
                      {attendee.location && (
                        <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                          <MapPin className="h-3 w-3" />
                          {attendee.location}
                        </div>
                      )}
                    </div>
                  </div>
                  {attendee.id !== currentUser.id && (
                    <Button variant="secondary" onClick={() => handleStartChat(attendee)}>
                      Talk
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : showLocations ? (
        <div className="flex-1 flex flex-col">
          <div className="p-4 border-b border-border/50 bg-background/80 backdrop-blur sticky top-0 z-10 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Eye className="h-4 w-4 text-primary" />
              <h2 className="font-bold">People across locations</h2>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close people across locations"
              onClick={() => {
                setShowLocations(false)
              }}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div className="p-4 space-y-3 overflow-y-auto">
            {users.length === 0 ? (
              <p className="text-sm text-muted-foreground">No other attendees yet.</p>
            ) : (
              users.map((u) => (
                <div
                  key={u.id}
                  className="flex items-center justify-between gap-3 bg-card/50 border border-border/50 rounded-xl p-3"
                >
                  <div className="flex items-center gap-3">
                    <SelfieImage
                      src={u.selfie_url}
                      alt={u.username}
                      className="w-10 h-10 rounded-full object-cover"
                      fallbackClassName="w-10 h-10 rounded-full bg-muted/50 flex items-center justify-center"
                    />
                    <div>
                      <div className="font-semibold">
                        {u.id === currentUser.id ? u.username : getDisplayName(u.id, u.username)}
                      </div>
                      {u.location && (
                        <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                          <MapPin className="h-3 w-3" />
                          {u.location}
                        </div>
                      )}
                    </div>
                  </div>
                  <Button variant="secondary" onClick={() => handleStartChat(u)}>
                    Talk
                  </Button>
                </div>
              ))
            )}
          </div>
        </div>
      ) : showChats ? (
        <ChatList
          chats={chats}
          currentUser={liveCurrentUser}
          event={event}
          blockedIds={blockedIds}
          sessionToken={session.sessionToken}
          eventTimeRemaining={timeRemaining}
        />
      ) : (
        <div className="flex-1 flex flex-col">
          {users.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="w-20 h-20 rounded-full bg-primary/10 p-3 flex items-center justify-center mb-4 overflow-hidden">
                <Image src="/logo.png" alt="CandySwap" width={64} height={64} className="object-contain" priority />
              </div>
            </div>
          ) : (
            <div className="flex-1 relative">
              {currentViewUser && (
                <UserCard
                  user={currentViewUser}
                  eventId={event.id}
                  viewerUserId={session.eventUserId}
                  sessionToken={session.sessionToken}
                  onChat={() => handleStartChat(currentViewUser)}
                  onPass={() => handleNext()}
                  onOpenMood={() => {
                    setShowChats(false)
                    setShowQrAttendees(false)
                    setShowApprovals(false)
                    setShowLocations(false)
                    setShowCrown(false)
                    setMoodOwnerId(currentViewUser.id)
                    setActiveSocialFeed('mood')
                  }}
                  onOpenStore={() => {
                    setShowChats(false)
                    setShowQrAttendees(false)
                    setShowApprovals(false)
                    setShowLocations(false)
                    setShowCrown(false)
                    setStorefrontOwnerId(currentViewUser.id)
                    setActiveSocialFeed('storefront')
                  }}
                  onOpenCrown={() => {
                    setActiveSocialFeed(null)
                    setShowMe(false)
                    setShowChats(false)
                    setShowCrown(true)
                  }}
                  onOpenSquad={() => {
                    setActiveSocialFeed(null)
                    setShowQrAttendees(false)
                    setShowApprovals(false)
                    setShowLocations(false)
                    setShowChats(true)
                  }}
                  squadCount={chatsWithMessages.size}
                  unreadSocialCount={unreadSocialCount}
                  unreadStoreCount={unreadStoreCount}
                  crownBadgeActive={crownBadgeActive}
                  canChat={currentViewUser.guest_state !== 'waiting_room'}
                  canGiveStay={
                    liveCurrentUser.is_approved === true
                    && liveCurrentUser.guest_state === 'approved'
                    && (liveCurrentUser.stay_gifts_remaining ?? 0) > 0
                    && currentViewUser.event_role === 'guest'
                    && currentViewUser.is_approved !== true
                  }
                  canReclaimStay={
                    liveCurrentUser.is_approved === true
                    && liveCurrentUser.guest_state === 'approved'
                    && currentViewUser.stay_granted_by_event_user_id === liveCurrentUser.id
                    && Boolean(currentViewUser.stay_granted_at)
                  }
                  isStayActionPending={stayActionUserId === currentViewUser.id}
                  onGiveStay={() => handleStayAction(currentViewUser.id, 'give')}
                  onReclaimStay={() => handleStayAction(currentViewUser.id, 'reclaim')}
                />
              )}
            </div>
          )}
        </div>
      )}

      <Dialog open={showProfileDialog} onOpenChange={setShowProfileDialog}>
        <DialogContent
          showCloseButton={false}
          className="scrollbar-hidden max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-sm overflow-y-auto rounded-[2rem] border border-emerald-400/20 bg-[#100d15] p-4 text-white shadow-[0_24px_90px_rgba(0,0,0,0.75)] sm:p-5"
        >
          <DialogHeader className="sr-only">
            <DialogTitle>{liveCurrentUser.username}</DialogTitle>
            <DialogDescription>Live profile details for {liveCurrentUser.username}</DialogDescription>
          </DialogHeader>

          <div className="relative text-center">
            <button
              type="button"
              onClick={() => setShowProfileDialog(false)}
              className="absolute right-0 top-0 z-10 grid h-8 w-8 place-items-center rounded-full border border-white/10 bg-black/30 text-white/70 transition-colors hover:bg-white/10 hover:text-white"
              aria-label="Close profile"
            >
              <X className="h-4 w-4" />
            </button>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-300">
              {event.show_name || 'CampusConnect'}
            </p>
            <p className="mt-1 text-xs text-white/45">
              {liveCurrentUser.location || 'Campus Student'}
            </p>

            <div className="mx-auto mt-4 h-36 w-36 overflow-hidden rounded-full border-[3px] border-emerald-400 bg-[#07130f] shadow-[0_0_34px_rgba(16,185,129,0.38)] sm:h-44 sm:w-44">
              <SelfieImage
                src={liveCurrentUser.selfie_url}
                alt={liveCurrentUser.username}
                className="h-full w-full object-cover"
              />
            </div>

            <h2 className="mt-3 text-xl font-bold tracking-tight">{liveCurrentUser.username}</h2>
            <div className="mt-1 inline-flex items-center gap-1 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2.5 py-1 text-[10px] font-semibold text-emerald-300">
              <ShieldCheck className="h-3 w-3" />
              {liveCurrentUser.is_approved === true && liveCurrentUser.guest_state === 'approved'
                ? 'Approved Student'
                : liveCurrentUser.guest_state === 'waiting_room'
                  ? 'Waiting Room'
                  : 'Guest'}
            </div>
          </div>

          {profileLoading && (
            <div className="flex items-center justify-center gap-2 py-3 text-xs text-white/55" role="status">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-emerald-300" />
              Loading live profile
            </div>
          )}

          {profileError && (
            <p className="text-center text-xs text-amber-200/80" role="alert">{profileError}</p>
          )}

          <div className="grid grid-cols-3 gap-1.5">
            <ProfileDialogStat
              label="Level"
              value={profileStats?.level ?? liveCurrentUser.candy_level ?? 1}
              icon={Award}
              accent="text-fuchsia-300"
            />
            <ProfileDialogStat
              label="Points"
              value={`${profileStats?.score ?? liveCurrentUser.candy_score ?? 0}`}
              icon={Coins}
              accent="text-amber-300"
            />
            <ProfileDialogStat
              label="SQUAD"
              value={profileStats?.squadCount ?? chatsWithMessages.size}
              icon={Users}
              accent="text-emerald-300"
            />
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <ProfileDialogStat
              label="Campus"
              value={liveCurrentUser.location || 'Campus'}
              icon={MapPin}
              accent="text-cyan-300"
            />
            <ProfileDialogStat
              label="Status"
              value={liveCurrentUser.is_active ? 'Online' : 'Offline'}
              icon={Activity}
              accent={liveCurrentUser.is_active ? 'text-emerald-300' : 'text-white/70'}
            />
            <ProfileDialogStat
              label="Hype"
              value={profileStats?.score ? 'Active' : 'Ready'}
              icon={Flame}
              accent="text-fuchsia-300"
            />
          </div>

          {profileMood && (
            <div className="rounded-xl border border-fuchsia-400/20 bg-fuchsia-400/[0.06] p-3">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold">
                <Music2 className="h-4 w-4 text-fuchsia-300" />
                <span>Voice Note</span>
                <span className="ml-auto text-[10px] font-normal text-white/45">
                  {profileMood.durationSeconds}s · {profileMood.vibeTag}
                </span>
              </div>
              <audio
                controls
                preload="none"
                src={profileMood.audioUrl}
                className="h-9 w-full"
                aria-label={`${liveCurrentUser.username}'s MOOD voice note`}
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setShowProfileDialog(false)}>
              <X className="mr-1.5 h-4 w-4" />
              Close
            </Button>
            <Button
              type="button"
              onClick={() => {
                setShowProfileDialog(false)
                setShowMe(false)
                setShowChats(true)
              }}
              className="bg-emerald-500 text-black hover:bg-emerald-400"
            >
              <MessageCircle className="mr-1.5 h-4 w-4" />
              CHAT
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <div className="sticky bottom-0 z-40 shrink-0 border-t border-white/10 bg-[#040708]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl">
        <nav className={`mx-auto grid w-full ${showChats || showCrown ? 'max-w-md' : 'max-w-3xl'} grid-cols-3 gap-1 px-2 py-2 sm:px-4`} aria-label="Event navigation">
          <Button
            variant="ghost"
            aria-current={showChats || showCrown || (!showProfileDialog && !showMe && !showQrAttendees && !showLocations && !showApprovals && !activeSocialFeed) ? 'page' : undefined}
            className={`flex h-auto min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-0 py-2 transition-colors sm:px-1 ${
              showChats || showCrown || (!showProfileDialog && !showMe && !showQrAttendees && !showLocations && !showApprovals && !activeSocialFeed)
                ? 'bg-emerald-400/10 text-emerald-300 hover:bg-emerald-400/15'
                : 'text-white/50 hover:bg-white/5 hover:text-white'
            }`}
            onClick={() => {
              setShowProfileDialog(false)
              setShowMe(false)
              setShowCrown(false)
              setShowChats(false)
              setShowQrAttendees(false)
              setShowApprovals(false)
              setShowLocations(false)
              setActiveSocialFeed(null)
              setMoodOwnerId(null)
              setStorefrontOwnerId(null)
              setCurrentIndex(0)
            }}
          >
            <Home className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />
            <span className="w-full truncate text-[8px] font-semibold leading-tight tracking-wide sm:text-[9px]">HOME</span>
          </Button>

          <Button
            variant="ghost"
            aria-current={activeSocialFeed === 'storefront' ? 'page' : undefined}
            className={`relative flex h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 transition-all sm:h-16 ${
              activeSocialFeed === 'storefront'
                ? 'bg-emerald-400/20 text-emerald-200 shadow-[0_0_20px_rgba(16,185,129,0.16)]'
                : 'border border-emerald-400/25 bg-emerald-400/10 text-emerald-300 shadow-[0_0_18px_rgba(16,185,129,0.10)] hover:bg-emerald-400/20 hover:text-emerald-200'
            }`}
            onClick={() => {
              setShowProfileDialog(false)
              setShowMe(false)
              setShowCrown(false)
              setActiveSocialFeed(null)
              setShowChats(false)
              setShowQrAttendees(false)
              setShowApprovals(false)
              setShowLocations(false)
              setStorefrontOwnerId(null)
              setActiveSocialFeed('storefront')
            }}
          >
            <Store className="h-6 w-6 sm:h-7 sm:w-7" />
            <span className="w-full truncate text-[10px] font-bold leading-tight tracking-wide sm:text-xs">STOREFRONT</span>
            {unreadStoreCount > 0 && (
              <span className="absolute right-2 top-1 grid h-5 min-w-5 place-items-center rounded-full border-2 border-[#040708] bg-red-500 px-1 text-[9px] font-black text-white">
                {unreadStoreCount > 99 ? '99+' : unreadStoreCount}
              </span>
            )}
          </Button>

          <Button
            variant="ghost"
            aria-current={showMe ? 'page' : undefined}
            className={`flex h-auto min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-0 py-2 transition-colors sm:px-1 ${
              showMe
                ? 'bg-emerald-400/10 text-emerald-300 hover:bg-emerald-400/15'
                : 'text-white/50 hover:bg-white/5 hover:text-white'
            }`}
            onClick={() => {
              setActiveSocialFeed(null)
              setShowProfileDialog(false)
              setShowMe(true)
              setShowCrown(false)
              setShowChats(false)
              setShowQrAttendees(false)
              setShowApprovals(false)
              setShowLocations(false)
              setMoodOwnerId(null)
              setStorefrontOwnerId(null)
            }}
          >
            <UserRound className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />
            <span className="w-full truncate text-[8px] font-semibold leading-tight tracking-wide sm:text-[9px]">ME</span>
          </Button>
        </nav>
      </div>
    </main>
  )
}

function ProfileDialogStat({
  label,
  value,
  icon,
  accent,
}: {
  label: string
  value: string | number
  icon: LucideIcon
  accent: string
}) {
  const Icon = icon
  return (
    <div className="min-w-0 rounded-xl border border-white/5 bg-white/[0.035] px-2 py-2 text-center">
      <Icon className={`mx-auto mb-1 h-3 w-3 ${accent}`} aria-hidden="true" />
      <p className="text-[9px] text-white/45">{label}</p>
      <p className={`mt-0.5 break-words text-xs font-semibold ${accent}`}>{value}</p>
    </div>
  )
}