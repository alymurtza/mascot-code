import { useRef, useState, type JSX } from 'react'
import { groupColour, groupList, groupOf } from '@shared/groups'
import { isDarkPalette, paletteFor } from '@shared/settings'
import { speed as speedText, speedParts, speedScale } from '../format'
import { HISTORY_SECONDS, useApp, type Sample } from '../store'

/** A round top for an axis, a little above the highest value: 1, 2, 5, 10, 20… */
export function niceMax(value: number): number {
  const top = Math.max(1, value * 1.1)
  const step = 10 ** Math.floor(Math.log10(top))
  for (const m of [1, 2, 5, 10]) if (top <= m * step) return m * step
  return 10 * step
}

const tick = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(1))

// The plot's own units: 1000 wide; download above the line, upload in the strip below it.
const W = 1000
const T = 14
const H1 = 170
const UP = 48
const Y0 = T + H1
const H2 = 56
const DRIVE_TOP = 34
const DRIVE_H = DRIVE_TOP + H2 + 2

/** A smooth line through the points. */
function curve(values: number[], y: (v: number) => number): string {
  const x = (i: number): number => (i / (values.length - 1)) * W
  let d = `M0,${y(values[0])}`
  for (let i = 1; i < values.length; i++) {
    const c = (x(i - 1) + x(i)) / 2
    d += ` C${c},${y(values[i - 1])} ${c},${y(values[i])} ${x(i)},${y(values[i])}`
  }
  return d
}
function area(top: number[], base: number[], y: (v: number) => number): string {
  let d = curve(top, y)
  for (let i = base.length - 1; i >= 0; i--) d += ` L${(i / (base.length - 1)) * W},${y(base[i])}`
  return d + 'Z'
}

/** Download speed over the last two minutes, stacked by network group (a thin gap between the
 * networks in a group), upload under the line on its own scale, and the drive's writes and reads
 * below. Hovering shows the moment's numbers and names the network under the pointer. */
