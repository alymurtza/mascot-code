import { SpeedMeter } from './engine/meter'

/** Bytes Mascot writes to and reads from the drive (downloads, torrents, checksums), for the
 * Downloads chart. */
export const drive = { writes: new SpeedMeter(3000), reads: new SpeedMeter(3000) }
