import type { JSX } from 'react'
import type { Settings } from '@shared/settings'
import { api } from '../bridge'
import { fromUnit, inUnit } from '../format'
import { report, useApp } from '../store'
import { NumberField, Row, Switch } from './ui'

/** A seeding limit switched off comes back with the number it had.
 * shortcut: remembered until Mascot closes, not saved; save it if testers ask. */
let lastRatio = 1
let lastHours = 24

const save = (patch: Partial<Settings>): void => void api.updateSettings(patch).catch(report)

/** Sharing and seeding; the two ways seeding stops sit inside Seed when done. */
export function TorrentSettings(): JSX.Element {
  const settings = useApp((s) => s.settings)
  const unit = settings.speedUnit
  const unitName = unit === 'bits' ? 'Mbps' : 'MB/s'
  const ratioOn = settings.seedRatio > 0
  const hoursOn = settings.seedHours > 0
  return (
    <div className="torrent-settings">
      <Row label="Share with others">
        <Switch
          checked={settings.torrentShare}
          label="Share with others"
          onChange={(torrentShare) => save({ torrentShare })}
        />
      </Row>
      <fieldset className="seed-limits" disabled={!settings.torrentShare}>
        <Row label="Upload limit">
          <NumberField
            label={`Torrent upload limit in ${unitName}`}
            value={inUnit(settings.torrentUploadLimit, unit)}
            onSave={(v) => save({ torrentUploadLimit: v ? Math.ceil(fromUnit(v, unit)) : 0 })}
          />
          <span className="muted">{unitName}</span>
        </Row>
        <Row label="Seed when done">
          <Switch
            checked={settings.seedAfter}
            label="Seed when done"
            disabled={!settings.torrentShare}
            onChange={(seedAfter) => save({ seedAfter })}
          />
        </Row>
        <fieldset className="seedbox" disabled={!settings.seedAfter}>
          <legend className="sbh">Stop seeding when either is reached</legend>
          <div className="sbr">
            <input
              type="checkbox"
              checked={ratioOn}
              aria-label="Stop after sharing an amount"
              onChange={(e) => {
                if (!e.target.checked) lastRatio = settings.seedRatio
                save({ seedRatio: e.target.checked ? lastRatio : 0 })
              }}
            />
            <span>It has shared</span>
            {ratioOn && (
              <>
                <NumberField
                  label="Stop after sharing, times its size"
                  value={settings.seedRatio}
                  onSave={(v) => save({ seedRatio: v ?? 0 })}
                />
                <span className="muted">× its size</span>
              </>
            )}
          </div>
          <div className="sbr">
            <input
              type="checkbox"
              checked={hoursOn}
              aria-label="Stop after a time"
              onChange={(e) => {
                if (!e.target.checked) lastHours = settings.seedHours
                save({ seedHours: e.target.checked ? lastHours : 0 })
              }}
            />
            <span>It has seeded for</span>
            {hoursOn && (
              <>
                <NumberField
                  label="Stop after in hours"
                  value={settings.seedHours}
                  onSave={(v) => save({ seedHours: v ?? 0 })}
                />
                <span className="muted">hours</span>
              </>
            )}
          </div>
          {!ratioOn && !hoursOn && <p className="hint3">Seeds until you stop it</p>}
        </fieldset>
      </fieldset>
    </div>
  )
}
