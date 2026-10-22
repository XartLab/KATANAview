// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/chart'
import { closedBars, type Instrument } from '@katanaview/market'
import { replayTradesGap } from '@katanaview/market/wire'
import { currentReplay, replayTime, subscribeReplay } from '../connections/replay'
import { knownInstrument } from '../connections/data-sources'
import { replaySourceFor } from '../connections/sources'
import { D, type InstrumentInput } from '@katanaview/ledger'
import type { RawPrint, ReplayFidelity, ReplayPort } from '@katanaview/execution'

// 应用里回放场所的数据来源：现在回放到哪一刻（connections/replay.ts，离散的步）、这一段回放里品种所在交易所的回放数据源（经本机服务做的回放，connections/sources.ts 的 replaySourceFor）的逐笔成交；
// 回放到的这一刻交易所取不到逐笔的（数据源声明的 replayHistory，#394）按 K 线估算，给已收盘的最细 K 线。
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

/** 这个品种在它的回放数据源里属于哪类产品的历史（逐笔能取多久、估算用的最细周期）；没有说法是 undefined。 */
const historyOf = (session: number, instrument: string) => {
  const product = knownInstrument(instrument)?.product
  return product
    ? replaySourceFor(session, instrument)?.replayHistory?.find((item) => item.product === product)
    : undefined
}

export function appReplayPort(): ReplayPort {
  const current = () => {
    const replay = currentReplay()
    return replay ? { session: replay.session, time: Math.floor(replayTime(replay, Date.now())) } : null
  }
  return {
    current,
    subscribe: subscribeReplay,
    fidelity: (session, instrument): ReplayFidelity => {
      const now = current()
      const history = historyOf(session, instrument)
      if (!now || now.session !== session || !history) return 'tick'
      return replayTradesGap([history], history.product, now.time, Date.now()) ? 'bar' : 'tick'
    },
    tape: (session, instrument, onPrints) => {
      const feed = replaySourceFor(session, instrument)?.feed()
      return feed?.subscribeTrades?.({ symbol: instrument }, (trades) => onPrints(trades.map(toRaw))) ?? (() => {})
    },
    bars: (session, instrument, onBars) => {
      const finest = historyOf(session, instrument)?.finest
      const feed = replaySourceFor(session, instrument)?.feed()
      if (!finest || !feed) return () => {}
      return feed.subscribeBars({ symbol: instrument, interval: finest }, closedBars(finest, onBars))
    },
  }
}

const decimal = (value: number) => new D(value).toFixed()

/** 品种规格从拉到的品种目录来：只认永续与现货（永续按 U 本位线性合约，现货不能做空）；目录还没到时认不得。 */
export function appSpecFor(ref: string): InstrumentInput | null {
  const found: Instrument | undefined = knownInstrument(ref)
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
export const appDefaultQty = (ref: string): string => defaultQtyFor(knownInstrument(ref)?.category ?? '')
