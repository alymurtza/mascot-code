/**
 * Signed updates. Each release has a `mascot-update.json`, signed on the owner's PC with an
 * offline key: the app name, the version and the SHA-512 of every download. An update is only
 * installed when that file is signed by one of the keys built into Mascot and lists the exact
 * file that was downloaded, so a release changed by anyone else (even with access to GitHub)
 * is refused.
 *
 * Either key signs updates. If one is lost or stolen, the other signs a version whose built-in
 * keys leave it out (the remaining key becomes main, with a new emergency key): once that is
 * installed, the old key is worthless.
 */
import { createHash, createPublicKey, verify } from 'node:crypto'
import { createReadStream } from 'node:fs'

export interface UpdateKey {
  /** "main" or "emergency". */
  id: string
  /** Ed25519 public key: base64 of its SPKI (DER) form. */
  publicKey: string
}

/** What gets signed. */
export interface SignedUpdate {
  app: 'Mascot'
  version: string
  /** File name → SHA-512 (base64, as in latest.yml). */
  files: Record<string, string>
}

/** The file on GitHub. `signed` is kept as text so the exact signed bytes are checked. */
export interface UpdateFile {
  signed: string
  signatures: { key: string; signature: string }[]
}

export const UPDATE_FILE = 'mascot-update.json'

/** Why an update was refused; anything else thrown means it couldn't be checked (yet). */
export class UpdateRefused extends Error {}

/** The signed details, if `text` is signed by one of `keys`; throws UpdateRefused otherwise. */
export function readSigned(text: string, keys: readonly UpdateKey[]): SignedUpdate {
  let file: UpdateFile
  try {
    file = JSON.parse(text) as UpdateFile
  } catch {
    throw new UpdateRefused('The update file isn’t readable')
  }
  if (typeof file?.signed !== 'string' || !Array.isArray(file.signatures))
    throw new UpdateRefused('The update file isn’t readable')
  const data = Buffer.from(file.signed, 'utf8')
  const good = file.signatures.some((s) => {
    const key = keys.find((k) => k.id === s?.key)
    if (!key || typeof s.signature !== 'string') return false
    try {
      const publicKey = createPublicKey({
        key: Buffer.from(key.publicKey, 'base64'),
        format: 'der',
        type: 'spki'
      })
      return verify(null, data, publicKey, Buffer.from(s.signature, 'base64'))
    } catch {
      return false
    }
  })
  if (!good) throw new UpdateRefused('The update isn’t signed by Mascot')
  const signed = JSON.parse(file.signed) as SignedUpdate
  if (signed?.app !== 'Mascot' || typeof signed.version !== 'string' || !signed.files)
    throw new UpdateRefused('The update file isn’t readable')
  return signed
}

/** a > b, for versions like 0.8.1 (a pre-release such as 0.9.0-beta.1 comes before 0.9.0). */
export function newer(a: string, b: string): boolean {
  const parts = (v: string): [number[], string] => {
    const [main, pre = ''] = v.split('+')[0].split(/-(.*)/s)
    return [main.split('.').map((n) => Number(n) || 0), pre]
  }
  const [x, xp] = parts(a)
  const [y, yp] = parts(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  if (xp === yp) return false
  if (xp === '' || yp === '') return xp === ''
  // Pre-release parts the semver way: numbers as numbers, below words; more parts is newer.
  const xs = xp.split('.')
  const ys = yp.split('.')
  for (let i = 0; i < Math.max(xs.length, ys.length); i++) {
    const [p, q] = [xs[i], ys[i]]
    if (p === undefined || q === undefined) return q === undefined
    if (p === q) continue
    const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)]
    if (pn && qn) return Number(p) > Number(q)
    if (pn !== qn) return qn
    return p > q
  }
  return false
}

/** Throws UpdateRefused unless the downloaded file (`hash`) is in the signed list for `version`,
 * which is newer than the `current` one. */
export function checkUpdate(
  text: string,
  keys: readonly UpdateKey[],
  version: string,
  hash: string,
  current: string
): void {
  const signed = readSigned(text, keys)
  if (signed.version !== version) throw new UpdateRefused('The update is for another version')
  if (!newer(version, current)) throw new UpdateRefused('The update isn’t newer than this version')
  if (!Object.values(signed.files).includes(hash))
    throw new UpdateRefused('The downloaded update isn’t the signed one')
}

/** SHA-512 of a file, base64 (the form latest.yml and the update file use). */
export function sha512Of(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512')
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('base64')))
  })
}
