import assert from 'node:assert/strict'
import { test } from 'node:test'
import { errorText, scrub } from '../../src/main/logText'

/** Nothing here may ever reach the log. */
const SECRETS = [
  'Ali',
  'Secret',
  'secret',
  'token',
  'nas-box',
  'example',
  'holiday',
  '192.168',
  'fe80',
  '0123456789abcdef'
]

const safe = (text: string): void => {
  for (const s of SECRETS) assert.ok(!text.includes(s), `"${s}" was left in: ${text}`)
}

test('the log hides links, names, folders, addresses and torrent IDs', () => {
  const cases = [
    'GET https://user:token@example.com/Secret file.zip?token=abc failed',
    'bad link magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Secret film',
    "ENOENT: no such file or directory, open 'C:\\Users\\Ali\\Secret film (2026).mkv'",
    "EPERM: can't rename 'C:\\Users\\Ali\\a' -> 'D:\\Secret\\b c.mkv'",
    'could not open C:/Users/Ali/Secret notes.txt',
    'could not open \\\\nas-box\\share\\Secret file',
    'could not read /home/Ali/Secret film.mkv now',
    'path=/home/Ali/Secret',
    'Something called “Secret holiday” is already there',
    'Wi-Fi has no address that can reach files.example.com',
    'connect ECONNREFUSED 192.168.1.20:443',
    'connect EHOSTUNREACH fe80::1ff:fe23:4567:890a%eth0',
    'no peers for 0123456789abcdef0123456789abcdef01234567',
    'sign in as Ali.Secret@example.com',
    'couldn’t save holiday.tar.gz',
    'first line\nC:\\Users\\Ali\\Secret'
  ]
  for (const text of cases) safe(scrub(text))
})

test('a download’s own names are hidden even when nothing else gives them away', () => {
  const text = scrub('Secret holiday on nas-box went wrong', [
    'Secret holiday',
    'nas-box',
    'x',
    undefined
  ])
  safe(text)
  assert.equal(text, '[hidden] on [hidden] went wrong')
})

test('Mascot’s own words stay readable', () => {
  for (const text of [
    'The disk is full',
    'The server refused access (403)',
    'The file isn’t on the server any more (404)',
    'The connection was cut'
  ])
    assert.equal(scrub(text), text)
})

test('an error keeps its kind, code and place, and nothing private', () => {
  const error = Object.assign(
    new Error("EBUSY: busy, rename '/home/Ali/Secret film.mkv'\n    Secret line"),
    {
      code: 'EBUSY'
    }
  )
  error.stack =
    `Error: ${error.message}\n    at save (/home/Ali/Secret app/out/main/index.js:12:5)\n` +
    '    at async Engine.run (C:\\Users\\Ali\\Secret\\out\\main\\index.js:99:1)\n    at file:///home/Ali/Secret/worker.mjs:7:3'
  const text = errorText(error)
  safe(text)
  assert.match(text, /^Error EBUSY EBUSY: busy, rename \[hidden\]/)
  assert.match(text, /save index\.js:12 < Engine\.run index\.js:99 < code worker\.mjs:7$/)
  safe(errorText('failed on https://example.com/Secret'))
  safe(errorText(Object.assign(new Error('x'), { name: 'Secret name', code: '/home/Ali' })))
})
