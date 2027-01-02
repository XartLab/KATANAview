// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'

export type ScriptStarter = {
  id: string
  kind: 'strategy' | 'indicator'
  name: string
  /** 一句话：它画什么，或者什么时候买卖。 */
  note: string
  code: string
}

/** 策略的第一行：一万本金、每次用一成，跟新建策略的老模板一样。 */
const strategy = (name: string, overlay = true) =>
  `strategy("${name}", overlay=${overlay}, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=10)`

const lines = (...list: string[]) => ['//@version=6', ...list].join('\n') + '\n'

/** 新建脚本时挑的起点。每份都能直接跑，参数都写成 input，图上和参数地图里能拖。 */
export function scriptStarters(): ScriptStarter[] {
  const starters: (Omit<ScriptStarter, 'code' | 'name'> & { name: string; body: (name: string) => string })[] = [
    {
      id: 'strategy',
      kind: 'strategy',
      name: t`空白策略`,
      note: t`只有第一行`,
      body: () => lines(strategy(t`我的策略`), ''),
    },
    {
      id: 'cross',
      kind: 'strategy',
      name: t`均线交叉策略`,
      note: t`快线上穿买，下穿平，带止损`,
      body: (name) =>
        lines(
          strategy(name),
          `fastLen = input.int(6, "${t`快线周期`}", minval=1)`,
          `slowLen = input.int(17, "${t`慢线周期`}", minval=2)`,
          'fast = ta.ema(close, fastLen)',
          'slow = ta.ema(close, slowLen)',
          `plot(fast, "${t`快线`}", color=color.aqua)`,
          `plot(slow, "${t`慢线`}", color=color.orange)`,
          'if ta.crossover(fast, slow)',
          `    strategy.entry("${t`做多`}", strategy.long)`,
          'if strategy.position_size > 0',
          `    strategy.exit("${t`止损`}", "${t`做多`}", stop=strategy.position_avg_price * 0.98)`,
          'if ta.crossunder(fast, slow)',
          `    strategy.close("${t`做多`}")`,
        ),
    },
    {
      id: 'breakout',
      kind: 'strategy',
      name: t`通道突破策略`,
      note: t`破前高买，破前低平`,
      body: (name) =>
        lines(
          strategy(name),
          `entryLen = input.int(20, "${t`前几根的高点`}", minval=2)`,
          `exitLen = input.int(10, "${t`前几根的低点`}", minval=2)`,
          'upper = ta.highest(high, entryLen)[1]',
          'lower = ta.lowest(low, exitLen)[1]',
          `plot(upper, "${t`前高`}", color=color.green)`,
          `plot(lower, "${t`前低`}", color=color.red)`,
          'if close > upper',
          `    strategy.entry("${t`做多`}", strategy.long)`,
          'if close < lower',
          `    strategy.close("${t`做多`}")`,
        ),
    },
    {
      id: 'reversion',
      kind: 'strategy',
      name: t`RSI 回归策略`,
      note: t`跌过头买，回到中间平`,
      body: (name) =>
        lines(
          strategy(name, false),
          `length = input.int(14, "${t`RSI 周期`}", minval=2)`,
          `low_ = input.int(30, "${t`低到多少买`}", minval=1, maxval=50)`,
          `back = input.int(50, "${t`回到多少平`}", minval=30, maxval=90)`,
          'value = ta.rsi(close, length)',
          'plot(value, "RSI", color=color.purple)',
          'hline(50)',
          'if ta.crossunder(value, low_)',
          `    strategy.entry("${t`做多`}", strategy.long)`,
          'if ta.crossover(value, back)',
          `    strategy.close("${t`做多`}")`,
        ),
    },
    {
      id: 'indicator',
      kind: 'indicator',
      name: t`空白指标`,
      note: t`只画收盘价`,
      body: () => lines(`indicator("${t`我的指标`}", overlay=true)`, 'plot(close)'),
    },
    {
      id: 'average',
      kind: 'indicator',
      name: 'EMA',
      note: t`一条均线`,
      body: (name) =>
        lines(
          `indicator("${name}", overlay=true)`,
          `length = input.int(20, "${t`周期`}", minval=1)`,
          'plot(ta.ema(close, length), color=color.orange)',
        ),
    },
    {
      id: 'bands',
      kind: 'indicator',
      name: t`布林带`,
      note: t`中线和上下轨`,
      body: (name) =>
        lines(
          `indicator("${name}", overlay=true)`,
          `length = input.int(20, "${t`周期`}", minval=2)`,
          `width = input.float(2.0, "${t`几倍标准差`}", minval=0.1, step=0.1)`,
          '[middle, upper, lower] = ta.bb(close, length, width)',
          'plot(middle, color=color.gray)',
          'top = plot(upper, color=color.blue)',
          'bottom = plot(lower, color=color.blue)',
          'fill(top, bottom, color=color.new(color.blue, 90))',
        ),
    },
    {
      id: 'volume',
      kind: 'indicator',
      name: t`成交量异动`,
      note: t`比平时大几倍，超过就变色`,
      body: (name) =>
        lines(
          `indicator("${name}")`,
          `length = input.int(20, "${t`跟前几根比`}", minval=2)`,
          `limit = input.float(2.0, "${t`几倍算异动`}", minval=0.5, step=0.1)`,
          'times = volume / ta.sma(volume, length)',
          'plot(times, style=plot.style_columns, color=times > limit ? color.orange : color.gray)',
          'hline(1)',
        ),
    },
  ]
  return starters.map(({ body, ...item }) => ({ ...item, code: body(item.name) }))
}
