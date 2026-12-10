import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Download } from '../../src/shared/download'
import { sameWhereUnchanged } from '../../src/renderer/src/unchanged'

const dl = (id: string, received: number): Download =>
  ({ id, name: id, received, status: 'running' }) as unknown as Download

test('unchanged downloads keep their objects; the list is kept when nothing changed', () => {
  const before = [dl('a', 1), dl('b', 2)]
  assert.equal(sameWhereUnchanged(before, [dl('a', 1), dl('b', 2)]), before)
  const after = sameWhereUnchanged(before, [dl('a', 1), dl('b', 3)])
  assert.notEqual(after, before)
  assert.equal(after[0], before[0])
  assert.equal(after[1].received, 3)
  // Reordered or removed: a new list, objects kept.
  const moved = sameWhereUnchanged(before, [dl('b', 2), dl('a', 1)])
  assert.notEqual(moved, before)
  assert.equal(moved[0], before[1])
  assert.equal(sameWhereUnchanged(before, [dl('a', 1)]).length, 1)
})
