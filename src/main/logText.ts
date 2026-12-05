/** What may be written in the log: never links, file names, folders, addresses or torrent IDs.
 * When in doubt, text is hidden. */

const HIDDEN = '[hidden]'

/** `text` with anything private hidden. `known` is private text to look for, such as the
 * download's name and folder. */
export function scrub(text: string, known: (string | undefined)[] = []): string {
  let out = text.split(/[\r\n]/, 1)[0]
  const names = [...new Set(known.filter((k): k is string => !!k && k.trim().length > 1))]
  for (const name of names.sort((a, b) => b.length - a.length)) out = out.split(name).join(HIDDEN)
  return (
    out
      // Paths and quoted text can hold spaces, so everything after one starts is hidden too.
      .replace(/(?:[A-Za-z]:[\\/]|\\\\|~[\\/]).*/, HIDDEN)
      .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|magnet:|data:|blob:).*/i, HIDDEN)
      .replace(/(^|[\s(=:,])\/.*/, `$1${HIDDEN}`)
      .replace(/(^|[\s(=:,])["'`“‘«].*/, `$1${HIDDEN}`)
      .replace(/\S+@\S+/g, HIDDEN)
      .replace(/\b[0-9a-f]{32,}\b/gi, HIDDEN)
      .replace(/\b[a-z2-7]{32}\b/gi, HIDDEN)
      // IPv6, then anything with a dot inside: IPv4, server names and file names.
      .replace(/(?:[0-9a-f]{0,4}:){2,}[0-9a-f.]*(?:%\w+)?/gi, HIDDEN)
      .replace(/[^\s()]+\.[^\s().]+/g, HIDDEN)
      .slice(0, 300)
  )
}

/** An error in a form that's safe to write: its kind, code and scrubbed message, then where in
 * Mascot's code it happened (file names only, no folders). */
export function errorText(error: unknown): string {
  if (!(error instanceof Error)) return scrub(String(error))
  const code = String((error as NodeJS.ErrnoException).code ?? '')
  const head = [
    /^\w{1,40}$/.test(error.name) ? error.name : 'Error',
    /^\w{1,60}$/.test(code) ? code : '',
    scrub(error.message)
  ]
  const frames: string[] = []
  // Only lines shaped like a place in the code: the message above them can have several lines.
  for (const line of (error.stack ?? '').split('\n')) {
    const at =
      /^\s+at (?:(?:async )?([\w$.<>]+) \()?(?:file:\/\/)?[^()]*?([\w-]+\.(?:c|m)?js):(\d+):\d+\)?$/.exec(
        line
      )
    if (at) frames.push(`${at[1] ?? 'code'} ${at[2]}:${at[3]}`)
    if (frames.length === 6) break
  }
  return head.filter(Boolean).join(' ') + (frames.length ? ` | ${frames.join(' < ')}` : '')
}
