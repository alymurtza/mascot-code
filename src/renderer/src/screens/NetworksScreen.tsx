import { niceMax } from '../components/SpeedChart'
import { Fragment, useEffect, useState, type JSX } from 'react'
import type { DeviceView, SpeedTestResult } from '@shared/api'
import type { NetworkView, UsageDays } from '@shared/network'
import type { DataPeriod, NetworkPrefs } from '@shared/settings'
import { api } from '../bridge'
import { networkColors } from '../colors'
import { useNow } from '../clock'
import {
  GROUP_COLOURS,
  groupColour,
  groupList,
  groupOf,
  isBuiltIn,
  typeGroup,
  type NetGroup
} from '@shared/groups'
import { isDarkPalette, paletteFor } from '@shared/settings'
import { fromUnit, inUnit, size, speed } from '../format'
import { Icon, NETWORK_ICONS, networkIcon, type NetworkIcon } from '../icons'
import { report, toast, toggle, useApp } from '../store'
import { Choice, NumberField, Order, Pick, Sheet, Switch } from '../components/ui'

const GB = 1024 ** 3
const PERIOD_WORD: Record<DataPeriod, string> = {
  day: 'today',
  week: 'this week',
  month: 'this month'
}

const update = (id: string, patch: Partial<NetworkPrefs>): Promise<unknown> =>
  api.updateNetwork(id, patch).catch(report)

const ERR = /^Error invoking remote method '[^']+': (Error: )?/

