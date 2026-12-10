import { useState, type JSX } from 'react'
import type { Download } from '@shared/download'
import { sectionOf } from '@shared/group'
import { api } from '../bridge'
import { size, speedParts } from '../format'
import { Icon } from '../icons'
import { report, set, toggle, useApp } from '../store'
import { DownloadRow } from './DownloadRow'
import { retry } from '../retry'

const FOLDER = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinejoin="round"
    aria-hidden
  >
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </svg>
)

const UNDER_WAY = new Set(['running', 'waiting', 'checking', 'verifying'])

/** Downloads added together, in one section (Downloading, Finished…): one row with their total,
 * opening to each of them. A group with files in several sections has a row in each. */
export function GroupRow({
  id,
  section: shownIn,
  members,
  size: groupSize,
  firstQueued
}: {
  id: string
  section: string
  members: Download[]
  /** How many files the whole group has. */
  size: number
  firstQueued?: string
}): JSX.Element {
  const unit = useApp((s) => s.settings.speedUnit)
  const key = `group:${id}:${shownIn}`
  const open = useApp((s) => s.expanded.has(key))
  const selecting = useApp((s) => s.selecting)
  const chosen = useApp((s) => members.filter((d) => s.selected.has(d.id)).length)
  const [renaming, setRenaming] = useState<string | null>(null)
  const name = members[0].group!.name
  const ids = members.map((d) => d.id)
  const section = shownIn

  const total = members.reduce((n, d) => n + (d.size ?? 0), 0)
  const received = members.reduce((n, d) => n + Math.min(d.received, d.size ?? d.received), 0)
  const speed = members.reduce((n, d) => n + (UNDER_WAY.has(d.status) ? d.speed : 0), 0)
  const [speedValue, speedUnit] = speedParts(speed, unit)
  const tally = (pick: (d: Download) => boolean): number => members.filter(pick).length
  const done = tally((d) => d.status === 'done')
  const going = tally((d) => UNDER_WAY.has(d.status))
  const paused = tally((d) => d.status === 'paused')
  const waiting = tally((d) => sectionOf(d) === 'queued' || sectionOf(d) === 'scheduled')
  const failed = tally((d) => d.status === 'failed')
  const parts = [
    done && `${done} done`,
    going && `${going} downloading`,
    paused && `${paused} paused`,
    waiting && `${waiting} waiting`
  ].filter(Boolean)

  const pauseIds = members.filter((d) => UNDER_WAY.has(d.status) || sectionOf(d) === 'queued')
  const resumeIds = members.filter((d) => d.status === 'paused' || d.status === 'failed')
  const failedIds = members.filter((d) => d.status === 'failed')
  const run = (list: Download[], action: 'pause' | 'resume'): void =>
    void api
      .act(
        list.map((d) => d.id),
        action
      )
      .catch(report)
  const toggleOpen = (): void => set((s) => ({ expanded: toggle(s.expanded, key) }))
  const selectAll = (): void =>
    set((s) => {
      const next = new Set(s.selected)
      const all = ids.every((x) => next.has(x))
      for (const x of ids) {
        if (all) next.delete(x)
        else next.add(x)
      }
      return { selected: next }
    })

  const fraction = total ? received / total : done / members.length
  return (
    <article
      className={[
        'dl group',
        open && 'open',
        section === 'attention' && 'bad',
        chosen === ids.length && 'picked'
      ]
        .filter(Boolean)
        .join(' ')}
      aria-label={`${name} (group)`}
    >
      <div className="row" onClick={selecting ? selectAll : toggleOpen}>
        {selecting ? (
          <input
            type="checkbox"
            className="pick"
            aria-label={`Select ${name}`}
            checked={chosen === ids.length}
            ref={(el) => {
              if (el) el.indeterminate = chosen > 0 && chosen < ids.length
            }}
            onClick={(e) => e.stopPropagation()}
            onChange={selectAll}
          />
        ) : null}
        {/* The folder opens and closes the group (so does a click on the row). */}
        <button
          className="ft"
          type="button"
          aria-expanded={open}
          aria-label={`${open ? 'Collapse' : 'Expand'} ${name}`}
          onClick={(e) => {
            e.stopPropagation()
            toggleOpen()
          }}
        >
          {FOLDER}
        </button>
        <div className="main bar-main">
          <div className="line">
            <span className="name" title={name}>
              {name}
            </span>
            <span className="gcount">
              <span className="num">
                {members.length < groupSize
                  ? `${members.length} of ${groupSize} files`
                  : `${members.length} file${members.length === 1 ? '' : 's'}`}
              </span>
              {(parts.length > 0 || failed > 0) && ', '}
              {parts.join(', ') || (failed ? `${failed} failed` : '')}
              {failed > 0 && parts.length > 0 && section !== 'attention' && (
                <span className="bad">, {failed} failed</span>
              )}
            </span>
            <span className="muted">
              <span className="num">
                {section === 'done' ? size(total) : `${size(received)} of ${size(total)}`}
              </span>
              {section !== 'done' && total > 0 && `, ${Math.floor(fraction * 100)}%`}
            </span>
          </div>
          {/* One piece per file, as wide as its share of the group, filled as it downloads. */}
          <div className="pbar chunks" aria-hidden>
            {members.map((d) => (
              <span
                key={d.id}
                className={d.status === 'paused' || d.status === 'failed' ? 'still' : undefined}
                style={{ flexGrow: total && d.size ? d.size : total ? total / members.length : 1 }}
              >
                <i
                  style={{
                    width: `${d.status === 'done' ? 100 : d.size ? Math.min(100, (d.received / d.size) * 100) : 0}%`
                  }}
                />
              </span>
            ))}
          </div>
        </div>
        <div className="right">
          {going > 0 && (
            <span className="speed num">
              {speedValue} {speedUnit}
            </span>
          )}
          {!selecting && (pauseIds.length > 0 || resumeIds.length > 0) && (
            <button
              className="btn ghost icon"
              type="button"
              aria-label={`${pauseIds.length ? 'Pause' : 'Resume'} ${name}`}
              onClick={(e) => {
                e.stopPropagation()
                if (pauseIds.length) run(pauseIds, 'pause')
                else run(resumeIds, 'resume')
              }}
            >
              {pauseIds.length ? <Icon.pause /> : <Icon.play />}
            </button>
          )}
        </div>
      </div>
      {open && (
        <div className="detail group-detail" onClick={(e) => e.stopPropagation()}>
          {renaming !== null ? (
            <form
              className="actions"
              onSubmit={(e) => {
                e.preventDefault()
                void api
                  .renameGroup(id, renaming)
                  .then(() => setRenaming(null))
                  .catch(report)
              }}
            >
              <input
                className="inp"
                aria-label="Group name"
                value={renaming}
                maxLength={200}
                autoFocus
                onChange={(e) => setRenaming(e.target.value)}
                style={{ flex: 1, minWidth: 160 }}
              />
              <button className="btn primary" type="submit" disabled={!renaming.trim()}>
                Save
              </button>
              <button className="btn" type="button" onClick={() => setRenaming(null)}>
                Cancel
              </button>
            </form>
          ) : (
            <div className="actions">
              {failedIds.length > 0 && (
                <button className="btn primary" type="button" onClick={() => void retry(failedIds)}>
                  Retry failed
                </button>
              )}
              <button className="btn" type="button" onClick={() => setRenaming(name)}>
                Rename
              </button>
              <button
                className="btn ghost danger-t"
                type="button"
                onClick={() => set({ deleting: ids })}
              >
                {members.length === groupSize
                  ? 'Delete group…'
                  : members.length === 1
                    ? 'Delete this file…'
                    : `Delete these ${members.length}…`}
              </button>
            </div>
          )}
          <div className="group-list">
            {members.map((d) => (
              <DownloadRow key={d.id} d={d} first={d.id === firstQueued} />
            ))}
          </div>
        </div>
      )}
    </article>
  )
}
