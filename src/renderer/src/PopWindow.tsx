import { useEffect, useRef, useState, type JSX } from 'react'
import { POP_PAD, type PopRoom } from '@shared/api'
import { api, on } from './bridge'
import { NetworksPop } from './components/Sidebar'
import { report, set, useApp } from './store'
import { applyTheme } from './theme'

/** The networks pop-up's own window: as big as what it shows, sized from here. */
export function PopWindow(): JSX.Element {
  const { ready, settings } = useApp()
  const [room, setRoom] = useState<PopRoom | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const stops = [
      on('networks', (networks) => set({ networks })),
      on('settings', (s) => set({ settings: s })),
      on('pop', (next) => {
        setRoom(next)
        document.querySelector('.pop-list')?.scrollTo(0, 0)
      })
    ]
    api.initial().then(({ settings, networks }) => set({ ready: true, settings, networks }), report)
    api.networksPopRoom().then(setRoom, report)
    return () => stops.forEach((stop) => stop())
  }, [])
  useEffect(() => {
    if (ready) applyTheme(settings)
  }, [ready, settings])
  useEffect(() => {
    const el = box.current
    if (!el) return
    const fit = (): void => {
      void api.fitNetworksPop(Math.ceil(el.offsetWidth), Math.ceil(el.offsetHeight)).catch(report)
    }
    const watch = new ResizeObserver(fit)
    watch.observe(el)
    return () => watch.disconnect()
  }, [ready, room])
  return (
    <div className="pop-window" style={{ padding: POP_PAD }}>
      {ready && room && (
        <div ref={box} className="pop-box" style={{ maxWidth: room.maxWidth }}>
          <NetworksPop maxHeight={room.maxHeight} />
        </div>
      )}
    </div>
  )
}