/** A network's settings, open under its row: they're saved as they're changed. */
function NetEdit(props: { n: NetworkView; lastAlways: boolean; usedToday: number }): JSX.Element {
  const { n, lastAlways } = props
  const { settings } = useApp()
  const prefs = settings.networks[n.id] ?? {}
  const unit = settings.speedUnit
  const light = !isDarkPalette(paletteFor(settings.palette))
  const [name, setName] = useState(n.label)
  const icon = prefs.icon ?? n.kind
  const role = prefs.off ? 'never' : prefs.role === 'backup' ? 'backup' : 'always'
  const limit = prefs.dataLimit
  const keepOne = (): void =>
    toast('Keep at least one network on Always. Set another one to Always first.')
  const saveName = (): void => {
    const trimmed = name.trim()
    if (!trimmed) return setName(n.label)
    if (trimmed !== n.label) void update(n.id, { name: trimmed === n.name ? undefined : trimmed })
  }
  return (
    <div
      className="nedit"
      role="group"
      aria-label={`${n.label} settings`}
      onClick={(e) => e.stopPropagation()}
    >
      <dl className="nfacts" aria-label={`${n.label} now`}>
        <div>
          <dt>IP address</dt>
          <dd className="mono">{[n.ipv4, n.ipv6].filter(Boolean).join(', ') || 'None'}</dd>
        </div>
        <div>
          <dt>Usage</dt>
          <dd>
            {size(props.usedToday)} today
            {limit && `, ${size(n.limitUsed ?? 0)} of the limit used ${PERIOD_WORD[limit.period]}`}
            {limit && (n.limitUsed ?? 0) > 0 && (
              <button
                className="link"
                type="button"
                onClick={() =>
                  void api.resetDataLimit(n.id).then(() => toast('Count starts again from zero.'))
                }
              >
                Reset count
              </button>
            )}
          </dd>
        </div>
      </dl>
      <div className="ef">
        <label className="lab" htmlFor={`nm-${n.id}`}>
          Name
        </label>
        <input
          className="inp"
          id={`nm-${n.id}`}
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
          onBlur={saveName}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        <span className="muted">The system calls it “{n.name}”</span>
      </div>
      <div className="ef">
        <span className="lab">Icon</span>
        <div className="icons" role="group" aria-label="Icon">
          {(Object.keys(NETWORK_ICONS) as NetworkIcon[]).map((k) => {
            const [label, Draw] = NETWORK_ICONS[k]
            return (
              <button
                key={k}
                type="button"
                className="ichoice"
                aria-label={label}
                title={label}
                aria-pressed={icon === k}
                onClick={() => void update(n.id, { icon: k === n.kind ? undefined : k })}
              >
                <Draw />
              </button>
            )
          })}
        </div>
        <span className="muted">Changes only the picture</span>
      </div>
      <div className="ef">
        <span className="lab">Group</span>
        <Pick
          label="Group"
          value={groupOf(n, settings)}
          width={200}
          options={groupList(settings).map((g) => [
            g.id,
            <>
              <i className="ddot" style={{ background: groupColour(g.color, light) }} />
              {g.name}
            </>
          ])}
          onChange={(group) =>
            void update(n.id, { group: group === typeGroup(n.kind) ? undefined : group })
          }
        />
        <span className="muted">Sets its colour</span>
      </div>
      <div className="ef">
        <span className="lab">Use it</span>
        <Choice
          label={`When to use ${n.label}`}
          value={role}
          options={[
            ['always', 'Always'],
            ['backup', 'As a backup'],
            ['never', 'Never']
          ]}
          onChange={(next) => {
            if (next === role) return
            if (next !== 'always' && lastAlways) return keepOne()
            void update(n.id, {
              off: next === 'never' ? true : undefined,
              role: next === 'backup' ? 'backup' : undefined,
              rank: next === 'backup' ? 999 : undefined
            })
          }}
        />
      </div>
      <div className="ef">
        <span className="lab">Speed limit</span>
        <NumberField
          label={`Speed limit in ${unit === 'bits' ? 'Mbps' : 'MB/s'}`}
          value={prefs.speedLimit ? inUnit(prefs.speedLimit, unit) : undefined}
          onSave={(v) =>
            void update(n.id, { speedLimit: v ? Math.round(fromUnit(v, unit)) : undefined })
          }
        />
        <span className="muted">{unit === 'bits' ? 'Mbps' : 'MB/s'}</span>
      </div>
      <div className="ef">
        <span className="lab">Data limit</span>
        <NumberField
          label="Data limit in GB"
          value={limit ? limit.bytes / GB : undefined}
          onSave={(v) =>
            void update(n.id, {
              dataLimit: v
                ? { bytes: Math.round(v * GB), period: limit?.period ?? 'month' }
                : undefined
            })
          }
        />
        <span className="muted">GB a</span>
        <Pick
          label="Data limit period"
          value={limit?.period ?? 'month'}
          options={[
            ['day', 'day'],
            ['week', 'week'],
            ['month', 'month']
          ]}
          onChange={(period) =>
            limit && void update(n.id, { dataLimit: { bytes: limit.bytes, period } })
          }
        />
      </div>
      <div className="ef">
        <span className="lab" />
        <button
          className="btn ghost danger-t"
          type="button"
          onClick={() => {
            if (lastAlways) return keepOne()
            void update(n.id, { hidden: true }).then(() =>
              toast(`${n.label} removed from this page. Add it back from All devices.`)
            )
          }}
        >
          Remove from this page
        </button>
        {(prefs.name || prefs.icon || prefs.group) && (
          <button
            className="link"
            type="button"
            onClick={() =>
              void update(n.id, { name: undefined, group: undefined, icon: undefined }).then(() =>
                setName(n.name)
              )
            }
          >
            Reset name, icon and group
          </button>
        )}
      </div>
    </div>
  )
}

