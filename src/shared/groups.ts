import type { Settings } from './settings'

/** A group of networks: it gives them one colour, an icon and a name. */
export interface NetGroup {
  id: string
  name: string
  icon: string
  /** Dark-theme colour (hex); `groupColour` gives the one for the theme in use. */
  color: string
}

/** What the user changed about a group; for groups they added, the whole group. */
export interface GroupPrefs {
  name?: string
  icon?: string
  color?: string
}

/** The seven colours, picked to stay apart in charts (dark theme), with their light-theme twins. */
export const GROUP_COLOURS: [dark: string, light: string, name: string][] = [
  ['#4a94d0', '#2f7ab8', 'Blue'],
  ['#3aa877', '#1f8a57', 'Green'],
  ['#ad80d2', '#8a5cb3', 'Violet'],
  ['#c48b45', '#a06a1f', 'Amber'],
  ['#d06a8a', '#b54a6e', 'Rose'],
  ['#14a8a0', '#00897d', 'Teal'],
  ['#d0703f', '#b8582a', 'Orange']
]

/** Pairs of the seven that are hard to tell apart side by side. */
const CLOSE = new Set([
  '#4a94d0 #ad80d2',
  '#ad80d2 #d06a8a',
  '#c48b45 #d06a8a',
  '#c48b45 #d0703f',
  '#d06a8a #d0703f',
  '#14a8a0 #4a94d0',
  '#14a8a0 #3aa877'
])

/** The four groups every network starts in, by its type. They can't be deleted. */
export const BUILT_IN: NetGroup[] = [
  { id: 'ethernet', name: 'Ethernet', icon: 'ethernet', color: '#4a94d0' },
  { id: 'wifi', name: 'Wi-Fi', icon: 'wifi', color: '#3aa877' },
  { id: 'phone', name: 'Phone', icon: 'usb', color: '#ad80d2' },
  { id: 'other', name: 'Other', icon: 'globe', color: '#c48b45' }
]

export const isBuiltIn = (id: string): boolean => BUILT_IN.some((g) => g.id === id)

/** The group a network's type puts it in. */
export const typeGroup = (kind: string): string =>
  kind === 'ethernet' ? 'ethernet' : kind === 'wifi' ? 'wifi' : kind === 'usb' ? 'phone' : 'other'

/** Every group in Mascot's order: built-in ones first, added ones before Other, then moved apart
 * so that no two neighbours have colours that are hard to tell apart. */
export function groupList(settings: Pick<Settings, 'groups'>): NetGroup[] {
  const prefs = settings.groups ?? {}
  const built = BUILT_IN.map((g) => ({ ...g, ...prefs[g.id] }))
  const added = Object.entries(prefs)
    .filter(([id]) => !isBuiltIn(id))
    .map(([id, p], i) => ({
      id,
      name: p.name || 'New group',
      icon: p.icon || 'globe',
      color: p.color || GROUP_COLOURS[(4 + i) % GROUP_COLOURS.length][0]
    }))
  return spreadColours([...built.slice(0, 3), ...added, built[3]])
}

/** The group a network is in: the one the user picked, or its type's. */
export function groupOf(
  n: { id: string; kind: string },
  settings: Pick<Settings, 'groups' | 'networks'>
): string {
  const picked = settings.networks[n.id]?.group
  return picked && (isBuiltIn(picked) || settings.groups?.[picked]) ? picked : typeGroup(n.kind)
}

/** A group colour for the theme in use: one of the seven turns into its light twin; a colour the
 * user picked stays as it is. */
export const groupColour = (color: string, light: boolean): string =>
  (light && GROUP_COLOURS.find((c) => c[0] === color)?.[1]) || color

const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

/** Two colours a reader could mix up next to each other in a chart. */
export function clash(a: string, b: string): boolean {
  const x = a.toLowerCase()
  const y = b.toLowerCase()
  if (x === y || CLOSE.has([x, y].sort().join(' '))) return true
  const known = (c: string): boolean => GROUP_COLOURS.some((g) => g[0] === c)
  if (known(x) && known(y)) return false
  // "Redmean" distance: a cheap estimate of how far apart two colours look.
  const [p, q] = [rgb(x), rgb(y)]
  const m = (p[0] + q[0]) / 2
  const d =
    (2 + m / 256) * (p[0] - q[0]) ** 2 +
    4 * (p[1] - q[1]) ** 2 +
    (2 + (255 - m) / 256) * (p[2] - q[2]) ** 2
  return Math.sqrt(d) < 110
}

/** Reorders as little as it can so that neighbours don't clash. */
export function spreadColours(groups: NetGroup[]): NetGroup[] {
  const cost = (o: NetGroup[]): number => {
    let c = 0
    for (let i = 1; i < o.length; i++) if (clash(o[i - 1].color, o[i].color)) c += 1000
    o.forEach((g, i) => (c += Math.abs(i - groups.indexOf(g))))
    return c
  }
  let best = groups
  let bestCost = cost(groups)
  if (bestCost < 1000) return groups
  if (groups.length <= 8) {
    const a = [...groups]
    const permute = (l: number): void => {
      if (l === a.length) {
        const c = cost(a)
        if (c < bestCost) [best, bestCost] = [[...a], c]
        return
      }
      for (let i = l; i < a.length; i++) {
        ;[a[l], a[i]] = [a[i], a[l]]
        permute(l + 1)
        ;[a[l], a[i]] = [a[i], a[l]]
      }
    }
    permute(0)
  } else {
    // shortcut: greedy past 8 groups (8! orders is the most worth trying on every change).
    const left = [...groups]
    const out = [left.shift() as NetGroup]
    while (left.length) {
      const j = left.findIndex((g) => !clash(out[out.length - 1].color, g.color))
      out.push(left.splice(Math.max(0, j), 1)[0])
    }
    if (cost(out) < bestCost) best = out
  }
  return best
}

/** The group a 0.7 network starts in: the one its icon pointed at, if it pointed at one. */
export function groupFromIcon(icon: string | undefined): string | undefined {
  return icon === 'wifi'
    ? 'wifi'
    : icon === 'ethernet'
      ? 'ethernet'
      : icon === 'usb' || icon === 'phone'
        ? 'phone'
        : undefined
}

/** Settings saved by 0.7 have no groups: each network starts in the group its icon pointed at,
 * and the Downloads page says what looks different. Fresh settings are left alone. */
export function fromBefore08(raw: Partial<Settings>): Partial<Settings> {
  if (raw.groups || Object.keys(raw).length === 0) return raw
  const networks =
    raw.networks && typeof raw.networks === 'object'
      ? Object.fromEntries(
          Object.entries(raw.networks).map(([id, p]) => {
            const group = groupFromIcon(p?.icon)
            const kind = raw.devices?.[id]?.kind
            return [id, group && (!kind || typeGroup(kind) !== group) ? { ...p, group } : p]
          })
        )
      : raw.networks
  return { ...raw, networks, groups: {}, newLookNote: true }
}
