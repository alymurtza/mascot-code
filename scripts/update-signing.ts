/**
 * Update signing, run by the owner on their own PC (the private keys never leave it).
 *
 *   npx tsx scripts/update-signing.ts new-key <main|emergency> <folder>
 *     Makes a key, protected by a passphrase, as <folder>/mascot-update-<name>.pem, and puts its
 *     public half in src/main/updateKeys.json (built into the next version).
 *   npx tsx scripts/update-signing.ts sign <key.pem> [<key.pem>]
 *     Signs this version's downloads in dist/ as dist/mascot-update.json (uploaded with them).
 *
 * The passphrase is asked for (hidden); when input isn't a terminal it's read from it.
 */
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  type KeyObject
} from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { extractFile } from '@electron/asar'
import {
  checkUpdate,
  sha512Of,
  UPDATE_FILE,
  type SignedUpdate,
  type UpdateFile,
  type UpdateKey
} from '../src/main/updateSignature'

const ROOT = resolve(__dirname, '..')
const KEYS = process.env['MASCOT_SIGN_KEYS'] ?? join(ROOT, 'src/main/updateKeys.json')
const DIST = process.env['MASCOT_SIGN_DIST'] ?? join(ROOT, 'dist')
/** What each release must have signed: what installed copies update from. */
const DOWNLOADS = ['Mascot-Downloader-Setup.exe', 'Mascot-Downloader-x86_64.AppImage']

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

let piped: string[] | null = null
async function ask(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    if (!piped) {
      const chunks: Buffer[] = []
      for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
      piped = Buffer.concat(chunks).toString('utf8').split(/\r?\n/)
    }
    return piped.shift() ?? ''
  }
  process.stdout.write(question)
  return new Promise((done) => {
    let text = ''
    process.stdin.setRawMode(true)
    process.stdin.resume()
    const onData = (data: Buffer): void => {
      for (const ch of data.toString('utf8')) {
        if (ch === '\r' || ch === '\n') {
          process.stdin.setRawMode(false)
          process.stdin.pause()
          process.stdin.off('data', onData)
          process.stdout.write('\n')
          return done(text)
        }
        if (ch === '\u0003') fail('\nStopped.')
        if (ch === '\u007f' || ch === '\b') text = text.slice(0, -1)
        else text += ch
      }
    }
    process.stdin.on('data', onData)
  })
}

function builtInKeys(): UpdateKey[] {
  return (JSON.parse(readFileSync(KEYS, 'utf8')) as { keys: UpdateKey[] }).keys
}

function publicText(key: KeyObject): string {
  return (key.type === 'public' ? key : createPublicKey(key))
    .export({ format: 'der', type: 'spki' })
    .toString('base64')
}

async function newKey(name: string | undefined, folder: string | undefined): Promise<void> {
  if (name !== 'main' && name !== 'emergency') fail('Name the key: main or emergency.')
  if (!folder) fail('Say which folder to keep it in (for example a USB drive).')
  const file = join(folder, `mascot-update-${name}.pem`)
  if (existsSync(file)) fail(`${file} already exists. It wasn't changed.`)
  const passphrase = await ask('Passphrase (at least 12 characters): ')
  if (passphrase.length < 12) fail('The passphrase must be at least 12 characters.')
  if ((await ask('The same passphrase again: ')) !== passphrase)
    fail('The passphrases were different.')
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  mkdirSync(folder, { recursive: true })
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8', cipher: 'aes-256-cbc', passphrase })
  writeFileSync(file, pem, { flag: 'wx', mode: 0o600 })
  const keys = builtInKeys().filter((k) => k.id !== name)
  keys.push({ id: name, publicKey: publicText(publicKey) })
  writeFileSync(KEYS, JSON.stringify({ keys }, null, 2) + '\n')
  console.log(`Saved the ${name} key as ${file}.`)
  console.log(`Its public half is now in src/main/updateKeys.json: ${publicText(publicKey)}`)
}

async function signRelease(args: string[]): Promise<void> {
  const files = args
  if (files.length === 0) fail('Give the key file (or both).')
  const keys = builtInKeys()
  const version = (
    JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }
  ).version
  const signed: SignedUpdate = { app: 'Mascot', version, files: {} }
  for (const name of DOWNLOADS) {
    const path = join(DIST, name)
    if (!existsSync(path)) fail(`${path} is missing: build ${version} first.`)
    signed.files[name] = await sha512Of(path)
  }
  // The built app must carry the keys, or it would refuse every later update.
  for (const app of ['win-unpacked', 'linux-unpacked']) {
    const asar = join(DIST, app, 'resources', 'app.asar')
    if (!existsSync(asar)) fail(`${asar} is missing: build ${version} first.`)
    const main = extractFile(asar, 'out/main/index.js').toString('utf8')
    if (keys.length === 0 || keys.some((k) => !main.includes(k.publicKey)))
      fail(`The ${app} build doesn't have the keys in src/main/updateKeys.json: build it again.`)
  }
  // The update lists (latest*.yml) must describe the same files.
  for (const list of ['latest.yml', 'latest-linux.yml']) {
    const text = readFileSync(join(DIST, list), 'utf8')
    if (!text.includes(`version: ${version}\n`)) fail(`dist/${list} isn't for ${version}.`)
    if (!Object.values(signed.files).some((hash) => text.includes(`sha512: ${hash}`)))
      fail(`dist/${list} doesn't match the files in dist/.`)
  }
  const text = JSON.stringify(signed)
  const update: UpdateFile = { signed: text, signatures: [] }
  for (const file of files) {
    const passphrase = await ask(`Passphrase for ${file}: `)
    let privateKey: KeyObject
    try {
      privateKey = createPrivateKey({ key: readFileSync(file), passphrase })
    } catch {
      fail(`That passphrase doesn't open ${file}.`)
    }
    const key = keys.find((k) => k.publicKey === publicText(privateKey))
    if (!key) fail(`${file} isn't one of the keys in src/main/updateKeys.json.`)
    update.signatures.push({
      key: key.id,
      signature: sign(null, Buffer.from(text, 'utf8'), privateKey).toString('base64')
    })
  }
  const out = JSON.stringify(update, null, 2) + '\n'
  // The same check installed copies make (as from any older version).
  for (const hash of Object.values(signed.files)) checkUpdate(out, keys, version, hash, '0.0.0')
  writeFileSync(join(DIST, UPDATE_FILE), out)
  console.log(
    `Signed ${version}: dist/${UPDATE_FILE} (${update.signatures.map((s) => s.key).join(' and ')} key).`
  )
}

const [command, ...rest] = process.argv.slice(2)
const run =
  command === 'new-key'
    ? newKey(rest[0], rest[1])
    : command === 'sign'
      ? signRelease(rest)
      : fail('Use: new-key <main|emergency> <folder>, or sign <key.pem> [<key.pem>]')
run.catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)))
