import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  duration,
  finishedNote,
  parseTime,
  setSizeBits,
  size,
  speed,
  speedScale,
  speedShort
} from '../../src/renderer/src/format'

test('times never show 60 minutes or 60 seconds', () => {
  assert.equal(duration(86_399), '24 h')
  assert.equal(duration(7199), '2 h')
  assert.equal(duration(5400), '1 h 30 min')
  assert.equal(duration(119.7), '2 min 0 s')
  assert.equal(duration(59.5), '1 min 0 s')
  assert.equal(duration(0), '1 s')
  for (let s = 0; s < 90_000; s += 7.3) assert.doesNotMatch(duration(s), /\b60 (min|s)\b/)
})

test('sizes in megabits when chosen, like speeds in Mbps', () => {
  assert.equal(size(5 * 1024 * 1024), '5.0 MB')
  setSizeBits(true)
  try {
    assert.equal(size(5 * 1024 * 1024), '41.9 Mb')
    assert.equal(size(1_224_478_554), '9.80 Gb')
    assert.equal(size(500), '4 Kb')
  } finally {
    setSizeBits(false)
  }
  assert.equal(size(1024 ** 3), '1.00 GB')
})

test('downloaded again: the time it took counts from then, not from when it was added', () => {
  const d = { createdAt: 0, startedAt: 60_000, finishedAt: 61_000 } as never
  assert.match(finishedNote(d), /took 1 s$/)
})

test('times are typed in 24-hour form, and anything else is refused', () => {
  assert.equal(parseTime('1'), '01:00')
  assert.equal(parseTime('7:30'), '07:30')
  assert.equal(parseTime('0730'), '07:30')
  assert.equal(parseTime('23:59'), '23:59')
  for (const bad of ['24:00', '12:60', '1 pm', '', 'abc', '1:5']) assert.equal(parseTime(bad), null)
})

test('speeds and sizes step up a unit instead of growing past three digits', () => {
  const MB = 1024 * 1024
  assert.equal(speed(999 * MB, 'bytes'), '999 MB/s')
  assert.equal(speed(1000 * MB, 'bytes'), '1.0 GB/s')
  assert.equal(speed(5 * 1024 * MB, 'bytes'), '5.0 GB/s')
  assert.equal(speed(3 * 1024 ** 2 * MB, 'bytes'), '3.0 TB/s')
  assert.equal(speed(1e9 / 8, 'bits'), '1.0 Gbps')
  assert.equal(speed(2.5e12 / 8, 'bits'), '2.5 Tbps')
  assert.equal(speed(1e17, 'bytes').split(' ')[1], 'PB/s')
  assert.equal(speedShort(3.9 * MB, 'bytes'), '3.9')
  assert.equal(speedShort(2048 * MB, 'bytes'), '2.0 GB/s')
  assert.deepEqual(speedScale(2048 * MB, 'bytes'), { label: 'GB/s', per: 1024 * MB })
  assert.deepEqual(speedScale(2e9 / 8, 'bits'), { label: 'Gbps', per: 1e9 / 8 })
  assert.deepEqual(speedScale(0, 'bytes'), { label: 'MB/s', per: MB })
  // Down too: slow speeds in KB/s and B/s (Kbps, bps), nothing moving in MB/s.
  assert.equal(speed(0, 'bytes'), '0.0 MB/s')
  assert.equal(speed(0, 'bits'), '0.0 Mbps')
  assert.equal(speed(512 * 1024, 'bytes'), '512 KB/s')
  assert.equal(speed(300, 'bytes'), '300 B/s')
  assert.equal(speed(100, 'bits'), '800 bps')
  assert.equal(speed(5000, 'bits'), '40.0 Kbps')
  assert.equal(speed(0.9 * MB, 'bytes'), '922 KB/s')
  assert.equal(speedShort(300 * 1024, 'bytes'), '300 KB/s')
  assert.deepEqual(speedScale(300 * 1024, 'bytes'), { label: 'KB/s', per: 1024 })
  assert.deepEqual(speedScale(5000, 'bits'), { label: 'Kbps', per: 1000 / 8 })
  assert.equal(size(3 * 1024 ** 4), '3.00 TB')
  assert.equal(size(2 * 1024 ** 5), '2.00 PB')
  for (let b = 1; b < 1e17; b *= 3.7) {
    assert.ok(speed(b, 'bytes').split(' ')[0].length <= 5, speed(b, 'bytes'))
    assert.ok(size(b).length <= 9, size(b))
  }
})
