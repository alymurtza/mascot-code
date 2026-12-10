/** Messages between the main process and the torrent process. */

import type { Adapter } from './network'

export type TorrentSource = { magnet: string } | { file: string /* base64 of a .torrent */ }

export interface TorrentFileInfo {
  name: string
  path: string
  length: number
}

export interface TorrentInfo {
  name: string
  infoHash: string
  files: TorrentFileInfo[]
  size: number
}

export type ToWorker =
  | { type: 'networks'; adapters: Adapter[]; bindDevices: boolean }
  | { type: 'limit'; rate: number }
  /** How fast all torrents together may upload (bytes/s; 0 for no limit). */
  | { type: 'uploadLimit'; rate: number }
  | { type: 'sharing'; on: boolean }
  /** Each network's own speed limit (bytes/s; networks without one are left out). */
  | { type: 'networkLimits'; rates: Record<string, number> }
  | { type: 'info'; req: number; source: TorrentSource; tmp: string }
  /** `seed`: only shares the files (complete already), and never downloads. */
  | {
      type: 'start'
      id: string
      source: TorrentSource
      folder: string
      files?: number[]
      seed?: boolean
      /** What it's called on disk, when renamed after it finished. */
      name?: string
    }
  | { type: 'stop'; id: string }
  /** Change which files are fetched (indexes; all when unset) while it runs. */
  | { type: 'select'; id: string; files?: number[] }

export interface TorrentProgress {
  received: number
  size: number
  speed: number
  /** Bytes/s being sent to other people now, and bytes sent since this run started. */
  uploadSpeed: number
  uploaded: number
  peers: number
  pieces: { total: number; done: number; active: number }
  /** Bytes on disk for each file, in the torrent's order. */
  files?: number[]
}

export type FromWorker =
  | { type: 'info'; req: number; info?: TorrentInfo; error?: string }
  | { type: 'progress'; id: string; progress: TorrentProgress }
  /** `file`: a magnet link's .torrent, so it can be seeded without asking others for it. */
  | { type: 'done'; id: string; file?: string }
  /** Its files have been checked, and it's sharing them. */
  | { type: 'seeding'; id: string; file?: string }
  | { type: 'stopped'; id: string }
  | { type: 'error'; id: string; message: string }
  /** A problem for the log. */
  | { type: 'problem'; message: string }
  /** Bytes received and sent per network, and written to and read from the drive, since the
   * last report. */
  | {
      type: 'usage'
      bytes: Record<string, number>
      sent: Record<string, number>
      written: number
      read: number
    }
