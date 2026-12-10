/* eslint-disable @typescript-eslint/no-explicit-any */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const OFF = { dht: false, lsd: false, utp: false, natUpnp: false, natPmp: false, webSeeds: false }

/** Other people sharing a torrent, on this computer. */
export class Swarm {
  readonly dir = mkdtempSync(join(tmpdir(), 'mascot-swarm-'))
  private readonly clients: any[] = []

  private async client(options: object): Promise<any> {
    const { default: WebTorrent } = await import('webtorrent')
    const c: any = new WebTorrent({ ...OFF, tracker: false, ...options } as any)
    this.clients.push(c)
    await new Promise<void>((r) => (c.address() ? r() : c.once('listening', r)))
    return c
  }

  /** Someone with all of it. */
  async seeder(
    name: string,
    files: Record<string, Buffer>,
    options: object = {},
    torrent: object = {}
  ): Promise<{ client: any; torrent: any }> {
    for (const [path, body] of Object.entries(files)) {
      const full = join(this.dir, 'seed', name, path)
      mkdirSync(dirname(full), { recursive: true })
      writeFileSync(full, body)
    }
    const client = await this.client(options)
    const t: any = await new Promise((r) =>
      client.seed(join(this.dir, 'seed', name), { name, announce: [], ...torrent }, r)
    )
    return { client, torrent: t }
  }

  /** Someone with none of it, who's told about no one. */
  /** Someone with a torrent of one file (no folder). */
  async seedOne(
    name: string,
    body: Buffer,
    torrent: object = {}
  ): Promise<{ client: any; torrent: any }> {
    const full = join(this.dir, 'one', name)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, body)
    const client = await this.client({})
    const t: any = await new Promise((r) => client.seed(full, { announce: [], ...torrent }, r))
    return { client, torrent: t }
  }

  async leecher(
    torrentFile: Uint8Array,
    options: object = {}
  ): Promise<{ client: any; torrent: any }> {
    const client = await this.client(options)
    const torrent = client.add(torrentFile, {
      path: join(this.dir, `leech${this.clients.length}`),
      ...('tracker' in options ? {} : { announce: [] })
    })
    return { client, torrent }
  }

  async stop(client: any): Promise<void> {
    this.clients.splice(this.clients.indexOf(client), 1)
    await new Promise((r) => client.destroy(r))
  }

  async close(): Promise<void> {
    await Promise.all(this.clients.splice(0).map((c) => new Promise((r) => c.destroy(r))))
    rmSync(this.dir, { recursive: true, force: true })
  }
}

/** A magnet link that names the people to connect to. */
export const magnetTo = (torrent: any, ...clients: any[]): string =>
  torrent.magnetURI + clients.map((c) => '&x.pe=127.0.0.1:' + c.address().port).join('')
