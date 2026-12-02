// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { translateText } from '../../i18n/translate-message'
import { categoryName, productName, venueById } from '@katanaview/market/catalog'
import { contractSize, hasContractSize, tradesRoundTheClock, type Instrument } from '@katanaview/market/instruments'
import { rulesFor, type SessionPhase, type SessionSpan } from '@katanaview/market/rules'
import { zoneOffsetLabel } from '../../time/zone'

// 品种信息窗（#700）的各行：代码、名称、交易所、类型、最小变动价位、合约乘数、交易时段、时区、数据源。
// 照 TradingView 的 Symbol info 对话框（图表库 action showSymbolInfoDialog，对齐表 6.87；字段按 LibrarySymbolInfo：
// ticker、description、exchange、type、minmov / pricescale、pointvalue、session、timezone，2026-10-26 按对齐表与 #193 的转述，原页待核对）。
// 字段一律从市场包的品种目录与交易规则读：数据源没给的写「未知」，不按品种类别猜。

export type SymbolInfoRow = {
  key: 'code' | 'name' | 'venue' | 'type' | 'tick' | 'multiplier' | 'sessions' | 'zone' | 'source'
  label: string
  /** 一行一段；交易时段一段一行。 */
  lines: readonly string[]
  /** 这一项数据源没给（写的是「未知」）。 */
  unknown: boolean
}

/** 数据源没给的字段写的字。 */
export const unknownText = (): string => t`未知`

/** 最小变动价位、合约乘数这类步长写成字：不带科学计数法（1e-7 写成 0.0000001），不带浮点尾巴。 */
export function stepText(value: number): string {
  const text = String(Number(value.toPrecision(12)))
  if (!text.includes('e')) return text
  return value.toFixed(20).replace(/\.?0+$/, '')
}

function phaseName(phase: SessionPhase): string {
  switch (phase) {
    case 'open_auction':
      return t`开盘集合竞价`
    case 'continuous':
      return t`连续竞价`
    case 'break':
      return t`午休`
    case 'close_auction':
      return t`收盘集合竞价`
    case 'after_hours':
      return t`盘后固定价格交易`
    case 'closed':
      return t`休市`
  }
}

/** 规则里的时段写成一段一行（09:15–09:30 开盘集合竞价）；相邻的同一阶段并成一段（开盘集合竞价按能不能撤单分了两段）。 */
export function sessionLines(sessions: readonly SessionSpan[]): string[] {
  const merged: { phase: SessionPhase; from: string; to: string }[] = []
  for (const span of sessions) {
    const last = merged.at(-1)
    if (last && last.phase === span.phase && last.to === span.from) last.to = span.to
    else merged.push({ phase: span.phase, from: span.from, to: span.to })
  }
  return merged.map((span) => `${span.from}–${span.to} ${phaseName(span.phase)}`)
}

/** 时区写成 IANA 名加这一刻的偏移：Asia/Shanghai（UTC+8）；UTC 只写 UTC。 */
function zoneText(zone: string, time: number): string {
  if (zone === 'UTC') return 'UTC'
  const offset = zoneOffsetLabel(zone, time)
  return t`${zone}（${offset}）`
}

/**
 * 品种信息窗的各行。time 是数据源的「现在」（毫秒）：交易规则按日期分层（如主板 ST 的涨跌幅），时区偏移按这一刻算（夏令时）。
 * sourceName 是品种所在数据源的名字（没有是 null）。
 */
export function symbolInfoRows(instrument: Instrument, sourceName: string | null, time: number): SymbolInfoRow[] {
  const unknown = unknownText()
  const row = (key: SymbolInfoRow['key'], label: string, value: string | readonly string[] | null | undefined) => {
    const lines = value === null || value === undefined ? [] : typeof value === 'string' ? [value] : value
    return lines.every((line) => line.trim() === '')
      ? { key, label, lines: [unknown], unknown: true }
      : { key, label, lines, unknown: false }
  }
  const venue = venueById(instrument.venue)
  const rules = rulesFor(instrument, time)
  const tick = rules?.tickSize ?? instrument.tickSize
  const zone = rules?.timeZone ?? venue?.timeZone ?? null
  let sessions: readonly string[] | null = null
  if (tradesRoundTheClock(instrument)) sessions = [t`7×24 连续交易`]
  else if (rules) sessions = sessionLines(rules.sessions)
  const multiplier = hasContractSize(instrument) ? contractSize(instrument) : undefined
  return [
    row('code', t`代码`, instrument.code),
    row('name', t`名称`, instrument.name),
    row('venue', t`交易所`, venue ? translateText(venue.name) : undefined),
    row(
      'type',
      t`类型`,
      `${translateText(categoryName(instrument.category))} · ${translateText(productName(instrument.product))}`,
    ),
    row('tick', t`最小变动价位`, Number.isFinite(tick) && tick > 0 ? stepText(tick) : null),
    row(
      'multiplier',
      t`合约乘数`,
      multiplier !== undefined && Number.isFinite(multiplier) && multiplier > 0 ? stepText(multiplier) : null,
    ),
    row('sessions', t`交易时段`, sessions),
    row('zone', t`时区`, zone === null ? null : zoneText(zone, time)),
    row('source', t`数据源`, sourceName),
  ]
}
