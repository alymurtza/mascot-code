import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react'

export function Switch(props: {
  checked: boolean
  label: string
  onChange: (on: boolean) => void
  style?: React.CSSProperties
  disabled?: boolean
}): JSX.Element {
  return (
    <button
      className="switch"
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      style={props.style}
      disabled={props.disabled}
      onClick={(e) => {
        e.stopPropagation()
        props.onChange(!props.checked)
      }}
    />
  )
}

/** A row of small choice buttons. */
export function Choice<T extends string | number>(props: {
  label: string
  value: T
  options: [T, ReactNode][]
  onChange: (value: T) => void
  disabled?: T[]
}): JSX.Element {
  return (
    <div
      className="mini-seg"
      role="group"
      aria-label={props.label}
      onClick={(e) => e.stopPropagation()}
    >
      {props.options.map(([value, text]) => (
        <button
          key={String(value)}
          type="button"
          aria-pressed={props.value === value}
          aria-disabled={props.disabled?.includes(value) || undefined}
          onClick={() => props.onChange(value)}
        >
          {text}
        </button>
      ))}
    </div>
  )
}

export function Section(props: {
  label: string
  count?: ReactNode
  tools?: ReactNode
  children: ReactNode
}): JSX.Element {
  return (
    <section className="section" aria-label={props.label}>
      <div className="sec-head">
        <h3>{props.label}</h3>
        {props.count !== undefined && <span className="n">{props.count}</span>}
        {props.tools}
      </div>
      {props.children}
    </section>
  )
}

export function Sheet(props: {
  title: string
  /** Shown before the title. */
  icon?: ReactNode
  id: string
  onClose: () => void
  width?: number
  children: ReactNode
  className?: string
}): JSX.Element {
  return (
    <div
      className="scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') props.onClose()
      }}
    >
      <div
        className={`sheet ${props.className ?? ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={props.id}
        style={props.width ? { width: `min(${props.width}px, 100%)` } : undefined}
      >
        <div className="sheet-head">
          <h3 id={props.id}>
            {props.icon}
            {props.title}
          </h3>
          <button className="x" type="button" aria-label="Close" onClick={props.onClose}>
            ×
          </button>
        </div>
        {props.children}
      </div>
    </div>
  )
}

function Up(p: { flip?: boolean }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      style={p.flip ? { transform: 'rotate(180deg)' } : undefined}
    >
      <path d="M6 15l6-6 6 6" />
    </svg>
  )
}

/** Up and down arrows for reordering. */
export function Order(props: {
  name: string
  first: boolean
  last: boolean
  move: (by: -1 | 1) => void
}): JSX.Element {
  return (
    <span className="order" onClick={(e) => e.stopPropagation()}>
      <button
        className="mini-btn"
        type="button"
        aria-label={`Move ${props.name} up`}
        disabled={props.first}
        onClick={() => props.move(-1)}
      >
        <Up />
      </button>
      <button
        className="mini-btn"
        type="button"
        aria-label={`Move ${props.name} down`}
        disabled={props.last}
        onClick={() => props.move(1)}
      >
        <Up flip />
      </button>
    </span>
  )
}

/** A dropdown: the choice shown in a box, the list under it. */
export function Pick<T extends string>(props: {
  label: string
  value: T
  options: [T, ReactNode][]
  onChange: (value: T) => void
  width?: number
  /** Takes the rest of its row. */
  grow?: boolean
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])
  const current = props.options.find(([v]) => v === props.value)
  return (
    <div
      className={props.grow ? 'dd grow' : 'dd'}
      ref={box}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          setOpen(false)
        }
      }}
    >
      <button
        className="ddb"
        type="button"
        aria-label={props.label}
        aria-haspopup="listbox"
        aria-expanded={open}
        style={props.width ? { width: props.width } : undefined}
        onClick={() => setOpen(!open)}
      >
        <span className="ddv">{current?.[1]}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="ddm" role="listbox" aria-label={props.label}>
          {props.options.map(([v, text]) => (
            <button
              key={v}
              type="button"
              role="option"
              aria-selected={v === props.value}
              onClick={() => {
                setOpen(false)
                props.onChange(v)
              }}
            >
              {text}
              {v === props.value && <b>✓</b>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** A settings row: what it is on the left (with a hint under it), its control on the right. */
export function Row(props: {
  label: ReactNode
  hint?: ReactNode
  sub?: boolean
  children?: ReactNode
}): JSX.Element {
  return (
    <div className={`prow${props.sub ? ' sub' : ''}`}>
      <div>
        <div>{props.label}</div>
        {props.hint && <div className="hint">{props.hint}</div>}
      </div>
      <div className="ctl">{props.children}</div>
    </div>
  )
}

/** A number box that saves when you leave it or press Enter. */
export function NumberField(props: {
  label: string
  value: number | undefined
  onSave: (value: number | undefined) => void
}): JSX.Element {
  // Two significant figures for small values, so a tiny limit isn't shown as none.
  const shown = props.value
    ? String(+props.value.toPrecision(Math.max(2, Math.ceil(Math.log10(props.value)) + 2)))
    : ''
  /** What's typed, until it's saved; otherwise the saved value shows. */
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      className="inp num short"
      aria-label={props.label}
      placeholder="None"
      inputMode="decimal"
      value={draft ?? shown}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft === null) return
        const n = Number(draft)
        const next = draft.trim() && n > 0 ? n : undefined
        if (next !== props.value) props.onSave(next)
        setDraft(null)
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  )
}
