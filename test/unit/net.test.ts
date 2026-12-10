import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { classify } from '../../src/main/net/adapters'
import { Connection } from '../../src/main/net/http'
import { connectVia, isLoopback, namesThisComputer } from '../../src/main/net/connect'

test('adapters are classified by name and description', () => {
  assert.equal(classify('Wi-Fi'), 'wifi')
  assert.equal(classify('wlp2s0'), 'wifi')
  assert.equal(classify('Ethernet 2', 'Realtek PCIe GbE Family Controller'), 'ethernet')
  assert.equal(classify('enp3s0'), 'ethernet')
  assert.equal(classify('vEthernet (WSL)', 'Hyper-V Virtual Ethernet Adapter'), 'virtual')
  assert.equal(classify('docker0'), 'virtual')
  assert.equal(classify('Ethernet 4', 'Remote NDIS based Internet Sharing Device'), 'usb')
  assert.equal(classify('en5', 'iPhone USB'), 'usb')
  assert.equal(classify('Ethernet 5', 'Apple Mobile Device Ethernet'), 'usb')
  assert.equal(classify('Ethernet 6', 'SAMSUNG Mobile USB Remote NDIS Network Device'), 'usb')
  assert.equal(classify('Ethernet 3', 'Realtek USB GbE Family Controller'), 'ethernet')
  assert.equal(
    classify('Ethernet 7', 'ASIX AX88179 USB 3.0 to Gigabit Ethernet Adapter'),
    'ethernet'
  )
  assert.equal(classify('Ethernet 8', 'Intel(R) Ethernet Connection (7) I219-V'), 'ethernet')
})

test('a connection leaves from its adapter’s address and is reused', async () => {
  process.env['MASCOT_TEST_ADAPTERS'] = 'A=127.0.0.2'
  const seen: string[] = []
  const sockets = new Set<unknown>()
  const server = createServer((req, res) => {
    seen.push(req.socket.remoteAddress ?? '')
    sockets.add(req.socket)
    res.end('ok')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const connection = new Connection(() => ({
    id: 'A',
    name: 'A',
    kind: 'ethernet',
    ipv4: '127.0.0.2'
  }))
  for (let i = 0; i < 3; i++) {
    const res = await connection.request(new URL(`http://127.0.0.1:${port}/`), { timeoutMs: 5000 })
    let body = ''
    for await (const chunk of res) body += chunk
    assert.equal(body, 'ok')
  }
  assert.deepEqual(seen, ['127.0.0.2', '127.0.0.2', '127.0.0.2'])
  assert.equal(sockets.size, 1, 'one socket, kept alive')
  connection.reset()
  server.close()
})

test('this computer itself is reached even when the network has another address', async () => {
  assert.ok(isLoopback('127.0.0.1') && isLoopback('::1') && isLoopback('::ffff:127.0.0.1'))
  assert.ok(!isLoopback('192.168.1.5') && !isLoopback('10.127.0.1'))
  // Only a link that names this computer; not a site's name that leads here.
  assert.ok(namesThisComputer('localhost') && namesThisComputer('[::1]'))
  assert.ok(namesThisComputer('127.0.0.1') && namesThisComputer('app.localhost'))
  assert.ok(!namesThisComputer('example.com') && !namesThisComputer('localhost.example.com'))
  const server = createServer((_q, r) => r.end('ok'))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  try {
    // An address this computer doesn't have: binding to it would fail.
    const adapter = { id: 'eth', ipv4: '192.0.2.10' } as never
    const port = (server.address() as AddressInfo).port
    const socket = await connectVia(adapter, '127.0.0.1', port, { secure: false, timeoutMs: 3000 })
    assert.equal(socket.remoteAddress, '127.0.0.1')
    socket.destroy()
  } finally {
    server.close()
  }
})
