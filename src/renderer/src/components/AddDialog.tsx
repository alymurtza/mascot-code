import { useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react'
import { groupNameFor, groupsOf } from '@shared/group'
import { detectAlgorithm } from '@shared/checksum'
import type { AddRequest, LinkInfo } from '@shared/download'
import type { TorrentInfo, TorrentSource } from '@shared/torrent'
import { describeRule, matchRule, renameWith } from '@shared/rules'
import { api } from '../bridge'
import { inAnHour } from '../clock'
import { fileTag, fitPath, size } from '../format'
import { Icon } from '../icons'
import { closeAdding, hideAdding, inAddWindow, report, toast, useApp } from '../store'
import { addOne, inBackground } from '../adding'
import { Choice, Pick, Sheet, Switch } from './ui'
import { MascotFace } from './TitleBar'

type When = 'queue' | 'at'
/** The file's name from its link. */
const nameIn = (link: string): string => {
  if (/^magnet:/i.test(link)) return new URLSearchParams(link.slice(8)).get('dn') ?? 'Torrent'
  try {
    return decodeURIComponent(new URL(link).pathname.split('/').pop() || '') || link
  } catch {
    return link
  }
}
const hostOf = (link: string): string => {
  try {
    return new URL(link).host
  } catch {
    return ''
  }
}

/** Web and magnet links in some text, one each, in order. */
export function parseLinks(text: string): string[] {
  const found = text.match(/(https?:\/\/[^\s"'<>]+|magnet:\?[^\s"'<>]+)/gi) ?? []
  return [...new Set(found.map((l) => l.replace(/[),.;]+$/, '')))]
}

const ALGORITHM_NAMES = { md5: 'MD5', sha1: 'SHA-1', sha256: 'SHA-256' }

export function AddDialog(): JSX.Element | null {
  const adding = useApp((s) => s.adding)
  if (!adding) return null
  return (
    <AddSheet
      key={adding.seq ?? 0}
      initial={adding.url}
      torrentFile={adding.torrentFile}
      headers={adding.headers}
    />
  )
}

const cleanError = (e: unknown): string =>
  String((e as Error)?.message ?? e).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

function AddSheet({
  initial,
  torrentFile,
  headers: givenHeaders
}: {
  initial?: string
  torrentFile?: string
  /** From the browser: the page's cookies and address, when the server needs them. */
  headers?: Record<string, string>
}): JSX.Element {
  const { settings } = useApp()
  /** The links box: one link, or many (one per line, or pasted with other text). */
  const [text, setText] = useState(initial ?? '')
  const found = useMemo(() => parseLinks(text), [text])
  const mode: 'one' | 'many' = found.length > 1 ? 'many' : 'one'
  const url = found[0] ?? text.trim()
  /** The name typed for the file, for the link it was typed for. */
  const [typedName, setTypedName] = useState<{ link: string; value: string } | null>(null)
  /** What checking the link found, for the link it was checked for. */
  const [checked, setChecked] = useState<{ link: string; info?: LinkInfo; error?: string } | null>(
    null
  )
  const [mirrors, setMirrors] = useState<string[]>([])
  const [checksum, setChecksum] = useState('')
  const [folder, setFolder] = useState<string | null>(null)
  /** The group it goes in: none, a new one (many links; named this, '' for the suggested name)
   * or one already in the list (its id). Unset: a new group for many links, none for one. */
  const [groupPick, setGroupPick] = useState<string | null>(null)
  const [groupName, setGroupName] = useState('')
  const existingGroups = [...groupsOf(useApp((s) => s.downloads)).entries()].map(([id, list]) => ({
    id,
    name: list[0].group!.name
  }))
  const [when, setWhen] = useState<When>('queue')
  const [at, setAt] = useState(inAnHour)
  const [perNetwork, setPerNetwork] = useState<'auto' | number>('auto')
  const [more, setMore] = useState(true)
  const [busy, setBusy] = useState(false)
  /** What's in the torrent, for the source it was read from. */
  const [torrent, setTorrent] = useState<{
    key: string
    info?: TorrentInfo
    error?: string
  } | null>(null)
  const [skipped, setSkipped] = useState<Set<number>>(new Set())
  /** They belong to the link they came with, not to one typed over it. */
  const headers = url.trim() === initial?.trim() ? givenHeaders : undefined
  const close = closeAdding
  /** Downloads that came while this window was open, waiting their turn. */
  const waiting = useApp((s) => s.offers)
  const waitingLinks = waiting.filter((o) => o.url && !o.torrentFile)
  const currentLink =
    mode === 'one' && !torrentFile && /^(https?:\/\/|magnet:\?)/i.test(url.trim()) ? url.trim() : ''
  const canAddAll = waitingLinks.length > 0
  /** Everything waiting (and this one) goes in the background, as one group. */
  const addAll = (): void => {
    const all = [
      ...(currentLink ? [{ link: currentLink, headers }] : []),
      ...waitingLinks.map((o) => ({ link: o.url!, headers: o.headers }))
    ]
    const whenValue: AddRequest['when'] = when === 'at' ? { at: new Date(at).getTime() } : when
    inBackground(
      all,
      {
        folder,
        when: whenValue,
        perNetwork,
        group:
          all.length > 1
            ? { id: crypto.randomUUID(), name: groupNameFor(all.map((a) => a.link)) }
            : undefined
      },
      true
    )
  }

  const link = url.trim()
  const isWeb = /^https?:\/\//i.test(link)
  // Look at the link once typing stops.
  useEffect(() => {
    if (mode !== 'one' || !/^https?:\/\/[^/\s]+/i.test(link)) return
    let live = true
    const timer = setTimeout(() => {
      api.checkLink(link, headers).then(
        (info) => live && setChecked({ link, info }),
        (e) =>
          live &&
          setChecked({
            link,
            error: String(e?.message ?? e).replace(
              /^Error invoking remote method '[^']+': (Error: )?/,
              ''
            )
          })
      )
    }, 400)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [link, mode, headers])
  // With many links, look at each web link too: its size, or why it can't be downloaded.
  const [looked, setLooked] = useState<Record<string, { size?: number; error?: string }>>({})
  const manyKey = mode === 'many' ? found.join('\n') : ''
  useEffect(() => {
    if (!manyKey) return
    let live = true
    const timer = setTimeout(() => {
      // shortcut: checks the first 50 links only, enough for a pasted list; page it if lists grow.
      for (const l of manyKey.split('\n').slice(0, 50)) {
        if (!/^https?:\/\//i.test(l)) continue
        api.checkLink(l, headers).then(
          (info) => live && setLooked((m) => ({ ...m, [l]: { size: info.size } })),
          (e) => live && setLooked((m) => ({ ...m, [l]: { error: cleanError(e) } }))
        )
      }
    }, 400)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [manyKey, headers])
  const torrentSource: TorrentSource | null = torrentFile
    ? { file: torrentFile }
    : mode === 'one' && /^magnet:\?/i.test(link)
      ? { magnet: link }
      : null
  const torrentKey = torrentFile ? 'file' : link
  // Read the torrent's file list.
  useEffect(() => {
    if (!torrentSource) return
    let live = true
    api.torrentInfo(torrentSource).then(
      (info) => live && setTorrent({ key: torrentKey, info }),
      (e) => live && setTorrent({ key: torrentKey, error: cleanError(e) })
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [torrentKey, mode])
  const torrentNow = torrentSource && torrent?.key === torrentKey ? torrent : null
  const current = checked?.link === link ? checked : null
  const info = current?.info ?? null
  const checkError = current?.error ?? ''
  const checking = mode === 'one' && /^https?:\/\/[^/\s]+/i.test(link) && !current

  const rule = torrentSource
    ? matchRule(settings.rules, torrentNow?.info?.name ?? '', link, {
        torrent: true,
        page: headers?.referer
      })
    : mode === 'one' && info
      ? matchRule(settings.rules, info.name, link, { page: headers?.referer })
      : undefined
  const folderShown = folder ?? rule?.folder ?? settings.folder
  const suggestedName = info ? renameWith(rule?.rename, info.name, link) : ''
  const nameShown = typedName?.link === link ? typedName.value : suggestedName
  const links = found
  const torrents = links.filter((l) => l.startsWith('magnet:')).length
  const algorithm = checksum.trim() ? detectAlgorithm(checksum) : undefined

  const submit = async (): Promise<void> => {
    const whenValue: AddRequest['when'] = when === 'at' ? { at: new Date(at).getTime() } : when
    setBusy(true)
    try {
      if (torrentSource) {
        const info = torrentNow?.info ?? (await api.torrentInfo(torrentSource))
        const files = info.files.map((_, i) => i).filter((i) => !skipped.has(i))
        if (files.length === 0) throw new Error('Choose at least one file')
        const note = await addOne(
          {
            url:
              'magnet' in torrentSource
                ? torrentSource.magnet
                : `magnet:?xt=urn:btih:${info.infoHash}`,
            folder: folderShown,
            when: whenValue,
            torrent: { source: torrentSource, info, files }
          },
          undefined
        )
        if (note !== null) {
          close()
          if (note.text) toast(note.text)
        }
      } else if (mode === 'one') {
        const pickedGroup =
          existingGroups.find((g) => g.id === groupPick) ??
          (groupPick === 'new'
            ? { id: crypto.randomUUID(), name: groupName.trim() || groupNameFor([link]) }
            : undefined)
        if (!isWeb && !/^magnet:/i.test(link))
          throw new Error('Paste a web link (http or https) or a magnet link')
        const checked = info ?? (isWeb ? await api.checkLink(link, headers) : undefined)
        const typed = typedName?.link === link ? typedName.value.trim() : ''
        const name = typed || (checked ? renameWith(rule?.rename, checked.name, link) : undefined)
        const note = await addOne(
          {
            url: link,
            name,
            folder: folderShown,
            checksum: algorithm ? { algorithm, expected: checksum.trim() } : undefined,
            mirrors: mirrors.map((m) => m.trim()).filter(Boolean),
            when: whenValue,
            perNetwork,
            headers,
            group: pickedGroup
          },
          checked
        )
        if (note !== null) {
          close()
          if (note.text) toast(note.text)
        }
      } else {
        // The links are checked and added in the background; a panel shows how it goes.
        const choice = groupPick ?? 'new'
        const group =
          existingGroups.find((g) => g.id === choice) ??
          (choice === 'new' && links.length > 1
            ? { id: crypto.randomUUID(), name: groupName.trim() || groupNameFor(links) }
            : undefined)
        inBackground(links, { folder, when: whenValue, perNetwork, group })
      }
    } catch (error) {
      report(error)
    } finally {
      setBusy(false)
    }
  }

  const canAdd = torrentSource
    ? !busy && !torrentNow?.error
    : mode === 'one'
      ? (isWeb || /^magnet:/i.test(link)) && !busy
      : links.length > 0 && !busy
  const fileCount = torrentNow?.info?.files.length ?? 0
  // The window grows and shrinks with what it shows, so there's no empty space under it.
  const body = useRef<HTMLDivElement>(null)
  const fitted = useRef(0)
  useLayoutEffect(() => {
    const box = body.current
    const sheet = box?.parentElement
    if (!inAddWindow || !box || !sheet) return
    const last = box.lastElementChild?.getBoundingClientRect()
    const top = box.getBoundingClientRect().top - box.scrollTop
    const content = (last ? last.bottom - top : 0) + 16
    const height = Math.ceil(sheet.scrollHeight - box.clientHeight + content)
    if (Math.abs(height - fitted.current) < 2) return
    fitted.current = height
    void api.fitAddWindow(height).catch(() => {})
  })
  const folders = [
    ...new Set([folderShown, settings.folder, ...settings.rules.map((r) => r.folder)])
  ]
  return (
    <Sheet
      title="Add download"
      icon={inAddWindow && <MascotFace />}
      id="addT"
      className="add-sheet"
      // Closing the window puts the link aside to add later; Cancel drops it.
      onClose={hideAdding}
    >
      <div className="mbody" ref={body}>
        {waiting.length > 0 && (
          <div className="selbar" role="region" aria-label="Waiting downloads">
            <span>
              {waiting.length === 1
                ? '1 more download from your browser is waiting'
                : `${waiting.length} more downloads from your browser are waiting`}
            </span>
            {canAddAll && (
              <button className="btn primary" type="button" onClick={addAll}>
                Add all {waiting.length + (currentLink ? 1 : 0)}
              </button>
            )}
          </div>
        )}
        {!torrentFile && (
          <>
            <textarea
              className="inp links"
              aria-label="Links"
              autoFocus
              spellCheck={false}
              wrap="off"
              rows={Math.min(6, Math.max(2, text.split('\n').length))}
              placeholder="Paste a link or a magnet link. Many links work too, one per line"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && mode === 'one' && canAdd) {
                  e.preventDefault()
                  void submit()
                }
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                const file = e.dataTransfer.files[0]
                if (!file) return
                e.preventDefault()
                void file.text().then((t) => setText((m) => (m.trim() ? m + '\n' : '') + t))
              }}
            />
            <div className="hint2">Or drop a list of links here</div>
          </>
        )}
        {mode === 'one' && checking && (
          <div className="pv">
            <span className="spin" aria-hidden />
            <span className="muted">Checking the link…</span>
          </div>
        )}
        {mode === 'one' && checkError && (
          <div className="pv">
            <span className="err-txt">{checkError}</span>
          </div>
        )}
        {mode === 'one' && info && (
          <div className="pv one">
            <span className="ft">{fileTag(nameShown || info.name)}</span>
            <div className="pv-main">
              <input
                className="inp nm"
                aria-label="Save as"
                value={nameShown}
                spellCheck={false}
                onChange={(e) => setTypedName({ link, value: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && canAdd && void submit()}
              />
              <div className="meta">
                <span className="num">{size(info.size)}</span>
                <span>From {hostOf(link)}</span>
                {!info.ranged && <span>The server sends it in one piece</span>}
              </div>
            </div>
          </div>
        )}
        {torrentSource && !torrentNow && (
          <div className="pv">
            <span className="spin" aria-hidden />
            <span className="muted">Looking for the torrent’s files…</span>
          </div>
        )}
        {torrentNow?.error && (
          <div className="pv">
            <span className="err-txt">{torrentNow.error}</span>
          </div>
        )}
        {torrentNow?.info && (
          <div className="pv tor">
            <div className="pv-head">
              <span className="name">{torrentNow.info.name}</span>
              <span className="muted">
                {fileCount - skipped.size} of {fileCount} files,{' '}
                {size(
                  torrentNow.info.files.reduce(
                    (sum, f, i) => sum + (skipped.has(i) ? 0 : f.length),
                    0
                  )
                )}
              </span>
              <button
                className="link"
                type="button"
                onClick={() => {
                  const none = skipped.size === 0
                  setSkipped(none ? new Set(torrentNow.info!.files.map((_, i) => i)) : new Set())
                }}
              >
                {skipped.size === 0 ? 'None' : 'All'}
              </button>
            </div>
            <div className="files" role="group" aria-label="Files">
              {torrentNow.info.files.map((f, i) => (
                <label key={i} className="fr">
                  <input
                    type="checkbox"
                    checked={!skipped.has(i)}
                    onChange={() => setSkipped((s) => toggleIndex(s, i))}
                  />
                  <span className="fn">{f.path}</span>
                  <span className="num muted">{size(f.length)}</span>
                </label>
              ))}
            </div>
          </div>
        )}
        {mode === 'many' && (
          <div className="pv many">
            <div className="muted">
              {links.length} links
              {torrents > 0 &&
                `, ${links.length - torrents} file${links.length - torrents === 1 ? '' : 's'} and ${torrents} torrent${torrents === 1 ? '' : 's'}`}
            </div>
            <div className="files">
              {links.map((l) => (
                <div key={l} className={`fr${looked[l]?.error ? ' bad' : ''}`} title={l}>
                  <span className="lk">
                    {looked[l]?.error ? (
                      <Icon.x />
                    ) : /^magnet:/i.test(l) ? (
                      <Icon.magnet />
                    ) : (
                      <Icon.link />
                    )}
                  </span>
                  <span className="fn">{nameIn(l)}</span>
                  {looked[l]?.error ? (
                    <span className="err-txt">{looked[l].error}</span>
                  ) : (
                    <span className="num muted">
                      {looked[l]?.size !== undefined ? size(looked[l].size) : ''}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="frow">
          <span className="lab">Save to</span>
          <Pick
            label="Save to"
            value={folderShown}
            grow
            options={folders.map((f) => [f, <span title={f}>{fitPath(f, 64)}</span>])}
            onChange={setFolder}
          />
          <button
            className="btn"
            type="button"
            onClick={() => void api.chooseFolder(folderShown).then((f) => f && setFolder(f))}
          >
            Browse…
          </button>
        </div>
        {rule && folder === null && (
          <div className="hint2 indent">
            Set by your rule “{describeRule(rule)} → {fitPath(rule.folder)}”
          </div>
        )}
        <div className="frow">
          <span className="lab">Schedule</span>
          <Switch
            checked={when === 'at'}
            label="Schedule"
            onChange={(on) => setWhen(on ? 'at' : 'queue')}
          />
          {when === 'at' ? (
            <input
              className="inp num"
              type="datetime-local"
              aria-label="Start at"
              value={at}
              onChange={(e) => setAt(e.target.value)}
            />
          ) : (
            <span className="muted">Goes into the queue</span>
          )}
        </div>
        <div className="more">
          <button
            className="disc"
            type="button"
            aria-expanded={more}
            onClick={() => setMore(!more)}
          >
            {more ? <Icon.down /> : <Icon.chev />}
            More options
          </button>
          {more && (
            <div className="mo">
              {!torrentSource && (
                <div className="frow">
                  <span className="lab">Group</span>
                  <Pick
                    label="Group"
                    value={groupPick ?? (mode === 'many' ? 'new' : 'none')}
                    width={200}
                    options={[
                      ...(mode === 'many' ? [['new', 'A new group'] as [string, string]] : []),
                      ['none', 'No group'] as [string, string],
                      ...(mode === 'one' ? [['new', 'A new group'] as [string, string]] : []),
                      ...existingGroups.map((g) => [g.id, g.name] as [string, string])
                    ]}
                    onChange={setGroupPick}
                  />
                  {(groupPick ?? (mode === 'many' ? 'new' : 'none')) === 'new' && (
                    <input
                      className="inp"
                      aria-label="Group name"
                      placeholder={groupNameFor(mode === 'many' ? links : [link])}
                      value={groupName}
                      maxLength={200}
                      onChange={(e) => setGroupName(e.target.value)}
                    />
                  )}
                </div>
              )}
              {mode === 'one' && isWeb && (
                <>
                  <div className="frow top">
                    <span className="lab">Backup links</span>
                    <div className="mirrors">
                      {mirrors.map((m, i) => (
                        <div key={i} className="mirror">
                          <input
                            className="inp"
                            aria-label={`Backup link ${i + 1}`}
                            value={m}
                            placeholder="https://"
                            onChange={(e) =>
                              setMirrors(mirrors.map((x, k) => (k === i ? e.target.value : x)))
                            }
                          />
                          <button
                            className="btn ghost icon"
                            type="button"
                            aria-label={`Remove backup link ${i + 1}`}
                            onClick={() => setMirrors(mirrors.filter((_, k) => k !== i))}
                          >
                            <Icon.x />
                          </button>
                        </div>
                      ))}
                      <button
                        className="link"
                        type="button"
                        onClick={() => setMirrors([...mirrors, ''])}
                      >
                        <Icon.plus />
                        Add a backup link
                      </button>
                    </div>
                  </div>
                  <div className="frow">
                    <span className="lab">Checksum</span>
                    <input
                      className="inp num grow"
                      aria-label="Checksum"
                      placeholder="SHA-256, SHA-1 or MD5"
                      value={checksum}
                      onChange={(e) => setChecksum(e.target.value)}
                    />
                    {checksum.trim() &&
                      (algorithm ? (
                        <span className="muted">{ALGORITHM_NAMES[algorithm]}</span>
                      ) : (
                        <span className="err-txt">Not an MD5, SHA-1 or SHA-256 checksum</span>
                      ))}
                  </div>
                </>
              )}
              {!torrentSource && (
                <div className="frow">
                  <span className="lab">Connections</span>
                  <Choice
                    label="Connections per network"
                    value={perNetwork === 'auto' ? 'auto' : 'set'}
                    options={[
                      ['auto', 'Auto'],
                      ['set', 'Set']
                    ]}
                    onChange={(v) => setPerNetwork(v === 'auto' ? 'auto' : 16)}
                  />
                  {perNetwork !== 'auto' && (
                    <>
                      <span className="stepper">
                        <button
                          type="button"
                          aria-label="Fewer connections"
                          disabled={perNetwork <= 1}
                          onClick={() => setPerNetwork(Math.max(1, perNetwork / 2))}
                        >
                          −
                        </button>
                        <span className="num" aria-label="Connections">
                          {perNetwork}
                        </span>
                        <button
                          type="button"
                          aria-label="More connections"
                          disabled={perNetwork >= 32}
                          onClick={() => setPerNetwork(Math.min(32, perNetwork * 2))}
                        >
                          +
                        </button>
                      </span>
                      <span className="muted">per network</span>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="mf">
        <button className="btn" type="button" onClick={close}>
          Cancel
        </button>
        <button
          className="btn primary"
          type="button"
          disabled={!canAdd}
          onClick={() => void submit()}
        >
          {busy ? 'Adding…' : mode === 'one' ? 'Add download' : `Add ${links.length} downloads`}
        </button>
      </div>
    </Sheet>
  )
}

function toggleIndex(set: Set<number>, i: number): Set<number> {
  const next = new Set(set)
  if (next.has(i)) next.delete(i)
  else next.add(i)
  return next
}
