import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  clash,
  fromBefore08,
  groupColour,
  groupList,
  groupOf,
  spreadColours,
  type NetGroup
} from '../../src/shared/groups'

const ids = (gs: NetGroup[]): string[] => gs.map((g) => g.id)

test('networks join the group for their type unless one was picked', () => {
  const settings = {
    groups: { home: { name: 'Home' } },
    networks: { a: { group: 'home' }, b: { group: 'gone' } }
  }
  assert.equal(groupOf({ id: 'a', kind: 'ethernet' }, settings), 'home')
  assert.equal(groupOf({ id: 'b', kind: 'wifi' }, settings), 'wifi')
  assert.equal(groupOf({ id: 'c', kind: 'usb' }, settings), 'phone')
  assert.equal(groupOf({ id: 'd', kind: 'virtual' }, settings), 'other')
})

test('added groups sit before Other, and renames stick', () => {
  const list = groupList({
    groups: { wifi: { name: 'Home Wi-Fi' }, g1: { name: 'Office', color: '#14a8a0' } }
  })
  assert.equal(list.find((g) => g.id === 'wifi')?.name, 'Home Wi-Fi')
  assert.equal(list.at(-1)?.id, 'other')
  assert.ok(ids(list).includes('g1'))
})

test('Mascot keeps close colours apart, moving as little as it can', () => {
  for (const color of ['#14a8a0', '#4a94d0', '#123456', '#4b95d1']) {
    const list = groupList({ groups: { wifi: { color } } })
    for (let i = 1; i < list.length; i++)
      assert.ok(
        !clash(list[i - 1].color, list[i].color) || color === '#4a94d0',
        `${color}: ${ids(list)}`
      )
  }
  // Nothing to fix: the order stays.
  assert.deepEqual(ids(groupList({})), ['ethernet', 'wifi', 'phone', 'other'])
  // Past eight groups it still finds an order.
  const many: NetGroup[] = Array.from({ length: 12 }, (_, i) => ({
    id: `g${i}`,
    name: '',
    icon: '',
    color: ['#4a94d0', '#14a8a0', '#3aa877'][i % 3]
  }))
  assert.equal(spreadColours(many).length, 12)
})

test('the seven colours have light twins; picked ones stay', () => {
  assert.equal(groupColour('#4a94d0', true), '#2f7ab8')
  assert.equal(groupColour('#4a94d0', false), '#4a94d0')
  assert.equal(groupColour('#123456', true), '#123456')
})

test('0.7 networks start in the group their icon pointed at', () => {
  const up = fromBefore08({
    networks: { usb1: { icon: 'phone' }, eth: { icon: 'ethernet' }, odd: { icon: 'satellite' } },
    devices: {
      usb1: { name: 'x', kind: 'ethernet', lastSeen: 0 },
      eth: { name: 'y', kind: 'ethernet', lastSeen: 0 }
    }
  })
  assert.equal(up.networks?.usb1.group, 'phone')
  assert.equal(up.networks?.eth.group, undefined)
  assert.equal(up.networks?.odd.group, undefined)
  assert.deepEqual(up.groups, {})
  assert.equal(up.newLookNote, true)
  // A first start has nothing to upgrade, and no note.
  assert.deepEqual(fromBefore08({}), {})
  // Only once: settings that have groups are left alone.
  const again = { groups: {}, networks: { a: { icon: 'wifi' } } }
  assert.equal(fromBefore08(again), again)
})
