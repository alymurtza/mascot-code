import { safeStorage } from 'electron'

/** Sign-in details, encrypted by the system for this user, to keep in a file. Undefined when the
 * system can't (Linux without a keyring). */
export function seal(headers: Record<string, string> | undefined): string | undefined {
  try {
    if (headers && safeStorage.isEncryptionAvailable())
      return safeStorage.encryptString(JSON.stringify(headers)).toString('base64')
  } catch {
    // The same as when it can't.
  }
  return undefined
}

export function unseal(sealed: string): Record<string, string> | undefined {
  try {
    return JSON.parse(safeStorage.decryptString(Buffer.from(sealed, 'base64')))
  } catch {
    // Another user's or computer's: the download needs a new sign-in.
    return undefined
  }
}
