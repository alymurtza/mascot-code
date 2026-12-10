import { useEffect, type JSX } from 'react'
import { api, on } from './bridge'
import { AddDialog } from './components/AddDialog'
import { DuplicateDialog } from './components/DuplicateDialog'
import { setSizeBits } from './format'
import { report, sameWhereUnchanged, set, tellMain, useApp, type Offer } from './store'
import { applyTheme } from './theme'
import { showFullTextOnHover } from './fullText'

/** The Add download window. The main window keeps the links waiting and sends the one to show;
 * what's done here goes back to it. A duplicate is asked about here too. */
export function AddWindow(): JSX.Element {
  const { ready, settings, toast } = useApp()
  setSizeBits(settings.speedUnit === 'bits' && settings.sizeInBits)
  useEffect(() => {
    const stops = [
      on('downloads', (downloads) =>
        set((s) => ({ downloads: sameWhereUnchanged(s.downloads, downloads) }))
      ),
      on('settings', (s) => set({ settings: s })),
      on('add', (m) => {
        if (m.to === 'add') set({ adding: m.adding as Offer | null, offers: m.offers as Offer[] })
      })
    ]
    api.initial().then(({ settings, downloads, networks, version, testMode }) => {
      set({ ready: true, settings, downloads, networks, version, testMode })
      tellMain({ do: 'hello' })
    }, report)
    return () => stops.forEach((stop) => stop())
  }, [])
  useEffect(() => showFullTextOnHover(), [])
  useEffect(() => {
    if (ready) applyTheme(settings)
  }, [ready, settings])
  return (
    <div className="add-window">
      {ready && (
        <>
          <AddDialog />
          <DuplicateDialog />
        </>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}
