// SPDX-License-Identifier: AGPL-3.0-only
import { createSimDataSource } from '../sim'
import { SIM_EPOCH } from '../sim/minute'
import { START, manualClock } from '../wire/test-support.ts'
import { msToNs } from '../wire/standard/index.ts'
import type { ConformanceRig, ConformanceSubject, HistoryCase, LiveCase } from './test-audit.ts'

// 模拟行情的一致性用例（#1620）：sim.conformance.test.ts 跑全套，suite.test.ts 拿它当好的源。模拟市场与现有 Datafeed 不动，sim/standard.ts 是转换层。
// 窗口都在 START 之前：加密品种取 START 前的几分钟到几天；A 股取 2026-06 的交易日（004998 在 2026-06-15 除权除息，004997 是 ST，
// 主板 ST 当时涨跌幅 5%）。覆盖沪深主板、创业板、科创板、北交所各一只，涨跌幅 10%、20%、30%、5% 都核对到。

const at = (iso: string) => msToNs(Date.parse(iso))
const PERP = 'SIM1USDT-PERP.SIM'
const SPOT = 'SIM3USDT.SIM'
const EX_RIGHTS = '004998.XSHE'
const A_SHARES = ['605990.XSHG', EX_RIGHTS, '309790.XSHE', '689990.XSHG', '920999.BJSE', '004997.XSHE']

const history: HistoryCase[] = [
  // 加密（7×24，没有涨跌幅）
  { schema: 'ohlcv-1s', instrument: PERP, start: at('2026-10-06T10:00:00Z'), end: at('2026-10-06T10:02:00Z') },
  { schema: 'ohlcv-1m', instrument: PERP, start: at('2026-10-06T10:00:00Z'), end: at('2026-10-06T12:00:00Z') },
  { schema: 'ohlcv-1h', instrument: SPOT, start: at('2026-10-05T00:00:00Z'), end: at('2026-10-06T00:00:00Z') },
  { schema: 'ohlcv-1d', instrument: PERP, start: at('2026-10-01T00:00:00Z'), end: at('2026-10-06T00:00:00Z') },
  { schema: 'trades', instrument: PERP, start: at('2026-10-06T12:00:00Z'), end: at('2026-10-06T12:00:20Z') },
  { schema: 'definition', instrument: PERP, start: msToNs(SIM_EPOCH), end: at('2026-10-06T12:00:00Z') },
  { schema: 'x-liquidation', instrument: PERP, start: at('2026-10-06T10:00:00Z'), end: at('2026-10-06T12:00:00Z') },
  { schema: 'definition', instrument: SPOT, start: msToNs(SIM_EPOCH), end: at('2026-10-06T12:00:00Z') },
  // A 股：交易日里的分钟、秒、小时、逐笔，和 2026-06 的日线（涨跌停、除权除息、新股例外的核对都靠它）
  { schema: 'ohlcv-1s', instrument: EX_RIGHTS, start: at('2026-06-15T01:30:00Z'), end: at('2026-06-15T01:32:00Z') },
  { schema: 'ohlcv-1m', instrument: EX_RIGHTS, start: at('2026-06-15T01:00:00Z'), end: at('2026-06-15T07:30:00Z') },
  { schema: 'ohlcv-1h', instrument: EX_RIGHTS, start: at('2026-06-15T00:00:00Z'), end: at('2026-06-16T00:00:00Z') },
  { schema: 'trades', instrument: EX_RIGHTS, start: at('2026-06-15T01:30:00Z'), end: at('2026-06-15T01:30:30Z') },
  ...A_SHARES.flatMap((instrument): HistoryCase[] => [
    {
      schema: 'ohlcv-1d',
      instrument,
      start: at('2026-06-08T00:00:00Z'),
      end: at('2026-06-20T00:00:00Z'),
      minRecords: 5,
    },
    { schema: 'ohlcv-1m', instrument, start: at('2026-06-16T01:30:00Z'), end: at('2026-06-16T07:30:00Z') },
    { schema: 'definition', instrument, start: msToNs(SIM_EPOCH), end: at('2026-10-06T12:00:00Z') },
    {
      schema: 'statistics',
      instrument,
      start: at('2026-06-08T00:00:00Z'),
      end: at('2026-06-20T00:00:00Z'),
      minRecords: 5,
    },
    { schema: 'status', instrument, start: at('2026-06-15T00:00:00Z'), end: at('2026-06-17T00:00:00Z'), minRecords: 4 },
  ]),
  {
    schema: 'cn-corporate-action',
    instrument: EX_RIGHTS,
    start: at('2026-06-01T00:00:00Z'),
    end: at('2026-07-01T00:00:00Z'),
  },
  {
    schema: 'cn-adjust-factor',
    instrument: EX_RIGHTS,
    start: at('2026-06-01T00:00:00Z'),
    end: at('2026-07-01T00:00:00Z'),
  },
]

const live: LiveCase[] = [
  { schema: 'ohlcv-1s', instrument: PERP, advanceMs: 5_000 },
  { schema: 'ohlcv-1m', instrument: PERP, advanceMs: 6_000 },
  { schema: 'ohlcv-1h', instrument: SPOT, advanceMs: 2_000 },
  { schema: 'ohlcv-1d', instrument: PERP, advanceMs: 2_000 },
  { schema: 'trades', instrument: PERP, advanceMs: 3_000, minRecords: 20 },
  { schema: 'mbp-1', instrument: PERP, advanceMs: 5_000, stepMs: 100, minRecords: 3 },
  { schema: 'mbp-10', instrument: PERP, advanceMs: 5_000, stepMs: 100, minRecords: 10 },
  { schema: 'x-book-delta', instrument: PERP, advanceMs: 5_000, stepMs: 100, minRecords: 50 },
  { schema: 'x-liquidation', instrument: PERP, advanceMs: 600_000, stepMs: 1_000 },
]

/** 模拟行情：手动时钟定在 START，每个测试造一个新的。 */
export const simRig = (): ConformanceRig => {
  const clock = manualClock(START)
  return { source: createSimDataSource(clock), advance: (ms) => clock.advance(ms) }
}

export const simSubject: ConformanceSubject = { name: '模拟行情', create: simRig, history, live }
