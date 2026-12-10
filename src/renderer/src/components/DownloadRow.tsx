import { Fragment, memo, useEffect, useRef, useState, type JSX, type ReactNode } from 'react'
import { sectionOf, type Section } from '@shared/group'
import type { Download, DownloadAction, Source } from '@shared/download'
import type { SpeedUnit } from '../format'
import { detectAlgorithm } from '@shared/checksum'
import { api } from '../bridge'
import { inAnHour, useNow } from '../clock'
import {
  count,
  duration,
  fileTag,
  finishedNote,
  fitPath,
  past,
  size,
  speedParts,
  uploadSpeed,
  when
} from '../format'
import { Icon } from '../icons'
import { get, report, set, toast, toggle, useApp } from '../store'
import { retry } from '../retry'

/** The section a download is shown in. */
export type Group = Section
export const groupOf = sectionOf

/** Runs an action on this download, or on every selected one when it's selected. */
async function act(d: Download, action: DownloadAction): Promise<void> {
  const selected = get().selected
  const ids = selected.has(d.id) ? [...selected] : [d.id]
  try {
    await api.act(ids, action)
  } catch (error) {
    report(error)
  }
}

/** What a link is doing, in words and a colour. */
function linkStatus(s: Source): { text: string; color: string } {
  if (s.dropped) {
    const why = s.expired ? 'Expired' : s.unreachable ? 'Not reachable' : 'Can’t be used'
    return { text: `${why}: ${s.dropped}`, color: 'var(--warn)' }
  }
  if (s.active)
    return {
      text: `In use: ${s.active} connection${s.active === 1 ? '' : 's'}`,
      color: 'var(--ok)'
    }
  return { text: 'Not in use', color: 'var(--muted)' }
}

const ratio = (d: Download): string => ((d.uploaded ?? 0) / Math.max(1, d.size ?? 0)).toFixed(2)

/** What a torrent being shared is doing. */
function seedStatus(d: Download, unit: SpeedUnit): string {
  if (d.seeding === 'paused') return 'Seeding paused'
  if (d.seeding === 'waiting') return 'Waiting to seed'
  if (d.seeding === 'checking') return 'Checking its files'
  const chosen = d.files?.filter((f) => f.selected).length ?? 0
  const some =
    d.files && chosen < d.files.length ? ` · Sharing ${chosen} of ${d.files.length} files` : ''
  return (
    (d.uploadSpeed
      ? `Seeding · Uploading ${uploadSpeed(d.uploadSpeed, unit)}`
      : 'Seeding · No one is downloading') + some
  )
}

