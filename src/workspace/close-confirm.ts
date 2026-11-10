// SPDX-License-Identifier: AGPL-3.0-only
import { emptyConfig, sameSnapshot } from '../panels/kit/config'
import type { PanelInstance } from '../panels/kit/types'
import { specFor } from '../panels/registry'

// 关面板前确认（#750）：照 ATAS Common Settings › Closing Modules（关模块前问一声，可选 Don't Ask Again / Today，
// 2026-10-26 按对齐表 docs/parity/atas-x.md 第 11 节第 35 行与 help.atas.net 的 Common Settings 一页）。
// 只问用户动过的面板：设置、列、工具条与默认不同，或加了指标、画了图；原样的面板直接关。
// 只在界面上问：Agent（window.katana）改布局关掉面板走控制器，不经这里，从不弹框。
// 纯函数，时间由调用方给（毫秒），单测可以拨。

/** 关闭确认的静音：null 是每次都问；'forever' 是不再询问；'YYYY-MM-DD'（本机日期）是那一天不再问，第二天照常问。 */
export type CloseMute = string | null

export type CloseMuteScope = 'forever' | 'today'

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** 本机时区的日期（「今天」按用户电脑上的日子算）。 */
export function dayKey(now: number): string {
  const date = new Date(now)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** 存档里读出的静音：认不出的当作每次都问。 */
export function decodeCloseMute(value: unknown): CloseMute {
  return value === 'forever' || (typeof value === 'string' && DAY.test(value)) ? value : null
}

/** 对话框里选了「不再询问」或「今天不再问」以后存的值。 */
export function muteFor(scope: CloseMuteScope, now: number): CloseMute {
  return scope === 'forever' ? 'forever' : dayKey(now)
}

/** 现在关改过的面板要不要问。 */
export function shouldConfirmClose(mute: CloseMute, now: number): boolean {
  if (mute === null) return true
  if (mute === 'forever') return false
  return mute !== dayKey(now)
}

/** 面板有没有用户改动：配置跟一个新开的同种面板不一样（设置、列、工具条、指标），或者画过图。 */
export function panelHasChanges(widget: PanelInstance): boolean {
  if (Object.values(widget.drawings ?? {}).some((list) => list.length > 0)) return true
  return !sameSnapshot(specFor(widget.kind), emptyConfig(specFor(widget.kind)), widget.config)
}

/** 要关的这些面板里改过的有几个（关闭其他、关闭所有、关工作区只问一次，对话框里写这个数）。 */
export function changedCount(widgets: readonly PanelInstance[]): number {
  return widgets.filter(panelHasChanges).length
}
