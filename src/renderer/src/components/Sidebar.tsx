import { useEffect, useState, type JSX } from 'react'
import { groupColour, groupList, groupOf, type NetGroup } from '@shared/groups'
import { isDarkPalette, paletteFor } from '@shared/settings'
import type { NetworkView } from '@shared/network'
import { api } from '../bridge'
import { speed, speedShort } from '../format'
import { Icon } from '../icons'
import { openAdding, report, set, useApp, type Page } from '../store'

const PAGES: [Page, string, () => JSX.Element][] = [
  ['downloads', 'Downloads', Icon.downloads],
  ['networks', 'Networks', Icon.wifi],
  ['speed', 'Speed', Icon.gauge],
  ['queue', 'Schedule', Icon.clock],
  ['settings', 'Settings', Icon.settings]
]

const MINI = 'mascot.sidebar.mini'

/** The networks in use now, by group. */
function useInUse(): {
  inUse: NetworkView[]
  total: number
  groups: (NetGroup & { color: string; nets: NetworkView[] })[]
} {
  const { networks, settings } = useApp()
  const light = !isDarkPalette(paletteFor(settings.palette))
  const inUse = networks.filter((n) => n.status === 'in-use' || n.status === 'covering')
  const total = inUse.reduce((sum, n) => sum + n.speed, 0)
  const groups = groupList(settings)
    .map((g) => ({
      ...g,
      color: groupColour(g.color, light),
      nets: inUse.filter((n) => groupOf(n, settings) === g.id)
    }))
    .filter((g) => g.nets.length)
  return { inUse, total, groups }
}

/** Which networks are in use and how fast: the networks pop-up's page. One column, one width;
 * a long list scrolls. */
export function NetworksPop(props: { maxHeight: number }): JSX.Element {
  const { groups, inUse, total } = useInUse()
  const unit = useApp((s) => s.settings.speedUnit)
  const fastest = Math.max(1, ...inUse.map((n) => n.speed))
  return (
    <div className="pop" role="dialog" aria-label="Networks in use">
      {groups.length === 0 ? (
        <div className="muted">No networks in use</div>
      ) : (
        <div className="pop-title">
          All downloads<span className="num">{speed(total, unit)}</span>
        </div>
      )}
      {/* The room it has (above or below what opened it), less its title and padding. */}
      <div className="pop-list" style={{ maxHeight: Math.min(480, props.maxHeight - 60) }}>
        {groups.map((g) => (
          <div key={g.id} className="pop-group">
            <div className="pop-head">
              <span className="dot" style={{ background: g.color }} />
              <span className="pop-name">{g.name}</span>
              <span className="num">
                {speed(
                  g.nets.reduce((s, n) => s + n.speed, 0),
                  unit
                )}
              </span>
            </div>
            {g.nets.map((n) => (
              <div key={n.id} className="pop-net" style={{ ['--c' as string]: g.color }}>
                <span className="pop-name">{n.label}</span>
                <span className="pop-bar">
                  <i style={{ width: `${(n.speed / fastest) * 100}%` }} />
                </span>
                <span className="num muted">{speedShort(n.speed, unit)}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

let popOpen = false
const hidePop = (): void => {
  if (!popOpen) return
  popOpen = false
  void api.hideNetworksPop().catch(report)
}
// A click anywhere else, or Escape, closes it.
document.addEventListener('mousedown', (e) => {
  if (!(e.target as HTMLElement).closest?.('[data-pop]')) hidePop()
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') hidePop()
})

/** Clicking (or Enter on) an element opens the networks pop-up by it, in its own window. */
export function popTrigger(side: 'above' | 'below'): {
  'data-pop': string
  role: string
  'aria-haspopup': 'dialog'
  onClick: (e: React.MouseEvent<HTMLElement>) => void
  onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void
} {
  const toggle = (el: HTMLElement): void => {
    const r = el.getBoundingClientRect()
    void api
      .toggleNetworksPop({ x: r.left, y: r.top, width: r.width, height: r.height }, side)
      .then((open) => (popOpen = open), report)
  }
  return {
    'data-pop': side,
    role: 'button',
    'aria-haspopup': 'dialog',
    onClick: (e) => toggle(e.currentTarget),
    onKeyDown: (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      toggle(e.currentTarget)
    }
  }
}

export function Sidebar(): JSX.Element {
  const { page, downloads, networks, settings } = useApp()
  const [mini, setMini] = useState(() => localStorage.getItem(MINI) === '1')
  const counts: Partial<Record<Page, number>> = {
    downloads: downloads.length,
    networks: networks.length,
    queue: downloads.filter((d) => d.status === 'scheduled').length
  }
  const { inUse, total, groups } = useInUse()
  const toggle = (): void => {
    localStorage.setItem(MINI, mini ? '0' : '1')
    setMini(!mini)
  }
  useEffect(() => {
    document.querySelector('.app')?.classList.toggle('mini', mini)
  }, [mini])
  return (
    <aside className="side">
      <button className="add" type="button" onClick={openAdding} title="Add download">
        <Icon.plus />
        <span className="lbl">Add download</span>
      </button>
      <nav className="nav" aria-label="Pages">
        {PAGES.map(([id, label, Draw]) => (
          <button
            key={id}
            type="button"
            title={label}
            aria-current={page === id ? 'page' : undefined}
            onClick={() => set({ page: id })}
          >
            <Draw />
            <span className="lbl">{label}</span>
            {counts[id] !== undefined && <span className="count num">{counts[id]}</span>}
          </button>
        ))}
      </nav>
      <div className="inuse" tabIndex={0} aria-label="Networks in use" {...popTrigger('above')}>
        <div className="label">In use now</div>
        <div className="inuse-line">
          <span className="lbl">
            {inUse.length} network{inUse.length === 1 ? '' : 's'}
            <Icon.down />
          </span>
          <span className="num muted">{speedShort(total, settings.speedUnit)}</span>
        </div>
        <div className="braid" aria-hidden>
          {groups.map((g) => (
            <i
              key={g.id}
              style={{
                ['--c' as string]: g.color,
                flexGrow: total ? g.nets.reduce((s, n) => s + n.speed, 0) / total : g.nets.length
              }}
            />
          ))}
        </div>
      </div>
      <button
        className="collapse"
        type="button"
        aria-expanded={!mini}
        title={mini ? 'Expand the sidebar' : 'Collapse the sidebar'}
        onClick={toggle}
      >
        <Icon.side />
        <span className="lbl">Collapse</span>
      </button>
    </aside>
  )
}
