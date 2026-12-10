import { useState, type JSX, type ReactNode } from 'react'
import type { Download } from '@shared/download'
import { groupsOf } from '@shared/group'
import { api } from '../bridge'
import { DetailPane, DownloadRow, DRAG_TYPE, groupOf, type Group } from '../components/DownloadRow'
import { GroupRow } from '../components/GroupRow'
import { popTrigger } from '../components/Sidebar'
import { SpeedChart } from '../components/SpeedChart'
import { Section } from '../components/ui'
import { Icon } from '../icons'
import { retry } from '../retry'
import { report, set, useApp } from '../store'

/** Once, after updating from 0.7: what moved. */
function NewLookNote(): JSX.Element | null {
  const show = useApp((s) => s.settings.newLookNote)
  if (!show) return null
  return (
    <section className="card upnote" aria-labelledby="upnoteT">
      <div>
        <h3 id="upnoteT">Mascot looks different</h3>
        <ul>
          <li>
            Drag a download to another section, or up and down, to change when it runs. This
            replaces Download first.
          </li>
          <li>
            Networks are grouped by type. Each group has one colour, so colours picked for single
            networks no longer show. Names, icons and limits stay as they were.
          </li>
          <li>Settings are in tabs.</li>
        </ul>
      </div>
      <button
        className="btn"
        type="button"
        onClick={() => void api.updateSettings({ newLookNote: false }).catch(report)}
      >
        Got it
      </button>
    </section>
  )
}

const SECTIONS: [Group, string][] = [
  ['attention', 'Needs attention'],
  ['running', 'Downloading'],
  ['paused', 'Paused'],
  ['queued', 'Waiting'],
  ['scheduled', 'Scheduled'],
  ['seeding', 'Seeding'],
  ['done', 'Finished']
]

/** The filter tabs: everything, or one section. */
const FILTERS: [Group | 'all', string][] = [
  ['all', 'All'],
  ['running', 'Running'],
  ['paused', 'Paused'],
  ['queued', 'Waiting'],
  ['scheduled', 'Scheduled']
]

/** Dropping a download on a section does what that section means: start it, pause it, or put it
 * back in line (before the download it was dropped on). */
async function moveTo(d: Download, to: Group, before: string | undefined): Promise<void> {
  const from = groupOf(d)
  if (to === 'running' && from !== 'running') await api.act([d.id], 'start-now')
  else if (to === 'paused' && from !== 'paused') await api.act([d.id], 'pause')
  else if (to === 'queued' && from !== 'queued')
    await api.act([d.id], from === 'running' ? 'queue' : 'resume')
  if (to !== 'queued' || before === d.id) return
  // Then step it along the line to where it was dropped.
  const line = (await api.initial()).downloads.filter((x) => x.status === 'queued').map((x) => x.id)
  const at = line.indexOf(d.id)
  const target = before ? line.indexOf(before) : line.length - 1
  if (at < 0 || target < 0) return
  const steps = target > at && before ? target - at - 1 : target - at
  for (let i = 0; i < Math.abs(steps); i++) await api.reorder(d.id, steps > 0 ? 1 : -1)
}

/** Runs an action on some downloads, each only where it applies. */
function each(list: Download[], action: Parameters<typeof api.act>[1]): Promise<void> {
  return list.length
    ? api.act(
        list.map((d) => d.id),
        action
      )
    : Promise.resolve()
}