/** One network inside its group: click it to change its settings. */
function NetworkRow(props: {
  n: NetworkView
  backupIndex: number
  backups: number
  lastAlways: boolean
  usedToday: number
  test?: string
  onTest: () => void
}): JSX.Element {
  const { n, backupIndex, lastAlways, test } = props
  const { settings } = useApp()
  const prefs = settings.networks[n.id] ?? {}
  const [open, setOpen] = useState(false)
  const on = !prefs.off
  const limit = prefs.dataLimit
  const statusText: Record<string, string> = {
    covering: 'Covering for your Always networks',
    standby: backupIndex === 0 ? 'First to take over' : 'Standby',
    off: 'Not used for downloads',
    failing: 'Can’t get through right now',
    capped: 'Reached its data limit'
  }
  const working = n.status === 'in-use' || n.status === 'covering'
  return (
    <>
      <div
        className={`nrow${open ? ' open' : ''}${on ? '' : ' off'}`}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        aria-label={n.label}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
            setOpen(!open)
          }
        }}
      >
        <span className="ft">{networkIcon(prefs.icon, n.kind)}</span>
        <div className="nmain">
          <span className="name">{n.label}</span>
          {limit && (
            <span className="chip">
              {+(limit.bytes / GB).toFixed(2)} GB a {limit.period}, {size(n.limitUsed ?? 0)} used
            </span>
          )}
          {prefs.role === 'backup' && on && (
            <span className="chip">Backup{props.backups > 1 ? ` ${backupIndex + 1}` : ''}</span>
          )}
          {statusText[n.status] && <span className="muted">{statusText[n.status]}</span>}
          {test && <span className="muted">{test === 'Testing…' ? test : `Tested: ${test}`}</span>}
        </div>
        <span className="nacts" onClick={(e) => e.stopPropagation()}>
          {backupIndex >= 0 && on && props.backups > 1 && (
            <Order
              name={n.label}
              first={backupIndex === 0}
              last={backupIndex === props.backups - 1}
              move={(by) => {
                // Swap ranks with the neighbour.
                const list = useApp
                  .getState()
                  .networks.filter(
                    (x) =>
                      settings.networks[x.id]?.role === 'backup' && !settings.networks[x.id]?.off
                  )
                  .sort(
                    (a, b) =>
                      (settings.networks[a.id]?.rank ?? 0) - (settings.networks[b.id]?.rank ?? 0)
                  )
                const other = list[backupIndex + by]
                if (!other) return
                void Promise.all([
                  update(n.id, { rank: backupIndex + by }),
                  update(other.id, { rank: backupIndex })
                ]).then(() =>
                  list.forEach(
                    (x, i) => x.id !== n.id && x.id !== other.id && update(x.id, { rank: i })
                  )
                )
              }}
            />
          )}
          {on && (
            <button
              className="btn small hv"
              type="button"
              aria-label={`Test the speed of ${n.label}`}
              disabled={test === 'Testing…'}
              onClick={props.onTest}
            >
              {test === 'Testing…' ? 'Testing…' : 'Test speed'}
            </button>
          )}
        </span>
        <span className="num nspeed">
          {working ? speed(n.speed, settings.speedUnit) : on ? '—' : 'Off'}
        </span>
        <Switch
          checked={on}
          label={`Use ${n.label} for downloads`}
          onChange={(next) => {
            if (!next && lastAlways)
              return toast('Keep at least one network on Always. Set another one to Always first.')
            void update(n.id, { off: next ? undefined : true })
          }}
        />
      </div>
      {open && <NetEdit n={n} lastAlways={lastAlways} usedToday={props.usedToday} />}
    </>
  )
}

const TYPE_FILTERS: [string, string][] = [
  ['all', 'All types'],
  ['wifi', 'Wi-Fi'],
  ['ethernet', 'Ethernet'],
  ['usb', 'Phone & USB'],
  ['virtual', 'Virtual'],
  ['other', 'Other']
]

