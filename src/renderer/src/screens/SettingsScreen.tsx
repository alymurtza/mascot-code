import { useEffect, useState, type JSX } from 'react'
import { describeRule, TYPES } from '@shared/rules'
import {
  COLOURS,
  isSpecial,
  SPECIAL,
  type Palette,
  type Rule,
  type Settings,
  type Special
} from '@shared/settings'
import { api, flatpak, platform } from '../bridge'
import { useNow } from '../clock'
import { clock, fitPath, shortPath } from '../format'
import { Icon } from '../icons'
import { report, set, toast, useApp } from '../store'
import { paletteInUse, THEMES } from '../theme'
import { TorrentSettings } from '../components/TorrentSettings'
import { RunAtOnceInput } from './QueueScreen'
import { Choice, Order, Pick, Row, Switch } from '../components/ui'

/** A fresh id for a new rule. */
const newRuleId = (): string => Math.random().toString(36).slice(2)

const save = (patch: Partial<Settings>): void => void api.updateSettings(patch).catch(report)

function RuleEditor({
  rule,
  onDone
}: {
  rule: Rule
  onDone: (rule: Rule | null) => void
}): JSX.Element {
  const [draft, setDraft] = useState(rule)
  return (
    <div className="seedbox rule-edit">
      <div className="field">
        <span className="lab">When</span>
        <Choice
          label="Rule matches"
          value={draft.match}
          options={[
            ['type', 'File type'],
            ['extension', 'File ends in'],
            ['name', 'Name contains'],
            ['site', 'Link is from']
          ]}
          onChange={(match) =>
            setDraft({ ...draft, match, value: match === 'type' ? 'Videos' : '' })
          }
        />
        {draft.match === 'type' ? (
          <Pick
            label="File type"
            value={draft.value}
            width={160}
            options={Object.keys(TYPES).map((t) => [t, t])}
            onChange={(value) => setDraft({ ...draft, value })}
          />
        ) : (
          <input
            className="inp"
            style={{ width: 200 }}
            aria-label={
              draft.match === 'extension' ? 'Extensions' : draft.match === 'name' ? 'Name' : 'Site'
            }
            placeholder={
              draft.match === 'extension'
                ? 'iso, img'
                : draft.match === 'name'
                  ? 'S01E, or report-*.pdf'
                  : 'example.com'
            }
            value={draft.value}
            onChange={(e) => setDraft({ ...draft, value: e.target.value })}
          />
        )}
      </div>
      <div className="field">
        <span className="lab">Save to</span>
        <input
          className="inp"
          style={{ flex: 1, minWidth: 160 }}
          aria-label="Folder"
          value={draft.folder}
          readOnly
        />
        <button
          className="btn"
          type="button"
          onClick={() =>
            void api.chooseFolder(draft.folder).then((f) => f && setDraft({ ...draft, folder: f }))
          }
        >
          Browse…
        </button>
      </div>
      <div className="field">
        <span className="lab">Rename to</span>
        <input
          className="inp"
          style={{ flex: 1, minWidth: 160 }}
          aria-label="Rename pattern"
          placeholder="Keep the file’s own name"
          value={draft.rename ?? ''}
          onChange={(e) => setDraft({ ...draft, rename: e.target.value || undefined })}
        />
        <span className="muted" style={{ fontSize: 12.5 }}>
          {'{name} {ext} {date} {site}'}
        </span>
      </div>
      <div className="inline">
        <button
          className="btn primary"
          type="button"
          disabled={!draft.value.trim() || !draft.folder}
          onClick={() => onDone(draft)}
        >
          Save rule
        </button>
        <button className="btn" type="button" onClick={() => onDone(null)}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function Rules(): JSX.Element {
  const settings = useApp((s) => s.settings)
  const [editing, setEditing] = useState<string | null>(null)
  const rules = settings.rules
  const put = (next: Rule[]): void => save({ rules: next })
  return (
    <div className="rules-box" aria-label="Folder & name rules" role="group">
      <Row
        label="Folder & name rules"
        hint={
          rules.length === 0 && editing !== 'new'
            ? `No rules. Everything goes to ${fitPath(settings.folder, 40)}`
            : undefined
        }
      >
        {editing !== 'new' && (
          <button className="btn" type="button" onClick={() => setEditing('new')}>
            <Icon.plus />
            Add rule
          </button>
        )}
      </Row>
      {rules.map((r, i) =>
        editing === r.id ? (
          <RuleEditor
            key={r.id}
            rule={r}
            onDone={(next) => (
              next && put(rules.map((x) => (x.id === r.id ? next : x))),
              setEditing(null)
            )}
          />
        ) : (
          <Row
            key={r.id}
            sub
            label={describeRule(r)}
            hint={`Save to ${fitPath(r.folder, 50)}${r.rename ? `, rename to “${r.rename}”` : ''}`}
          >
            <Order
              name={describeRule(r)}
              first={i === 0}
              last={i === rules.length - 1}
              move={(by) => {
                const next = [...rules]
                ;[next[i], next[i + by]] = [next[i + by], next[i]]
                put(next)
              }}
            />
            <button className="btn ghost small" type="button" onClick={() => setEditing(r.id)}>
              Edit
            </button>
            <button
              className="btn ghost small danger-t"
              type="button"
              onClick={() => put(rules.filter((x) => x.id !== r.id))}
            >
              Delete
            </button>
          </Row>
        )
      )}
      {editing === 'new' && (
        <RuleEditor
          rule={{ id: newRuleId(), match: 'type', value: 'Videos', folder: settings.folder }}
          onDone={(next) => (next && put([...rules, next]), setEditing(null))}
        />
      )}
    </div>
  )
}

/** "5 minutes ago", "3 hours ago", "2 days ago". */
function ago(ms: number): string {
  const m = Math.round(ms / 60_000)
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`
  const d = Math.round(h / 24)
  return `${d} day${d === 1 ? '' : 's'} ago`
}

function ExtensionStatus(): JSX.Element {
  const now = useNow(5_000)
  const [seen, setSeen] = useState(0)
  const [installed, setInstalled] = useState<'yes' | 'no' | 'unknown'>('unknown')
  useEffect(() => {
    void api.extensionSeen().then(setSeen)
    void api.extensionInstalled().then(setInstalled)
  }, [now])
  const recently = seen > 0 && now - seen < 5 * 60_000
  // Found in a browser, or (when no browser's folders can be read) it has made contact before.
  const added = installed === 'yes' || (installed === 'unknown' && seen > 0)
  // It just made contact: it's there, whichever browser it's in.
  const hint = recently
    ? 'Connected'
    : added
      ? `Added to your browser${seen > 0 ? `. Last connected ${ago(now - seen)}` : ''}`
      : seen > 0
        ? 'Not added to your browser'
        : 'Not connected. Add it to send downloads here'
  return (
    <Row label="Browser extension" hint={<span className={recently ? 'ok-txt' : ''}>{hint}</span>}>
      {!recently && !added && (
        <button
          className="btn primary"
          type="button"
          onClick={() => void api.openExtensionStore().catch(report)}
        >
          Add to browser
        </button>
      )}
    </Row>
  )
}

/** Light or dark, and the theme: its colours, or (once unlocked) a special theme. */
function ThemePicker(): JSX.Element {
  const settings = useApp((s) => s.settings)
  const current = paletteInUse(settings)
  const special = isSpecial(current)
  const dark = special ? SPECIAL[current as Special] === 'dark' : current.endsWith('-dark')
  const colour = special ? current : current.replace(/-(light|dark)$/, '')
  const mode = dark ? 'dark' : 'light'
  const dot = (key: Palette): JSX.Element => (
    <i className="ddot" style={{ background: THEMES[key].tokens['accent'] }} />
  )
  const options: [string, JSX.Element][] = COLOURS.map((c) => {
    const key: Palette = `${c}-${mode}`
    return [
      c,
      <>
        {dot(key)}
        {THEMES[key].name}
      </>
    ]
  })
  if (settings.specialThemes)
    // Only the special themes for the side chosen above.
    for (const key of (Object.keys(SPECIAL) as Special[]).filter((k) => SPECIAL[k] === mode))
      options.push([
        key,
        <>
          {dot(key)}
          {THEMES[key].name}
        </>
      ])
  return (
    <>
      <Row label="Light or dark">
        <Choice
          label="Light or dark"
          value={mode}
          options={[
            ['light', 'Light'],
            ['dark', 'Dark']
          ]}
          // A special theme is one side only: switching sides goes to Cream, the default, there.
          onChange={(m) =>
            // Clicking the side already in use keeps the theme as it is.
            m !== mode && save({ palette: `${special ? 'cream' : colour}-${m}` as Palette })
          }
        />
      </Row>
      <Row label="Theme">
        <Pick
          label="Theme"
          value={colour}
          width={200}
          options={options}
          onChange={(c) =>
            save({ palette: (isSpecial(c as Palette) ? c : `${c}-${mode}`) as Palette })
          }
        />
      </Row>
      {special && (
        <Row label="Animated background" sub>
          <Switch
            checked={settings.animateBackdrop}
            label="Animated backgrounds"
            onChange={(animateBackdrop) => save({ animateBackdrop })}
          />
        </Row>
      )}
    </>
  )
}

/** This version, automatic updates, and the open-source licences. */
function refusedText(next?: string): string {
  return `${next ? `Mascot ${next}` : 'The new version'} couldn’t be confirmed as a real Mascot update, so it won’t be installed.`
}

function UpdatesCard({ version }: { version: string }): JSX.Element {
  const settings = useApp((s) => s.settings)
  const update = useApp((s) => s.update)
  const [asking, setAsking] = useState(false)
  const status = asking ? 'checking' : (update?.status ?? 'idle')
  /** Check for updates, then say what was found. */
  const check = async (): Promise<void> => {
    setAsking(true)
    try {
      await api.checkForUpdates()
      const found = await api.updateState()
      toast(
        found.status === 'current'
          ? `You have the latest version (${found.version}).`
          : found.status === 'available'
            ? `Mascot ${found.next} is available.`
            : found.status === 'downloading'
              ? `Mascot ${found.next} is available. Downloading it now.`
              : found.status === 'ready'
                ? `Mascot ${found.next} is ready to install.`
                : found.refused
                  ? refusedText(found.next)
                  : 'Couldn’t check for updates. Check your internet connection and try again.'
      )
    } catch (error) {
      report(error)
    } finally {
      setAsking(false)
    }
  }
  const line =
    status === 'unsupported'
      ? update?.store
        ? `Mascot gets new versions from ${update.store}.`
        : platform === 'darwin'
          ? 'Updates come as new downloads from the website on this Mac.'
          : 'Updates work in the installed app.'
      : status === 'checking'
        ? 'Looking for a new version…'
        : status === 'available'
          ? `Mascot ${update?.next} is available.`
          : status === 'downloading'
            ? `Downloading Mascot ${update?.next ?? ''}${update?.percent ? ` (${update.percent}%)` : ''}…`
            : status === 'ready'
              ? `Mascot ${update?.next} is ready to install.`
              : status === 'current'
                ? `You have the latest version.${update?.checkedAt ? ` Checked at ${clock(update.checkedAt)}.` : ''}`
                : status === 'error'
                  ? update?.refused
                    ? refusedText(update.next)
                    : 'Couldn’t check for updates. Check your internet connection and try again.'
                  : ''
  return (
    <>
      <Row
        label={
          <>
            Mascot <span className="num">{version}</span>
          </>
        }
        hint={
          line && (
            <span className="update-line" aria-live="polite">
              {line}
            </span>
          )
        }
      >
        {status === 'ready' ? (
          <button className="btn primary" type="button" onClick={() => void api.installUpdate()}>
            Restart to update
          </button>
        ) : status === 'available' ? (
          <button
            className="btn primary"
            type="button"
            onClick={() => void api.downloadUpdate().catch(report)}
          >
            Download update
          </button>
        ) : (
          <button
            className="btn"
            type="button"
            disabled={status === 'unsupported' || status === 'checking' || status === 'downloading'}
            onClick={() => void check()}
          >
            {status === 'checking' ? 'Checking…' : 'Check for updates'}
          </button>
        )}
      </Row>
      <Row label="Download updates by itself">
        <Switch
          checked={settings.autoUpdate}
          label="Download updates by itself"
          onChange={(autoUpdate) => save({ autoUpdate })}
        />
      </Row>
      <Row label="Open-source licences">
        <button
          className="btn"
          type="button"
          aria-label="Open-source licences"
          onClick={() => void api.openLicenses().catch(report)}
        >
          Show
        </button>
      </Row>
    </>
  )
}

export function SettingsScreen(): JSX.Element {
  const { settings, version } = useApp()
  const [minMb, setMinMb] = useState(String(Math.round(settings.browserMinBytes / 1024 ** 2)))
  const [chosen, setChosen] = useState<SettingsTab>('general')
  // A tab asked for from outside shows until another is picked.
  const asked = useApp((s) => s.settingsTab)
  const tab = asked ?? chosen
  // Leaving Settings forgets it: the next visit opens on General as usual.
  useEffect(() => () => set({ settingsTab: null }), [])
  const setTab = (id: SettingsTab): void => {
    setChosen(id)
    if (asked) set({ settingsTab: null })
  }
  const signInWord = platform === 'darwin' ? 'Mac' : 'Windows'
  return (
    <div className="settings-col">
      <div className="head">
        <div>
          <h2>Settings</h2>
        </div>
      </div>
      <div className="tabs" role="tablist" aria-label="Settings">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="panel2" role="tabpanel" aria-label={TABS.find(([id]) => id === tab)?.[1]}>
        {tab === 'general' && (
          <>
            <Row label="When I close the window">
              <Choice
                label="When I close the window"
                value={settings.closeAction}
                options={[
                  ['tray', 'Keep running in the tray'],
                  ['quit', 'Quit']
                ]}
                onChange={(closeAction) => save({ closeAction })}
              />
            </Row>
            {platform !== 'linux' && (
              <Row label={`Start in the tray when I sign in to ${signInWord}`}>
                <Switch
                  checked={settings.openAtLogin}
                  label="Start Mascot when I sign in"
                  onChange={(openAtLogin) => save({ openAtLogin })}
                />
              </Row>
            )}
            <Row label="Tray icon">
              <Choice
                label="Tray icon"
                value={settings.trayIcon}
                options={[
                  ['speed', 'Speed'],
                  ['icon', 'Mascot']
                ]}
                onChange={(trayIcon) => save({ trayIcon })}
              />
            </Row>
            <Row label="Show progress on the taskbar button">
              <Switch
                checked={settings.taskbarBadge}
                label="Show progress on the taskbar button"
                onChange={(taskbarBadge) => save({ taskbarBadge })}
              />
            </Row>
            <Row label="Units">
              <Pick
                label="Units"
                value={
                  settings.speedUnit === 'bytes' ? 'bytes' : settings.sizeInBits ? 'bits' : 'mixed'
                }
                width={180}
                options={[
                  ['bytes', 'MB/s and MB'],
                  ['mixed', 'Mbps and MB'],
                  ['bits', 'Mbps and Mb']
                ]}
                onChange={(u) =>
                  save({ speedUnit: u === 'bytes' ? 'bytes' : 'bits', sizeInBits: u === 'bits' })
                }
              />
            </Row>
          </>
        )}
        {tab === 'theme' && <ThemePicker />}
        {tab === 'downloads' && (
          <>
            <Row label="Save to">
              <input
                className="inp path"
                readOnly
                aria-label="Download folder"
                value={shortPath(settings.folder)}
                title={settings.folder}
              />
              <button
                className="btn"
                type="button"
                onClick={() =>
                  void api.chooseFolder(settings.folder).then((f) => f && save({ folder: f }))
                }
              >
                Browse…
              </button>
            </Row>
            <Row label="Run at once">
              {!settings.runAtOnceUnlimited && (
                <span className="stepper">
                  <button
                    type="button"
                    aria-label="Fewer at once"
                    disabled={settings.runAtOnce <= 1}
                    onClick={() => save({ runAtOnce: settings.runAtOnce - 1 })}
                  >
                    −
                  </button>
                  <RunAtOnceInput value={settings.runAtOnce} />
                  <button
                    type="button"
                    aria-label="More at once"
                    onClick={() => save({ runAtOnce: settings.runAtOnce + 1 })}
                  >
                    +
                  </button>
                </span>
              )}
              <span className="field-pair">
                <Switch
                  checked={settings.runAtOnceUnlimited}
                  label="No limit"
                  onChange={(runAtOnceUnlimited) => save({ runAtOnceUnlimited })}
                />
                <span>No limit</span>
              </span>
            </Row>
            {!flatpak && (
              <Row
                label="When all finish"
                hint={
                  settings.afterAll === 'shutdown' || settings.afterAll === 'sleep'
                    ? 'You get 60 seconds to cancel first'
                    : undefined
                }
              >
                <Pick
                  label="When all downloads finish"
                  value={settings.afterAll}
                  width={180}
                  options={[
                    ['nothing', 'Nothing'],
                    ['sleep', 'Sleep'],
                    ['shutdown', 'Shut down']
                  ]}
                  onChange={(afterAll) => save({ afterAll })}
                />
              </Row>
            )}
            <Row label="When a download finishes">
              <Pick
                label="When a download finishes"
                value={settings.notifyFinished ? 'notify' : 'nothing'}
                width={180}
                options={[
                  ['notify', 'Notify me'],
                  ['nothing', 'Do nothing']
                ]}
                onChange={(v) => save({ notifyFinished: v === 'notify' })}
              />
            </Row>
            <Rules />
          </>
        )}
        {tab === 'torrents' && <TorrentSettings />}
        {tab === 'browser' && (
          <>
            <ExtensionStatus />
            <Row label="Leave small files to the browser">
              <Switch
                checked={settings.browserKeepSmall}
                label="Leave small files to the browser"
                onChange={(browserKeepSmall) => save({ browserKeepSmall })}
              />
            </Row>
            {settings.browserKeepSmall && (
              <Row label="Files smaller than" sub>
                <input
                  className="inp num short"
                  aria-label="Minimum size in MB"
                  value={minMb}
                  onChange={(e) => setMinMb(e.target.value)}
                  onBlur={() =>
                    save({ browserMinBytes: Math.max(1, Number(minMb) || 1) * 1024 ** 2 })
                  }
                />
                <span className="muted">MB stay in the browser</span>
              </Row>
            )}
          </>
        )}
        {tab === 'updates' && <UpdatesCard version={version} />}
        {tab === 'log' && (
          <Row
            label="Log"
            hint="Helps find out what went wrong. It stays on this computer and leaves out links, file names and folders"
          >
            <button className="btn" type="button" onClick={() => void api.showLog().catch(report)}>
              Show log
            </button>
          </Row>
        )}
      </div>
    </div>
  )
}

type SettingsTab = 'general' | 'theme' | 'downloads' | 'torrents' | 'browser' | 'updates' | 'log'
const TABS: [SettingsTab, string][] = [
  ['general', 'General'],
  ['theme', 'Theme'],
  ['downloads', 'Downloads'],
  ['torrents', 'Torrents'],
  ['browser', 'Browser extension'],
  ['updates', 'Updates'],
  ['log', 'Log']
]
