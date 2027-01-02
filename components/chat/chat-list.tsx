"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Candy, ChevronDown, Clock3, LockKeyhole, MessageCircle, Users } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { createClient } from "@/lib/supabase/client"
import type { Chat as ChatRecord, Event, EventUser } from "@/lib/types"
import { getSavedUserName } from "@/lib/utils/user-names"
import { markChatRead } from "@/lib/utils/notification-badges"

interface Chat {
  id: string
  event_id: string
  user1_id: string
  user2_id: string
  created_at: string
  is_active: boolean
  chat_kind?: "talking_stage" | "lock_in" | "store_chat" | null
  expires_at?: string | null
  lastMessage?: string
  lastMessageAt?: string
  partner?: {
    id: string
    username: string
    selfie_url: string | null
    is_active: boolean
  }
}

interface ChatListProps {
  chats: ChatRecord[]
  currentUser: EventUser
  event: Event
  blockedIds: Set<string>
  sessionToken: string
  eventTimeRemaining: string
}

type SquadTab = "talking_stage" | "lock_in"

function getRemainingSeconds(expiresAt: string | null | undefined, now: number) {
  if (!expiresAt) return 0
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000))
}

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = seconds % 60
  return `${minutes}:${remainingSeconds.toString().padStart(2, "0")}`
}

