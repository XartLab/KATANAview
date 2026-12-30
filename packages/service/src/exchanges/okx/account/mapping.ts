// SPDX-License-Identifier: AGPL-3.0-only
import {
  isOwnTag,
  type AccountBalance,
  type AccountConfig,
  type AccountFill,
  type AccountOrder,
  type AccountPosition,
} from '@katanaview/market/wire/account'
import { type Message } from '@katanaview/market/wire/message'
import { formatSymbolRef } from '@katanaview/market/catalog'
import { OKX_VENUE } from '../mapping.ts'
import type { OkxAccountConfigRaw, OkxBalanceRaw, OkxFillRaw, OkxOrderRaw, OkxPositionRaw } from './types.ts'

// OKX 账户的原始数据换成线上的形状（wire/account.ts）。纯函数，不碰网络。认不得的行返回 null / 丢掉，不猜。

const num = (text: string | undefined): number | null => {
  if (text === undefined || text === '') return null
  const value = Number(text)
  return Number.isFinite(value) ? value : null
}

/** 品种编号换成我们的 ref：现货 BTC-USDT → BTCUSDT.OKX，永续 BTC-USDT-SWAP → BTCUSDT-PERP.OKX；交割、期权这一版不认，是 null。 */
export function refFromInstId(instId: string): string | null {
  const parts = instId.split('-')
  if (parts.length === 2 && parts[0] && parts[1]) return formatSymbolRef(`${parts[0]}${parts[1]}`, OKX_VENUE)
  if (parts.length === 3 && parts[2] === 'SWAP' && parts[0] && parts[1])
    return formatSymbolRef(`${parts[0]}${parts[1]}`, OKX_VENUE, 'perp')
  return null
}

const LEVEL_NAMES: Record<string, Message> = {
  '1': /*i18n*/ { id: 'service.okx.level.1', message: '简单交易模式' },
  '2': /*i18n*/ { id: 'service.okx.level.2', message: '单币种保证金模式' },
  '3': /*i18n*/ { id: 'service.okx.level.3', message: '跨币种保证金模式' },
  '4': /*i18n*/ { id: 'service.okx.level.4', message: '组合保证金模式' },
}
const POSITION_MODE_NAMES: Record<string, Message> = {
  net_mode: /*i18n*/ { id: 'service.okx.positionMode.net', message: '净仓位' },
  long_short_mode: /*i18n*/ { id: 'service.okx.positionMode.longShort', message: '双向持仓' },
}

/**
 * 支持的持仓模式：净持仓和双向持仓都认，只显示当前是哪种。双向持仓是自己接 OKX 而不用 CCXT 的理由之一（#403），所以它不是「不符」。
 * 只有读到认不得的值才算问题。
 */
export const SUPPORTED_POSITION_MODES: readonly string[] = ['net_mode', 'long_short_mode']