function Links({ d }: { d: Download }): JSX.Element {
  const [adding, setAdding] = useState('')
  const [busy, setBusy] = useState(false)
  const visible = d.sources.filter((s) => !s.removed)
  const add = async (): Promise<void> => {
    const url = adding.trim()
    if (!url) return
    setBusy(true)
    try {
      await api.addMirror(d.id, url)
      setAdding('')
      toast(`Added as a backup link.${d.status === 'failed' ? ' Click Retry to use it.' : ''}`)
    } catch (error) {
      report(error)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="dsec mlist-box" onClick={(e) => e.stopPropagation()}>
      <div className="dsh">
        <span>Links</span>
      </div>
      <ul className="mlist" aria-label={`Links for ${d.name}`}>
        {visible.map((s, i) => {
          const main = s.url === d.url
          const { text, color } = linkStatus(s)
          return (
            <li className="mrow" key={s.url}>
              <span className="dot" style={{ background: color, color }} />
              <span className="mu" title={s.url}>
                {readableLink(s.url)}
              </span>
              <span className="muted mst">
                {main && 'Main link · '}
                {text}
              </span>
              {!main && (
                <button
                  className="mini-btn"
                  type="button"
                  aria-label={`Remove link ${i + 1}`}
                  onClick={() => void api.removeMirror(d.id, s.url).catch(report)}
                >
                  ×
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {d.status !== 'done' && (
        <div className="inline">
          <input
            className="inp"
            placeholder="Add a backup link: https://"
            aria-label="Add a backup link"
            style={{ flex: 1, minWidth: 200 }}
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void add()}
          />
          <button
            className="btn"
            type="button"
            disabled={busy || !adding.trim()}
            onClick={() => void add()}
          >
            {busy ? 'Checking…' : 'Add'}
          </button>
        </div>
      )}
    </div>
  )
}

/** A new name for a download: its name without the extension is selected, ready to type over. */
function RenameForm({ d, onDone }: { d: Download; onDone: () => void }): JSX.Element {
  const [value, setValue] = useState(d.name)
  const [saving, setSaving] = useState(false)
  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await api.rename(d.id, value)
      onDone()
    } catch (error) {
      report(error)
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="inline" role="group" aria-label="Rename" style={{ flex: 1 }}>
      <input
        className="inp"
        aria-label="New name"
        style={{ flex: 1, minWidth: 0 }}
        value={value}
        autoFocus
        spellCheck={false}
        onFocus={(e) => {
          const ext = /\.tar\.\w+$/i.exec(d.name)?.[0] ?? /\.[^.]+$/.exec(d.name)?.[0] ?? ''
          const end =
            d.kind === 'web' && ext.length < d.name.length
              ? d.name.length - ext.length
              : d.name.length
          e.target.setSelectionRange(0, end)
        }}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void save()
          if (e.key === 'Escape') onDone()
        }}
      />
      <button className="btn primary" type="button" disabled={saving} onClick={() => void save()}>
        Save
      </button>
      <button className="btn" type="button" onClick={onDone}>
        Cancel
      </button>
    </div>
  )
}

function StartAt({ d, onDone }: { d: Download; onDone: () => void }): JSX.Element {
  const [value, setValue] = useState(inAnHour)
  return (
    <div className="inline" onClick={(e) => e.stopPropagation()}>
      <input
        className="inp num"
        type="datetime-local"
        aria-label="Start at"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        style={{ width: 'auto' }}
      />
      <button
        className="btn primary"
        type="button"
        onClick={() => {
          const at = new Date(value).getTime()
          if (!Number.isFinite(at)) return
          const ids = get().selected.has(d.id) ? [...get().selected] : [d.id]
          void api.startAt(ids, at).then(onDone, report)
        }}
      >
        Set
      </button>
      <button className="btn" type="button" onClick={onDone}>
        Cancel
      </button>
    </div>
  )
}

const checksumText = (d: Download): string => {
  if (!d.checksum) return 'None given'
  const name =
    d.checksum.algorithm === 'md5' ? 'MD5' : d.checksum.algorithm === 'sha1' ? 'SHA-1' : 'SHA-256'
  if (d.checksum.result === 'checking') return `Checking the ${name}…`
  if (d.checksum.result === 'match') return `${name} matches`
  if (d.checksum.result === 'mismatch') return `${name} doesn’t match`
  return `${name} given`
}

/** A file or folder path, shortened in the middle when long; the whole of it on hover. */
function PathText({ path }: { path: string }): JSX.Element {
  return <span title={path}>{fitPath(path)}</span>
}

/** The checksum, which can be added or changed at any time; a finished file is checked now. */
function ChecksumFact({ d }: { d: Download }): JSX.Element {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const done = d.status === 'done'
  const apply = (text: string): void => {
    setError('')
    api.setChecksum(d.id, text).then(
      () => setEditing(false),
      (e) =>
        setError(
          String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
        )
    )
  }
  if (!editing)
    return (
      <span style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
        {checksumText(d)}
        {d.checksum?.result !== 'checking' && (
          <button
            className="link"
            type="button"
            onClick={() => {
              setValue(d.checksum?.expected ?? '')
              setError('')
              setEditing(true)
            }}
          >
            {d.checksum ? 'Change' : 'Add'}
          </button>
        )}
      </span>
    )
  const algorithm = value.trim() ? detectAlgorithm(value) : undefined
  const bad = !!value.trim() && !algorithm
  return (
    <span style={{ display: 'grid', gap: 6, fontWeight: 400 }}>
      <input
        className="inp num"
        aria-label="Checksum"
        placeholder="SHA-256, SHA-1 or MD5"
        value={value}
        autoFocus
        spellCheck={false}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !bad) apply(value)
          if (e.key === 'Escape') setEditing(false)
        }}
      />
      {bad && (
        <span className="warn-txt">That doesn’t look like an MD5, SHA-1 or SHA-256 checksum.</span>
      )}
      {error && <span className="warn-txt">{error}</span>}
      <span className="inline">
        <button
          className="btn primary"
          type="button"
          disabled={bad || !value.trim()}
          onClick={() => apply(value)}
        >
          {done ? 'Check file' : 'Save'}
        </button>
        <button className="btn" type="button" onClick={() => setEditing(false)}>
          Cancel
        </button>
        {d.checksum && (
          <button className="link" type="button" onClick={() => apply('')}>
            Remove
          </button>
        )}
      </span>
    </span>
  )
}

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

