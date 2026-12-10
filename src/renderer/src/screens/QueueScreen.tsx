import { Fragment, useState, type JSX } from 'react'
import { minutesOf, type Settings } from '@shared/settings'
import { api } from '../bridge'
import { fromUnit, inUnit, parseTime } from '../format'
import { report, useApp } from '../store'
import { Switch } from '../components/ui'

const save = (patch: Partial<Settings>): void => void api.updateSettings(patch).catch(report)
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const DAY_FULL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
/** Monday first on screen; settings keep Sunday first. */
const settingsDay = (i: number): number => (i + 1) % 7

/** The pieces of one day (settings index `k`) a rule covers. Past midnight, the early hours
 * belong to the day before, as `inWindow` has it: 22:00–06:00 on Tuesday covers Wednesday 00–06. */
const segments = (from: string, to: string, days: boolean[], k: number): [number, number][] => {
  const a = minutesOf(from)
  const b = minutesOf(to)
  if (a === b) return days[k] ? [[0, 1440]] : []
  if (a < b) return days[k] ? [[a, b]] : []
  return [
    ...(days[k] ? [[a, 1440] as [number, number]] : []),
    ...(days[(k + 6) % 7] ? [[0, b] as [number, number]] : [])
  ]
}

/** A 24-hour time, typed: saved on Enter or leaving the box, put back if it isn't a time. */
function TimeBox(props: {
  label: string
  value: string
  onSave: (v: string) => void
}): JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = (): void => {
    if (draft === null) return
    const t = parseTime(draft)
    if (t && t !== props.value) props.onSave(t)
    setDraft(null)
  }
  return (
    <input
      className="inp num tbox"
      aria-label={props.label}
      inputMode="numeric"
      maxLength={5}
      value={draft ?? props.value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') setDraft(null)
      }}
    />
  )
}

/** How many run at once, typed in (any number from 1); saved on Enter or leaving the box. */
export function RunAtOnceInput({ value }: { value: number }): JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = (): void => {
    if (draft === null) return
    const n = Math.round(Number(draft))
    if (Number.isFinite(n) && n >= 1 && n !== value) save({ runAtOnce: n })
    setDraft(null)
  }
  return (
    <input
      className="inp num run-at-once"
      inputMode="numeric"
      aria-label="Run at once"
      value={draft ?? String(value)}
      onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ''))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') setDraft(null)
      }}
    />
  )
}

/** A number that can be left empty (0: no limit). Saved only once it's been changed: what's shown
 * is rounded. */
export function NumberBox(props: {
  label: string
  /** For screen readers, when the label needs the one before it. */
  name?: string
  unit?: string
  value: number
  onSave: (value: number) => void
  /** With an on/off switch before the label. */
  on?: boolean
  onSwitch?: (on: boolean) => void
}): JSX.Element {
  const shown = props.value ? String(+props.value.toPrecision(4)) : ''
  // Null until typed in: the box follows the setting, even when it changes from elsewhere.
  const [draft, setDraft] = useState<string | null>(null)
  const text = draft ?? shown
  const name = props.name ?? props.label
  return (
    <div className="field">
      {props.onSwitch && (
        <Switch checked={!!props.on} label={props.label} onChange={props.onSwitch} />
      )}
      <span className="lab">{props.label}</span>
      <input
        className="inp num short"
        aria-label={props.unit ? `${name} in ${props.unit}` : name}
        placeholder="None"
        value={text}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const n = Number(text)
          if (draft !== null && text !== shown) props.onSave(n > 0 && Number.isFinite(n) ? n : 0)
          setDraft(null)
        }}
      />
      {props.unit && <span className="muted">{props.unit}</span>}
    </div>
  )
}

export function QueueScreen(): JSX.Element {
  const { settings } = useApp()
  const hours = settings.hours
  return (
    <>
      <div className="head">
        <div>
          <h2>Schedule</h2>
          <p>When downloads run</p>
        </div>
      </div>
      <section className="card stack" aria-label="Weekly schedule">
        <h3>Weekly schedule</h3>
        <div className="field rule">
          <Switch
            checked={hours.enabled}
            label="Download hours"
            onChange={(enabled) => save({ hours: { ...hours, enabled } })}
          />
          <span className="key hrs" aria-hidden />
          <span className="rname">Download hours</span>
          <TimeBox
            label="Download hours start"
            value={hours.from}
            onSave={(from) => save({ hours: { ...hours, from } })}
          />
          <span className="muted">to</span>
          <TimeBox
            label="Download hours end"
            value={hours.to}
            onSave={(to) => save({ hours: { ...hours, to } })}
          />
          <DayChips
            label="Download hours days"
            days={hours.days}
            onChange={(days) => save({ hours: { ...hours, days } })}
          />
        </div>
        <WeekView kind="hours" />
      </section>
    </>
  )
}