export function DevicesDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const settings = useApp((s) => s.settings)
  const [devices, setDevices] = useState<DeviceView[]>([])
  const [q, setQ] = useState('')
  const [show, setShow] = useState<'all' | 'shown' | 'hidden'>('all')
  const [type, setType] = useState('all')
  const [connected, setConnected] = useState(false)
  const now = useNow(60_000)
  useEffect(() => {
    void api.devices().then(setDevices)
  }, [settings])
  const colors = networkColors(devices, settings)
  const list = devices
    .filter((d) => show === 'all' || (show === 'shown') === !d.hidden)
    .filter((d) => type === 'all' || d.kind === type)
    .filter((d) => !connected || d.connected)
    .filter(
      (d) =>
        !q || `${d.label} ${d.name} ${d.description ?? ''}`.toLowerCase().includes(q.toLowerCase())
    )
    .sort((a, b) => Number(b.connected) - Number(a.connected) || a.label.localeCompare(b.label))
  const removed = devices.filter((d) => d.hidden).length
  const virtualShown = devices.filter((d) => d.kind === 'virtual' && !d.hidden && d.connected)
  const seen = (d: DeviceView): string => {
    if (d.connected) return [d.description].filter(Boolean).join(' · ') || 'Connected'
    const days = Math.floor((now - d.lastSeen) / 86_400_000)
    return days < 1
      ? 'Seen today'
      : days === 1
        ? 'Seen yesterday'
        : days < 7
          ? `Seen ${days} days ago`
          : days < 14
            ? 'Seen last week'
            : `Seen ${new Date(d.lastSeen).toLocaleDateString()}`
  }
  return (
    <Sheet title="All devices" id="devT" className="dev-sheet" onClose={onClose}>
      <div className="dev-tools" role="search">
        <input
          className="find"
          type="search"
          placeholder="Search devices"
          aria-label="Search devices"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Choice
          label="Show"
          value={show}
          options={[
            ['all', 'All'],
            ['shown', 'On Networks page'],
            [
              'hidden',
              <>
                Removed <span className="num">{removed}</span>
              </>
            ]
          ]}
          onChange={setShow}
        />
        <label className="dev-conn">
          <Switch checked={connected} label="Connected only" onChange={setConnected} />
          Connected only
        </label>
      </div>
      <div className="dev-types" role="group" aria-label="Type">
        {TYPE_FILTERS.map(([v, l]) => (
          <button
            key={v}
            type="button"
            className="tchip"
            aria-pressed={type === v}
            onClick={() => setType(v)}
          >
            {l}{' '}
            <span className="num">
              {v === 'all' ? devices.length : devices.filter((d) => d.kind === v).length}
            </span>
          </button>
        ))}
      </div>
      {virtualShown.length > 0 && (
        <div className="selbar" role="status">
          <span>
            {virtualShown.length} virtual{' '}
            {virtualShown.length === 1 ? 'adapter is' : 'adapters are'} on your Networks page. They
            rarely reach the internet.
          </span>
          <button
            className="btn"
            type="button"
            onClick={() => virtualShown.forEach((d) => update(d.id, { hidden: true }))}
          >
            Remove virtual adapters
          </button>
        </div>
      )}
      <section className="section" aria-label="Devices">
        {list.length === 0 && <div className="empty">No device matches.</div>}
        {list.map((d) => (
          <article
            key={d.id}
            className={`dl dev-row${d.connected ? '' : ' dev-off'}`}
            aria-label={d.label}
          >
            <div className="ftype net-tile" style={{ color: colors[d.id] }}>
              {networkIcon(settings.networks[d.id]?.icon, d.kind)}
            </div>
            <div className="main">
              <div className="name">
                {d.label}
                {d.kind === 'virtual' && (
                  <>
                    {' '}
                    <span className="badge info">Virtual</span>
                  </>
                )}
                {!d.connected && (
                  <>
                    {' '}
                    <span className="badge warn">Not connected</span>
                  </>
                )}
              </div>
              <div className="meta">
                <span>{seen(d)}</span>
                <span>
                  {d.hidden
                    ? settings.networks[d.id]?.hidden
                      ? 'Removed by you'
                      : 'Removed automatically'
                    : 'On the Networks page'}
                </span>
              </div>
            </div>
            <div className="right">
              {!d.connected ? (
                <button
                  className="btn"
                  type="button"
                  onClick={() =>
                    void api.forgetDevice(d.id).then(() => api.devices().then(setDevices))
                  }
                >
                  Forget
                </button>
              ) : d.hidden ? (
                <button
                  className="btn"
                  type="button"
                  onClick={() => void update(d.id, { hidden: false })}
                >
                  Add to Networks
                </button>
              ) : (
                <button
                  className="btn"
                  type="button"
                  onClick={() => void update(d.id, { hidden: true })}
                >
                  Remove
                </button>
              )}
            </div>
          </article>
        ))}
      </section>
      <div className="sheet-foot">
        <button className="btn primary" type="button" onClick={onClose}>
          Done
        </button>
      </div>
    </Sheet>
  )
}

