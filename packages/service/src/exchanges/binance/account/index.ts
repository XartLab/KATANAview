// SPDX-License-Identifier: AGPL-3.0-only
// 币安的账户与下单装配（#3579）：驱动、规则、限频器，加上行情那边现成的最新价和标记价，交给各家共用的 exchange-accounts.ts。
import type { RetryClock } from '../../retry-clock.ts'
import { BINANCE_RULES } from '../rules.ts'
import type { Agent } from 'node:http'
import type { Message } from '@katanaview/market/wire/message'
import type { VenueQuote } from '@katanaview/execution/venues'
import type { Quote24h } from '@katanaview/market/instruments'
import type { Network } from '../../../network/network.ts'
import type { SecretVault } from '../../../secrets/vault.ts'
import type { MarkSource } from '../../async-venue.ts'
import { createExchangeAccounts, type ExchangeAccounts } from '../../exchange-accounts.ts'
import type { ExchangeEnv } from '../../account-manager.ts'
import { createLimiter } from '../../limiter.ts'
import { WEIGHT_HEADROOM, weights } from '../endpoints.ts'
import type { BinanceTuning } from '../market.ts'
import type { Quotes } from '../quotes.ts'
import { createRestClient } from '../rest.ts'
import { parseRef, type BinanceProduct } from '../symbols.ts'
import { CLEAR_WEIGHT } from './direct.ts'
import { createBinanceDriver } from './driver.ts'
import { ACCOUNT_ENDPOINTS, type AccountEndpoints } from './endpoints.ts'
import { createRulesBook, weightLimitOf } from './rules.ts'
import type { BinanceTrade } from './trade.ts'

export type BinanceAccounts = ExchangeAccounts<BinanceTrade>

const SPOT_EXITS: Message = /*i18n*/ {
  id: 'service.binance.trade.spotExits',
  message:
    '币安现货不能随单带止盈止损，也不能同时挂一对：手续费从买到的币里扣，按成交量挂的卖单会不够卖。买到以后单独挂一张止损或止盈',
}
const LABEL = /*i18n*/ { id: 'service.binance.name', message: '币安' }

