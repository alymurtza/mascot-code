import type { TorrentInfo, TorrentSource } from './torrent'

export type DownloadStatus =
  | 'checking' // looking at the link
  | 'queued' // waiting its turn
  | 'scheduled' // waiting for a set time or download hours
  | 'running'
  | 'waiting' // running, but no network can be used right now
  | 'paused'
  | 'verifying' // checking the checksum
  | 'done'
  | 'failed'

export type ChecksumAlgorithm = 'md5' | 'sha1' | 'sha256'

export interface Checksum {
  algorithm: ChecksumAlgorithm
  expected: string
  /** 'checking' while a finished file is checked again. */
  result?: 'match' | 'mismatch' | 'checking'
}

/** A link the file is fetched from: the main link or a backup link. */
export interface Source {
  url: string
  /** Set when the link stopped being used, with why. */
  dropped?: string
  /** Backup links: the server's version of the file when the link was added. */
  etag?: string
  lastModified?: string
  /** It stopped being used because the server turned it down (it has probably expired). */
  expired?: boolean
  /** It couldn't be reached when the download carried on; it's tried again next time. */
  unreachable?: boolean
  /** Connections using it now. */
  active?: number
  /** Removed by the user: kept only so the same link isn't added back automatically. */
  removed?: boolean
}

export interface Download {
  id: string
  kind: 'web' | 'torrent'
  /** The link the user gave. */
  url: string
  name: string
  /** Folder the file is saved in. */
  folder: string
  /** Where the file is (or will be) saved: folder and name. */
  path: string
  status: DownloadStatus
  /** Total size in bytes, when known. */
  size?: number
  received: number
  /** Whether the server lets the file be fetched in parts. */
  ranged: boolean
  packetSize?: number
  packets?: { total: number; done: number; active: number; partDone: number }
  /** Bytes/s now, overall and per network id. */
  speed: number
  networkSpeeds: Record<string, number>
  connections: number
  sources: Source[]
  checksum?: Checksum
  /** Why it failed, or why it's waiting, in words for the user. */
  message?: string
  /** Seconds left at the current speed. */
  eta?: number
  etag?: string
  lastModified?: string
  /** Connections per network: a number, or 'auto'. */
  perNetwork: 'auto' | number
  /** Local time to start at (ms since epoch). */
  startAt?: number
  /** Do this first. */
  priority?: boolean
  createdAt: number
  /** Downloaded again: when that began (how long it took counts from here). */
  startedAt?: number
  finishedAt?: number
  /** Automatic retries made since it last failed. */
  retries?: number
  /** When it will be retried by itself. */
  retryAt?: number
  /** The web page the browser download started from: signing in again starts there. */
  page?: string
  /** Request headers the browser extension passed on (cookies, referrer). */
  headers?: Record<string, string>
  /** They were removed once it finished: to download it again, it starts from the browser. */
  headersRemoved?: boolean
  /** The site turned its sign-in down: it starts again from the browser. */
  signInEnded?: boolean
  /** Torrent: info hash. */
  infoHash?: string
  /** Torrent: bytes/s being sent to other people now, and bytes sent in all. */
  uploadSpeed?: number
  uploaded?: number
  /** Finished torrent: it's being shared, or will be once it can (unset: it isn't). */
  seeding?: 'checking' | 'seeding' | 'waiting' | 'paused'
  /** How long it has been shared (ms), and what had been sent when that began. */
  seedMs?: number
  seedFrom?: number
  /** Why it stopped being shared. */
  seedNote?: string
  /** It stopped by itself (sharing or "Seed when done" off, or a limit reached), not by hand: it
   * carries on when that changes. */
  seedResume?: boolean
  /** Torrent still downloading: the user's choice of whether to share it afterwards. */
  keepSeeding?: boolean
  /** Torrent: its files, in order; `name` is the path inside the torrent. */
  files?: TorrentFile[]
  /** The group it was added in, with others (shown together as one row). */
  group?: DownloadGroup
}

/** Downloads added together. */
export interface DownloadGroup {
  id: string
  name: string
}

export interface TorrentFile {
  name: string
  length: number
  /** Bytes on disk. */
  received: number
  /** Being fetched (chosen by the user). */
  selected: boolean
}

/** What checking a link found. */
export interface LinkInfo {
  url: string
  /** Where the link led after redirects. */
  finalUrl: string
  name: string
  size?: number
  ranged: boolean
  etag?: string
  lastModified?: string
  contentType?: string
}

/** What adding a link would duplicate. */
export interface DuplicateMatch {
  /** same-link: that link is already a download. same-file: the same file from another link
   * (size and ETag agree). maybe: only the name and size agree. finished: already downloaded
   * and still on disk. failed: a download of it failed. on-disk: a file of that name is already
   * in the folder, though not in the list. partial: part of it is in the folder, left from a
   * download no longer in the list (a torrent's folder, or a web download's part file). */
  kind: 'same-link' | 'same-file' | 'maybe' | 'finished' | 'failed' | 'on-disk' | 'partial'
  /** The download it matches ('' for on-disk). */
  id: string
  name: string
  status: DownloadStatus
  /** on-disk, partial: the file (or torrent folder) that's there. */
  path?: string
  /** partial: whether Mascot can carry on from it, and how much of it is there. */
  resumable?: boolean
  received?: number
  size?: number
}

export interface AddRequest {
  url: string
  /** From checking the link first; checked again if missing. */
  info?: LinkInfo
  name?: string
  folder?: string
  checksum?: Omit<Checksum, 'result'>
  mirrors?: string[]
  when?: 'now' | 'queue' | { at: number }
  perNetwork?: 'auto' | number
  headers?: Record<string, string>
  /** A magnet link or .torrent file, with what's in it and the files to get (all if unset). */
  torrent?: { source: TorrentSource; info: TorrentInfo; files?: number[] }
  /** Added together with others, as one group. */
  group?: DownloadGroup
  /** What's left of an earlier download of it in the folder: carry on from it, or replace it. */
  existing?: 'continue' | 'replace'
}

export type DownloadAction =
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'remove'
  | 'trash'
  | 'retry'
  /** Share a torrent (once it finishes, if it hasn't), or don't. */
  | 'seed'
  | 'stop-seed'
  | 'restart'
  | 'first'
  | 'queue'
  | 'start-now'
  /** Opens its link in the browser (to sign in again: the browser hands it back). */
  | 'open-page'
