import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react"
import { ChevronDown } from "lucide-react"

export const ROW_BASE =
  "os-row relative border-b border-white/10 px-2 py-3.5 transition-colors focus-within:bg-white/[0.04]"

export function useStep(
  ref: RefObject<HTMLElement | null>,
  onStep: (dir: -1 | 1) => void,
) {
  const cb = useRef(onStep)
  cb.current = onStep
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const handler = (e: Event) =>
      cb.current((e as CustomEvent<number>).detail > 0 ? 1 : -1)
    el.addEventListener("padstep", handler)
    return () => el.removeEventListener("padstep", handler)
  }, [ref])
}

export function arrowKeys(step: (dir: -1 | 1) => void) {
  return (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault()
      step(-1)
    } else if (e.key === "ArrowRight") {
      e.preventDefault()
      step(1)
    }
  }
}

export function Section({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <section className="mb-7">
      <div
        data-set-row
        className="mb-1 px-2 font-mono text-sm font-semibold uppercase tracking-[0.12em] text-white/45"
      >
        {title}
      </div>
      <div className="flex flex-col">{children}</div>
    </section>
  )
}

function Label({ label, hint }: { label: string; hint?: ReactNode }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="text-lg font-medium text-white">{label}</div>
      {hint && (
        <p className="mt-0.5 text-md leading-snug text-white/45">{hint}</p>
      )}
    </div>
  )
}

export function Row({
  label,
  hint,
  children,
}: {
  label: string
  hint?: ReactNode
  children: ReactNode
}) {
  return (
    <div
      data-set-row
      className={`${ROW_BASE} flex items-center justify-between gap-4`}
    >
      <Label label={label} hint={hint} />
      <div className="shrink-0">{children}</div>
    </div>
  )
}

export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string
  hint?: ReactNode
  checked: boolean
  onChange: (next: boolean) => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  useStep(ref, (d) => onChange(d > 0))
  return (
    <button
      ref={ref}
      data-set-row
      data-pad-step
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`${ROW_BASE} flex w-full items-center justify-between gap-4 text-left outline-none`}
    >
      <Label label={label} hint={hint} />
      <span
        className={`relative h-6 w-[42px] shrink-0 rounded-full transition-colors ${
          checked ? "bg-[#51a7d5]" : "bg-white/20"
        }`}
      >
        <span
          className={`absolute top-[3px] h-[18px] w-[18px] rounded-full transition-[left] duration-150 ${
            checked ? "left-[21px] bg-[#080a0f]" : "left-[3px] bg-white"
          }`}
        />
      </span>
    </button>
  )
}

export function Slider({
  label,
  hint,
  value,
  min,
  max,
  step = 1,
  onChange,
  format = (v) => `${v}%`,
  disabled = false,
}: {
  label: string
  hint?: ReactNode
  value: number
  min: number
  max: number
  step?: number
  onChange: (next: number) => void
  format?: (v: number) => string
  disabled?: boolean
}) {
  const [local, setLocal] = useState(value)
  const dragging = useRef(false)
  const timer = useRef<number | null>(null)
  const latest = useRef(value)
  const cb = useRef(onChange)
  cb.current = onChange
  useEffect(() => {
    if (!dragging.current) setLocal(value)
  }, [value])
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )
  const flush = () => {
    dragging.current = false
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    if (latest.current !== value) cb.current(latest.current)
  }
  const input = (v: number) => {
    dragging.current = true
    latest.current = v
    setLocal(v)
    if (timer.current === null)
      timer.current = window.setTimeout(() => {
        timer.current = null
        cb.current(latest.current)
      }, 80)
  }
  return (
    <div
      data-set-row
      className={`${ROW_BASE} flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 ${
        disabled ? "pointer-events-none opacity-40" : ""
      }`}
    >
      <Label label={label} hint={hint} />
      <div className="flex shrink-0 items-center">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={local}
          disabled={disabled}
          aria-label={label}
          onChange={(e) => input(Number(e.target.value))}
          onPointerUp={flush}
          onKeyUp={flush}
          onBlur={flush}
          className="w-full accent-[#51a7d5] sm:w-[160px]"
        />
        <output className="min-w-[44px] text-right font-mono text-lg font-medium tabular-nums text-white">
          {format(local)}
        </output>
      </div>
    </div>
  )
}