export function DownloadsScreen(): JSX.Element {
  const { downloads, networks, selected, selecting } = useApp()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Group | 'all'>('all')
  const [over, setOver] = useState<Group | null>(null)
  const [dragging, setDragging] = useState(false)
  const inUse = networks.filter((n) => n.status === 'in-use' || n.status === 'covering').length
  const anyRunning = downloads.some(
    (d) =>
      d.status === 'running' ||
      d.status === 'waiting' ||
      d.status === 'queued' ||
      (d.seeding && d.seeding !== 'paused')
  )
  const q = query.trim().toLowerCase()
  const matches = (d: Download): boolean =>
    !q || d.name.toLowerCase().includes(q) || !!d.group?.name.toLowerCase().includes(q)
  const groups = groupsOf(downloads)
  const sorted = (g: Group): Download[] =>
    // Finished: newest first.
    g === 'done'
      ? [...downloads].sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
      : downloads

  const chosen = downloads.filter((d) => selected.has(d.id))
  const failed = downloads.filter((d) => d.status === 'failed')
  const visible = downloads.filter(matches)
  const start = async (): Promise<void> => {
    await each(
      chosen.filter((d) => d.status === 'paused' || d.status === 'failed'),
      'resume'
    )
    await each(
      chosen.filter((d) => d.status === 'queued' || d.status === 'scheduled'),
      'start-now'
    )
  }
  const pause = (): Promise<void> =>
    each(
      chosen.filter((d) => !['paused', 'done', 'failed'].includes(d.status)),
      'pause'
    )
  const run = (work: () => Promise<void>): void => void work().catch(report)
  const stopSelecting = (): void => set({ selecting: false, selected: new Set() })
  const btn = (label: string, onClick: () => void, kind = ''): ReactNode => (
    <button className={`btn ${kind}`} type="button" disabled={!chosen.length} onClick={onClick}>
      {label}
    </button>
  )

  return (
    <>
      <div className="head one-line">
        <div>
          <h2>Downloads</h2>
          <p>
            <span className="hov" tabIndex={0} {...popTrigger('below')}>
              {inUse} network{inUse === 1 ? '' : 's'}
              <Icon.down />
            </span>{' '}
            combined
          </p>
        </div>
        <div className="inline">
          <label className="find">
            <Icon.search />
            <input
              type="search"
              placeholder="Search"
              aria-label="Search all downloads"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <button
            className="btn"
            type="button"
            aria-pressed={selecting}
            onClick={() => (selecting ? stopSelecting() : set({ selecting: true }))}
          >
            {selecting ? 'Done' : 'Select'}
          </button>
          <button
            className="btn"
            type="button"
            onClick={() => void (anyRunning ? api.pauseAll() : api.resumeAll()).catch(report)}
          >
            {anyRunning ? <Icon.pause /> : <Icon.play />}
            {anyRunning ? 'Pause all' : 'Resume all'}
          </button>
        </div>
      </div>
      <NewLookNote />
      {(selecting || chosen.length > 0) && (
        <div className="banner selbar" role="region" aria-label="Selection">
          <span>
            <b className="num">{chosen.length}</b> selected
          </span>
          <div className="inline">
            <button
              className="link-btn"
              type="button"
              onClick={() =>
                set({
                  selecting: true,
                  selected:
                    chosen.length === visible.length && visible.length
                      ? new Set()
                      : new Set(visible.map((d) => d.id))
                })
              }
            >
              {chosen.length === visible.length && visible.length ? 'Select none' : 'Select all'}
            </button>
            {btn('Start', () => run(start))}
            {btn('Pause', () => run(pause))}
            {btn('Move to queue', () =>
              run(() =>
                each(
                  chosen.filter((d) => d.status !== 'done'),
                  'queue'
                )
              )
            )}
            {btn('Add to group…', () => set({ grouping: chosen.map((d) => d.id) }))}
            {chosen.some((d) => d.group) &&
              btn('Take out of group', () =>
                run(() =>
                  api.setGroup(
                    chosen.map((d) => d.id),
                    null
                  )
                )
              )}
            {btn('Delete…', () => set({ deleting: chosen.map((d) => d.id) }), 'danger')}
          </div>
        </div>
      )}
      <SpeedChart />
      <div className="seg filter" role="tablist" aria-label="Show">
        {FILTERS.map(([id, label]) => {
          const n =
            id === 'all' ? downloads.length : downloads.filter((d) => groupOf(d) === id).length
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              onClick={() => setFilter(id)}
            >
              {label}
              <span className="num">{n}</span>
            </button>
          )
        })}
      </div>
      <div
        className="sections"
        onDragStart={() => setDragging(true)}
        onDragEnd={() => {
          setDragging(false)
          setOver(null)
        }}
        onDrop={() => setDragging(false)}
      >
        {SECTIONS.map(([section, label]) => {
          if (filter !== 'all' && filter !== section) return null
          const shownGroups = new Set<string>()
          const rows: ReactNode[] = []
          let all = 0
          let shown = 0
          const firstQueued =
            section === 'queued'
              ? downloads.find((d) => groupOf(d) === 'queued' && matches(d))?.id
              : undefined
          for (const d of sorted(section)) {
            const whole = d.group ? groups.get(d.group.id) : undefined
            if (whole) {
              // A group shows in each section its files are in, under its name, with those files.
              if (shownGroups.has(d.group!.id) || groupOf(d) !== section) continue
              shownGroups.add(d.group!.id)
              const members = whole.filter((m) => groupOf(m) === section)
              all += members.length
              const hits = members.filter(matches)
              if (!hits.length) continue
              shown += hits.length
              rows.push(
                <GroupRow
                  key={`g:${d.group!.id}`}
                  id={d.group!.id}
                  section={section}
                  members={q ? hits : members}
                  size={whole.length}
                  firstQueued={firstQueued}
                />
              )
            } else if (groupOf(d) === section) {
              all++
              if (!matches(d)) continue
              shown++
              rows.push(<DownloadRow key={d.id} d={d} first={d.id === firstQueued} />)
            }
          }
          const dropHere = section === 'running' || section === 'paused' || section === 'queued'
          // Empty sections show only while dragging (where a download can go) or when picked above.
          if (all === 0 && filter !== section && !(dragging && dropHere)) return null
          const drop = dropHere
            ? {
                onDragOver: (e: React.DragEvent) => {
                  if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
                  e.preventDefault()
                  e.stopPropagation()
                  setOver(section)
                },
                onDragLeave: (e: React.DragEvent) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null)
                },
                onDrop: (e: React.DragEvent) => {
                  const id = e.dataTransfer.getData(DRAG_TYPE)
                  if (!id) return
                  e.preventDefault()
                  e.stopPropagation()
                  setOver(null)
                  const d = downloads.find((x) => x.id === id)
                  const before = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')
                    ?.dataset.id
                  if (d) void moveTo(d, section, before).catch(report)
                }
              }
            : {}
          if (q && rows.length === 0) return null
          return (
            <Section
              key={section}
              label={label}
              count={q ? `${shown} of ${all}` : all}
              tools={
                section === 'done' && !q && all > 0 ? (
                  <button className="link" type="button" onClick={() => void api.clearFinished()}>
                    Clear finished
                  </button>
                ) : section === 'attention' && failed.length > 0 ? (
                  <button className="link" type="button" onClick={() => void retry(failed)}>
                    Retry all
                  </button>
                ) : undefined
              }
            >
              <div className={`drop${over === section ? ' over' : ''}`} {...drop}>
                {rows.length ? (
                  rows
                ) : (
                  <div className="empty">
                    {dragging && dropHere ? 'Drop here' : `Nothing ${label.toLowerCase()}`}
                  </div>
                )}
              </div>
            </Section>
          )
        })}
      </div>
      {q && !downloads.some(matches) && (
        <div className="empty">No download matches “{query.trim()}”.</div>
      )}
      <DetailPane />
    </>
  )
}
