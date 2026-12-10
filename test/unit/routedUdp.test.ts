import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import { test } from 'node:test'
import { installRoutedUdp, setNetworks, takeUsage } from '../../src/main/torrent/peerSockets'

test('torrent UDP (DHT, trackers) leaves from the chosen network, is counted, and stops when it is off', async () => {
  const plain = dgram.createSocket.bind(dgram)
  const echo = plain('udp4')
  const seen: string[] = []
  echo.on('message', (msg, rinfo) => {
    seen.push(rinfo.address)
    echo.send(msg, rinfo.port, rinfo.address)
  })
  await new Promise<void>((r) => echo.bind(0, '127.0.0.1', r))
  installRoutedUdp()
  setNetworks([{ id: 'eth', ipv4: '127.0.0.2' } as never], false)
  const socket = dgram.createSocket('udp4')
  try {
    await new Promise<void>((r) => socket.bind(0, r))
    const reply = new Promise<Buffer>((r) => socket.once('message', r))
    socket.send(Buffer.from('ping'), 0, 4, echo.address().port, '127.0.0.1')
    assert.equal((await reply).toString(), 'ping')
    assert.deepEqual(seen, ['127.0.0.2'])
    const usage = takeUsage()
    assert.equal(usage.sent['eth'], 4)
    assert.equal(usage.bytes['eth'], 4)
    // Switched off: nothing is sent.
    setNetworks([], false)
    const error = await new Promise<Error | null>((r) =>
      socket.send(Buffer.from('ping'), 0, 4, echo.address().port, '127.0.0.1', r)
    )
    assert.match(String(error), /No network/)
    assert.equal(seen.length, 1)
  } finally {
    socket.close()
    echo.close()
  }
})
