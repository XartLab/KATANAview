import type { LinkGroup } from '../panels/kit/types'

// 组件卡 StatusLED / LCDReadout。LED 默认 off；只表达真实状态，必须配文字或 aria-label。

export type LedState = 'off' | 'on' | 'ok' | 'warn' | 'danger'

export function Led({ state = 'off', group, hollow, label }: { state?: LedState; group?: LinkGroup | null; hollow?: boolean; label: string }) {
  const tone = group ? `link-${group.toLowerCase()}` : state === 'off' ? '' : state
  return <span className={`k-led${tone ? ` ${tone}` : ''}${hollow ? ' hollow' : ''}`} role="img" aria-label={label} />
}

/** LCD 读数窗。没有数据时 value 传 null，显示「—」。 */
export function Lcd({ label, value, inline }: { label: string; value: string | null; inline?: boolean }) {
  return <span className={`k-lcd${inline ? ' inline' : ''}`}>
    <span className="t">{label}</span>
    <span className="v">{value ?? '—'}</span>
  </span>
}
