import type { Download } from '@shared/download'

export type SpeedUnit = 'bytes' | 'bits'

const MB = 1024 * 1024

/** Sizes in megabits (Mb, Gb), like speeds in Mbps; set from the settings as they change. */
let sizeBits = false
export function setSizeBits(on: boolean): void {
  sizeBits = on
}

export function size(bytes: number | undefined): string {
  if (bytes === undefined) return 'Unknown size'
  if (sizeBits) {
    const bits = bytes * 8
    if (bits >= 1e15) return (bits / 1e15).toFixed(2) + ' Pb'
    if (bits >= 1e12) return (bits / 1e12).toFixed(2) + ' Tb'
    if (bits >= 1e9) return (bits / 1e9).toFixed(2) + ' Gb'
    if (bits >= 1e6)
      return (bits / 1e6 < 100 ? (bits / 1e6).toFixed(1) : Math.round(bits / 1e6)) + ' Mb'
    if (bits >= 1e3) return Math.round(bits / 1e3) + ' Kb'
    return Math.round(bits) + ' b'
  }
  if (bytes >= 1024 ** 5) return (bytes / 1024 ** 5).toFixed(2) + ' PB'
  if (bytes >= 1024 ** 4) return (bytes / 1024 ** 4).toFixed(2) + ' TB'
  if (bytes >= 1024 ** 3) return (bytes / 1024 ** 3).toFixed(2) + ' GB'
  if (bytes >= MB) {
    const mb = bytes / MB
    return (mb < 100 ? mb.toFixed(1) : Math.round(mb)) + ' MB'
  }
  if (bytes >= 1024) return Math.round(bytes / 1024) + ' KB'
  return Math.round(bytes) + ' B'
}

const BYTE_SPEEDS = ['B/s', 'KB/s', 'MB/s', 'GB/s', 'TB/s', 'PB/s']
const BIT_SPEEDS = ['bps', 'Kbps', 'Mbps', 'Gbps', 'Tbps', 'Pbps']

/** Where a speed sits on the ladder: B/s, KB/s, MB/s… (or bps, Kbps, Mbps…), the unit that keeps
 * its number between 1 and 999. Nothing moving reads as 0.0 MB/s (Mbps). */
function ladder(bytesPerSecond: number, unit: SpeedUnit): { value: number; step: number } {
  if (!(bytesPerSecond > 0)) return { value: 0, step: 2 }
  const base = unit === 'bits' ? 1000 : 1024
  let value = unit === 'bits' ? bytesPerSecond * 8 : bytesPerSecond
  let step = 0
  while (step < 5 && Math.round(value) >= 1000) {
    value /= base
    step++
  }
  return { value, step }
}

/** A speed as a number and its unit, stepping down to KB/s and B/s (Kbps, bps) and up to GB/s,
 * TB/s and PB/s (Gbps…) so the number never passes three digits. */
export function speedParts(bytesPerSecond: number, unit: SpeedUnit): [string, string] {
  const { value, step } = ladder(bytesPerSecond, unit)
  const names = unit === 'bits' ? BIT_SPEEDS : BYTE_SPEEDS
  // Single bytes or bits have no fractions.
  const text =
    step === 0
      ? Math.round(value).toString()
      : value >= 100
        ? Math.round(value).toString()
        : value.toFixed(1)
  return [text, names[step]]
}

/** An upload speed: the same ladder, so a slow upload never reads as 0.0. */
export function uploadSpeed(bytesPerSecond: number, unit: SpeedUnit): string {
  if (!(bytesPerSecond > 0)) return unit === 'bits' ? '0 Kbps' : '0 KB/s'
  return speed(bytesPerSecond, unit)
}

/** One unit for a chart's band, picked by its highest speed: its name, and bytes/s per one. */
export function speedScale(
  peakBytesPerSecond: number,
  unit: SpeedUnit
): { label: string; per: number } {
  // A band with nothing on it yet keeps MB/s (Mbps) rather than bytes.
  const { step } = ladder(peakBytesPerSecond > 0 ? peakBytesPerSecond : 1, unit)
  const s = peakBytesPerSecond > 0 ? step : 2
  return unit === 'bits'
    ? { label: BIT_SPEEDS[s], per: 1000 ** s / 8 }
    : { label: BYTE_SPEEDS[s], per: 1024 ** s }
}

