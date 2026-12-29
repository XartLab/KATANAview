// SPDX-License-Identifier: AGPL-3.0-only
import { replayTradesGap } from '@katanaview/market/wire/protocol'
import { currentReplay, replayTime } from '../connections/sources/replay'
import { knownInstrument } from '../connections/sources/data-sources'
import { replaySourceFor } from '../connections/sources/sources'
import { D, type InstrumentInput } from '@katanaview/ledger'
import type { Instrument } from '@katanaview/market/instruments'
import { isCnVenue } from '@katanaview/market/catalog'
import { rulesFor } from '@katanaview/market/rules'

// 界面在开回放账户、下单之前要知道的几样提示，都从前端这一侧已有的东西来（品种目录、回放状态）：品种规格、默认数量、这一段回放里这个品种会按什么撮合。
// 它们只是表单上的提示；实际的撮合、规格以服务里的网关为准（回放场所在服务里，决策记录 0029）。

/** 这个品种在它的回放数据源里属于哪类产品的历史（逐笔能取多久、估算用的最细周期）；没有说法是 undefined。 */
const historyOf = (session: number, instrument: string) => {
  const product = knownInstrument(instrument)?.product
  return product
    ? replaySourceFor(session, instrument)?.replayHistory?.find((item) => item.product === product)
    : undefined
}

/** 这一段回放里这个品种开回放账户会按逐笔（tick）还是按 K 线估算（bar）；没在回放是 null。算法同服务里的回放来源（venues.ts 的 fidelity）。 */
export function appFidelity(instrument: string): 'tick' | 'bar' | null {
  const replay = currentReplay()
  if (!replay) return null
  const history = historyOf(replay.session, instrument)
  if (!history) return 'tick'
  const now = Date.now()
  return replayTradesGap([history], history.product, instrument, Math.floor(replayTime(replay, now)), now)
    ? 'bar'
    : 'tick'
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
    qtyStep: decimal(found.qtyStep ?? 0),
    minQty: decimal(found.minQty ?? found.qtyStep ?? 0),
  }
}

/**
 * 品种目录里的最小下单量步长（没有取最小下单量），面板取整、按 − / + 走一格要用目录的。
 * 目录里没有（认不得、数据源没连）是 null。
 */
export function appQtyStep(ref: string): string | null {
  const found = knownInstrument(ref)
  const step = found?.qtyStep ?? found?.minQty
  return step === undefined || !(step > 0) ? null : decimal(step)
}

/** 默认下单数量（照 TradingView 帮助中心 Replay Trading：数量默认 1，外汇 1000，2026-10-11 读）。 */
export const defaultQtyFor = (category: string): string => (category === 'forex' ? '1000' : '1')

/** 品种的默认下单数量：沪深北的股票是一手（交易规则的最少申报数量），其余看资产类别，认不得的按 1。 */
export function appDefaultQty(ref: string): string {
  const found = knownInstrument(ref)
  const lot = found?.category === 'stocks' && isCnVenue(found.venue) ? rulesFor(found, Date.now())?.lot.min : undefined
  return lot ? decimal(lot) : defaultQtyFor(found?.category ?? '')
}
