import type { Download } from '@shared/download'

/** The new list, keeping the old object for each download that didn't change, and the old list
 * when none did: unchanged rows don't draw again on each update. */
export function sameWhereUnchanged(before: Download[], after: Download[]): Download[] {
  const old = new Map(before.map((d) => [d.id, d]))
  let changed = before.length !== after.length
  const list = after.map((d, i) => {
    const was = old.get(d.id)
    if (was && JSON.stringify(was) === JSON.stringify(d)) {
      if (before[i] !== was) changed = true
      return was
    }
    changed = true
    return d
  })
  return changed ? list : before
}
