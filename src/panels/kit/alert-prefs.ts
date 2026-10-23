// SPDX-License-Identifier: AGPL-3.0-only

// 告警的显示与通知设置（#535，「设置 › 告警」）：照 TradingView 图表设置里的 Alerts 一节（告警线颜色、只显示生效的告警、
// 弹窗自动收起，2026-10-22 读自其帮助中心）与 ATAS 的桌面通知（Show）。跟账户走，所有工作区和标签页共用。

export type AlertPrefs = {
  /** 弹出提示几秒后自己收起；关了一直留着，点 × 或「全部关掉」才收。 */
  autoHide: boolean
  /** 触发时也发一条系统通知（浏览器的 Notification；没授权时不发）。 */
  desktop: boolean
  /** 图上告警线的颜色，#rrggbb；null 用主题的琥珀色。 */
  lineColor: string | null
  /** 图上只画生效的告警；关了停止、已触发、已过期的也画，颜色淡一些、不能拖。 */
  onlyActive: boolean
}

export const DEFAULT_ALERT_PREFS: AlertPrefs = { autoHide: true, desktop: false, lineColor: null, onlyActive: true }

const isHexColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)

export function decodeAlertPrefs(value: unknown): AlertPrefs {
  const raw = (value ?? {}) as Partial<AlertPrefs>
  return {
    autoHide: raw.autoHide !== false,
    desktop: raw.desktop === true,
    lineColor: isHexColor(raw.lineColor) ? raw.lineColor.toLowerCase() : null,
    onlyActive: raw.onlyActive !== false,
  }
}

export const sameAlertPrefs = (a: AlertPrefs, b: AlertPrefs) =>
  a.autoHide === b.autoHide && a.desktop === b.desktop && a.lineColor === b.lineColor && a.onlyActive === b.onlyActive
