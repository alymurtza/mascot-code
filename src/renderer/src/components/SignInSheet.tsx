import type { JSX } from 'react'
import { api } from '../bridge'
import { report, set, useApp } from '../store'
import { Sheet } from './ui'

/** A download that needs the site's sign-in again: the browser has it, so the download starts
 * there and the browser hands it back. */
export function SignInSheet(): JSX.Element | null {
  const id = useApp((s) => s.signingIn)
  const d = useApp((s) => s.downloads.find((x) => x.id === s.signingIn))
  if (!id || !d) return null
  const close = (): void => set({ signingIn: null })
  const open = (): void => {
    close()
    api.act([id], 'open-page').catch(report)
  }
  return (
    <Sheet title="Download it from your browser" id="signT" onClose={close} width={440}>
      <p>
        {d.name} needs you to be signed in to the site. Open it in your browser and sign in if
        asked: it comes back to Mascot.
      </p>
      <div className="sheet-foot">
        <button className="btn" type="button" onClick={close}>
          Cancel
        </button>
        <button className="btn primary" type="button" onClick={open} autoFocus>
          Open in browser
        </button>
      </div>
    </Sheet>
  )
}
