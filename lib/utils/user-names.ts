const SAVED_NAMES_PREFIX = 'linkedup_saved_names'

function getSavedNamesKey(eventId: string, viewerUserId: string) {
  return `${SAVED_NAMES_PREFIX}:${eventId}:${viewerUserId}`
}

function readSavedNames(eventId: string, viewerUserId: string): Record<string, string> {
  if (typeof window === 'undefined') return {}

  try {
    const raw = window.localStorage.getItem(getSavedNamesKey(eventId, viewerUserId))
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, string>
      : {}
  } catch {
    return {}
  }
}

export function getSavedUserName(eventId: string, viewerUserId: string, targetUserId: string, fallback: string) {
  const savedName = readSavedNames(eventId, viewerUserId)[targetUserId]?.trim()
  return savedName || fallback
}

export function saveUserName(eventId: string, viewerUserId: string, targetUserId: string, name: string) {
  const normalizedName = name.trim()
  if (!normalizedName) return false

  if (typeof window === 'undefined') return false

  const savedNames = readSavedNames(eventId, viewerUserId)
  savedNames[targetUserId] = normalizedName.slice(0, 40)

  window.localStorage.setItem(
    getSavedNamesKey(eventId, viewerUserId),
    JSON.stringify(savedNames),
  )
  return true
}