type Span = 'days' | 'weeks' | 'months'

/** Data used per day, week or month, stacked by network group. */
function Usage({ usage, devices }: { usage: UsageDays; devices: DeviceView[] }): JSX.Element {
  const settings = useApp((s) => s.settings)
  const [span, setSpan] = useState<Span>('days')
  const now = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  const key = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const buckets: { label: string; days: string[] }[] = []
  if (span === 'days') {
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
      buckets.push({ label: String(d.getDate()), days: [key(d)] })
    }
  } else if (span === 'weeks') {
    const monday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - ((now.getDay() + 6) % 7)
    )
    for (let i = 11; i >= 0; i--) {
      const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - i * 7)
      buckets.push({
        label: `${start.getDate()}/${start.getMonth() + 1}`,
        days: Array.from({ length: 7 }, (_, k) =>
          key(new Date(start.getFullYear(), start.getMonth(), start.getDate() + k))
        )
      })
    }
  } else {
    for (let i = 11; i >= 0; i--) {
      const m = new Date(now.getFullYear(), now.getMonth() - i, 1)
      const prefix = `${m.getFullYear()}-${pad(m.getMonth() + 1)}-`
      buckets.push({
        label: m.toLocaleDateString([], { month: 'short' }),
        days: Object.keys(usage).filter((d) => d.startsWith(prefix))
      })
    }
  }
  const ids = [...new Set(Object.values(usage).flatMap((day) => Object.keys(day)))]
  const byId = new Map(devices.map((d) => [d.id, d]))
  const groupId = (id: string): string =>
    groupOf({ id, kind: byId.get(id)?.kind ?? 'other' }, settings)
  const groups = groupList(settings).filter((g) => ids.some((id) => groupId(id) === g.id))
  const light = !isDarkPalette(paletteFor(settings.palette))
  const rows = buckets.map((b) =>
    groups.map((g) =>
      ids
        .filter((id) => groupId(id) === g.id)
        .reduce((sum, id) => sum + b.days.reduce((s, day) => s + (usage[day]?.[id] ?? 0), 0), 0)
    )
  )
  const top = Math.max(1, ...rows.map((r) => r.reduce((a, v) => a + v, 0)))
  // The scale in the unit sizes are shown in (GB or Gb…), with round numbers on it.
  const steps: [number, string][] =
    settings.speedUnit === 'bits' && settings.sizeInBits
      ? [
          [1e15 / 8, 'Pb'],
          [1e12 / 8, 'Tb'],
          [1e9 / 8, 'Gb'],
          [1e6 / 8, 'Mb']
        ]
      : [
          [1024 ** 5, 'PB'],
          [1024 ** 4, 'TB'],
          [GB, 'GB'],
          [1024 ** 2, 'MB']
        ]
  const [unit, unitName] = steps.find(([u]) => top >= u) ?? steps[steps.length - 1]
  const max = niceMax(top / unit)
  const num = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1))
  // A bar's own total, in the scale's unit: short enough to sit over a narrow bar.
  const total = (v: number): string =>
    v >= 10 ? String(Math.round(v)) : v < 0.1 ? '<0.1' : v.toFixed(1)
  const title =
    span === 'days' ? 'last 14 days' : span === 'weeks' ? 'last 12 weeks' : 'last 12 months'
  return (
    <section className="card usage" aria-label="Data used">
      <div className="usage-head">
        <h3>Data used in the {title}</h3>
        <Choice
          label="Period"
          value={span}
          options={[
            ['days', 'Days'],
            ['weeks', 'Weeks'],
            ['months', 'Months']
          ]}
          onChange={setSpan}
        />
      </div>
      {groups.length === 0 ? (
        <span className="muted">Nothing downloaded yet</span>
      ) : (
        <div className="legend">
          {groups.map((g) => (
            <span key={g.id}>
              <i className="ddot" style={{ background: groupColour(g.color, light) }} />
              {g.name}
            </span>
          ))}
        </div>
      )}
      <div
        className="ubars"
        role="img"
        aria-label={`Data used by network group over the ${title}`}
        style={{ gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))` }}
      >
        {/* Lines and labels sit over the grid, not in it: only the bars take columns. */}
        {[0, 50, 100].map((y) => (
          <Fragment key={y}>
            <div className="gl" style={{ top: `${y}%` }} />
            <div className="ylab" style={{ top: `${y}%` }}>
              {y === 0 ? `${num(max)} ${unitName}` : y === 50 ? num(max / 2) : 0}
            </div>
          </Fragment>
        ))}
        {rows.map((r, i) => (
          <div
            className="ubar"
            key={i}
            title={`${buckets[i].label}: ${size(r.reduce((a, v) => a + v, 0))}`}
          >
            {r
              .map((v, k) => [v, k] as const)
              .reverse()
              .map(([v, k]) =>
                v > 0 ? (
                  <i
                    key={k}
                    style={{
                      height: `${((v / unit / max) * 100).toFixed(1)}%`,
                      background: groupColour(groups[k].color, light)
                    }}
                  />
                ) : null
              )}
            {r.some((v) => v > 0) && (
              <b className="utot num">{total(r.reduce((a, v) => a + v, 0) / unit)}</b>
            )}
          </div>
        ))}
      </div>
      <div
        className="ulab"
        style={{ gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))` }}
      >
        {buckets.map((b, i) => (
          // Every other day, counted back from today so today always has its date.
          <span key={i}>
            {span === 'days' && i === buckets.length - 1
              ? 'Today'
              : span === 'days' && (buckets.length - 1 - i) % 2
                ? ''
                : b.label}
          </span>
        ))}
      </div>
    </section>
  )
}

