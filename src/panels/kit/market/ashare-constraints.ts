// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from '@katanaview/market/instruments'
import { rulesFor } from '@katanaview/market/rules'
import type { AshareConstraints } from '../../../connections/sources/research'

// 图上策略的 A 股约束（#2170）：规则从规则表（market/rules.ts 的 rulesFor：T+1、涨跌幅、申报单位）取，
// 费率从模拟盘默认值（execution/paper-defaults.ts 的 PAPER_DEFAULTS.ashare）取，不在这里另抄一份数。服务只照着算（research/route.ts）。

/**
 * A 股约束这一次有没有用上（#2170）：applied 是用上了（规则的数值与来源写在报告里）；off 写原因：
 * not-ashare 品种不是 A 股（没有交易所规则）、user 用户在回测面板里关了、engine 这个引擎（Pine，外部 WASM）不支持。
 */
export type RunConstraints =
  | {
      kind: 'applied'
      settlement: 'T+0' | 'T+1'
      /** 最后一根适用的涨跌幅。 */
      priceLimitPercent: number | null
      /** 涨跌幅随日期变化的分段（按规则表的日期分层，如 ST 主板 2026-07-06 起由 5% 改 10%）；一段都没有是整段同一个幅度。 */
      limitSchedule: { from: number; percent: number | null }[]
      lot: { min: number; step: number }
      /** 图上的价格是复权价：涨跌停价按复权价算，会偏（报告里写明）。 */
      adjusted: boolean
    }
  | { kind: 'off'; reason: 'not-ashare' | 'user' | 'engine' }

/** 沪深北三个场所：只有这些品种有 A 股的成交约束与沪深 300 基准。 */
export const ASHARE_VENUES: readonly string[] = ['XSHG', 'XSHE', 'BJSE']

/** 日线基准：沪深 300 指数（上交所指数代码 000300）。 */
export const CSI300 = '000300.XSHG'

// 印花税只对股票的卖出收；ETF（基金）与可转债不收（模拟盘账户的网关按账户统一一个费率，不分品种；这里按品种类别告诉服务不收，来源待核对：印花税法的税目只列股票转让）。
// 费率不在这里：前端碰不到执行包（依赖规则 frontend-not-execution），服务取模拟盘默认值（PAPER_DEFAULTS）并随结果交回。
const stampDuty = (instrument: Instrument) => (instrument.kind ?? 'stock') === 'stock'

const BEIJING = 8 * 3_600_000
const dayKey = (time: number) => Math.floor((time + BEIJING) / 86_400_000)

/**
 * 涨跌幅按每个交易日在规则表里查（rulesFor 按日期分层：ST 主板 2026-07-06 起 5% 改 10%，新股前几天不设涨跌幅），
 * 只交出变化点（第一天也交一段，服务第一段之前用最后一根的幅度）。
 */
export function limitSchedule(
  instrument: Instrument,
  times: readonly number[],
): { from: number; percent: number | null }[] {
  const out: { from: number; percent: number | null }[] = []
  let day = Number.NaN
  for (const time of times) {
    const today = dayKey(time)
    if (today === day) continue
    day = today
    const percent = rulesFor(instrument, time)?.priceLimitPercent ?? null
    if (out.length === 0 || out[out.length - 1]!.percent !== percent) out.push({ from: time, percent })
  }
  return out
}

/**
 * 这次回测带给服务的 A 股约束，与写进报告的「用没用上」。
 * enabled 是用户在回测面板里的开关；time 是最后一根的时刻（规则按日期分层，新股前几天不设涨跌幅）；adjusted 是图上的价是不是复权价。
 */
export function ashareRun(
  instrument: Instrument | null,
  times: readonly number[],
  enabled: boolean,
  adjusted: boolean,
): { request: AshareConstraints | null; constraints: RunConstraints } {
  if (!instrument || !ASHARE_VENUES.includes(instrument.venue))
    return { request: null, constraints: { kind: 'off', reason: 'not-ashare' } }
  if (!enabled) return { request: null, constraints: { kind: 'off', reason: 'user' } }
  const rules = rulesFor(instrument, times[times.length - 1] ?? 0)
  if (!rules) return { request: null, constraints: { kind: 'off', reason: 'not-ashare' } }
  const { settlement, priceLimitPercent, lot } = rules
  const schedule = limitSchedule(instrument, times)
  return {
    request: { settlement, priceLimitPercent, limitSchedule: schedule, lot, stampDuty: stampDuty(instrument) },
    constraints: {
      kind: 'applied',
      settlement,
      priceLimitPercent,
      limitSchedule: schedule.length > 1 ? schedule : [],
      lot: { min: lot.min, step: lot.step },
      adjusted,
    },
  }
}