/** The week as rows of 24 hours: download hours (Schedule) or the speed limit's hours (Speed). */
export function WeekView({ kind }: { kind: 'hours' | 'limit' }): JSX.Element {
  const settings = useApp((s) => s.settings)
  const hours = settings.hours
  const window = settings.limitWindow
  const now = new Date()
  const today = (now.getDay() + 6) % 7
  const nowPct = ((now.getHours() * 60 + now.getMinutes()) / 1440) * 100
  const pct = (v: number): string => ((v / 1440) * 100).toFixed(2)
  return (
    <div className="week">
      <span />
      <div className="wticks num muted">
        {['00', '06', '12', '18', '24'].map((h) => (
          <span key={h}>{h}</span>
        ))}
      </div>
      {DAY_NAMES.map((name, i) => {
        const on = (kind === 'hours' ? hours.days : window.days)[settingsDay(i)]
        return (
          <Fragment key={name}>
            <span className={`wday${on ? '' : ' off'}`}>{name}</span>
            <div className="wtrack">
              {kind === 'hours' &&
                hours.enabled &&
                segments(hours.from, hours.to, hours.days, settingsDay(i)).map(([a, b], k) => (
                  <i
                    key={`h${k}`}
                    className="wseg hrs"
                    style={{ left: `${pct(a)}%`, width: `${pct(b - a)}%` }}
                  />
                ))}
              {kind === 'limit' &&
                window.enabled &&
                segments(window.from, window.to, window.days, settingsDay(i)).map(([a, b], k) => (
                  <i
                    key={`l${k}`}
                    className="wseg lim"
                    style={{ left: `${pct(a)}%`, width: `${pct(b - a)}%` }}
                  />
                ))}
              {i === today && (
                <i className="wnow" style={{ left: `${nowPct.toFixed(2)}%` }} title="Now" />
              )}
            </div>
          </Fragment>
        )
      })}
    </div>
  )
}

/** The speed limit for set hours: its own rate, times and days. */
export function LimitHours(): JSX.Element {
  const settings = useApp((s) => s.settings)
  const unit = settings.speedUnit
  const unitName = unit === 'bits' ? 'Mbps' : 'MB/s'
  const window = settings.limitWindow
  const [limitText, setLimitText] = useState(String(+inUnit(window.rate, unit).toFixed(1)))
  return (
    <div className="field rule">
      <Switch
        checked={window.enabled}
        label="Speed limit for set hours"
        onChange={(enabled) => save({ limitWindow: { ...window, enabled } })}
      />
      <span className="key lim" aria-hidden />
      <span className="rname">Speed limit for set hours</span>
      <span className="inp num unitbox">
        <input
          aria-label={`Speed limit in ${unitName}`}
          value={limitText}
          onChange={(e) => setLimitText(e.target.value)}
          onBlur={() =>
            Number(limitText) > 0 &&
            save({
              limitWindow: { ...window, rate: Math.round(fromUnit(Number(limitText), unit)) }
            })
          }
        />
        {unitName}
      </span>
      <span className="muted">from</span>
      <TimeBox
        label="Speed limit start"
        value={window.from}
        onSave={(from) => save({ limitWindow: { ...window, from } })}
      />
      <span className="muted">to</span>
      <TimeBox
        label="Speed limit end"
        value={window.to}
        onSave={(to) => save({ limitWindow: { ...window, to } })}
      />
      <DayChips
        label="Speed limit days"
        days={window.days}
        onChange={(days) => save({ limitWindow: { ...window, days } })}
      />
    </div>
  )
}

const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

/** Which days a rule applies on, Monday first: any mix, such as Tuesdays or the weekend. */
function DayChips(props: {
  label: string
  days: boolean[]
  onChange: (days: boolean[]) => void
}): JSX.Element {
  return (
    <span className="dchips" role="group" aria-label={props.label}>
      {DAY_NAMES.map((name, i) => {
        const k = settingsDay(i)
        return (
          <button
            key={name}
            type="button"
            className="dchip"
            aria-pressed={props.days[k] === true}
            aria-label={DAY_FULL[i]}
            title={DAY_FULL[i]}
            onClick={() => {
              const days = props.days.map((v, j) => (j === k ? !v : v))
              // At least one day stays on: none at all would mean never.
              if (days.some(Boolean)) props.onChange(days)
            }}
          >
            {DAY_LETTERS[i]}
          </button>
        )
      })}
    </span>
  )
}
