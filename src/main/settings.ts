import { app } from 'electron'
import {
  defaultHours,
  defaultLimitWindow,
  COLOURS,
  isSpecial,
  MAX_RUN_AT_ONCE,
  PALETTE_KEYS,
  type Colour,
  type NetworkPrefs,
  type Palette,
  type Settings
} from '../shared/settings'
import { JsonFile } from './store'
import { fromBefore08 } from '@shared/groups'

const file = new JsonFile<Partial<Settings>>('settings.json', 200)

/** Theme names from earlier versions, by the colour that took their place. */
const RENAMED: Record<string, string> = {
  espresso: 'cream',
  copper: 'cream',
  graphite: 'mint',
  black: 'blue',
  midnight: 'champagne'
}

/** A saved theme, including ones from before themes came in light and dark (then the mode
 * that was set says which). */
function paletteFrom(raw: Partial<Settings> & { mode?: string }): Palette | undefined {
  const saved = (raw.palette as string | undefined)?.replace(/^copper-/, 'cream-')
  const name = RENAMED[saved as string] ?? saved
  if (!name) return undefined
  if ((PALETTE_KEYS as readonly string[]).includes(name)) return name as Palette
  if (
    (COLOURS as readonly string[]).includes(name) &&
    (raw.mode === 'light' || raw.mode === 'dark')
  )
    return `${name as Colour}-${raw.mode}`
  return undefined
}
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
const HEX = /^#[0-9a-f]{6}$/i

function defaults(): Settings {
  return {
    speedUnit: 'bytes',
    sizeInBits: false,
    folder: app.getPath('downloads'),
    runAtOnce: 3,
    runAtOnceUnlimited: false,
    afterAll: 'nothing',
    notifyFinished: true,
    speedLimit: 0,
    speedLimitOn: false,
    torrentUploadLimit: 0,
    seedAfter: false,
    torrentShare: true,
    seedRatio: 1,
    seedHours: 24,
    hours: defaultHours(),
    limitWindow: defaultLimitWindow(),
    rules: [],
    closeAction: 'tray',
    openAtLogin: false,
    trayIcon: 'speed',
    taskbarBadge: true,
    animateBackdrop: true,
    autoUpdate: true,
    trayNoticeShown: false,
    newLookNote: false,
    browserMinBytes: 5 * 1024 * 1024,
    browserKeepSmall: false,
    // Tests start without the offer, unless they ask for it.
    extensionSeenAt: 0,
    extensionOffered:
      process.env['MASCOT_TEST_USER_DATA'] !== undefined &&
      process.env['MASCOT_TEST_OFFER_EXTENSION'] === undefined,
    networks: {},
    groups: {},
    devices: {}
  }
}

const num = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback

function cleanNetwork(p: NetworkPrefs): NetworkPrefs {
  const out: NetworkPrefs = {}
  if (typeof p.name === 'string' && p.name.trim()) out.name = p.name.trim().slice(0, 60)
  if (typeof p.color === 'string' && HEX.test(p.color)) out.color = p.color
  if (typeof p.icon === 'string') out.icon = p.icon.slice(0, 30)
  if (typeof p.group === 'string' && p.group) out.group = p.group.slice(0, 40)
  if (p.off === true) out.off = true
  if (p.role === 'backup') out.role = 'backup'
  if (typeof p.rank === 'number') out.rank = p.rank
  if (typeof p.speedLimit === 'number' && p.speedLimit > 0) out.speedLimit = p.speedLimit
  if (p.dataLimit && p.dataLimit.bytes > 0 && ['day', 'week', 'month'].includes(p.dataLimit.period))
    out.dataLimit = { bytes: p.dataLimit.bytes, period: p.dataLimit.period }
  // Kept both ways: false is "show it", even for a virtual adapter that starts removed.
  if (typeof p.hidden === 'boolean') out.hidden = p.hidden
  return out
}

