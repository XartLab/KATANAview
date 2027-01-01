// SPDX-License-Identifier: AGPL-3.0-only
// 一家交易所的账户与下单，从驱动到能装进服务的整套（#3579）：多账户、管理接口、下单场所。加一家只写 AccountDriver 和规则，
// 交给它装；怎么写见 docs/architecture/adding-an-exchange.md。场所只交给网关（trading/ops.ts），别处拿不到。
import type { DirectExchange } from '@katanaview/ledger'
import type { VenueFactory } from '@katanaview/execution/venues'
import { textOf, type Text } from '@katanaview/market/wire/message'
import type { ConnectionAdmin } from '../credential-admin.ts'
import type { SecretVault } from '../secrets/vault.ts'
import { createAccountAdmin, type SecretField } from './account-admin.ts'
import {
  ConfigureError,
  createAccountManager,
  storedIds,
  vaultNameOf,
  type AccountDriver,
  type AccountManager,
  type AccountRecord,
} from './account-manager.ts'
import type { ExchangeLedgerSink } from './account-sink.ts'
import { createAsyncVenue, type AsyncVenueOptions, type TradePort } from './async-venue.ts'
import { createMultiAccount } from './multi-account.ts'

export type ExchangeAccounts<Trade extends TradePort = TradePort> = {
  provider: DirectExchange
  manager: AccountManager<Trade>
  admin: ConnectionAdmin
  venue: VenueFactory
  /** 交易模块造好以后接上：连上的账户进台账。 */
  attachLedger(sink: ExchangeLedgerSink): void
  close(): void
}

export type ExchangeAccountsOptions<Push, Trade extends TradePort> = {
  provider: DirectExchange
  /** 交易所给人看的名字。 */
  label: Text
  /** 台账里账户名的开头（语言中立）。 */
  ledgerName: string
  vault: SecretVault
  /** 要填的密钥。 */
  secrets: readonly SecretField[]
  makeDriver(record: AccountRecord, onRateMismatch: (route: string) => void): AccountDriver<Push, Trade>
  venue: Pick<
    AsyncVenueOptions,
    'noteName' | 'landsMs' | 'retryClock' | 'rules' | 'mark' | 'quote' | 'tifs' | 'triggerPxTypes' | 'noLinkedExits'
  >
  now?: () => number
  retryMs?: (failures: number) => number
  log?: (message: string) => void
}

/** 密钥还没存就先记下「要连」的连接：id 的形状（同 connection-list.ts）和最多记几个。 */
const PENDING_ID = /^[a-z][a-z0-9-]{0,31}$/
const MAX_PENDING = 64

export function createExchangeAccounts<Push, Trade extends TradePort>(
  options: ExchangeAccountsOptions<Push, Trade>,
): ExchangeAccounts<Trade> {
  const { provider, label, vault } = options
  const log = options.log ?? ((message: string) => console.error(`[${provider}] ${message}`))
  const manager: AccountManager<Trade> = createMultiAccount({
    provider,
    vault,
    vaultName: (id) => vaultNameOf(provider, id),
    storedIds: () => storedIds(vault, provider),
    make: (own, claim) =>
      createAccountManager({
        provider,
        label,
        ledgerName: options.ledgerName,
        vault: own,
        claim,
        makeDriver: options.makeDriver,
        now: options.now,
        retryMs: options.retryMs,
        log,
      }),
    acceptsPending: (id, pending) => PENDING_ID.test(id) && pending < MAX_PENDING,
    uidOf: (verdict) => (verdict.ok ? verdict.uid : undefined),
    envOf: (record) => record.env,
    duplicate: (other) => {
      const reason = /*i18n*/ {
        id: 'service.exchange.duplicateAccount',
        message: '这个{exchange}账户（同一个 uid、同一个环境）已经用连接「{other}」绑过了，不能再绑一次',
        values: { exchange: label, other },
      }
      return { error: new ConfigureError('other', reason), reason }
    },
    unconfirmed: (other, why) => {
      const warning = /*i18n*/ {
        id: 'service.exchange.uidUnconfirmed',
        message: '已保存。连接「{other}」绑的是哪个账户没能确认（{detail}），排除不了和这次是同一个账户',
        values: { other, detail: textOf(why) },
      }
      return warning
    },
  })
  manager.start()
  return {
    provider,
    manager,
    admin: createAccountAdmin(manager, provider, options.secrets),
    venue: (lookup) =>
      createAsyncVenue({
        ...options.venue,
        provider,
        label,
        lookup,
        session: (identity) => manager.tradeSession(identity),
        watch: (listener) => manager.watch(listener),
        now: options.now,
        log,
      }),
    attachLedger: (sink) => manager.attachLedger(sink),
    close: () => manager.close(),
  }
}
