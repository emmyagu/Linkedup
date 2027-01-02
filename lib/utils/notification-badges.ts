const PREFIX = 'linkedup_notification_badges'

function key(eventId: string, viewerUserId: string, kind: 'social' | 'store' | 'read' | 'crown') {
  return `${PREFIX}:${eventId}:${viewerUserId}:${kind}`
}

function readStringSet(eventId: string, viewerUserId: string, kind: 'social' | 'store'): Set<string> {
  if (typeof window === 'undefined') return new Set()
  try {
    const value = JSON.parse(window.localStorage.getItem(key(eventId, viewerUserId, kind)) || '[]')
    return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])
  } catch {
    return new Set()
  }
}

function writeStringSet(eventId: string, viewerUserId: string, kind: 'social' | 'store', value: Set<string>) {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(key(eventId, viewerUserId, kind), JSON.stringify([...value]))
}

export function getUnreadBadgeCount(eventId: string, viewerUserId: string, kind: 'social' | 'store') {
  return readStringSet(eventId, viewerUserId, kind).size
}

export function addUnreadMessage(
  eventId: string,
  viewerUserId: string,
  chatId: string,
  messageId: string,
  kind: 'social' | 'store',
) {
  const unread = readStringSet(eventId, viewerUserId, kind)
  unread.add(`${chatId}:${messageId}`)
  writeStringSet(eventId, viewerUserId, kind, unread)
  return unread.size
}

export function markChatRead(
  eventId: string,
  viewerUserId: string,
  chatId: string,
  kind: 'social' | 'store',
) {
  const unread = readStringSet(eventId, viewerUserId, kind)
  for (const entry of unread) {
    if (entry.startsWith(`${chatId}:`)) unread.delete(entry)
  }
  writeStringSet(eventId, viewerUserId, kind, unread)

  if (typeof window !== 'undefined') {
    window.localStorage.setItem(
      `${PREFIX}:${eventId}:${viewerUserId}:read:${chatId}`,
      new Date().toISOString(),
    )
  }
  return unread.size
}

export function clearExpiredTalkingStageUnread(
  eventId: string,
  viewerUserId: string,
  chatId: string,
) {
  return markChatRead(eventId, viewerUserId, chatId, 'social')
}

export function getChatReadTimestamp(eventId: string, viewerUserId: string, chatId: string) {
  if (typeof window === 'undefined') return null
  return window.localStorage.getItem(`${PREFIX}:${eventId}:${viewerUserId}:read:${chatId}`)
}

export function getCrownBadgeState(eventId: string, viewerUserId: string) {
  if (typeof window === 'undefined') return false
  const value = window.localStorage.getItem(key(eventId, viewerUserId, 'crown'))
  return value === '1'
}

export function setCrownBadgeState(eventId: string, viewerUserId: string, active: boolean) {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(key(eventId, viewerUserId, 'crown'), active ? '1' : '0')
}

export function updateCrownBadgeSnapshot(
  eventId: string,
  viewerUserId: string,
  viewerRank: number | null,
  leaderId: string | null,
) {
  if (typeof window === 'undefined') return false

  const snapshotKey = `${PREFIX}:${eventId}:${viewerUserId}:crown-snapshot`
  let previous: { viewerRank: number | null; leaderId: string | null } | null = null
  try {
    previous = JSON.parse(window.localStorage.getItem(snapshotKey) || 'null')
  } catch {
    previous = null
  }

  window.localStorage.setItem(snapshotKey, JSON.stringify({ viewerRank, leaderId }))
  if (!previous) return false
  const moved = previous.viewerRank !== viewerRank
    || previous.leaderId !== leaderId
  if (moved) setCrownBadgeState(eventId, viewerUserId, true)
  return moved
}
