// SPDX-License-Identifier: AGPL-3.0-only
// 手动单过引擎限额（桥指令 limits.check，k-atana#3841）：这里只定「这张单归不归引擎管」和「换成引擎的写法」。
// 引擎的品种 id 是它自己的写法、数量是品种单位（永续是张）；网关这边是我们的写法、基础币数量。
import { canon, dec } from '@katanaview/ledger'
import { isRealMoneyExec, type EngineSnapshot } from '@katanaview/market/wire/engine'
import { engineInstrument } from './engine-ledger.ts'

export type ManualOrder = {
  /** 台账账户：引擎说的账户名按编号或名字认；交易所账户按 external.ref（okx:<uid>:<env>）认。 */
  account: { id: string; name: string; external: { ref: string } | null }
  instrument: string
  side: 'buy' | 'sell'
  qty: string
  price: string | null
  stopPrice: string | null
  reduceOnly: boolean
  /** 改单给原单号。 */
  orderId?: string
}

export type ManualVerdict = { ok: true } | { ok: false; message: string }

/**
 * 归不归引擎管。快照带 account_uid 就按它认；没带（外面手动起、没声明子账户）时同环境的 OKX 账户都问，不当成不归它管。
 */
export function tradedByEngine(snapshot: EngineSnapshot, account: ManualOrder['account']): boolean {
  const { exec, venue, accountUid } = snapshot.engine
  if (exec === 'sandbox' || exec === 'replay') return false
  if (snapshot.instances?.some((item) => item.account === account.id || item.account === account.name)) return true
  const [provider, uid, env] = account.external?.ref.split(':') ?? []
  if (venue !== 'OKX' || provider !== 'okx') return false
  if (env !== (isRealMoneyExec(exec) ? 'live' : 'demo')) return false
  return accountUid ? uid === accountUid : true
}

/** 换成 limits.check 的 order；换不了（引擎没装这个品种，单位算不出）是 null。 */
export function engineCheckOrder(snapshot: EngineSnapshot, order: ManualOrder) {
  const found = snapshot.instruments.find(
    (item) => engineInstrument(item.instrumentId, null)?.ref === order.instrument,
  )
  if (!found) return null
  return {
    instrument: found.instrumentId,
    side: order.side === 'buy' ? 'BUY' : 'SELL',
    quantity: canon(dec(order.qty).div(dec(found.multiplier))),
    price: order.price,
    trigger_price: order.stopPrice,
    reduce_only: order.reduceOnly,
    ...(order.orderId ? { client_order_id: order.orderId } : {}),
  }
}
