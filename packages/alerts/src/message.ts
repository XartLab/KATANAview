// SPDX-License-Identifier: AGPL-3.0-only
import type { BarRow } from './bars.ts'

// 告警名与消息里的占位符（#1991，照 TradingView 告警消息的变量：{{ticker}} {{exchange}} {{interval}} {{open}} {{high}} {{low}} {{close}}
// {{volume}} {{time}} {{timenow}} {{plot_0}} … {{plot("名字")}}；出处 TradingView 帮助中心「How to use a variable value in alert」，
// 2026-11-15 本次抓取被拦、没读到，名字照记忆里的写法，待核对）。
// - {{ticker}} 是品种代码去掉交易所后缀（BTCUSDT-PERP.OKX 的 BTCUSDT-PERP），{{exchange}} 是后缀；
// - {{time}} 是触发那根 K 线的开盘时刻、{{timenow}} 是触发的时刻，都写 UTC 的 ISO（到秒，如 2026-11-15T08:00:00Z）；
// - {{plot_N}} 是主条件那条脚本的第 N 个输出在这一根上的值，{{plot("名字")}} 按输出名找；
// - 不认识的、取不到的原样留着（看得出写错了），不报错。

export type PlaceholderContext = {
  symbol: string
  interval: string
  bar: BarRow
  now: number
  /** 主条件那条脚本各输出在这一根上的值，与 names 一一对应；看的是价格时都是空的。 */
  plots: readonly number[]
  names: readonly string[]
}

const iso = (time: number) => new Date(time).toISOString().replace(/\.\d{3}Z$/, 'Z')

const PATTERN = /\{\{\s*(?:plot\(\s*"([^"]*)"\s*\)|([a-z]+)(?:_(\d+))?)\s*\}\}/g

export function fillPlaceholders(template: string, context: PlaceholderContext): string {
  const dot = context.symbol.lastIndexOf('.')
  return template.replace(PATTERN, (whole, name: string | undefined, word: string | undefined, index?: string) => {
    if (name !== undefined) {
      const at = context.names.indexOf(name)
      return at >= 0 && at < context.plots.length ? String(context.plots[at]) : whole
    }
    if (index !== undefined) {
      const value = word === 'plot' ? context.plots[Number(index)] : undefined
      return value === undefined ? whole : String(value)
    }
    switch (word) {
      case 'ticker':
        return dot < 0 ? context.symbol : context.symbol.slice(0, dot)
      case 'exchange':
        return dot < 0 ? '' : context.symbol.slice(dot + 1)
      case 'interval':
        return context.interval
      case 'open':
      case 'high':
      case 'low':
      case 'close':
      case 'volume':
        return String(context.bar[word])
      case 'time':
        return iso(context.bar.time)
      case 'timenow':
        return iso(context.now)
      default:
        return whole
    }
  })
}
