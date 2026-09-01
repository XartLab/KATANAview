import type { ExecutionGateway } from './execution-gateway'
import type { BrokerOrderAdapter, BrokerResult } from './trading-safety'
import type { CanonicalTradingOrder } from './trading-order'

export type OkxEnvironment = 'demo' | 'live'
export type OkxCommand = readonly string[]

export type OkxBrokerAdapterOptions = {
  gateway: ExecutionGateway
  executable?: 'okx'
  profile?: string
  environment?: OkxEnvironment
  allowDemo?: boolean
  allowLive?: boolean
  liveEnvironmentGate?: boolean
  timeoutMs?: number
}

const SAFE_PROFILE = /^[A-Za-z0-9._-]{1,64}$/
const SAFE_SYMBOL = /^[A-Za-z0-9._:/-]{1,64}$/
const SAFE_ID = /^[A-Za-z0-9._:-]{1,128}$/
const SAFE_NUMBER = /^(?:0|[1-9]\d*)(?:\.\d+)?$/

function unavailable(environment: OkxEnvironment, reason: string, clientOrderId?: string): BrokerResult {
  return { status: 'unavailable', environment: environment === 'demo' ? 'sandbox' : 'live', reason, ...(clientOrderId ? { clientOrderId } : {}) }
}


/**
 * Builds only a fixed, allowlisted demo command. This function never executes it.
 * The returned argv contains no credentials, shell syntax, or caller-supplied flags.
 */
export function buildOkxDemoPlaceArgv(order: CanonicalTradingOrder, profile = 'demo'): OkxCommand | null {
  if (order.mode !== 'paper' || (order.kind !== 'market' && order.kind !== 'limit') || (order.side !== 'buy' && order.side !== 'sell')) return null
  if (!SAFE_PROFILE.test(profile) || !SAFE_SYMBOL.test(order.symbol) || !SAFE_ID.test(order.clientOrderId)) return null
  if (!SAFE_NUMBER.test(String(order.qty)) || Number(order.qty) <= 0 || (order.price !== undefined && (!SAFE_NUMBER.test(String(order.price)) || Number(order.price) <= 0))) return null
  if (order.kind === 'limit' && order.price === undefined) return null
  return ['okx', '--profile', profile, '--demo', '--json', 'spot', 'place', '--instId', order.symbol, '--side', order.side, '--ordType', order.kind, '--sz', String(order.qty), ...(order.price === undefined ? [] : ['--px', String(order.price)]), '--clOrdId', order.clientOrderId]
}

/** Strict adapter seam: place/status/reconcile remain disconnected until a reviewed driver exists. */
export function createOkxBrokerAdapter(options: OkxBrokerAdapterOptions): BrokerOrderAdapter & {
  getStatus: (order: CanonicalTradingOrder, brokerOrderId: string) => Promise<BrokerResult>
  reconcile: (accountId: string) => Promise<BrokerResult>
} {
  const environment = options.environment ?? 'demo'
  const profile = options.profile ?? 'demo'
  const demoConfigured = environment === 'demo' && options.allowDemo === true && buildOkxDemoPlaceArgv({ mode: 'paper', kind: 'market', symbol: 'BTC-USDT', side: 'buy', qty: 1, clientOrderId: 'probe', idempotencyKey: 'probe', notional: null }, profile) !== null
  void options.gateway
  void options.executable
  void options.allowLive
  void options.liveEnvironmentGate
  void options.timeoutMs

  return {
    environment: environment === 'demo' ? 'sandbox' : 'live',
    async place(input) {
      const order = input && typeof input === 'object' ? input as CanonicalTradingOrder : undefined
      if (!demoConfigured) return unavailable(environment, environment === 'live' ? 'OKX live adapter is unavailable; live execution is permanently disconnected' : 'OKX demo adapter is not enabled', order?.clientOrderId)
      // Deliberately do not invoke the CLI. A reviewed process/JSON protocol is a prerequisite.
      return unavailable(environment, 'OKX CLI command builder is available, but execution is disconnected', order?.clientOrderId)
    },
    async cancel(brokerOrderId) {
      return unavailable(environment, 'OKX cancel is unavailable; execution is disconnected', brokerOrderId)
    },
    async getStatus(order, brokerOrderId) {
      return unavailable(environment, 'OKX status is unavailable; execution is disconnected', order.clientOrderId ?? brokerOrderId)
    },
    async reconcile(accountId) {
      return unavailable(environment, 'OKX reconciliation is unavailable; execution is disconnected', SAFE_ID.test(accountId) ? accountId : undefined)
    },
  }
}
