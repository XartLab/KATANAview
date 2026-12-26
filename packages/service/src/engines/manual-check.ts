// SPDX-License-Identifier: AGPL-3.0-only
// 手动单过引擎限额（桥指令 limits.check，k-atana#3841）：这里只定「这张单归不归引擎管」和「换成引擎的写法」。
// 引擎的品种 id 是它自己的写法、数量是品种单位（永续是张）；网关这边是我们的写法、基础币数量。
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { canon, dec } from '@katanaview/ledger'
import { isRealMoneyExec, type EngineSnapshot } from '@katanaview/market/wire/engine'
import type { Text } from '@katanaview/market/wire/message'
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

/** releasable：引擎没连着时拒的，人可以把这个账户解除出引擎。 */
export type ManualVerdict = { ok: true } | { ok: false; message: Text; releasable?: boolean }

/** 认引擎账户要用的那几项。存盘留着：服务重启、引擎又连不上时还认得，不用等下一份快照。 */
export type EngineAccounts = {
  engine: Pick<EngineSnapshot['engine'], 'exec' | 'venue' | 'accountUid'>
  instances?: { account: string }[]
  /** 人解除过「归引擎管」的账户；新快照里又在管的从这里去掉。 */
  released?: ManualOrder['account'][]
}

/** 换上新快照认出的账户：解除过的，引擎又在管就作废。 */
export function withReleases(fresh: EngineAccounts, previous: EngineAccounts | null): EngineAccounts {
  const released = previous?.released?.filter((account) => !tradedByEngine(fresh, account))
  return released?.length ? { ...fresh, released } : fresh
}

export const engineAccounts = ({ engine, instances }: EngineSnapshot): EngineAccounts => ({
  engine: { exec: engine.exec, venue: engine.venue, ...(engine.accountUid ? { accountUid: engine.accountUid } : {}) },
  instances: instances?.map((item) => ({ account: item.account })) ?? [],
})

/** 存盘读写；没存过、读坏了都当没连上过引擎。 */
export function accountsFile(path: string) {
  return {
    load(): EngineAccounts | null {
      try {
        const value = JSON.parse(readFileSync(path, 'utf8')) as EngineAccounts | null
        return typeof value?.engine?.exec === 'string' && typeof value.engine.venue === 'string' ? value : null
      } catch {
        return null
      }
    },
    save(value: EngineAccounts | null) {
      mkdirSync(dirname(path), { recursive: true })
      const temporary = `${path}.${process.pid}.tmp`
      writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 })
      renameSync(temporary, path)
    },
  }
}

/**
 * 只减仓：发给场所时不会开出新仓的单，不问引擎（引擎拒了也会把人困在仓里）。网关按持仓校验过只减仓单的量；
 * A 股不能卖空，卖单在场所也加不了仓。
 */
export const reducesOnly = (order: ManualOrder): boolean =>
  order.reduceOnly || (order.side === 'sell' && /\.(XSHG|XSHE|BJSE)$/.test(order.instrument))

/**
 * 归不归引擎管。快照带 account_uid 就按它认；没带（外面手动起、没声明子账户）时同环境的 OKX 账户都问，不当成不归它管。
 */
export function tradedByEngine(snapshot: EngineAccounts, account: ManualOrder['account']): boolean {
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
  const found = snapshot.instruments.find((item) => engineInstrument(item.instrumentId, null)?.ref === order.instrument)
  if (!found) return null
  return {
    instrument: found.instrumentId,
    side: order.side === 'buy' ? 'BUY' : 'SELL',
    quantity: canon(dec(order.qty).div(dec(found.multiplier))),
    price: order.price,
    trigger_price: order.stopPrice,
    reduce_only: false,
    ...(order.orderId ? { client_order_id: order.orderId } : {}),
  }
}
