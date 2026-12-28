// SPDX-License-Identifier: AGPL-3.0-only

// 告警的显示与通知设置（#535，「设置 › 告警」）：照 TradingView 图表设置里的 Alerts 一节（告警线颜色、只显示生效的告警、
// 弹窗自动收起，2026-10-22 读自其帮助中心）与 ATAS 的桌面通知（Common Settings 的 Show、Duration、Max. Count、Position，
// 8.0.12 加左右两侧；#747）。跟账户走，所有工作区和标签页共用。

/** 弹出提示在窗口的哪个角。ATAS 只分左右（8.0.12），我们多上下两种。 */
export const TOAST_POSITIONS = ['bottom-right', 'bottom-left', 'top-right', 'top-left'] as const
export type ToastPosition = (typeof TOAST_POSITIONS)[number]

/** 显示时长（秒）与同时最多几条的范围。 */
export const TOAST_SECONDS = { min: 3, max: 60 } as const
export const TOAST_MAX = { min: 1, max: 10 } as const

export type AlertPrefs = {
  /** 弹出提示几秒后自己收起；关了一直留着，点 × 或「全部关掉」才收。 */
  autoHide: boolean
  /** 自动收起开着时，一条提示显示几秒（3–60）。 */
  toastSeconds: number
  /** 同时最多显示几条（1–10）；再来新的，最旧的一条先收起。告警面板的触发记录不受影响。 */
  toastMax: number
  /** 提示出现在窗口的哪个角。 */
  toastPosition: ToastPosition
  /** 触发时也发一条系统通知（浏览器的 Notification；没授权时不发）。 */
  desktop: boolean
  /** 图上告警线的颜色，#rrggbb；null 用主题的琥珀色。 */
  lineColor: string | null
  /** 图上只画生效的告警；关了停止、已触发、已过期的也画，颜色淡一些、不能拖。 */
  onlyActive: boolean
}

export const DEFAULT_ALERT_PREFS: AlertPrefs = {
  autoHide: true,
  toastSeconds: 10,
  toastMax: 4,
  toastPosition: 'bottom-right',
  desktop: false,
  lineColor: null,
  onlyActive: true,
}

/** 整数，夹进范围；不是数的用默认值。 */
const clampInt = (value: unknown, range: { min: number; max: number }, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(range.max, Math.max(range.min, Math.round(value)))
    : fallback

const isHexColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)

export function decodeAlertPrefs(value: unknown): AlertPrefs {
  const raw = (value ?? {}) as Partial<AlertPrefs>
  return {
    autoHide: raw.autoHide !== false,
    toastSeconds: clampInt(raw.toastSeconds, TOAST_SECONDS, DEFAULT_ALERT_PREFS.toastSeconds),
    toastMax: clampInt(raw.toastMax, TOAST_MAX, DEFAULT_ALERT_PREFS.toastMax),
    toastPosition: TOAST_POSITIONS.includes(raw.toastPosition as ToastPosition)
      ? (raw.toastPosition as ToastPosition)
      : DEFAULT_ALERT_PREFS.toastPosition,
    desktop: raw.desktop === true,
    lineColor: isHexColor(raw.lineColor) ? raw.lineColor.toLowerCase() : null,
    onlyActive: raw.onlyActive !== false,
  }
}

export const sameAlertPrefs = (a: AlertPrefs, b: AlertPrefs) =>
  (Object.keys(a) as (keyof AlertPrefs)[]).every((key) => a[key] === b[key])