/** Settings read back from disk or sent by the window, made safe to use. */
export function clean(raw: Partial<Settings>, base: Settings = defaults()): Settings {
  const s: Settings = { ...base }
  if ('palette' in raw) s.palette = paletteFrom(raw)
  if (typeof raw.specialThemes === 'boolean') s.specialThemes = raw.specialThemes
  // The special themes stay hidden until unlocked.
  if (s.palette && isSpecial(s.palette) && !s.specialThemes) s.palette = undefined
  if (raw.speedUnit === 'bits' || raw.speedUnit === 'bytes') s.speedUnit = raw.speedUnit
  if (typeof raw.sizeInBits === 'boolean') s.sizeInBits = raw.sizeInBits
  if (typeof raw.folder === 'string' && raw.folder) s.folder = raw.folder
  if (raw.runAtOnce !== undefined)
    s.runAtOnce = Math.round(num(raw.runAtOnce, 1, MAX_RUN_AT_ONCE, s.runAtOnce))
  if (typeof raw.runAtOnceUnlimited === 'boolean') s.runAtOnceUnlimited = raw.runAtOnceUnlimited
  if (raw.afterAll && ['sleep', 'shutdown', 'nothing'].includes(raw.afterAll))
    s.afterAll = raw.afterAll
  // "Notify me" (before 0.9.0) was one of these: each download already says it finished.
  else if ((raw.afterAll as string) === 'notify') s.afterAll = 'nothing'
  if (typeof raw.notifyFinished === 'boolean') s.notifyFinished = raw.notifyFinished
  if (raw.speedLimit !== undefined) s.speedLimit = num(raw.speedLimit, 0, 1e12, 0)
  if (typeof raw.speedLimitOn === 'boolean') s.speedLimitOn = raw.speedLimitOn
  // Before 0.9.3 there was no switch: a limit that was set was on.
  else if (raw.speedLimit !== undefined) s.speedLimitOn = s.speedLimit > 0
  if (raw.torrentUploadLimit !== undefined)
    s.torrentUploadLimit = num(raw.torrentUploadLimit, 0, 1e12, 0)
  if (typeof raw.seedAfter === 'boolean') s.seedAfter = raw.seedAfter
  if (typeof raw.torrentShare === 'boolean') s.torrentShare = raw.torrentShare
  if (raw.seedRatio !== undefined) s.seedRatio = num(raw.seedRatio, 0, 1000, s.seedRatio)
  if (raw.seedHours !== undefined) s.seedHours = num(raw.seedHours, 0, 10_000, s.seedHours)
  // Slow mode (before 0.9.0) became the total limit it kept to, unless that was lower already.
  const SLOW_MODE_RATE = 512 * 1024
  if (
    (raw as { slowMode?: unknown }).slowMode === true &&
    !(s.speedLimit > 0 && s.speedLimit < SLOW_MODE_RATE)
  )
    s.speedLimit = SLOW_MODE_RATE
  if ((raw as { slowMode?: unknown }).slowMode === true) s.speedLimitOn = true
  if (raw.hours) {
    const h = { ...s.hours, ...raw.hours }
    // Before 0.9.1 the hours could end on a date: once past, they had stopped applying.
    const until = (h as { until?: unknown }).until
    const ended = typeof until === 'string' && new Date(until + 'T23:59:59') < new Date()
    s.hours = {
      enabled: h.enabled === true && !ended,
      days: Array.from({ length: 7 }, (_, i) => h.days?.[i] === true),
      from: HHMM.test(h.from) ? h.from : s.hours.from,
      to: HHMM.test(h.to) ? h.to : s.hours.to
    }
  }
  if (raw.limitWindow) {
    const w = { ...s.limitWindow, ...raw.limitWindow }
    s.limitWindow = {
      enabled: w.enabled === true,
      from: HHMM.test(w.from) ? w.from : s.limitWindow.from,
      to: HHMM.test(w.to) ? w.to : s.limitWindow.to,
      // Before 0.9.0 the limit kept 'weekdays' or 'everyday'.
      days: Array.isArray(w.days)
        ? Array.from({ length: 7 }, (_, i) => w.days[i] === true)
        : Array.from(
            { length: 7 },
            (_, i) => (w.days as unknown) === 'everyday' || (i >= 1 && i <= 5)
          ),
      rate: num(w.rate, 1024, 1e12, s.limitWindow.rate)
    }
  }
  if (Array.isArray(raw.rules))
    s.rules = raw.rules
      .filter(
        (r) =>
          r &&
          ['type', 'extension', 'name', 'site'].includes(r.match) &&
          typeof r.folder === 'string'
      )
      .map((r) => ({
        id: String(r.id),
        match: r.match,
        value: String(r.value ?? ''),
        folder: r.folder,
        ...(r.rename ? { rename: String(r.rename) } : {})
      }))
  if (raw.closeAction === 'tray' || raw.closeAction === 'quit') s.closeAction = raw.closeAction
  if (typeof raw.openAtLogin === 'boolean') s.openAtLogin = raw.openAtLogin
  if (raw.trayIcon === 'speed' || raw.trayIcon === 'icon') s.trayIcon = raw.trayIcon
  if (typeof raw.taskbarBadge === 'boolean') s.taskbarBadge = raw.taskbarBadge
  if (typeof raw.animateBackdrop === 'boolean') s.animateBackdrop = raw.animateBackdrop
  if (typeof raw.autoUpdate === 'boolean') s.autoUpdate = raw.autoUpdate
  if (typeof raw.trayNoticeShown === 'boolean') s.trayNoticeShown = raw.trayNoticeShown
  if (typeof raw.newLookNote === 'boolean') s.newLookNote = raw.newLookNote
  if (raw.browserMinBytes !== undefined) s.browserMinBytes = num(raw.browserMinBytes, 0, 1e13, 0)
  if (typeof raw.browserKeepSmall === 'boolean') s.browserKeepSmall = raw.browserKeepSmall
  if (typeof raw.extensionOffered === 'boolean') s.extensionOffered = raw.extensionOffered
  if (raw.extensionSeenAt !== undefined)
    s.extensionSeenAt = Math.round(num(raw.extensionSeenAt, 0, 8.64e15, 0))
  if (raw.networks && typeof raw.networks === 'object')
    s.networks = Object.fromEntries(
      Object.entries(raw.networks).map(([id, p]) => [id, cleanNetwork(p ?? {})])
    )
  if (raw.devices && typeof raw.devices === 'object') s.devices = { ...raw.devices }
  if (raw.groups && typeof raw.groups === 'object')
    s.groups = Object.fromEntries(
      Object.entries(raw.groups)
        .filter(([id, g]) => g && typeof g === 'object' && /^[\w-]{1,40}$/.test(id))
        .map(([id, g]) => [
          id,
          {
            ...(typeof g.name === 'string' && g.name.trim()
              ? { name: g.name.trim().slice(0, 24) }
              : {}),
            ...(typeof g.icon === 'string' && g.icon ? { icon: g.icon.slice(0, 30) } : {}),
            ...(typeof g.color === 'string' && HEX.test(g.color)
              ? { color: g.color.toLowerCase() }
              : {})
          }
        ])
    )
  return s
}

type Listener = (settings: Settings, previous: Settings) => void

/** The settings, saved as they change. */
export class SettingsStore {
  private value: Settings
  private readonly listeners = new Set<Listener>()

  constructor() {
    this.value = clean(fromBefore08(file.read() ?? {}))
  }

  get(): Settings {
    return this.value
  }

  update(patch: Partial<Settings>): Settings {
    const previous = this.value
    this.value = clean(patch, previous)
    file.write(this.value)
    for (const listener of this.listeners) listener(this.value, previous)
    return this.value
  }

  /** Changes one network's preferences (merged with what it has; `undefined` clears a field). */
  network(id: string, patch: Partial<NetworkPrefs>): Settings {
    const current = this.value.networks[id] ?? {}
    const next = { ...current, ...patch }
    for (const key of Object.keys(patch) as (keyof NetworkPrefs)[])
      if (patch[key] === undefined) delete next[key]
    return this.update({ networks: { ...this.value.networks, [id]: next } })
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  flush(): void {
    file.flush()
  }
}
