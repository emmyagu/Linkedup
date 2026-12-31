import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isAdminPagePasswordValid } from '@/lib/utils/admin-page-auth'

export const dynamic = 'force-dynamic'

const LOBBY_SETTING_KEY = 'active_lobby'
const SCHEDULED_LINK_KEY = 'pullup_url'
const INSTANT_LINK_KEY = 'instant_link'
const CROWN_RUSH_WINDOW_MS = 15 * 60 * 1000

const overrides = ['auto', 'open', 'closed', 'crown_rush', 'wiped'] as const
type LobbyOverride = typeof overrides[number]
type LobbyState = 'unconfigured' | 'countdown' | 'open' | 'closed' | 'crown_rush' | 'wiped'

type LobbyConfiguration = {
  title: string
  day: string
  scheduleText: string
  accessLabel: string
  doorsOpenAt: string
  doorsCloseAt: string
  wipeAt: string
  override: LobbyOverride
}

type InstantLink = {
  url: string
  activatedAt: number
}

const emptyConfiguration: LobbyConfiguration = {
  title: 'GirlsHostel',
  day: 'FRIDAYS',
  scheduleText: '(request invite link from a friend inside)',
  accessLabel: 'Swap. Meet. Sell\nFor FREE!',
  doorsOpenAt: '',
  doorsCloseAt: '',
  wipeAt: '',
  override: 'auto',
}

function isLobbyOverride(value: unknown): value is LobbyOverride {
  return typeof value === 'string' && overrides.includes(value as LobbyOverride)
}

function parseConfiguration(value: string | null): LobbyConfiguration {
  if (!value) return { ...emptyConfiguration }

  const parsed: unknown = JSON.parse(value)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Saved lobby configuration is invalid.')
  }

  const config = parsed as Partial<LobbyConfiguration>
  if (
    typeof config.title !== 'string'
    || typeof config.day !== 'string'
    || typeof config.scheduleText !== 'string'
    || typeof config.accessLabel !== 'string'
    || typeof config.doorsOpenAt !== 'string'
    || typeof config.doorsCloseAt !== 'string'
    || typeof config.wipeAt !== 'string'
    || !isLobbyOverride(config.override)
  ) {
    throw new Error('Saved lobby configuration is invalid.')
  }

  return {
    title: config.title,
    day: config.day,
    scheduleText: config.scheduleText,
    accessLabel: config.accessLabel,
    doorsOpenAt: config.doorsOpenAt,
    doorsCloseAt: config.doorsCloseAt,
    wipeAt: config.wipeAt,
    override: config.override,
  }
}

function isValidRedirectUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function parseInstantLink(value: string | undefined): InstantLink | null {
  if (!value) return null
  try {
    const parsed: unknown = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object') return null
    const { url, activatedAt } = parsed as { url?: unknown; activatedAt?: unknown }
    if (!isValidRedirectUrl(url) || typeof activatedAt !== 'number' || !Number.isFinite(activatedAt)) {
      return null
    }
    return { url, activatedAt }
  } catch {
    return null
  }
}

