import type { JSX } from 'react'
import { limitWindowActive, totalLimit, type Settings } from '@shared/settings'
import { api } from '../bridge'
import { useNow } from '../clock'
import { fromUnit, inUnit, speed } from '../format'
import { report, useApp } from '../store'
import { LimitHours, NumberBox, WeekView } from './QueueScreen'

const save = (patch: Partial<Settings>): void => void api.updateSettings(patch).catch(report)

/** How fast Mascot may go in all: the total limit and a limit for set hours. */
export function SpeedScreen(): JSX.Element {
  const settings = useApp((s) => s.settings)
  const unit = settings.speedUnit
  const now = useNow(30_000)
  // The limit in force now: the lower of the two, as the download engine takes it.
  const limits = [
    totalLimit(settings),
    limitWindowActive(settings.limitWindow, new Date(now)) ? settings.limitWindow.rate : 0
  ].filter((r) => r > 0)
  const inForce = limits.length ? Math.min(...limits) : 0
  return (
    <>
      <div className="head">
        <div>
          <h2>Speed</h2>
          <p>How fast Mascot downloads over all networks together</p>
        </div>
      </div>
      <section className="card stack" aria-label="All downloads">
        <div className="card-head">
          <h3>All downloads</h3>
          <span className="muted" role="status">
            Now: {inForce ? speed(inForce, unit) : 'No total limit'}
          </span>
        </div>
        <NumberBox
          label="Speed limit"
          name="Total speed limit"
          unit={unit === 'bits' ? 'Mbps' : 'MB/s'}
          value={inUnit(settings.speedLimit, unit)}
          on={settings.speedLimitOn}
          onSwitch={(speedLimitOn) => save({ speedLimitOn })}
          // A number typed in is meant to apply; clearing it turns the limit off.
          onSave={(v) => save({ speedLimit: Math.round(fromUnit(v, unit)), speedLimitOn: v > 0 })}
        />
        <LimitHours />
        <WeekView kind="limit" />
      </section>
    </>
  )
}
