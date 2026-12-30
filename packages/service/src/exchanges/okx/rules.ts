// SPDX-License-Identifier: AGPL-3.0-only
// OKX 的真规则。限速由 pnpm rules:venues 从官方文档页生成；这里只写文档里没按接口列的几条
// （https://www.okx.com/docs-v5/en/，2026-12-30 读）。
import type { RatePool, RulesByEnv, VenueRules } from '../rate-rules.ts'
import { OKX_LIMITS } from './limits.generated.ts'

/** 表里有的读接口；写一个表里没有的编译不过。 */
export type OkxRead = keyof typeof OKX_LIMITS extends infer R ? (R extends `GET /api/v5/${infer P}` ? P : never) : never
export type OkxWrite = keyof typeof OKX_LIMITS extends infer R
  ? R extends `POST /api/v5/${infer P}`
    ? P
    : never
  : never

/** OKX 每个接口各有各的额度：池就叫接口的名字。 */
const limits: Readonly<Record<string, RatePool>> = OKX_LIMITS
const routes: Record<string, Record<string, number>> = {
  ...Object.fromEntries(Object.keys(limits).map((route) => [route, { [route]: 1 }])),
  /** 新建一条 WebSocket。 */
  'WS connect': { connects: 1 },
}
// 「Sub-account rate limit」：新单和改单合起来每 2 秒 1000 张
for (const route of ['POST /api/v5/trade/order', 'POST /api/v5/trade/amend-order'])
  routes[route] = { [route]: 1, orders: 1 }

const rules: VenueRules = {
  /**
   * 请求的时间戳跟 OKX 的钟差到 30 秒以内都收（错误码 50102，「REST Authentication」）；我们的钟最多快 30 秒，所以是两倍。
   * 有效期头 expTime 只有普通单的下单、改单认，条件单不认，不能靠它。
   */
  landsMs: 60_000,
  pools: {
    ...limits,
    orders: { limit: 1_000, windowMs: 2_000, per: 'user' },
    /** 「WebSocket · Connect」：Connection limit 3 requests per second (based on IP)。 */
    connects: { limit: 3, windowMs: 1_000, per: 'ip' },
  },
  routes,
}

/** 官方文档没有给模拟盘另写一套限速；合约规格两边不同，按环境现取（live.ts）。 */
export const OKX_RULES: RulesByEnv = { demo: rules, live: rules }
