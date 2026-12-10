import { isDarkPalette, paletteFor, type Settings } from '@shared/settings'
import { groupColour, groupList, groupOf } from '@shared/groups'

/** Each network's colour: its group's, for the theme in use. */
export function networkColors(
  networks: { id: string; kind: string }[],
  settings: Settings
): Record<string, string> {
  const light = !isDarkPalette(paletteFor(settings.palette))
  const groups = new Map(groupList(settings).map((g) => [g.id, g.color]))
  return Object.fromEntries(
    networks.map((n) => [n.id, groupColour(groups.get(groupOf(n, settings)) ?? '#888888', light)])
  )
}

