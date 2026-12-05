import { BlockList, isIP } from 'node:net'

/** Why a torrent can't be used, if its names aren't safe. It can ask for paths like
 * "../report.pdf", which would write over the user's other files, or hide what a file is. */
export function unsafeNames(
  name: string,
  paths: string[],
  platform: string = process.platform
): string | undefined {
  if (!staysInside(name, paths, platform))
    return 'This torrent isn’t safe: it tries to save outside its own folder'
  // These reverse the text after them ("gpj.exe" reads as "exe.jpg"). Arabic and Hebrew names
  // don't need them: they use other marks, which are fine.
  if ([name, ...paths].some((n) => /[‪-‮⁦-⁩]/.test(n)))
    return 'This torrent isn’t safe: it hides what its files really are'
  return undefined
}

/** Whether everything in a torrent is saved inside its own folder (or as its own file). */
export function staysInside(
  name: string,
  paths: string[],
  platform: string = process.platform
): boolean {
  // Windows reads "file.txt::$DATA" as file.txt itself.
  const bad = platform === 'win32' ? /[\\/:]/ : /[\\/]/
  if (!name || /^[. ]+$/.test(name) || bad.test(name)) return false
  return paths.every((path) => {
    const [first, ...rest] = path.split(/[\\/]/)
    return first === name && rest.every((p) => p && !/^[. ]+$/.test(p) && !bad.test(p))
  })
}

/** Kept apart: in one list, the rule for IPv4 written as IPv6 would match every IPv4 address. */
const PRIVATE = { ipv4: new BlockList(), ipv6: new BlockList() }
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16]
] as const)
  PRIVATE.ipv4.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [
  ['::', 127],
  ['::ffff:0:0', 96],
  ['fc00::', 7],
  ['fe80::', 10]
] as const)
  PRIVATE.ipv6.addSubnet(net, bits, 'ipv6')

/** Whether a tracker may be asked. A torrent could name a router or another device at home as
 * its web tracker, to have Mascot send it commands.
 * shortcut: goes by the address written in the link, not what a name looks up to; check the
 * looked-up address too if trackers ever go through Mascot's own connections. */
export function trackerAllowed(link: string): boolean {
  if (!/^https?:/i.test(link)) return /^udp:/i.test(link)
  if (!URL.canParse(link)) return false
  const host = new URL(link).hostname.replace(/^\[|\]$|\.$/g, '')
  const kind = isIP(host)
  const family = kind === 6 ? 'ipv6' : 'ipv4'
  if (kind) return !PRIVATE[family].check(host, family)
  return host.includes('.') && !/\.(local|localhost|internal|lan|home|home\.arpa)$/i.test(host)
}