export function ChatList({
  chats: sourceChats,
  currentUser,
  event,
  blockedIds,
  sessionToken,
  eventTimeRemaining,
}: ChatListProps) {
  const router = useRouter()
  const [chats, setChats] = useState<Chat[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [activeTab, setActiveTab] = useState<SquadTab>("talking_stage")
  const [showAll, setShowAll] = useState(false)
  const [now, setNow] = useState(Date.now())
  const [expiryError, setExpiryError] = useState<string | null>(null)
  const expiryRequests = useRef(new Set<string>())

  useEffect(() => {
    let cancelled = false
    const loadChats = async () => {
      try {
        const supabase = createClient()
        const chatsWithDetails = await Promise.all(
          sourceChats
            .filter((chat) => {
              const partnerId = chat.user1_id === currentUser.id ? chat.user2_id : chat.user1_id
              return !blockedIds.has(partnerId)
            })
            .map(async (chat) => {
            const partnerId = chat.user1_id === currentUser.id ? chat.user2_id : chat.user1_id
            const [{ data: partner }, { data: lastMessage }] = await Promise.all([
              supabase
                .from("event_users")
                .select("id, username, selfie_url, is_active")
                .eq("id", partnerId)
                .eq("event_id", event.id)
                .single(),
              supabase
                .from("messages")
                .select("content, created_at, message_type")
                .eq("chat_id", chat.id)
                .order("created_at", { ascending: false })
                .limit(1)
                .maybeSingle(),
            ])

            return {
              ...chat,
              partner: partner || undefined,
              lastMessage: lastMessage
                ? lastMessage.message_type === "audio"
                  ? "Voice message"
                  : lastMessage.message_type === "video"
                    ? "Video message"
                    : lastMessage.content
                : "No messages yet",
              lastMessageAt: lastMessage?.created_at || chat.created_at,
            } as Chat
          }),
        )

        chatsWithDetails.sort(
          (left, right) =>
            Date.parse(right.lastMessageAt || right.created_at) -
            Date.parse(left.lastMessageAt || left.created_at),
        )
        if (!cancelled) setChats(chatsWithDetails)
      } catch (error) {
        console.error("Failed to load Squad chats:", error)
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    void loadChats()
    return () => {
      cancelled = true
    }
  }, [sourceChats, currentUser.id, event.id, blockedIds])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!sessionToken) return

    const expiredCandySwaps = chats.filter(
      (chat) =>
        chat.chat_kind !== "lock_in" &&
        chat.expires_at &&
        getRemainingSeconds(chat.expires_at, now) === 0,
    )

    for (const chat of expiredCandySwaps) {
      if (expiryRequests.current.has(chat.id)) continue
      expiryRequests.current.add(chat.id)

      void fetch(`/api/chats/${chat.id}/expire`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: event.id,
          eventUserId: currentUser.id,
          sessionToken,
        }),
      })
        .then(async (response) => {
          if (!response.ok) {
            const result = await response.json() as { error?: string }
            throw new Error(result.error || "Could not close the expired chat.")
          }
          setChats((current) => current.filter((item) => item.id !== chat.id))
          setExpiryError(null)
        })
        .catch((error) => {
          expiryRequests.current.delete(chat.id)
          setExpiryError(error instanceof Error ? error.message : "Could not close the expired chat.")
        })
    }
  }, [chats, currentUser.id, event.id, now, sessionToken])

  const activeChats = useMemo(
    () =>
      chats.filter(
        (chat) =>
          chat.is_active &&
          (chat.chat_kind === "lock_in" ||
            getRemainingSeconds(chat.expires_at, now) > 0),
      ),
    [chats, now],
  )
  const talkingChats = activeChats.filter((chat) => chat.chat_kind !== "lock_in")
  const lockedChats = activeChats.filter((chat) => chat.chat_kind === "lock_in")
  const shownChats = activeTab === "talking_stage" ? talkingChats : lockedChats
  const displayedChats = showAll ? shownChats : shownChats.slice(0, 2)
  const moreChatsCount = shownChats.length - displayedChats.length

  const openChat = (chatId: string) => {
    const chat = chats.find((item) => item.id === chatId)
    if (chat) {
      markChatRead(
        event.id,
        currentUser.id,
        chatId,
        chat.chat_kind === "store_chat" ? "store" : "social",
      )
    }
    router.push(`/show/${event.id}/chat/${chatId}`)
  }

  if (isLoading) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-[#08080d]">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-emerald-400/30 border-t-emerald-300" />
      </div>
    )
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#08080d]">
      <header className="shrink-0 border-b border-white/[0.06] px-4 py-3 sm:px-6">
        <div className="mx-auto flex w-full max-w-md items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-emerald-400/20 bg-emerald-400/10 text-emerald-300">
              <Users className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-1.5">
                <h2 className="text-base font-bold tracking-wide text-white">SQUAD</h2>
                <span className="text-[11px] text-white/55">— {lockedChats.length} Locked In</span>
              </div>
              <p className="flex items-center gap-1 text-[9px] text-white/45">
                <Candy className="h-2.5 w-2.5 text-fuchsia-300" />
                <span className="truncate">CandySwap · {event.show_name}</span>
              </p>
            </div>
          </div>
          <div className="shrink-0 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-right">
            <p className="text-[8px] text-white/45">Ends in</p>
            <p className="font-mono text-[10px] font-semibold tabular-nums text-white">{eventTimeRemaining}</p>
          </div>
        </div>
      </header>

      <div className="shrink-0 px-3 pb-2 pt-2 sm:px-6" role="tablist" aria-label="Squad chats">
        <div className="mx-auto grid w-full max-w-md grid-cols-2 rounded-xl bg-[#17171e] p-1">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "talking_stage"}
            onClick={() => {
              setActiveTab("talking_stage")
              setShowAll(false)
            }}
            className={`flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-2 text-[10px] font-bold tracking-wide transition-colors ${
              activeTab === "talking_stage"
                ? "bg-emerald-500 text-[#030506]"
                : "text-white/50 hover:text-white/80"
            }`}
          >
            <MessageCircle className="h-3 w-3" />
            CANDYSWAP
            <span className={`rounded-full px-1.5 py-0.5 text-[9px] ${
              activeTab === "talking_stage" ? "bg-black/10" : "bg-white/10"
            }`}>{talkingChats.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "lock_in"}
            onClick={() => {
              setActiveTab("lock_in")
              setShowAll(false)
            }}
            className={`flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-2 text-[10px] font-bold tracking-wide transition-colors ${
              activeTab === "lock_in"
                ? "bg-emerald-500 text-[#030506]"
                : "text-white/50 hover:text-white/80"
            }`}
          >
            <LockKeyhole className="h-3 w-3" />
            LOCKIN
            <span className={`rounded-full px-1.5 py-0.5 text-[9px] ${
              activeTab === "lock_in" ? "bg-black/10" : "bg-white/10"
            }`}>{lockedChats.length}</span>
          </button>
        </div>
      </div>

      {expiryError && (
        <p role="alert" className="mx-3 mb-2 rounded-lg border border-red-400/20 bg-red-400/10 px-3 py-2 text-xs text-red-200 sm:mx-6">
          {expiryError}
        </p>
      )}

      <div className="scrollbar-hidden min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 sm:px-6">
        <div className="mx-auto w-full max-w-md space-y-2">
          {shownChats.length === 0 ? (
            <div className="flex flex-col items-center px-5 py-12 text-center">
              {activeTab === "lock_in"
                ? <LockKeyhole className="mb-3 h-6 w-6 text-white/25" />
                : <MessageCircle className="mb-3 h-6 w-6 text-white/25" />}
              <p className="text-sm font-semibold text-white/75">
                {activeTab === "lock_in" ? "No locked-in chats yet" : "No active CandySwaps"}
              </p>
              <p className="mt-1 max-w-xs text-xs text-white/40">
                {activeTab === "lock_in"
                  ? "Complete a Candy Swap to move a chat here."
                  : "Chats from Home and the Storefront appear here."}
              </p>
            </div>
          ) : (
            displayedChats.map((chat) => {
              const remainingSeconds = getRemainingSeconds(chat.expires_at, now)
              const partner = chat.partner
              const isLockedIn = chat.chat_kind === "lock_in"
              const partnerName = partner
                ? getSavedUserName(event.id, currentUser.id, partner.id, partner.username)
                : "Event member"
              const progress = Math.min(100, Math.max(0, ((300 - remainingSeconds) / 300) * 100))
              const subtitle = isLockedIn
                ? chat.lastMessage === "No messages yet"
                  ? "Locked In · Voice and video unlocked"
                  : `Locked In · ${chat.lastMessage}`
                : chat.lastMessage === "No messages yet"
                  ? "CandySwap · Say hi and swap Candy"
                  : `CandySwap · ${chat.lastMessage}`

              return (
                <div
                  key={chat.id}
                  className="overflow-hidden rounded-xl border border-white/[0.07] bg-[#14141b] transition-colors hover:border-emerald-400/25"
                >
                  <button
                    type="button"
                    onClick={() => openChat(chat.id)}
                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left"
                  >
                    <span className="relative shrink-0">
                      <Avatar className="h-10 w-10 border border-white/10">
                        <AvatarImage src={partner?.selfie_url || undefined} alt="" />
                        <AvatarFallback className="bg-[#25252d] text-xs font-semibold text-white/80">
                          {partnerName.slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      {partner?.is_active && (
                        <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-[#14141b] bg-emerald-400" />
                      )}
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-white">{partnerName}</span>
                        {isLockedIn && <LockKeyhole className="h-3 w-3 shrink-0 text-emerald-300" />}
                      </span>
                      <span className="mt-1 block truncate text-[9px] text-white/50">{subtitle}</span>
                    </span>

                    {isLockedIn ? (
                      <span className="shrink-0 text-[9px] font-semibold text-emerald-300">LOCKED IN</span>
                    ) : (
                      <span className={`flex shrink-0 items-center gap-1 rounded-full border px-2 py-1 font-mono text-[9px] font-semibold tabular-nums ${
                        remainingSeconds <= 60
                          ? "border-red-400/25 bg-red-400/10 text-red-300"
                          : "border-amber-400/20 bg-amber-400/[0.07] text-amber-200"
                      }`}>
                        <Clock3 className="h-2.5 w-2.5" />
                        {formatTime(remainingSeconds)} left
                      </span>
                    )}
                  </button>

                  {!isLockedIn && (
                    <div
                      className="mx-3 mb-2 h-1 overflow-hidden rounded-full bg-white/[0.08]"
                      role="progressbar"
                      aria-label="CandySwap time elapsed"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(progress)}
                    >
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-300 transition-[width]"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  )}
                </div>
              )
            })
          )}

          {shownChats.length > 2 && (
            <button
              type="button"
              onClick={() => setShowAll((expanded) => !expanded)}
              className="flex w-full items-center justify-center gap-1.5 py-3 text-[10px] font-medium text-white/45 transition-colors hover:text-white/75"
            >
              {showAll
                ? "Show fewer"
                : `${moreChatsCount} more in ${activeTab === "talking_stage" ? "CandySwap" : "Locked In"}`}
              <ChevronDown className={`h-3 w-3 transition-transform ${showAll ? "rotate-180" : ""}`} />
            </button>
          )}
        </div>
      </div>
    </section>
  )
}
