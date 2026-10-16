import type { Trade } from '@katanaview/chart'
import { type Instrument } from '@katanaview/market'
import { SIM_INSTRUMENTS } from '@katanaview/market/sim'
import { currentReplay, replayTime, subscribeReplay } from '../connections/replay'
import { REPLAY_AVAILABLE, replaySource } from '../connections/sources'
import { D } from '../ledger/num'
import type { InstrumentInput } from '../ledger/actions'
import type { RawPrint, ReplayPort } from './types'

// 应用里回放场所的数据来源：现在回放到哪一刻（connections/replay.ts，离散的步）、这一段回放自己的数据源的逐笔成交（connections/sources.ts 的 replaySource(session)）。
// 数据源按回放段建、与回放范围（单图 / 全部图表）无关：撮合用的就是发起的那张图看到的那一路，不用实时成交（决策记录 0016）。
// 回放场所只认 types.ts 的 ReplayPort；回放的界面、时钟怎么改，只要这里还能给出「回放的一段、到了哪一刻、回放到的逐笔」就行。

const toRaw = (trade: Trade): RawPrint => ({
  id: trade.id,
  time: trade.time,
  price: trade.price,
  amount: trade.amount,
  side: trade.side,
  ...(trade.before ? { bid: trade.before.bid, ask: trade.before.ask } : {}),
})

export function appReplayPort(): ReplayPort {
  return {
    current: () => {
      const replay = REPLAY_AVAILABLE ? currentReplay() : null
      return replay ? { session: replay.session, time: Math.floor(replayTime(replay, Date.now())) } : null
    },
    subscribe: subscribeReplay,
    tape: (session, instrument, onPrints) => {
      const feed = replaySource(session).feed()
      return feed.subscribeTrades?.({ symbol: instrument }, (trades) => onPrints(trades.map(toRaw))) ?? (() => {})
    },
  }
}

const decimal = (value: number) => new D(value).toFixed()

/** 品种规格从品种目录来：现在回放只回放模拟市场，所以只认模拟品种（永续按 U 本位线性合约，现货不能做空）。 */
export function appSpecFor(ref: string): InstrumentInput | null {
  if (!REPLAY_AVAILABLE) return null
  const found: Instrument | undefined = SIM_INSTRUMENTS.find((item) => item.ref === ref)
  if (!found || (found.product !== 'perp' && found.product !== 'spot')) return null
  return {
    ref: found.ref,
    kind: found.product === 'perp' ? 'linear' : 'spot',
    base: found.base,
    quote: found.quote,
    tickSize: decimal(found.tickSize),
    contractSize: '1',
    qtyStep: '0',
  }
}

/** 默认下单数量（照 TradingView 帮助中心 Replay Trading：数量默认 1，外汇 1000，2026-10-11 读）。 */
export const defaultQtyFor = (category: string): string => (category === 'forex' ? '1000' : '1')

/** 品种的默认下单数量：品种目录里认得的看它的资产类别，认不得的按 1。 */
export const appDefaultQty = (ref: string): string =>
  defaultQtyFor(SIM_INSTRUMENTS.find((item) => item.ref === ref)?.category ?? '')
