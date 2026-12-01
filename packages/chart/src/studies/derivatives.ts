// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { BLUE, DOWN, MUTED, UP, line, out, signColors } from './study-kit'
import type { Plot, Series, StudyDef } from './types'

// 永续的衍生品副图（#1995 M5）：持仓量、资金费率、强平。数据在柱上（Bar 的 openInterest、fundingRate、liqLong、liqShort，
// 由 market 包的 withDerivatives 对上去），这里只画；柱上没有的那一根是空的，不拿 0 或上一根冒充。
// 参照（只读、记出处，2026-11-15 读）：ATAS 的 Open Interest 指标是一根线（help.atas.net 的 OpenInterest 条目，指标源码
// Technical/OpenInterest.cs）；TradingView 的资金费率（Funding rate: a guide to market sentiment）按每期结算画成柱、正负分色，
// 持仓量（Open Interest）是线。强平按多空分向：多头被强平往下、空头被强平往上（Coinglass 同款，Tardis 的 liquidation 方向约定见 Liquidation 类型）。

const pick = (bars: readonly Bar[], read: (bar: Bar) => number | undefined): Series =>
  bars.map((bar) => {
    const value = read(bar)
    return value !== undefined && Number.isFinite(value) ? value : null
  })

export const OPEN_INTEREST: StudyDef = {
  id: 'open-interest',
  title: 'Open Interest',
  short: 'OI',
  overlay: false,
  precision: 2,
  inputs: [],
  compute: (bars) =>
    out([
      line(
        'oi',
        'Open interest',
        pick(bars, (bar) => bar.openInterest),
        BLUE,
      ),
    ]),
}

export const FUNDING_RATE: StudyDef = {
  id: 'funding-rate',
  title: 'Funding Rate',
  short: 'Funding',
  overlay: false,
  precision: 4,
  inputs: [],
  compute: (bars) => {
    const values = pick(bars, (bar) => bar.fundingRate)
    return out(
      [{ key: 'funding', title: 'Funding rate %', kind: 'histogram', values, color: UP, colors: signColors(values) }],
      {
        levels: [{ value: 0, color: MUTED }],
      },
    )
  },
}

export const LIQUIDATIONS: StudyDef = {
  id: 'liquidations',
  title: 'Liquidations',
  short: 'Liq',
  overlay: false,
  precision: 3,
  inputs: [],
  compute: (bars) => {
    const long = pick(bars, (bar) => bar.liqLong)
    const short = pick(bars, (bar) => bar.liqShort)
    const plots: Plot[] = [
      // 多头被强平画在零线下面（强平单是卖出），空头被强平画在上面。
      {
        key: 'short',
        title: 'Short liquidated',
        kind: 'histogram',
        values: short,
        color: UP,
      },
      {
        key: 'long',
        title: 'Long liquidated',
        kind: 'histogram',
        values: long.map((value) => (value === null ? null : -value)),
        color: DOWN,
      },
    ]
    return out(plots, { levels: [{ value: 0, color: MUTED }] })
  },
}

export const DERIVATIVES_STUDIES: readonly StudyDef[] = [OPEN_INTEREST, FUNDING_RATE, LIQUIDATIONS]