function timestamp(value: string): number | null {
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

async function loadSettings() {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('app_settings')
    .select('setting_key, setting_value')
    .in('setting_key', [LOBBY_SETTING_KEY, SCHEDULED_LINK_KEY, INSTANT_LINK_KEY])

  if (error) throw error
  return new Map((data ?? []).map(({ setting_key, setting_value }) => [setting_key, setting_value]))
}

function buildLobbyResponse(settings: Map<string, string>, now: Date) {
  const config = parseConfiguration(settings.get(LOBBY_SETTING_KEY) ?? null)
  const doorsOpenAt = timestamp(config.doorsOpenAt)
  const doorsCloseAt = timestamp(config.doorsCloseAt)
  const wipeAt = timestamp(config.wipeAt)
  const configured = Boolean(
    config.title.trim()
    && config.day.trim()
    && config.scheduleText.trim()
    && config.accessLabel.trim()
    && doorsOpenAt !== null
    && doorsCloseAt !== null
    && wipeAt !== null,
  )

  const nowMs = now.getTime()
  const scheduledUrl = settings.get(SCHEDULED_LINK_KEY) ?? ''
  const instantLink = parseInstantLink(settings.get(INSTANT_LINK_KEY))
  const instantActive = Boolean(
    instantLink
    && instantLink.activatedAt <= nowMs
    && nowMs < instantLink.activatedAt + 60 * 60 * 1000,
  )

  let state: LobbyState = 'unconfigured'
  let source: 'manual' | 'instant' | 'scheduled' | null = null
  let countdownTargetAt: number | null = null
  let nextTransitionAt: number | null = null

  if (config.override !== 'auto') {
    state = config.override === 'crown_rush' && wipeAt !== null && nowMs >= wipeAt
      ? 'wiped'
      : config.override === 'crown_rush'
        ? 'crown_rush'
        : config.override
    source = 'manual'
    if (state === 'crown_rush' && wipeAt !== null) {
      countdownTargetAt = wipeAt
      nextTransitionAt = wipeAt
    }
  } else if (configured && doorsOpenAt !== null && doorsCloseAt !== null && wipeAt !== null) {
    if (nowMs >= wipeAt) {
      state = 'wiped'
    } else if (nowMs >= wipeAt - CROWN_RUSH_WINDOW_MS) {
      state = 'crown_rush'
      countdownTargetAt = wipeAt
      nextTransitionAt = wipeAt
    } else if (nowMs < doorsOpenAt) {
      state = 'countdown'
      countdownTargetAt = doorsOpenAt
      nextTransitionAt = doorsOpenAt
    } else if (nowMs >= doorsCloseAt) {
      state = 'closed'
      nextTransitionAt = wipeAt - CROWN_RUSH_WINDOW_MS > nowMs
        ? wipeAt - CROWN_RUSH_WINDOW_MS
        : wipeAt
    } else {
      state = 'open'
      countdownTargetAt = Math.min(doorsCloseAt, wipeAt - CROWN_RUSH_WINDOW_MS)
      nextTransitionAt = countdownTargetAt
    }

    if (instantActive && state !== 'wiped') {
      state = 'open'
      source = 'instant'
      countdownTargetAt = instantLink!.activatedAt + 60 * 60 * 1000
      nextTransitionAt = countdownTargetAt
    } else if (source !== 'instant' && (state === 'open' || state === 'crown_rush')) {
      source = isValidRedirectUrl(scheduledUrl) ? 'scheduled' : null
    }
  }

  const canRedirect = state === 'open' || state === 'crown_rush'
  const shouldUseInstantLink = Boolean(
    instantActive && canRedirect && (source === 'instant' || source === 'manual'),
  )
  const linkUrl = canRedirect
    ? shouldUseInstantLink && instantLink
      ? instantLink.url
      : isValidRedirectUrl(scheduledUrl)
        ? scheduledUrl
        : ''
    : ''

  return {
    configured,
    title: config.title,
    day: config.day,
    scheduleText: config.scheduleText,
    accessLabel: config.accessLabel,
    doorsOpenAt: config.doorsOpenAt,
    doorsCloseAt: config.doorsCloseAt,
    wipeAt: config.wipeAt,
    override: config.override,
    state,
    linkUrl,
    source,
    countdownTargetAt: countdownTargetAt === null ? null : new Date(countdownTargetAt).toISOString(),
    nextTransitionAt: nextTransitionAt === null ? null : new Date(nextTransitionAt).toISOString(),
    serverNow: now.toISOString(),
  }
}

function noStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

export async function GET() {
  try {
    const settings = await loadSettings()
    return noStore(buildLobbyResponse(settings, new Date()))
  } catch (error) {
    console.error('Could not load active lobby:', error)
    return noStore({ error: 'Could not load active lobby.' }, 500)
  }
}

export async function POST(request: Request) {
  let body: Record<string, unknown>
  try {
    body = await request.json() as Record<string, unknown>
  } catch {
    return noStore({ error: 'Invalid lobby request.' }, 400)
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return noStore({ error: 'Invalid lobby request.' }, 400)
  }
  if (!process.env.ADMIN_PAGE_PASSWORD) {
    return noStore({ error: 'Admin page password is not configured on the server.' }, 503)
  }
  if (!isAdminPagePasswordValid(body.password)) {
    return noStore({ error: 'Incorrect admin password.' }, 401)
  }

  try {
    const settings = await loadSettings()
    const currentConfig = parseConfiguration(settings.get(LOBBY_SETTING_KEY) ?? null)
    let updatedConfig: LobbyConfiguration

    if (body.action === 'save') {
      const { title, day, scheduleText, accessLabel, doorsOpenAt, doorsCloseAt, wipeAt } = body
      if (
        typeof title !== 'string' || title.trim().length === 0 || title.trim().length > 120
        || typeof day !== 'string' || day.trim().length === 0 || day.trim().length > 60
        || typeof scheduleText !== 'string' || scheduleText.trim().length === 0 || scheduleText.trim().length > 120
        || typeof accessLabel !== 'string' || accessLabel.trim().length === 0 || accessLabel.trim().length > 80
        || typeof doorsOpenAt !== 'string'
        || typeof doorsCloseAt !== 'string'
        || typeof wipeAt !== 'string'
      ) {
        return noStore({ error: 'Complete each lobby field. Text limits: title 120, day 60, schedule 120, access label 80 characters.' }, 400)
      }

      const openTime = timestamp(doorsOpenAt)
      const closeTime = timestamp(doorsCloseAt)
      const wipeTime = timestamp(wipeAt)
      if (
        openTime === null
        || closeTime === null
        || wipeTime === null
        || openTime >= closeTime
        || closeTime >= wipeTime
        || wipeTime - openTime < CROWN_RUSH_WINDOW_MS
      ) {
        return noStore({ error: 'Set valid door and wipe times in order: open, close, then wipe. The event must last at least 15 minutes.' }, 400)
      }

      updatedConfig = {
        title: title.trim(),
        day: day.trim(),
        scheduleText: scheduleText.trim(),
        accessLabel: accessLabel.trim(),
        doorsOpenAt: new Date(openTime).toISOString(),
        doorsCloseAt: new Date(closeTime).toISOString(),
        wipeAt: new Date(wipeTime).toISOString(),
        override: currentConfig.override,
      }
    } else if (body.action === 'override' && isLobbyOverride(body.override)) {
      updatedConfig = { ...currentConfig, override: body.override }
    } else {
      return noStore({ error: 'Unsupported lobby action.' }, 400)
    }

    const { error } = await createAdminClient()
      .from('app_settings')
      .upsert({
        setting_key: LOBBY_SETTING_KEY,
        setting_value: JSON.stringify(updatedConfig),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'setting_key' })

    if (error) {
      console.error('Could not save active lobby settings:', error)
      return noStore({ error: 'Could not save lobby settings.' }, 500)
    }

    settings.set(LOBBY_SETTING_KEY, JSON.stringify(updatedConfig))
    return noStore({ lobby: buildLobbyResponse(settings, new Date()) })
  } catch (error) {
    console.error('Active lobby update failed:', error)
    return noStore({ error: 'Could not update lobby settings.' }, 500)
  }
}