/** A speed where space is short: the bare number in MB/s (Mbps), with its unit otherwise. */
export function speedShort(bytesPerSecond: number, unit: SpeedUnit): string {
  const [value, name] = speedParts(bytesPerSecond, unit)
  return name === 'MB/s' || name === 'Mbps' ? value : `${value} ${name}`
}

export const speed = (bytesPerSecond: number, unit: SpeedUnit): string =>
  speedParts(bytesPerSecond, unit).join(' ')

/** Bytes/s in the chosen unit, as a plain number. */
export const inUnit = (bytesPerSecond: number, unit: SpeedUnit): number =>
  unit === 'bits' ? (bytesPerSecond * 8) / 1e6 : bytesPerSecond / MB

/** Bytes/s from a number typed in the chosen unit. */
export const fromUnit = (value: number, unit: SpeedUnit): number =>
  unit === 'bits' ? (value * 1e6) / 8 : value * MB

export function duration(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds)) return '—'
  // Rounded before it's split, so it never reads "23 h 60 min".
  const minutes = Math.round(seconds / 60)
  if (minutes >= 60) {
    const rest = minutes % 60
    return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`
  }
  const whole = Math.max(1, Math.ceil(seconds))
  return whole >= 60 ? `${Math.floor(whole / 60)} min ${whole % 60} s` : `${whole} s`
}

export const count = (n: number): string => n.toLocaleString('en-US')

/** "ISO", "ZIP": the file's extension for its tile. */
export function fileTag(name: string, kind?: string): string {
  if (kind === 'torrent') return 'TOR'
  const dot = name.lastIndexOf('.')
  return dot > 0 && name.length - dot <= 5 ? name.slice(dot + 1).toUpperCase() : 'FILE'
}

export function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  })
}

/** "Tonight at 01:00", "Saturday at 02:00", "12 Nov at 09:00". */
export function when(at: number, now = Date.now()): string {
  const date = new Date(at)
  const today = new Date(now)
  const days = Math.round(
    (new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() -
      new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) /
      86_400_000
  )
  const time = clock(at)
  if (days === 0)
    return date.getHours() >= 18 || date.getHours() < 5 ? `Tonight at ${time}` : `Today at ${time}`
  if (days === 1) return date.getHours() < 5 ? `Tonight at ${time}` : `Tomorrow at ${time}`
  if (days > 1 && days < 7) return `${date.toLocaleDateString([], { weekday: 'long' })} at ${time}`
  return `${date.toLocaleDateString([], { day: 'numeric', month: 'short' })} at ${time}`
}

/** When something happened: today, yesterday, or the date. */
export function past(at: number, now = Date.now()): string {
  const day = (t: number): number => new Date(new Date(t).toDateString()).getTime()
  const days = Math.round((day(now) - day(at)) / 86_400_000)
  if (days === 0) return `Today at ${clock(at)}`
  if (days === 1) return `Yesterday at ${clock(at)}`
  return `${new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' })} at ${clock(at)}`
}

/** Finished at, and how long it took. */
export function finishedNote(d: Download): string {
  if (!d.finishedAt) return 'Finished'
  const took = Math.max(1, Math.round((d.finishedAt - (d.startedAt ?? d.createdAt)) / 1000))
  return `Finished at ${clock(d.finishedAt)}, took ${duration(took)}`
}

export const shortPath = (path: string): string => {
  const home = /^(\/home\/[^/]+|\/Users\/[^/]+|[A-Z]:\\Users\\[^\\]+)/i.exec(path)
  return home ? '~' + path.slice(home[0].length) : path
}

/** A path short enough to show: its start and its end (the file or last folder) with "…"
 * between, when it's longer than `max` characters. */
export const fitPath = (path: string, max = 70): string => {
  const p = shortPath(path)
  const chars = Array.from(p)
  if (chars.length <= max) return p
  const tail = Math.ceil(max * 0.6)
  return chars.slice(0, max - tail - 1).join('') + '…' + chars.slice(-tail).join('')
}

/** "1", "1:05" or "105" to "01:05"; null when it isn't a time. */
export function parseTime(text: string): string | null {
  const m = /^(\d{1,2})(?::?(\d{2}))?$/.exec(text.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2] ?? 0)
  if (h > 23 || min > 59) return null
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}