const saveGroup = (id: string, patch: Partial<NetGroup> | null): void => {
  const groups = { ...(useApp.getState().settings.groups ?? {}) }
  if (patch) groups[id] = { ...groups[id], ...patch }
  else delete groups[id]
  void api.updateSettings({ groups }).catch(report)
}

/** One group: its header, its editor (the pencil), and its networks when open. */
function GroupCard(props: {
  group: NetGroup
  members: NetworkView[]
  open: boolean
  onToggle: () => void
  editing: boolean
  onEdit: () => void
  children: React.ReactNode
}): JSX.Element {
  const { group: g, members, open, editing } = props
  const settings = useApp((s) => s.settings)
  const light = !isDarkPalette(paletteFor(settings.palette))
  const colour = groupColour(g.color, light)
  const inUse = members.filter((n) => n.status === 'in-use' || n.status === 'covering')
  const total = members.reduce((a, n) => a + n.speed, 0)
  const [name, setName] = useState(g.name)
  const others = groupList(settings).filter((x) => x.id !== g.id && x.color === g.color)
  const Draw = (NETWORK_ICONS[g.icon as NetworkIcon] ?? NETWORK_ICONS.globe)[1]
  const known = GROUP_COLOURS.some((c) => c[0] === g.color)
  return (
    <section className={`grp-box${open ? ' open' : ''}`} aria-label={g.name}>
      <div className="grp" style={{ ['--c' as string]: colour }}>
        <span className="ft">
          <Draw />
        </span>
        <div className="gmain">
          <div className="name">
            {g.name}
            <button
              className={`gedit${editing ? ' on' : ''}`}
              type="button"
              aria-pressed={editing}
              aria-label={`Edit ${g.name}`}
              title="Edit group"
              onClick={props.onEdit}
            >
              <Icon.pencil />
            </button>
          </div>
          <div className="meta">
            {members.length === 0
              ? 'No networks yet'
              : `${members.length} network${members.length > 1 ? 's' : ''}, ${inUse.length === members.length ? 'all' : inUse.length} in use`}
          </div>
        </div>
        <span className={`grp-bars${total ? '' : ' idle'}`} aria-hidden>
          {members.map((n) => (
            <i key={n.id} style={{ flexGrow: total ? Math.max(n.speed / total, 0.04) : 1 }} />
          ))}
        </span>
        <span className="num gspeed">{speed(total, settings.speedUnit)}</span>
        <button
          className="grp-toggle"
          type="button"
          aria-expanded={open}
          aria-label={`${open ? 'Hide' : 'Show'} ${g.name} networks`}
          onClick={props.onToggle}
        >
          {open ? <Icon.down /> : <Icon.chev />}
        </button>
      </div>
      {editing && (
        <div className="gcol">
          <label className="ef">
            <span className="lab">Name</span>
            <input
              className="inp"
              value={name}
              maxLength={24}
              onChange={(e) => setName(e.target.value)}
              onBlur={() =>
                name.trim() && name.trim() !== g.name && saveGroup(g.id, { name: name.trim() })
              }
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
          </label>
          <div className="ef">
            <span className="lab">Icon</span>
            <div className="icons" role="group" aria-label="Icon">
              {(Object.keys(NETWORK_ICONS) as NetworkIcon[]).map((k) => {
                const [label, D] = NETWORK_ICONS[k]
                return (
                  <button
                    key={k}
                    type="button"
                    className="ichoice"
                    aria-label={label}
                    title={label}
                    aria-pressed={g.icon === k}
                    onClick={() => saveGroup(g.id, { icon: k })}
                  >
                    <D />
                  </button>
                )
              })}
            </div>
          </div>
          <div className="ef">
            <span className="lab">Colour</span>
            <div className="colors" role="group" aria-label="Colour">
              {GROUP_COLOURS.map(([dark, lightTwin, cname]) => (
                <button
                  key={dark}
                  type="button"
                  className="cdot"
                  aria-label={cname}
                  title={cname}
                  aria-pressed={g.color === dark}
                  style={{ background: light ? lightTwin : dark }}
                  onClick={() => saveGroup(g.id, { color: dark })}
                />
              ))}
              <label
                className={`cdot custom${known ? '' : ' on'}`}
                title="Any colour"
                style={known ? undefined : { background: g.color }}
              >
                <Icon.plus />
                <input
                  type="color"
                  aria-label="Any colour"
                  value={g.color}
                  onChange={(e) => saveGroup(g.id, { color: e.target.value })}
                />
              </label>
            </div>
            {others.length > 0 && (
              <span className="muted">
                Same colour as {others.map((x) => x.name).join(' and ')}
              </span>
            )}
          </div>
          {!isBuiltIn(g.id) && (
            <div className="ef">
              <span className="lab" />
              <button
                className="btn ghost danger-t"
                type="button"
                onClick={() => {
                  saveGroup(g.id, null)
                  toast(
                    members.length
                      ? `${g.name} deleted. Its networks went back to their own groups.`
                      : `${g.name} deleted.`
                  )
                }}
              >
                Delete group
              </button>
            </div>
          )}
        </div>
      )}
      {open && props.children}
    </section>
  )
}