export function SpeedChart(): JSX.Element {
  const { history, networks, settings } = useApp()
  const wrap = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<{ i: number; v: number; x: number; w: number } | null>(null)
  const unit = settings.speedUnit
  const light = !isDarkPalette(paletteFor(settings.palette))
  const empty: Sample = { at: 0, speeds: {}, up: 0, writes: 0, reads: 0 }
  const samples: Sample[] = [
    ...Array<Sample>(Math.max(0, HISTORY_SECONDS - history.length)).fill(empty),
    ...history
  ]
  const n = samples.length
  const known = new Map(networks.map((x) => [x.id, x]))
  const ids = [...new Set(samples.flatMap((s) => Object.keys(s.speeds)))]
  const groupIdOf = (id: string): string =>
    groupOf({ id, kind: known.get(id)?.kind ?? 'other' }, settings)
  const groups = groupList(settings)
    .map((g) => ({
      ...g,
      colour: groupColour(g.color, light),
      nets: ids.filter((id) => groupIdOf(id) === g.id)
    }))
    .filter((g) => g.nets.length)
  // Each band has its own unit (KB/s, MB/s, GB/s…), picked by its own highest value, so a busy
  // drive never puts a slow download in GB/s.
  const raw = {
    down: samples.map((s) => Object.values(s.speeds).reduce((a, v) => a + v, 0)),
    up: samples.map((s) => s.up ?? 0),
    drive: samples.flatMap((s) => [s.writes ?? 0, s.reads ?? 0])
  }
  const dl = speedScale(Math.max(0, ...raw.down), unit)
  const upScale = speedScale(Math.max(0, ...raw.up), unit)
  const driveScale = speedScale(Math.max(0, ...raw.drive), unit)
  const speed = (s: Sample, id: string): number => (s.speeds[id] ?? 0) / dl.per
  const series = groups.map((g) =>
    samples.map((s) => g.nets.reduce((a, id) => a + speed(s, id), 0))
  )
  const totals = samples.map((_, i) => series.reduce((a, s) => a + s[i], 0))
  const ups = samples.map((s) => (s.up ?? 0) / upScale.per)
  const writes = samples.map((s) => (s.writes ?? 0) / driveScale.per)
  const reads = samples.map((s) => (s.reads ?? 0) / driveScale.per)
  // Numbers in words: each in its own unit.
  const say = (bytesPerSecond: number): string => speedText(bytesPerSecond, unit)
  const max = niceMax(Math.max(0, ...totals))
  const upMax = niceMax(Math.max(0, ...ups))
  const driveMax = niceMax(Math.max(0, ...writes, ...reads))
  const up = (v: number): number => Y0 - (v / max) * H1
  const down = (v: number): number => Y0 + (Math.min(v, upMax) / upMax) * UP
  const dv = (v: number): number => DRIVE_TOP + H2 - (Math.min(v, driveMax) / driveMax) * H2

  const layers: { g: (typeof groups)[number]; fill: string; line: string; gaps: string[] }[] = []
  let acc = samples.map(() => 0)
  for (const [j, g] of groups.entries()) {
    const base = acc
    const top = base.map((v, i) => v + series[j][i])
    // The lines between this group's networks.
    const gaps: string[] = []
    let below = base
    for (const id of g.nets.slice(0, -1)) {
      const under = below
      below = under.map((v, i) => v + speed(samples[i], id))
      gaps.push(curve(below, up))
    }
    acc = top
    layers.push({ g, fill: area(top, base, up), line: curve(top, up), gaps })
  }

  // The network under the pointer, at that moment.
  const hitAt = (i: number, v: number): { g: string; id: string; v: number } | null => {
    if (v <= 0) return null
    let c = 0
    for (const g of groups)
      for (const id of g.nets) {
        const w = speed(samples[i], id)
        if (v < c + w) return { g: g.id, id, v: w }
        c += w
      }
    return null
  }
  const at = hover?.i ?? null
  const hit = at !== null && hover ? hitAt(at, hover.v) : null
  const ago = at !== null ? n - 1 - at : 0
  const inUse = networks.filter((x) => x.status === 'in-use' || x.status === 'covering')
  const now = n - 1
  const tipWidth = 240
  const ticks = [max / 2, max]

  return (
    <section className="card chart-card" aria-label="Speed">
      <div className="chart-top">
        <div>
          <div className="sub">Download</div>
          <div className="big">
            <span className="num">{speedParts(totals[now] * dl.per, unit)[0]}</span>
            <span className="unit">{speedParts(totals[now] * dl.per, unit)[1]}</span>
          </div>
        </div>
        {(
          [
            ['Upload', ups[now] * upScale.per],
            ['Drive writes', writes[now] * driveScale.per],
            ['Drive reads', reads[now] * driveScale.per]
          ] as const
        ).map(([name, v]) => (
          <div className="stat" key={name}>
            <div className="sub">{name}</div>
            <div className="num">{say(v)}</div>
          </div>
        ))}
      </div>
      <div
        className="chartwrap"
        ref={wrap}
        role="img"
        aria-label={`Download speed over the last ${HISTORY_SECONDS} seconds over ${inUse.length} networks, now ${say(totals[now] * dl.per)}`}
        onMouseMove={(e) => {
          const plot = e.currentTarget.querySelector('.plot')!.getBoundingClientRect()
          const box = e.currentTarget.getBoundingClientRect()
          if (e.clientX < plot.left) return setHover(null)
          const i = Math.max(
            0,
            Math.min(n - 1, Math.round(((e.clientX - plot.left) / plot.width) * (n - 1)))
          )
          setHover({
            i,
            v: ((Y0 - (e.clientY - plot.top)) / H1) * max,
            x: plot.left - box.left + (i / (n - 1)) * plot.width,
            w: box.width
          })
        }}
        onMouseLeave={() => setHover(null)}
      >
        <div className="axl" style={{ height: Y0 + UP }}>
          {ticks.map((v, i) => (
            <span key={i} style={{ top: up(v) - 7 }}>
              {tick(v)}
              {i === ticks.length - 1 ? ` ${dl.label}` : ''}
            </span>
          ))}
          <span style={{ top: Y0 - 26 }}>Download</span>
          <span style={{ top: Y0 - 7 }}>0</span>
          <span style={{ top: Y0 + 10 }}>Upload</span>
          <span style={{ top: down(upMax) - 7 }}>
            {tick(upMax)} {upScale.label}
          </span>
        </div>
        <div className="plot">
          <svg
            viewBox={`0 0 ${W} ${Y0 + UP}`}
            preserveAspectRatio="none"
            style={{ height: Y0 + UP }}
            aria-hidden
          >
            {ticks.map((v, i) => (
              <line key={i} x1="0" x2={W} y1={up(v)} y2={up(v)} className="grid" />
            ))}
            {layers.map(({ g, fill, line, gaps }) => (
              <g key={g.id} style={{ ['--c' as string]: g.colour }}>
                <path d={fill} className="band" />
                {gaps.map((d, i) => (
                  <path key={i} d={d} className="gap" vectorEffect="non-scaling-stroke" />
                ))}
                <path d={line} className="edge" vectorEffect="non-scaling-stroke" />
              </g>
            ))}
            <path
              d={area(
                ups,
                ups.map(() => 0),
                down
              )}
              className="up-area"
            />
            <path d={curve(ups, down)} className="up-line" vectorEffect="non-scaling-stroke" />
            <line x1="0" x2={W} y1={Y0} y2={Y0} className="axis" />
            <line x1="0" x2={W} y1={down(upMax)} y2={down(upMax)} className="grid" />
          </svg>
        </div>
        <div className="axl" style={{ height: DRIVE_H }}>
          <span style={{ top: dv(driveMax) - 7 }}>
            {tick(driveMax)} {driveScale.label}
          </span>
          <span style={{ top: dv(driveMax / 2) - 7 }}>Drive</span>
          <span style={{ top: dv(0) - 7 }}>0</span>
        </div>
        <div className="plot">
          <svg
            viewBox={`0 0 ${W} ${DRIVE_H}`}
            preserveAspectRatio="none"
            style={{ height: DRIVE_H }}
            aria-hidden
          >
            <line x1="0" x2={W} y1={dv(driveMax)} y2={dv(driveMax)} className="grid" />
            <line x1="0" x2={W} y1={dv(0)} y2={dv(0)} className="axis soft" />
            <path d={curve(writes, dv)} className="writes" vectorEffect="non-scaling-stroke" />
            <path d={curve(reads, dv)} className="reads" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
        <div />
        <div className="xlab num">
          <span>{HISTORY_SECONDS} s ago</span>
          <span>{HISTORY_SECONDS / 2} s</span>
          <span>now</span>
        </div>
        {hover && at !== null && (
          <>
            <div className="xh" style={{ left: hover.x }} />
            <div
              className="chtip tip"
              role="tooltip"
              style={{
                left: hover.x + 14 + tipWidth > hover.w ? hover.x - 14 - tipWidth : hover.x + 14
              }}
            >
              <div className="when">{ago === 0 ? 'Now' : `${ago} s ago`}</div>
              <div className="tr">
                <span>Download</span>
                <b className="num">{say(totals[at] * dl.per)}</b>
              </div>
              {groups.map((g, j) => (
                <div key={g.id}>
                  <div className={`tr sub${hit?.g === g.id ? ' hl' : ''}`}>
                    <span>
                      <i className="dot" style={{ background: g.colour }} />
                      {g.name}
                    </span>
                    <span className="num">{say(series[j][at] * dl.per)}</span>
                  </div>
                  {hit?.g === g.id && (
                    <div className="tr net">
                      <span>{known.get(hit.id)?.label ?? hit.id}</span>
                      <span className="num">{say(hit.v * dl.per)}</span>
                    </div>
                  )}
                </div>
              ))}
              {(
                [
                  ['Upload', ups[at] * upScale.per, 'key'],
                  ['Drive writes', writes[at] * driveScale.per, 'key ink'],
                  ['Drive reads', reads[at] * driveScale.per, 'key dash']
                ] as const
              ).map(([name, v, key]) => (
                <div className="tr" key={name}>
                  <span>
                    <i className={key} />
                    {name}
                  </span>
                  <b className="num">{say(v)}</b>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  )
}