export function toConfig(raw: OkxAccountConfigRaw, env: 'demo' | 'live' = 'demo'): AccountConfig | null {
  if (!raw.uid || !raw.posMode) return null
  return {
    uid: raw.uid,
    level: raw.acctLv,
    levelName: LEVEL_NAMES[raw.acctLv] ?? /*i18n*/ {
      id: 'service.okx.level.unknown',
      message: '未知层级 {level}',
      values: { level: raw.acctLv },
    },
    positionMode: raw.posMode,
    positionModeName: POSITION_MODE_NAMES[raw.posMode] ?? raw.posMode,
    permissions: (raw.perm ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    // OKX 的回答里没有环境：以连接的环境为准（密钥与环境不符时 OKX 回 50101，到不了这里）。
    demo: env === 'demo',
  }
}

/** 读到认不得的持仓模式时的原因（交给 trading 能力的 reason）；净持仓和双向持仓都返回 null。只说明、不去改。 */
export function positionModeProblem(config: AccountConfig): Message | null {
  if (SUPPORTED_POSITION_MODES.includes(config.positionMode)) return null
  return /*i18n*/ {
    id: 'service.okx.positionModeProblem',
    message:
      '账户的持仓模式是「{mode}」，KATANA 只认净仓位（net_mode）和双向持仓（long_short_mode）；不认得的模式不敢下单，本程序也不会替你改',
    values: { mode: config.positionMode },
  }
}

export function toBalances(raw: OkxBalanceRaw): { equityUsd: number | null; balances: AccountBalance[] } {
  const balances: AccountBalance[] = []
  for (const detail of raw.details ?? []) {
    const equity = num(detail.eq)
    if (!detail.ccy || equity === null) continue
    balances.push({
      ccy: detail.ccy,
      equity,
      cash: num(detail.cashBal) ?? 0,
      available: num(detail.availBal) ?? num(detail.availEq) ?? 0,
      frozen: num(detail.frozenBal) ?? num(detail.ordFrozen) ?? 0,
      equityUsd: num(detail.eqUsd) ?? 0,
      unrealizedPnl: num(detail.upl) ?? 0,
      updatedAt: num(detail.uTime) ?? num(raw.uTime) ?? 0,
    })
  }
  return { equityUsd: num(raw.totalEq), balances }
}

export function toPosition(raw: OkxPositionRaw): AccountPosition | null {
  const pos = num(raw.pos)
  if (!raw.instId || pos === null) return null
  // 双向持仓看 posSide（空仓的 pos 也是正数）；单向持仓的方向是 pos 的正负。平掉的持仓 pos 是 0。
  const qty = pos === 0 ? 0 : raw.posSide === 'long' ? Math.abs(pos) : raw.posSide === 'short' ? -Math.abs(pos) : pos
  return {
    id: raw.posId || `${raw.instId}:${raw.posSide}:${raw.mgnMode}`,
    instId: raw.instId,
    ref: refFromInstId(raw.instId),
    type: raw.instType,
    qty,
    avgPrice: num(raw.avgPx),
    markPrice: num(raw.markPx),
    unrealizedPnl: num(raw.upl),
    liquidationPrice: num(raw.liqPx),
    leverage: num(raw.lever),
    marginRatio: num(raw.mgnRatio),
    margin: num(raw.mgnMode === 'isolated' ? raw.margin : raw.imr),
    marginMode: raw.mgnMode,
    updatedAt: num(raw.uTime) ?? 0,
  }
}

export function toOrder(raw: OkxOrderRaw): AccountOrder | null {
  const size = num(raw.sz)
  if (!raw.ordId || !raw.instId || size === null || (raw.side !== 'buy' && raw.side !== 'sell')) return null
  const tag = raw.tag ?? ''
  return {
    id: raw.ordId,
    // 算法单触发出来的单没有 clOrdId，用算法单的客户端号认领到台账里的止盈止损子单上
    clientId: raw.clOrdId || raw.algoClOrdId || '',
    ...(raw.algoId ? { algoId: raw.algoId } : {}),
    ...(raw.algoClOrdId ? { algoClOrdId: raw.algoClOrdId } : {}),
    instId: raw.instId,
    ref: refFromInstId(raw.instId),
    side: raw.side,
    kind: raw.ordType,
    state: raw.state,
    price: num(raw.px),
    size,
    filled: num(raw.accFillSz) ?? 0,
    avgFillPrice: num(raw.avgPx),
    tag,
    external: !isOwnTag(tag),
    ...(raw.reduceOnly === undefined ? {} : { reduceOnly: String(raw.reduceOnly) === 'true' }),
    createdAt: num(raw.cTime) ?? 0,
    updatedAt: num(raw.uTime) ?? num(raw.cTime) ?? 0,
  }
}

const liquidity = (execType: string | undefined): AccountFill['liquidity'] =>
  execType === 'T' ? 'taker' : execType === 'M' ? 'maker' : 'unknown'

/** 成交的稳定编号：对账补上来的和推送来的靠它去重。 */
export const fillId = (instId: string, tradeId: string) => `${instId}:${tradeId}`

/** REST 的成交记录（/trade/fills）。 */
export function toFill(raw: OkxFillRaw): AccountFill | null {
  const price = num(raw.fillPx)
  const size = num(raw.fillSz)
  const time = num(raw.ts)
  if (!raw.instId || !raw.tradeId || price === null || size === null || time === null) return null
  if (raw.side !== 'buy' && raw.side !== 'sell') return null
  const tag = raw.tag ?? ''
  return {
    id: fillId(raw.instId, raw.tradeId),
    tradeId: raw.tradeId,
    orderId: raw.ordId,
    clientId: raw.clOrdId || '',
    instId: raw.instId,
    ref: refFromInstId(raw.instId),
    side: raw.side,
    price,
    size,
    fee: num(raw.fee) ?? 0,
    feeCcy: raw.feeCcy ?? '',
    liquidity: liquidity(raw.execType),
    tag,
    external: !isOwnTag(tag),
    time,
  }
}

/** 这一条没给手续费，或给了数没给币种：toFill 里会变成 0，核对时不能当真。 */
export const feeMissing = (raw: OkxFillRaw): boolean => {
  const fee = num(raw.fee)
  return fee === null || (fee !== 0 && !raw.feeCcy)
}

/** orders 频道的推送里带着这一次的成交（tradeId 非空）：转成成交记录。没有成交返回 null。 */
export function toFillFromOrder(raw: OkxOrderRaw): AccountFill | null {
  if (!raw.tradeId) return null
  return toFill({
    instId: raw.instId,
    tradeId: raw.tradeId,
    ordId: raw.ordId,
    clOrdId: raw.clOrdId || raw.algoClOrdId || '',
    billId: '',
    tag: raw.tag,
    fillPx: raw.fillPx ?? '',
    fillSz: raw.fillSz ?? '',
    side: raw.side,
    execType: raw.execType ?? '',
    feeCcy: raw.fillFeeCcy ?? '',
    fee: raw.fillFee ?? '',
    ts: raw.fillTime ?? raw.uTime,
  })
}

/** 外部下单告警的文字。 */
export function externalOrderMessage(order: AccountOrder): Message {
  const price: Message =
    order.price === null
      ? /*i18n*/ { id: 'service.okx.external.marketPrice', message: '市价' }
      : /*i18n*/ { id: 'service.okx.external.limitPrice', message: '@{price}', values: { price: order.price } }
  const side: Message =
    order.side === 'buy'
      ? /*i18n*/ { id: 'service.okx.external.buy', message: '买' }
      : /*i18n*/ { id: 'service.okx.external.sell', message: '卖' }
  const tag: Message | string = order.tag || /*i18n*/ { id: 'service.okx.external.noTag', message: '无' }
  return /*i18n*/ {
    id: 'service.okx.external.message',
    message: '外部下单：{instId} {side} {size} {price}（tag「{tag}」，不是 KATANA 下的）',
    values: { instId: order.instId, side, size: order.size, price, tag },
  }
}