export function NetworksScreen(): JSX.Element {
  const { networks, settings } = useApp()
  const [devicesOpen, setDevicesOpen] = useState(false)
  const [usage, setUsage] = useState<UsageDays>({})
  const [devices, setDevices] = useState<DeviceView[]>([])
  useEffect(() => {
    const load = (): void => {
      void api.usage().then(setUsage)
      void api.devices().then(setDevices)
    }
    load()
    const timer = setInterval(load, 5000)
    return () => clearInterval(timer)
  }, [settings])
  const prefs = (id: string): NetworkPrefs => settings.networks[id] ?? {}
  const on = networks.filter((n) => !prefs(n.id).off)
  const always = on.filter((n) => prefs(n.id).role !== 'backup')
  const backups = on
    .filter((n) => prefs(n.id).role === 'backup')
    .sort((a, b) => (prefs(a.id).rank ?? 0) - (prefs(b.id).rank ?? 0))
  const covering = backups.filter((n) => n.status === 'covering')
  const today = new Date()
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  const removed = devices.filter((d) => d.hidden).length
  // Every group starts closed each time this page opens; each opens on its own.
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set())
  const [editingGroup, setEditingGroup] = useState<string | null>(null)
  const addGroup = (): void => {
    const groups = settings.groups ?? {}
    const used = new Set(groupList(settings).map((g) => g.color))
    const color = (GROUP_COLOURS.find((c) => !used.has(c[0])) ??
      GROUP_COLOURS[Object.keys(groups).length % GROUP_COLOURS.length])[0]
    const id = `g${Date.now().toString(36)}`
    void api
      .updateSettings({ groups: { ...groups, [id]: { name: 'New group', icon: 'globe', color } } })
      .then(() => {
        setOpenGroups((o) => new Set([...o, id]))
        setEditingGroup(id)
      }, report)
  }
  const [tests, setTests] = useState<Record<string, string>>({})
  const runTest = async (n: NetworkView): Promise<void> => {
    setTests((t) => ({ ...t, [n.id]: 'Testing…' }))
    const text = await api.speedTest(n.id).then(
      (r: SpeedTestResult) => `${speed(r.speed, settings.speedUnit)}, ping ${r.ping} ms`,
      (e) => String(e?.message ?? e).replace(ERR, '')
    )
    setTests((t) => ({ ...t, [n.id]: text }))
  }
  const testAll = async (): Promise<void> => {
    for (const n of on) await runTest(n)
  }
  const row = (n: NetworkView): JSX.Element => (
    <NetworkRow
      key={n.id}
      n={n}
      test={tests[n.id]}
      onTest={() => void runTest(n)}
      backupIndex={backups.indexOf(n)}
      backups={backups.length}
      lastAlways={always.length === 1 && always[0] === n}
      usedToday={usage[todayKey]?.[n.id] ?? 0}
    />
  )
  const lost = devices
    .filter((d) => !d.connected && !d.hidden && prefs(d.id).role !== 'backup' && !prefs(d.id).off)
    .map((d) => d.label)
  return (
    <>
      <div className="head">
        <div>
          <h2>Networks</h2>
          <p>
            {networks.filter((n) => n.status === 'in-use' || n.status === 'covering').length} in
            use, {devices.length} device{devices.length === 1 ? '' : 's'} in all
          </p>
        </div>
        <div className="inline">
          <button
            className="btn"
            type="button"
            disabled={on.length === 0 || Object.values(tests).includes('Testing…')}
            onClick={() => void testAll()}
          >
            Test all
          </button>
          <button className="btn" type="button" onClick={() => setDevicesOpen(true)}>
            All devices <span className="num muted">{devices.length}</span>
          </button>
        </div>
      </div>
      {always.length === 0 && covering.length > 0 && (
        <div className="selbar" role="status">
          <span>
            {lost.length
              ? `${lost.join(' and ')} ${lost.length > 1 ? 'are' : 'is'} disconnected. `
              : 'No Always network is in use. '}
            {covering.map((n) => n.label).join(' and ')} {covering.length > 1 ? 'are' : 'is'}{' '}
            covering{lost.length ? ' until it’s back' : ''}.
            {backups[backups.indexOf(covering[covering.length - 1]) + 1]
              ? ` If that drops too, ${backups[backups.indexOf(covering[covering.length - 1]) + 1].label} is next.`
              : ''}
          </span>
        </div>
      )}
      <div className="groups">
        {groupList(settings).map((g) => {
          const members = networks.filter((n) => groupOf(n, settings) === g.id)
          if (!members.length && isBuiltIn(g.id)) return null
          return (
            <GroupCard
              key={g.id}
              group={g}
              members={members}
              open={openGroups.has(g.id)}
              onToggle={() => setOpenGroups((o) => toggle(o, g.id))}
              editing={editingGroup === g.id}
              onEdit={() => setEditingGroup(editingGroup === g.id ? null : g.id)}
            >
              {members.map(row)}
            </GroupCard>
          )
        })}
        <button className="addgrp" type="button" onClick={addGroup}>
          <Icon.plus />
          Add group
        </button>
      </div>
      {removed > 0 && (
        <button
          className="link"
          type="button"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => setDevicesOpen(true)}
        >
          {removed} {removed === 1 ? 'device' : 'devices'} removed from this page. See all devices
        </button>
      )}
      <Usage usage={usage} devices={devices} />
      {devicesOpen && <DevicesDialog onClose={() => setDevicesOpen(false)} />}
    </>
  )
}