/** A link with %20 and the like shown as the characters they stand for. */
function readableLink(url: string): string {
  try {
    return decodeURI(url)
  } catch {
    return url
  }
}

/** A torrent's files: each one's size and how far along it is, with a box to fetch it or not
 * (changeable while it downloads; at least one stays chosen). */
function TorrentFiles({ d }: { d: Download }): JSX.Element {
  const files = d.files!
  const saved = files.flatMap((f, i) => (f.selected ? [i] : []))
  // The tick shows at once; the app's answer replaces it.
  const [pending, setPending] = useState<{ was: string; next: number[] } | null>(null)
  const key = saved.join()
  const chosen = pending && pending.was === key ? pending.next : saved
  const all = chosen.length === files.length
  const put = (next: number[]): void => {
    if (next.length === 0) return toast('Keep at least one file.')
    setPending({ was: key, next })
    void api.setTorrentFiles(d.id, next).catch((e) => {
      setPending(null)
      report(e)
    })
  }
  const pct = (f: { length: number; received: number }): string =>
    f.length ? `${Math.floor((Math.min(f.received, f.length) / f.length) * 100)}%` : '100%'
  // The folder's line counts the chosen files, like the download's own size and progress.
  const picked = files.filter((_, i) => chosen.includes(i))
  const total = picked.reduce((n, f) => n + f.length, 0)
  const got = picked.reduce((n, f) => n + Math.min(f.received, f.length), 0)
  const allBox = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (allBox.current) allBox.current.indeterminate = !all && chosen.length > 0
  })
  return (
    <div className="dsec tfiles" role="group" aria-label="Files">
      <label className="dsh tfile-head">
        <input
          ref={allBox}
          type="checkbox"
          checked={all}
          aria-label="All files"
          onChange={() => put(all ? [chosen[0] ?? 0] : files.map((_, i) => i))}
        />
        <span>Files</span>
        <span className="num muted">
          {chosen.length} of {files.length}, {size(total)}
          {total ? `, ${Math.floor((got / total) * 100)}%` : ''}
        </span>
      </label>
      <div className="flist">
        {files.map((f, i) => (
          <label key={i} className={`fl tfile${chosen.includes(i) ? '' : ' off'}`}>
            <input
              type="checkbox"
              checked={chosen.includes(i)}
              aria-label={f.name}
              onChange={() =>
                put(
                  chosen.includes(i)
                    ? chosen.filter((x) => x !== i)
                    : [...chosen, i].sort((a, b) => a - b)
                )
              }
            />
            <span className="fn" title={f.name}>
              {f.name}
            </span>
            <span className="num muted">
              {size(f.length)}, {pct(f)}
            </span>
          </label>
        ))}
      </div>
    </div>
  )
}