export function Choice<T extends string | number>({
  label,
  hint,
  options,
  value,
  onChange,
}: {
  label: string
  hint?: ReactNode
  options: { id: T; label: string }[]
  value: T
  onChange: (next: T) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const index = Math.max(
    0,
    options.findIndex((o) => o.id === value),
  )
  const step = (d: -1 | 1) => {
    const next = options[Math.min(options.length - 1, Math.max(0, index + d))]
    if (next && next.id !== value) onChange(next.id)
  }
  useStep(ref, step)
  return (
    <div
      data-set-row
      className={`${ROW_BASE} flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4`}
    >
      <Label label={label} hint={hint} />
      <div
        ref={ref}
        role="radiogroup"
        aria-label={label}
        tabIndex={0}
        data-pad-step
        onKeyDown={arrowKeys(step)}
        className="no-scrollbar flex max-w-full shrink-0 overflow-x-auto rounded-lg border border-white/15 outline-none"
      >
        {options.map((o) => {
          const active = o.id === value
          return (
            <div
              key={String(o.id)}
              role="radio"
              aria-checked={active}
              onClick={() => onChange(o.id)}
              className={`cursor-pointer whitespace-nowrap border-l border-white/15 px-3 py-2 font-mono font-medium transition-colors first:border-l-0 ${
                active
                  ? "bg-[#51a7d5] text-[#080a0f]"
                  : "text-white/55 hover:text-white"
              }`}
            >
              {o.label}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function Dropdown<T extends string | number>({
  label,
  hint,
  options,
  value,
  onChange,
}: {
  label: string
  hint?: ReactNode
  options: { id: T; label: string }[]
  value: T
  onChange: (next: T) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener("pointerdown", close)
    return () => window.removeEventListener("pointerdown", close)
  }, [open])
  const index = Math.max(
    0,
    options.findIndex((o) => o.id === value),
  )
  const step = (d: -1 | 1) => {
    const next = options[Math.min(options.length - 1, Math.max(0, index + d))]
    if (next && next.id !== value) onChange(next.id)
  }
  useStep(ref, step)
  if (options.length === 0) return null
  return (
    <div
      data-set-row
      className={`${ROW_BASE} flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4`}
    >
      <Label label={label} hint={hint} />
      <div ref={ref} data-pad-step className="relative shrink-0">
        <button
          type="button"
          role="combobox"
          aria-label={label}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault()
              step(e.key === "ArrowDown" ? 1 : -1)
            }
          }}
          className={`flex w-full items-center justify-between gap-3 rounded-lg border bg-transparent py-2 pl-3 pr-2.5 font-mono text-lg font-medium text-white outline-none transition-colors sm:w-auto ${
            open
              ? "border-[#51a7d5]"
              : "border-white/15 hover:border-white/30 focus-visible:border-[#51a7d5]"
          }`}
        >
          {options[index].label}
          <ChevronDown
            size={14}
            className={`shrink-0 text-white/55 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>
        {open && (
          <div
            role="listbox"
            aria-label={label}
            className="no-scrollbar absolute right-0 top-full z-50 mt-1 max-h-60 min-w-full overflow-y-auto rounded-lg border border-white/15 bg-[#15171a] shadow-xl"
          >
            {options.map((o, i) => (
              <div
                key={String(o.id)}
                role="option"
                aria-selected={i === index}
                onClick={() => {
                  onChange(o.id)
                  setOpen(false)
                }}
                className={`cursor-pointer whitespace-nowrap px-3 py-2 font-mono font-medium transition-colors ${
                  i === index
                    ? "bg-[#51a7d5] text-[#080a0f]"
                    : "text-white/70 hover:bg-white/10 hover:text-white"
                }`}
              >
                {o.label}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export function ActionButton({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="rounded-lg border border-white/15 px-3 py-1.5 font-mono text-lg font-medium text-white outline-none transition-colors hover:border-[#51a7d5] focus-visible:border-[#51a7d5] disabled:opacity-50"
    >
      {children}
    </button>
  )
}

export function PresetCards<T extends string>({
  options,
  value,
  onChange,
}: {
  options: T[]
  value: T
  onChange: (next: T) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const index = Math.max(0, options.indexOf(value))
  const step = (d: -1 | 1) => {
    const next = options[Math.min(options.length - 1, Math.max(0, index + d))]
    if (next && next !== value) onChange(next)
  }
  useStep(ref, step)
  return (
    <div
      ref={ref}
      data-set-row
      data-pad-step
      role="radiogroup"
      aria-label="Quality preset"
      tabIndex={0}
      onKeyDown={arrowKeys(step)}
      className="mb-6 grid grid-cols-2 gap-3 px-4 pt-2 outline-none md:grid-cols-4"
    >
      {options.map((o) => {
        const on = o === value
        return (
          <div
            key={o}
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o)}
            className={`flex h-[104px] rounded-2xl cursor-pointer items-end border-2 p-3.5 font-disp text-[28px] font-extrabold uppercase italic leading-none transition-all duration-300 ${
              on
                ? "-translate-y-1.5 scale-[1.03] border-[#51a7d5] bg-[#51a7d5] text-[#080a0f]"
                : "border-white/15 bg-white/5 text-white hover:bg-white/10"
            }`}
          >
            {o}
          </div>
        )
      })}
    </div>
  )
}
