import type { ReactNode } from "react"

export const ACCENT = "#51a7d5"
export const ACCENT_DEEP = "#51a7d5"
export const MOD = "#ffc247"
export const DIM = "#8b97ab"

export const accentFill = ACCENT

export const glass = "rounded-xl border border-white/10 bg-white/[0.05]"

export const screenBg = {
  background: "#0a0a0a",
} as const

export function Label({
  children,
  className = "",
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <div
      className={`text-lg font-semibold uppercase tracking-[0.12em] text-white/45 ${className}`}
    >
      {children}
    </div>
  )
}

export function Field({
  label,
  children,
}: {
  label: ReactNode
  children: ReactNode
}) {
  return (
    <div>
      <Label>{label}</Label>
      {children}
    </div>
  )
}

export function Board({
  title,
  right,
  flag,
  children,
}: {
  title: ReactNode
  right?: ReactNode
  flag?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex h-full flex-col">
      <BoardHeader title={title} flag={flag} right={right} />
      {children}
    </div>
  )
}

export function BoardHeader({
  title,
  right,
  flag,
}: {
  title: ReactNode
  right?: ReactNode
  flag?: ReactNode
}) {
  return (
    <div className="flex items-center justify-between border-b border-white/10 pb-3">
      <div className="flex items-center gap-3 text-[44px] leading-none font-black uppercase tracking-[0.04em]">
        {title}
        {flag}
      </div>
      {right}
    </div>
  )
}

export function Seg<T extends string | number>({
  options,
  value,
  onChange,
  dots,
}: {
  options: { id: T; label: ReactNode }[]
  value: T
  onChange: (id: T) => void
  dots?: T[]
}) {
  return (
    <div className="mt-1.5 flex gap-1 rounded-lg border border-white/10 p-[3px]">
      {options.map((o) => {
        const on = o.id === value
        return (
          <button
            key={String(o.id)}
            onClick={() => onChange(o.id)}
            className={`min-w-0 flex-1 rounded-md py-1 text-[16px] font-bold uppercase tracking-[0.04em] whitespace-nowrap transition-all ${
              options.length > 5 ? "px-0.5 text-[15px]" : "px-2"
            } ${
              on
                ? "text-[#080a0f]"
                : "text-white/45 hover:bg-white/[0.06] hover:text-white"
            }`}
            style={on ? { background: accentFill } : undefined}
          >
            {o.label}
            {dots?.includes(o.id) && (
              <span
                className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle"
                style={{ background: MOD }}
              />
            )}
          </button>
        )
      })}
    </div>
  )
}

export function Token({
  on,
  onClick,
  children,
}: {
  on: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-lg border px-3 py-0.5 text-[15px] font-bold uppercase tracking-[0.04em] transition-all ${
        on
          ? "border-[#51a7d5]/50 bg-[#51a7d5]/15 text-white hover:bg-[#51a7d5]/25"
          : "border-white/[0.08] bg-white/[0.03] text-white/35 line-through hover:text-white/70"
      }`}
    >
      {children}
    </button>
  )
}

export function Readout({
  label,
  value,
  unit,
  tone,
  hero,
  color,
  sub,
  aside,
}: {
  label: string
  value: string
  unit?: string
  tone?: "mod"
  hero?: boolean
  color?: string
  sub?: string
  aside?: ReactNode
}) {
  return (
    <div
      className={`${glass} ${hero ? "relative overflow-hidden px-5 py-4" : "px-4 py-2.5"}`}
    >
      {hero && (
        <div
          className="pointer-events-none absolute -top-10 -right-10 h-32 w-32 opacity-30 blur-2xl"
          style={{ background: ACCENT }}
        />
      )}
      <Label>{label}</Label>
      <div
        className={`relative flex items-baseline gap-1.5 tabular-nums ${
          aside ? "justify-between" : ""
        } ${
          hero
            ? "text-6xl leading-[1] font-black italic"
            : "text-[38px] font-extrabold leading-[1.05]"
        }`}
        style={
          tone === "mod" ? { color: MOD } : color ? { color } : undefined
        }
      >
        <span className="flex items-baseline gap-1.5">
          {value}
          {unit && (
            <span
              className={`font-semibold text-white/45 ${hero ? "text-[24px]" : "text-[17px]"}`}
            >
              {unit}
            </span>
          )}
        </span>
        {aside}
      </div>
      {sub && (
        <div className="text-lg tabular-nums text-white/35">{sub}</div>
      )}
    </div>
  )
}
