import assert from 'node:assert/strict'
import { test } from 'node:test'
import { duration } from '../../src/renderer/src/format'

test('times never show 60 minutes or 60 seconds', () => {
  assert.equal(duration(86_399), '24 h')
  assert.equal(duration(7199), '2 h')
  assert.equal(duration(5400), '1 h 30 min')
  assert.equal(duration(119.7), '2 min 0 s')
  assert.equal(duration(59.5), '1 min 0 s')
  assert.equal(duration(0), '1 s')
  for (let s = 0; s < 90_000; s += 7.3) assert.doesNotMatch(duration(s), /\b60 (min|s)\b/)
})
