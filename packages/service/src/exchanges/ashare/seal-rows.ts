// SPDX-License-Identifier: AGPL-3.0-only
// 封板盘口的两头：涨跌停价由规则表算（同全站一份），数据集的一行由 Rust 的记录拼出来；判定与比较都在 data-engine（ashare/seal.rs）。
import type { AshareSealReason, AshareSealSide, AshareSealState } from '@katanaview/data-engine'
import type { Instrument } from '@katanaview/market/instruments'
import { limitPrices, rulesFor } from '@katanaview/market/rules'

export type SealSide = AshareSealSide

/** 这一刻的涨跌停价与最小价位；不设涨跌幅的（新股头几天、交易所没有规则）没有板价。 */
export function sealLimits(
  instrument: Instrument,
  time: number,
  prevClose: number,
): { limitUp?: number; limitDown?: number; tick: number } {
  const rules = rulesFor(instrument, time)
  const tick = rules?.tickSize ?? instrument.tickSize
  if (!rules) return { tick }
  const limit = limitPrices(rules, prevClose, tick)
  return limit ? { limitUp: limit.up, limitDown: limit.down, tick } : { tick }
}

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const or = (value: number | null | undefined) => value ?? null

/**
 * cn.seals 的一行（列见 wire/cn/seals.ts）：池子那一行的名字、连板、首封、行业、上游封单额，加这只票的记录。
 * pending 是整张表的取不到原因（没有五档、历史日期）：有它就不看记录；没有记录是「还没取到」。
 */
export function sealRow(
  pool: Readonly<Record<string, unknown>>,
  side: SealSide,
  state: AshareSealState | null,
  pending: AshareSealReason | null,
): Record<string, string | number | boolean | null> {
  const live = pending ? null : state
  const verdict = pending
    ? { status: 'pending' as const, reason: pending }
    : (live?.verdict ?? { status: 'pending' as const, reason: 'not_fetched' as const })
  const placed = verdict.status === 'real' || verdict.status === 'fake'
  const last = live?.events.at(-1) ?? null
  const counts = (kind: string) => live?.events.filter((event) => event.kind === kind).length ?? 0
  return {
    symbol: text(pool.symbol),
    name: text(pool.name) ?? text(pool.symbol),
    side,
    streak: number(pool.streak),
    firstSealedAt: number(pool.firstSealedAt),
    industry: text(pool.industry),
    poolSealAmount: number(pool.sealAmount),
    status: verdict.status,
    reason: verdict.status === 'pending' ? (verdict.reason ?? null) : null,
    limitPrice: placed ? or(verdict.price) : null,
    qty: placed ? or(verdict.qty) : null,
    amount: placed ? or(verdict.amount) : null,
    against: placed ? or(verdict.against) : null,
    depthAt: or(live?.at),
    lastEvent: last?.kind ?? null,
    lastEventAt: last?.time ?? null,
    opens: counts('open'),
    drops: counts('drop'),
    eventCount: live?.eventCount ?? 0,
    // 事与走势是 JSON 文字（数据集的格只能是标量）：事是 [时刻, 种类, 封单额, 上一次的封单额]，走势是 [分钟时刻, 封单额]。
    events: live ? JSON.stringify(live.events.map((e) => [e.time, e.kind, or(e.amount), or(e.before)])) : null,
    trail: live && live.trail.length > 0 ? JSON.stringify(live.trail.map((p) => [p.minute, p.amount])) : null,
  }
}