function More({ children }: { children: (close: () => void) => ReactNode }): JSX.Element {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', away)
    window.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('mousedown', away)
      window.removeEventListener('keydown', key, true)
    }
  }, [open])
  return (
    <div className="dd" ref={box}>
      <button
        className="btn ghost icon"
        type="button"
        aria-label="More"
        title="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon.more />
      </button>
      {open && (
        <div className="ddm" role="menu">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

/** Where a download comes from, in short. */
function fromText(d: Download): string {
  if (d.kind === 'torrent') return d.url.startsWith('magnet:') ? 'Magnet link' : 'Torrent file'
  try {
    return new URL(d.url).host
  } catch {
    return d.url
  }
}

function Detail({ d, group }: { d: Download; group: Group }): JSX.Element {
  const [picking, setPicking] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const unit = useApp((s) => s.settings.speedUnit)
  const queuedOthers = useApp((s) => s.downloads.some((x) => x.status === 'queued'))
  const seedAfter = useApp((s) => s.settings.seedAfter)
  const canSeed = useApp((s) => s.settings.torrentShare) && seedAfter
  const retryingNow = useApp((s) => s.retrying.has(d.id))
  const finished = group === 'done' || group === 'seeding'
  const paused = d.status === 'paused'
  const underWay = group === 'running' || group === 'paused'
  const links = d.kind === 'web' && (group !== 'done' || d.sources.length > 1)
  const now = useNow(15_000)
  const remaining = d.retryAt ? Math.max(1, Math.round((d.retryAt - now) / 60_000)) : undefined
  const percent = d.size ? Math.min(100, (d.received / d.size) * 100) : 0
  const pk = d.packets

  const status =
    group === 'attention'
      ? retryingNow
        ? 'Retrying…'
        : d.message
      : paused
        ? `Paused at ${Math.floor(percent)}%`
        : group === 'running'
          ? d.status === 'waiting'
            ? (d.message ?? 'Waiting')
            : d.status === 'verifying'
              ? 'Checking the checksum'
              : d.status === 'checking'
                ? 'Checking the link'
                : `Downloading at ${speedParts(d.speed, unit).join(' ')}`
          : group === 'queued'
            ? 'Waiting'
            : group === 'scheduled'
              ? d.startAt
                ? when(d.startAt)
                : (d.message ?? 'Scheduled')
              : group === 'seeding'
                ? seedStatus(d, unit)
                : (d.seedNote ?? finishedNote(d))

  const facts: [string, ReactNode][] = [['Size', size(d.size)]]
  if (!finished && d.received > 0)
    facts.push(['Downloaded', `${size(d.received)}${d.size ? `, ${Math.floor(percent)}%` : ''}`])
  if (!finished && d.size) facts.push(['Remaining', size(Math.max(0, d.size - d.received))])
  if (underWay && d.kind === 'web')
    facts.push([
      'Packets',
      pk
        ? `${count(pk.done)} of ${count(pk.total)}${pk.active ? `, ${pk.active} at once` : ''}`
        : d.size
          ? 'One piece: this server can’t send parts of the file'
          : 'Size not known yet'
    ])
  facts.push([finished ? 'Saved to' : 'Saving to', <PathText key="path" path={d.path} />])
  facts.push(['From', fromText(d)])
  if (d.kind === 'torrent') {
    if (d.files)
      facts.push(['Files', `${d.files.filter((f) => f.selected).length} of ${d.files.length}`])
    if (group === 'running' || group === 'seeding')
      facts.push(['Peers', `${count(d.connections)} connected`])
    facts.push(['Shared', `${size(d.uploaded ?? 0)}, ${ratio(d)}× its size`])
  } else facts.push(['Checksum', <ChecksumFact key="checksum" d={d} />])
  if (group === 'attention')
    facts.push(['Mascot will', remaining ? `Retry by itself in ${remaining} min` : 'Wait for you'])
  if (group === 'queued' || group === 'scheduled')
    facts.push([
      d.received ? 'Continues' : 'Starts',
      group === 'queued' ? 'When a download slot frees up' : d.startAt ? when(d.startAt) : '—'
    ])
  facts.push(['Added', past(d.createdAt)])

  const btn = (label: ReactNode, run: () => void, kind = '', disabled = false): JSX.Element => (
    <button className={`btn ${kind}`} type="button" onClick={run} disabled={disabled}>
      {label}
    </button>
  )
  const main =
    group === 'attention'
      ? d.signInEnded
        ? btn('Download from browser', () => set({ signingIn: d.id }), 'primary')
        : btn(retryingNow ? 'Retrying…' : 'Retry', () => void retry([d]), 'primary', retryingNow)
      : paused
        ? btn('Resume', () => void act(d, 'resume'), 'primary')
        : group === 'running'
          ? d.status !== 'verifying' && btn('Pause', () => void act(d, 'pause'))
          : group === 'queued'
            ? btn('Start now', () => void act(d, 'start-now'))
            : group === 'scheduled'
              ? btn('Change time', () => setPicking(true))
              : btn('Open', () => void api.openFile(d.path).catch(report), 'primary')
  const again =
    ((group === 'attention' && /changed on the server/.test(d.message ?? '')) ||
      (finished && d.checksum?.result === 'mismatch')) &&
    btn('Download again', () => void act(d, 'restart'))
  const keep = canSeed && (d.keepSeeding ?? true)
  type Item = [string, () => void, boolean?]
  const items: Item[] = []
  if (group === 'running' && queuedOthers) items.push(['Move to queue', () => void act(d, 'queue')])
  if (underWay || group === 'queued') items.push(['Start at…', () => setPicking(true)])
  if (d.kind === 'torrent')
    items.push(
      finished
        ? d.seeding && d.seeding !== 'paused'
          ? ['Stop seeding', () => void act(d, 'stop-seed')]
          : ['Start seeding', () => void act(d, 'seed'), !canSeed]
        : [
            keep ? 'Don’t seed when finished' : 'Keep seeding when finished',
            () => void act(d, keep ? 'stop-seed' : 'seed'),
            !canSeed
          ]
    )
  // A torrent's files keep their names until it has finished.
  if (d.kind === 'web' || finished) items.push(['Rename…', () => setRenaming(true)])
  items.push(['Copy link', () => void api.copyText(d.url).then(() => toast('Link copied.'))])

  return (
    <>
      <div className={`dstat${group === 'attention' ? ' bad' : ''}`}>{status}</div>
      {underWay && d.size ? (
        <div className={`pbar${paused ? ' still' : ''}`}>
          <i style={{ width: `${percent}%` }} />
        </div>
      ) : null}
      {renaming ? (
        <RenameForm d={d} onDone={() => setRenaming(false)} />
      ) : picking ? (
        <StartAt d={d} onDone={() => setPicking(false)} />
      ) : (
        <div className="dacts">
          {main}
          {again}
          {(underWay || finished || group === 'attention') &&
            btn(
              <>
                {FOLDER}
                Show in folder
              </>,
              () => void api.showInFolder(d.path),
              'ghost'
            )}
          <More>
            {(close) =>
              items.map(([label, run, off]) => (
                <button
                  key={label}
                  type="button"
                  role="menuitem"
                  disabled={off}
                  onClick={() => {
                    close()
                    run()
                  }}
                >
                  {label}
                </button>
              ))
            }
          </More>
          <button
            className="btn ghost icon end"
            type="button"
            title="Delete"
            aria-label={`Delete ${d.name}`}
            onClick={() => set({ deleting: [d.id] })}
          >
            <Icon.trash />
          </button>
        </div>
      )}
      <div className="dfacts">
        {facts.map(([k, v]) => (
          <Fragment key={k}>
            <div className="dk">{k}</div>
            <div className="dv">{v}</div>
          </Fragment>
        ))}
      </div>
      {d.kind === 'torrent' && d.files && d.files.length > 0 && <TorrentFiles d={d} />}
      {links && <Links d={d} />}
    </>
  )
}

/** Drawn again only when its download or one of the settings it reads changes. */
export const DownloadRow = memo(Row)

function Row({ d, first }: { d: Download; first?: boolean }): JSX.Element {
  const seedHours = useApp((s) => s.settings.seedHours)
  const seedRatio = useApp((s) => s.settings.seedRatio)
  const sharing = useApp((s) => s.settings.torrentShare)
  const unit = useApp((s) => s.settings.speedUnit)
  const open = useApp((s) => s.detail === d.id)
  const selected = useApp((s) => s.selected.has(d.id))
  const selecting = useApp((s) => s.selecting)
  const retrying = useApp((s) => s.retrying.has(d.id))
  const focused = useApp((s) => s.focus === d.id)
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'center' })
  }, [focused])
  const group = groupOf(d)
  const paused = d.status === 'paused'
  const percent = d.size ? Math.min(100, (d.received / d.size) * 100) : 0
  const [speedValue, speedUnit] = speedParts(d.speed, unit)
  const stop = (e: React.MouseEvent): void => e.stopPropagation()
  const button = (label: ReactNode, run: () => void, kind = '', name?: string): ReactNode => (
    <button
      className={`btn ${kind}`}
      type="button"
      aria-label={name}
      title={name}
      onClick={(e) => {
        stop(e)
        run()
      }}
    >
      {label}
    </button>
  )
  // Delete sits in rows with nothing else on the right (waiting, finished); the rest end with
  // their own button, and Delete is in the details pane.
  const remove = (
    <span className="hv">
      {button(<Icon.trash />, () => set({ deleting: [d.id] }), 'ghost icon', `Delete ${d.name}`)}
    </span>
  )
  // Under way or paused part way: the name over a progress bar.
  const withBar = group === 'running' || group === 'paused'
  let line: ReactNode = null
  let meta: ReactNode = null
  let right: ReactNode = null
  if (withBar) {
    const of = (
      <>
        <span className="num">{size(d.received)}</span> of{' '}
        <span className="num">{size(d.size)}</span>
      </>
    )
    line = paused ? (
      <>
        Paused at {Math.floor(percent)}%, {of}
      </>
    ) : d.status === 'waiting' ? (
      (d.message ?? 'Waiting')
    ) : d.status === 'verifying' ? (
      'Checking the checksum'
    ) : d.status === 'checking' ? (
      'Checking the link'
    ) : d.size ? (
      <>
        {of}, {duration(d.eta)} left
        {(!!d.uploadSpeed || (d.kind === 'torrent' && sharing && d.status === 'running')) && (
          <>
            , <span>uploading {uploadSpeed(d.uploadSpeed ?? 0, unit)}</span>
          </>
        )}
      </>
    ) : (
      <>
        <span className="num">{size(d.received)}</span>, size not known yet
      </>
    )
    right = paused ? (
      <>{button('Resume', () => void act(d, 'resume'), '', `Resume ${d.name}`)}</>
    ) : (
      <>
        <span className="speed num">
          {speedValue} {speedUnit}
        </span>
        {d.status !== 'verifying' &&
          button(<Icon.pause />, () => void act(d, 'pause'), 'ghost icon', `Pause ${d.name}`)}
      </>
    )
  } else if (group === 'queued' || group === 'scheduled') {
    meta = (
      <>
        <span className="num">
          {d.received > 0 ? `${size(d.received)} of ${size(d.size)}` : size(d.size)}
        </span>
        <span>
          {group === 'scheduled'
            ? d.startAt
              ? when(d.startAt)
              : (d.message ?? 'Scheduled')
            : first
              ? 'Starts next'
              : 'Waiting'}
        </span>
      </>
    )
    right = remove
  } else if (group === 'seeding') {
    const left = seedHours * 3600 - (d.seedMs ?? 0) / 1000
    meta = (
      <>
        <span>{seedStatus(d, unit)}</span>
        <span className="num">
          {size(d.uploaded ?? 0)} uploaded{seedRatio > 0 ? `, ratio ${ratio(d)}` : ''}
        </span>
        {seedHours > 0 && <span>{duration(Math.max(0, left))} left</span>}
      </>
    )
    right = (
      <>
        {button(
          d.seeding === 'paused' ? 'Start seeding' : 'Stop seeding',
          () => void act(d, d.seeding === 'paused' ? 'seed' : 'stop-seed')
        )}
      </>
    )
  } else if (group === 'attention') {
    meta = <span>{retrying ? 'Retrying…' : d.message}</span>
    right = (
      <>
        {d.signInEnded
          ? button('Download from browser', () => set({ signingIn: d.id }), 'primary')
          : button(
              <>
                <Icon.retry />
                {retrying ? 'Retrying…' : 'Retry'}
              </>,
              () => void retry([d]),
              'primary'
            )}
      </>
    )
  } else {
    meta = (
      <>
        <span className="num">{size(d.size)}</span>
        <span>{d.seedNote ?? finishedNote(d)}</span>
        {d.checksum?.result === 'mismatch' && <span className="bad">Checksum doesn’t match</span>}
        {d.checksum?.result === 'match' && <span className="ok-txt">Checksum matches</span>}
      </>
    )
    right = remove
  }
  const classes = [
    'dl',
    group === 'attention' && 'bad',
    open && 'sel',
    selected && 'picked',
    focused && 'flash'
  ]
    .filter(Boolean)
    .join(' ')
  const onClick = (e: React.MouseEvent): void => {
    if (selecting || e.ctrlKey || e.metaKey) {
      set((s) => ({ selected: toggle(s.selected, d.id) }))
      return
    }
    set((s) => ({ detail: s.detail === d.id ? null : d.id, focus: null }))
  }
  const name = (
    <span className="name" title={d.name}>
      {d.priority && group !== 'done' && <span className="chip">First</span>}
      {d.name}
    </span>
  )
  return (
    <article
      className={classes}
      ref={ref}
      aria-label={d.name}
      aria-selected={selected || undefined}
      data-id={d.id}
      draggable={!selecting && group !== 'done' && group !== 'seeding'}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, d.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
      onClick={onClick}
    >
      {selecting ? (
        <input
          type="checkbox"
          className="pick"
          aria-label={`Select ${d.name}`}
          checked={selected}
          onClick={stop}
          onChange={() => set((s) => ({ selected: toggle(s.selected, d.id) }))}
        />
      ) : (
        <button
          className="grip"
          type="button"
          aria-expanded={open}
          aria-label={`Details for ${d.name}`}
          title="Drag to move"
          onClick={(e) => {
            stop(e)
            onClick(e)
          }}
        />
      )}
      <div className="ft">{fileTag(d.name, d.kind)}</div>
      {withBar ? (
        <div className="main bar-main">
          <div className="line">
            {name}
            <span className="muted">{line}</span>
          </div>
          <div className={`pbar${paused ? ' still' : ''}`}>
            <i style={{ width: `${percent}%` }} />
          </div>
        </div>
      ) : (
        <div className="main">
          {name}
          <div className="meta">{meta}</div>
        </div>
      )}
      <div className="right">{right}</div>
    </article>
  )
}

/** What a dragged download carries. */
export const DRAG_TYPE = 'application/x-mascot-download'

/** The details of one download, in a pane at the right (a torrent's files are chosen here). */
export function DetailPane(): JSX.Element | null {
  const d = useApp((s) => s.downloads.find((x) => x.id === s.detail))
  const close = (): void => set({ detail: null })
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) close()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  if (!d) return null
  const section = groupOf(d)
  return (
    <aside className="dpane" aria-label={`Details for ${d.name}`}>
      <div className="dph">
        <div className="ft">{fileTag(d.name, d.kind)}</div>
        <h2 title={d.name}>{d.name}</h2>
        <button
          className="btn ghost icon"
          type="button"
          aria-label="Close details"
          title="Close"
          onClick={close}
        >
          <Icon.x />
        </button>
      </div>
      <Detail key={d.id} d={d} group={section === 'paused' ? 'running' : section} />
    </aside>
  )
}
