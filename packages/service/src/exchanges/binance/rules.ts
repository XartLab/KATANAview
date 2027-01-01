// SPDX-License-Identifier: AGPL-3.0-only
// 币安的真规则。上限由 pnpm rules:venues 从模拟、实盘各自的 exchangeInfo 生成，权重取自 CCXT 的表；这里只写它们没有的几条。
// 连上以后再按 exchangeInfo 现给的数校（account/rules.ts）。
import type { ExchangeEnv } from '../account-manager.ts'
import type { RatePool, RulesByEnv, VenueRules } from '../rate-rules.ts'
import { BINANCE_LIMITS, BINANCE_WEIGHTS } from './limits.generated.ts'

/** 表里有的接口；请求一个表里没有的编译不过。 */
export type BinanceRoute =
  | keyof typeof BINANCE_WEIGHTS
  | 'GET /sapi/v1/account/apiRestrictions'
  | 'GET /sapi/v1/capital/deposit/hisrec'
  | 'GET /sapi/v1/capital/withdraw/history'
  | 'GET /sapi/v1/asset/transfer'

const weights: Readonly<Record<string, number>> = {
  ...BINANCE_WEIGHTS,
  // CCXT 写 1，官方文档写 5（Account Information V3、Position Information V3，2026-12-30 读）
  'GET /fapi/v3/account': 5,
  'GET /fapi/v3/positionRisk': 5,
  // CCXT 写 4；官方只扣下单次数、不扣 IP 权重（hummingbot 也按 0 记），留 1
  'POST /fapi/v1/order': 1,
}
/** 占下单次数的；条件单占不占，官方没写清，按占算。 */
const ORDERING = new Set([
  'POST /api/v3/order',
  'POST /api/v3/order/cancelReplace',
  'POST /fapi/v1/order',
  'PUT /fapi/v1/order',
  'POST /fapi/v1/algoOrder',
])

const productOf = (route: string) => (route.includes(' /fapi/') ? 'perp' : 'spot')

function rulesOf(env: ExchangeEnv): VenueRules {
  const pools: Record<string, RatePool> = {}
  const orderPools = { spot: [] as string[], perp: [] as string[] }
  for (const product of ['spot', 'perp'] as const)
    for (const { type, windowMs, limit } of BINANCE_LIMITS[env][product]) {
      if (type === 'REQUEST_WEIGHT') pools[product] = { limit, windowMs, per: 'ip' }
      if (type !== 'ORDERS') continue
      const name = `${product}Orders${windowMs / 1000}s`
      pools[name] = { limit, windowMs, per: 'user' }
      orderPools[product].push(name)
    }
  // /sapi 独立于现货 / 合约 IP 权重池：IP 池 12000/分，UID 池 180000/分（币安 Wallet API 文档）
  pools.sapiIp = { limit: 12_000, windowMs: 60_000, per: 'ip' }
  pools.sapiUid = { limit: 180_000, windowMs: 60_000, per: 'user' }
  const routes: Record<string, Record<string, number>> = {
    'GET /sapi/v1/account/apiRestrictions': { sapiIp: 1 },
    'GET /sapi/v1/capital/deposit/hisrec': { sapiIp: 1 },
    // 提现历史按 UID 计权（18000/次，上限 10 次/分）
    'GET /sapi/v1/capital/withdraw/history': { sapiUid: 18_000 },
    'GET /sapi/v1/asset/transfer': { sapiIp: 1 },
  }
  for (const [route, weight] of Object.entries(weights)) {
    const product = productOf(route)
    routes[route] = { [product]: weight }
    if (ORDERING.has(route)) for (const name of orderPools[product]) routes[route][name] = 1
  }
  return {
    /**
     * 不传 recvWindow 时默认 5000 毫秒，时间戳最多比币安的钟快 1 秒（rest-api.md「Timing security」）。
     */
    landsMs: 6_000,
    pools,
    routes,
  }
}

export const BINANCE_RULES: RulesByEnv = { demo: rulesOf('demo'), live: rulesOf('live') }

/** 一个接口占多少现货 / 合约 IP 权重（两个环境一样）。 */
export function weightOf(route: BinanceRoute): number {
  return BINANCE_RULES.live.routes[route]![productOf(route)] ?? 0
}

/** /sapi 接口使用的独立限频池与权重；非 /sapi 接口返回 null。 */
export function sapiPoolOf(route: BinanceRoute): { pool: 'sapiIp' | 'sapiUid'; weight: number } | null {
  const entry = BINANCE_RULES.live.routes[route]
  if (!entry) return null
  if (entry.sapiUid) return { pool: 'sapiUid', weight: entry.sapiUid }
  if (entry.sapiIp) return { pool: 'sapiIp', weight: entry.sapiIp }
  return null
}