export function createBinanceAccounts(options: {
  vault: SecretVault
  /** 公开行情那边的订阅：算市价单的风险、量成交质量都用它。 */
  quotes: Quotes['subscribe']
  /** 测试连假币安：两个环境都换成它。 */
  endpoints?: AccountEndpoints
  network?: Network
  tuning?: BinanceTuning
  retryClock?: RetryClock
  now?: () => number
  retryMs?: (failures: number) => number
  log?: (message: string) => void
}): BinanceAccounts {
  const { network } = options
  const retryClock = options.endpoints ? options.retryClock : undefined
  const log = options.log ?? ((message: string) => console.error(`[binance-account] ${message}`))
  const endpointsOf = (env: ExchangeEnv) => options.endpoints ?? ACCOUNT_ENDPOINTS[env]
  const agent: Agent | undefined = options.endpoints ? undefined : network?.agent
  const fetcher = options.endpoints ? undefined : network?.fetch

  // 权重按 IP 和基址算：同一个环境的几个账户共用一份限频器和一份规则
  const environment = (env: ExchangeEnv) => {
    const endpoints = endpointsOf(env)
    const connected = new Set<string>()
    const capacityOf = (product: BinanceProduct) =>
      Math.floor(BINANCE_RULES[env].pools[product]!.limit * WEIGHT_HEADROOM)
    const limiter = (product: BinanceProduct) =>
      createLimiter({
        capacity: capacityOf(product),
        windowMs: 60_000,
        // 急停是所有账户一起停，每个账户各留一份；最多留一半，不然账户多了历史补不动
        reserve: () => Math.min(connected.size * CLEAR_WEIGHT[product], capacityOf(product) / 2),
      })
    const limiters = { spot: limiter('spot'), perp: limiter('perp') }
    const sapiIp = createLimiter({
      capacity: Math.floor(BINANCE_RULES[env].pools.sapiIp!.limit * WEIGHT_HEADROOM),
      windowMs: 60_000,
    })
    const rules = createRulesBook(
      async (product) => {
        const body = await createRestClient({
          product,
          base: endpoints[product],
          fetch: fetcher,
          limiter: limiters[product],
        }).get(product === 'spot' ? '/api/v3/exchangeInfo' : '/fapi/v1/exchangeInfo', {}, weights.exchangeInfo(product))
        // 表是写的时候读的；连上以后以它现给的为准
        const now = weightLimitOf(body)
        if (now !== null && now !== BINANCE_RULES[env].pools[product]!.limit) {
          log(`${env} ${product} REQUEST_WEIGHT ${now}, table ${BINANCE_RULES[env].pools[product]!.limit}`)
          limiters[product].setCapacity(Math.floor(now * WEIGHT_HEADROOM))
        }
        return body
      },
      (message, error) => log(`${message} ${error instanceof Error ? error.message : ''}`),
    )
    return { endpoints, limiters, sapiIp, rules, connected }
  }
  const made = new Map<ExchangeEnv, ReturnType<typeof environment>>()
  const environmentOf = (env: ExchangeEnv) => {
    let found = made.get(env)
    if (!found) made.set(env, (found = environment(env)))
    return found
  }

  const prices = createPrices(options.quotes, options.now)
  const accounts = createExchangeAccounts({
    provider: 'binance',
    label: LABEL,
    ledgerName: 'Binance',
    vault: options.vault,
    secrets: [
      { key: 'apiKey', label: 'API Key' },
      { key: 'apiSecret', label: 'Secret Key' },
    ],
    makeDriver: (record, onRateMismatch) => {
      const { connected, ...shared } = environmentOf(record.env)
      // 还没连过的账户没有 uid，合记一份
      connected.add(record.uid ?? '')
      return createBinanceDriver({
        record,
        exchange: LABEL,
        ...shared,
        fetch: fetcher,
        agent,
        tuning: options.tuning,
        retryClock,
        now: options.now,
        onRateMismatch,
        log,
      })
    },
    venue: {
      noteName: 'Binance',
      retryClock,
      landsMs: Math.max(BINANCE_RULES.demo.landsMs, BINANCE_RULES.live.landsMs),
      // 场所只接模拟环境（async-venue.ts），规则也用它的
      rules: (instrument) => environmentOf('demo').rules.now(instrument),
      mark: prices,
      quote: prices.quote,
      noLinkedExits: (instrument) => (parseRef(instrument)?.product === 'spot' ? SPOT_EXITS : null),
      tifs: ['GTC', 'IOC', 'FOK', 'post_only'],
      triggerPxTypes: ['last', 'mark'],
    },
    now: options.now,
    retryMs: options.retryMs,
    log,
  })
  return {
    ...accounts,
    close() {
      prices.close()
      accounts.close()
    },
  }
}

type Prices = MarkSource & { quote(instrument: string): VenueQuote; close(): void }

/** 下过单的品种一直订着行情（同 okx/trade/mark-price.ts）。合约算风险用标记价，现货用最新价。 */
function createPrices(subscribe: Quotes['subscribe'], now: () => number = Date.now): Prices {
  const held = new Map<string, { stop: () => void; quote: Quote24h | null; time: number }>()
  const at = (value: number | undefined, time: number | undefined) =>
    value !== undefined && value > 0 && time !== undefined ? { price: String(value), time } : null
  return {
    watch(instrument) {
      if (held.has(instrument) || !parseRef(instrument)) return
      const entry = { stop: () => {}, quote: null as Quote24h | null, time: 0 }
      held.set(instrument, entry)
      entry.stop = subscribe([instrument], (quotes) => {
        const quote = quotes.get(instrument)
        if (quote) Object.assign(entry, { quote, time: now() })
      })
    },
    price(instrument) {
      const entry = held.get(instrument)
      const perp = parseRef(instrument)?.product === 'perp'
      return perp ? at(entry?.quote?.markPrice, entry?.quote?.markTime) : at(entry?.quote?.last, entry?.time)
    },
    quote(instrument) {
      const entry = held.get(instrument)
      return {
        // 24 小时行情里没有买一卖一
        book: null,
        last: at(entry?.quote?.last, entry?.time),
        mark: at(entry?.quote?.markPrice, entry?.quote?.markTime),
      }
    },
    close() {
      for (const { stop } of held.values()) stop()
      held.clear()
    },
  }
}
