import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'

/** Marks a downloaded file as from the internet, as browsers do, so Windows (SmartScreen) and
 * Office, or macOS (Gatekeeper), check it before it's opened. Drives that can't keep the mark
 * (FAT32, exFAT) go without. */
export async function markFromWeb(path: string, platform = process.platform): Promise<void> {
  try {
    if (platform === 'win32')
      await writeFile(`${path}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n')
    else if (platform === 'darwin') {
      const at = Math.floor(Date.now() / 1000).toString(16)
      const mark = `0081;${at};Mascot;`
      await promisify(execFile)('/usr/bin/xattr', ['-w', 'com.apple.quarantine', mark, path])
    }
  } catch {
    // Goes without.
  }
}
