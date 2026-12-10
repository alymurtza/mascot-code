import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createPackage } from '@electron/asar'
import {
  checkUpdate,
  newer,
  sha512Of,
  UpdateRefused,
  type UpdateKey
} from '../../src/main/updateSignature'
import builtIn from '../../src/main/updateKeys.json'

function keyPair(id: string): { key: UpdateKey; sign: (text: string) => string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return {
    key: { id, publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') },
    sign: (text) => sign(null, Buffer.from(text), privateKey).toString('base64')
  }
}

function updateFile(
  signer: ReturnType<typeof keyPair>,
  id: string,
  version: string,
  hash: string
): string {
  const signed = JSON.stringify({ app: 'Mascot', version, files: { 'Setup.exe': hash } })
  return JSON.stringify({ signed, signatures: [{ key: id, signature: signer.sign(signed) }] })
}

test('only newer versions; a stolen key is replaced by a version with new keys built in', () => {
  const main = keyPair('main')
  const emergency = keyPair('emergency')
  const keys = [main.key, emergency.key]
  // The same or an older version is refused, even signed.
  refusedWith(updateFile(main, 'main', '0.8.1', 'HASH'), keys, '0.8.1', '0.8.1', /isn’t newer/)
  refusedWith(updateFile(main, 'main', '0.8.0', 'HASH'), keys, '0.8.0', '0.8.1', /isn’t newer/)
  assert.ok(
    newer('0.10.0', '0.9.9') && newer('0.9.0', '0.9.0-beta.1') && !newer('0.9.0-beta.1', '0.9.0')
  )
  // Pre-releases: numbers as numbers, below words; more parts is newer.
  assert.ok(newer('0.9.0-beta.10', '0.9.0-beta.9') && !newer('0.9.0-beta.9', '0.9.0-beta.10'))
  assert.ok(newer('0.9.0-beta', '0.9.0-alpha.5') && newer('0.9.0-beta.1.1', '0.9.0-beta.1'))
  assert.ok(newer('0.9.0-alpha', '0.9.0-1') && !newer('0.9.0-beta.2', '0.9.0-beta.2'))
  // Main is stolen: the emergency key signs 0.8.2, whose built-in keys are the emergency key
  // (now main) and a new emergency key.
  const fresh = keyPair('emergency')
  checkUpdate(updateFile(emergency, 'emergency', '0.8.2', 'HASH'), keys, '0.8.2', 'HASH', '0.8.1')
  const after = [{ ...emergency.key, id: 'main' }, fresh.key]
  // From 0.8.2 on, whatever the stolen key signs is refused; the new keys work.
  refusedWith(updateFile(main, 'main', '0.8.3', 'HASH'), after, '0.8.3', '0.8.2', /isn’t signed/)
  checkUpdate(updateFile(emergency, 'main', '0.8.3', 'HASH'), after, '0.8.3', 'HASH', '0.8.2')
  checkUpdate(updateFile(fresh, 'emergency', '0.8.3', 'HASH'), after, '0.8.3', 'HASH', '0.8.2')
})

function refusedWith(
  text: string,
  keys: UpdateKey[],
  version: string,
  current: string,
  why: RegExp
): void {
  assert.throws(
    () => checkUpdate(text, keys, version, 'HASH', current),
    (e) => e instanceof UpdateRefused && why.test(e.message)
  )
}

test('an update installs only when signed by a built-in key and listing the downloaded file', () => {
  const main = keyPair('main')
  const emergency = keyPair('emergency')
  const stranger = keyPair('main')
  const keys = [main.key, emergency.key]
  const good = updateFile(main, 'main', '0.8.1', 'HASH')
  assert.doesNotThrow(() => checkUpdate(good, keys, '0.8.1', 'HASH', '0.8.0'))
  assert.doesNotThrow(() =>
    checkUpdate(updateFile(emergency, 'emergency', '0.8.1', 'HASH'), keys, '0.8.1', 'HASH', '0.8.0')
  )
  const refused = (text: string, version = '0.8.1', hash = 'HASH'): void =>
    assert.throws(() => checkUpdate(text, keys, version, hash, '0.8.0'), UpdateRefused)
  // Someone else's key, even claiming to be "main".
  refused(updateFile(stranger, 'main', '0.8.1', 'HASH'))
  // Signed by the emergency key but labelled main: checked against main, so refused.
  refused(updateFile(emergency, 'main', '0.8.1', 'HASH'))
  // A different file, or the signature reused for another version.
  refused(good, '0.8.1', 'OTHER')
  refused(good, '0.8.2')
  // The signed text changed after signing.
  const file = JSON.parse(good) as { signed: string }
  refused(
    JSON.stringify({ ...JSON.parse(good), signed: file.signed.replace('HASH', 'EVIL') }),
    '0.8.1',
    'EVIL'
  )
  // Missing or broken files, and no keys at all.
  refused('')
  refused('{"signed": "x"}')
  refused(JSON.stringify({ signed: file.signed, signatures: [] }))
  assert.throws(() => checkUpdate(good, [], '0.8.1', 'HASH', '0.8.0'), UpdateRefused)
})

test('the built-in keys are well formed (none until the owner makes them)', () => {
  for (const key of builtIn.keys as UpdateKey[]) {
    assert.ok(['main', 'emergency'].includes(key.id))
    assert.equal(Buffer.from(key.publicKey, 'base64').length, 44)
  }
})

test('the signing script makes keys and signs a release that installed copies accept', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mascot-sign-'))
  try {
    const keysFile = join(dir, 'keys.json')
    writeFileSync(keysFile, '{"keys": []}\n')
    const dist = join(dir, 'dist')
    const env = { ...process.env, MASCOT_SIGN_KEYS: keysFile, MASCOT_SIGN_DIST: dist }
    const run = (args: string[], input: string): string =>
      execFileSync(process.execPath, ['--import', 'tsx', 'scripts/update-signing.ts', ...args], {
        env,
        input,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe']
      })
    run(['new-key', 'main', join(dir, 'usb')], 'correct horse battery\ncorrect horse battery\n')
    run(['new-key', 'emergency', join(dir, 'usb')], 'staple battery horse\nstaple battery horse\n')
    const keys = (JSON.parse(readFileSync(keysFile, 'utf8')) as { keys: UpdateKey[] }).keys
    assert.deepEqual(
      keys.map((k) => k.id),
      ['main', 'emergency']
    )
    // The private key is protected by the passphrase.
    assert.match(
      readFileSync(join(dir, 'usb', 'mascot-update-main.pem'), 'utf8'),
      /ENCRYPTED PRIVATE KEY/
    )
    // A short passphrase, or a key that already exists, is refused.
    assert.throws(() => run(['new-key', 'main', join(dir, 'other')], 'short\nshort\n'))
    assert.throws(() =>
      run(['new-key', 'main', join(dir, 'usb')], 'correct horse battery\ncorrect horse battery\n')
    )

    const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
    mkdirSync(dist, { recursive: true })
    writeFileSync(join(dist, 'Mascot-Downloader-Setup.exe'), 'windows')
    writeFileSync(join(dist, 'Mascot-Downloader-x86_64.AppImage'), 'linux')
    const exe = await sha512Of(join(dist, 'Mascot-Downloader-Setup.exe'))
    const appImage = await sha512Of(join(dist, 'Mascot-Downloader-x86_64.AppImage'))
    writeFileSync(join(dist, 'latest.yml'), `version: ${version}\nsha512: ${exe}\n`)
    writeFileSync(join(dist, 'latest-linux.yml'), `version: ${version}\nsha512: ${appImage}\n`)
    // A build without the keys isn't signed: it would refuse every later update.
    const builtWith = async (text: string): Promise<void> => {
      for (const app of ['win-unpacked', 'linux-unpacked']) {
        const folder = join(dist, app, 'src')
        mkdirSync(join(folder, 'out', 'main'), { recursive: true })
        writeFileSync(join(folder, 'out', 'main', 'index.js'), text)
        await createPackage(folder, join(dist, app, 'resources', 'app.asar'))
      }
    }
    await builtWith('const keys = []')
    assert.throws(() =>
      run(['sign', join(dir, 'usb', 'mascot-update-main.pem')], 'correct horse battery\n')
    )
    await builtWith(`const keys = ${JSON.stringify(keys)}`)
    // A wrong passphrase signs nothing.
    assert.throws(() =>
      run(['sign', join(dir, 'usb', 'mascot-update-main.pem')], 'wrong passphrase\n')
    )
    run(['sign', join(dir, 'usb', 'mascot-update-main.pem')], 'correct horse battery\n')
    const text = readFileSync(join(dist, 'mascot-update.json'), 'utf8')
    checkUpdate(text, keys, version, exe, '0.0.0')
    checkUpdate(text, keys, version, appImage, '0.0.0')
    assert.throws(() => checkUpdate(text, keys, version, 'something else', '0.0.0'), UpdateRefused)
    // A file changed after the update lists were made isn't signed.
    writeFileSync(join(dist, 'Mascot-Downloader-Setup.exe'), 'changed')
    assert.throws(() =>
      run(['sign', join(dir, 'usb', 'mascot-update-main.pem')], 'correct horse battery\n')
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
