// SPDX-License-Identifier: AGPL-3.0-only
// 交易所的真规则写成表：限速按「额度池 + 每个接口花多少」写，模拟盘和实盘各一份。真连接和测试里的假交易所用同一张表，
// 假交易所超了就照真的一样拒绝，所以写错、漏算会在测试里撞出来。
// 表的结构照 hummingbot 的 RateLimit / LinkedLimitWeightPair（Apache-2.0，
// hummingbot/core/api_throttler/data_types.py@3351ada，2026-12-30 读）；数字各家自己写出处。
import { setTimeout as sleep } from 'node:timers/promises'
import type { Message } from '@katanaview/market/wire/message'
import type { ExchangeEnv } from './account-manager.ts'

export type RatePool = {
  /** 一个窗口里最多花多少。 */
  limit: number
  windowMs: number
  /** 按出口 IP 算，还是按账户算。 */
  per: 'ip' | 'user'
  /** 再按品种（或产品类型）分开算。 */
  each?: 'instrument'
}

export type VenueRules = {
  /** 一个下单请求发出去以后，交易所最晚多久还可能收下它，毫秒；过了还查不到才能记「未送达」。 */
  landsMs: number
  pools: Readonly<Record<string, RatePool>>
  /** 「GET /路径」→ 花哪几个池、各花多少。 */
  routes: Readonly<Record<string, Readonly<Record<string, number>>>>
}

/** 模拟盘和实盘都要写：漏一个编译不过。 */
export type RulesByEnv = Readonly<Record<ExchangeEnv, VenueRules>>

export type RateUse = {
  user: string
  /** 品种（或产品类型）；接口不分品种的不用给。 */
  instrument?: string
  /** 一个请求里带几张单。 */
  count?: number
}

export type RateVerdict = { ok: true } | { ok: false; pool: string; limit: number; waitMs: number }

/**
 * 我们自己按多少用：次数留一成，因为同一个 IP、同一把 Key 上可能还有别的程序在用；窗口也放长一成，因为我们按发出去的时刻算、
 * 交易所按收到的时刻算，前一批在路上慢一点、后一批快一点，就挤进同一个窗口（假 OKX 上实测撞到过）。
 */
export const oursOf = <T extends { limit: number; windowMs: number }>(pool: T): T => ({
  ...pool,
  limit: Math.max(1, Math.floor(pool.limit * 0.9)),
  windowMs: pool.windowMs * 1.1,
})

/** 按表记账。假交易所按官方额度拒绝；真连接按 oursOf 排队。 */
export function createRateMeter(
  rules: VenueRules,
  { now = () => performance.now(), poolOf = (pool: RatePool) => pool } = {},
) {
  const pools = Object.fromEntries(Object.entries(rules.pools).map(([name, pool]) => [name, poolOf(pool)]))
  const spent = new Map<string, { at: number; cost: number }[]>()

  function windowOf(name: string, use: RateUse) {
    const pool = pools[name]!
    const key = [name, pool.per === 'user' ? use.user : '', pool.each ? (use.instrument ?? '') : ''].join('|')
    let rows = spent.get(key)
    if (!rows) spent.set(key, (rows = []))
    const edge = now() - pool.windowMs
    while (rows.length > 0 && rows[0]!.at <= edge) rows.shift()
    return { pool, rows, used: rows.reduce((sum, row) => sum + row.cost, 0) }
  }
  const costs = (route: string, use: RateUse) => {
    const row = rules.routes[route]
    if (!row) throw new Error(`rate rules: no entry for ${route}`)
    return Object.entries(row).map(([name, cost]) => ({ name, cost: cost * (use.count ?? 1), ...windowOf(name, use) }))
  }

  return {
    /** 够就记上；不够一个池都不扣。 */
    spend(route: string, use: RateUse): RateVerdict {
      const wanted = costs(route, use)
      for (const { name, cost, pool, rows, used } of wanted)
        if (used + cost > pool.limit)
          return {
            ok: false,
            pool: name,
            limit: pool.limit,
            waitMs: rows.length ? rows[0]!.at + pool.windowMs - now() : 0,
          }
      for (const { cost, rows } of wanted) if (cost > 0) rows.push({ at: now(), cost })
      return { ok: true }
    },
    used: (pool: string, use: RateUse) => windowOf(pool, use).used,
  }
}

/**
 * 按表记账再发。平常的读请求额度不够就排队；urgent（下单、撤单、急停的读）只记账不排队：晚一步价格就变了，急停更等不得。
 * 交易所说超了、我们的账上却还有余量，就是表跟真规则对不上：叫 onMismatch 说出来，不自己改表。
 */
export function createRatePacer(
  rules: VenueRules,
  options: { isLimited: (error: unknown) => boolean; onMismatch?: (route: string) => void },
) {
  const meter = createRateMeter(rules, { poolOf: oursOf })
  return async <T>(
    route: string,
    run: () => Promise<T>,
    { urgent = false, instrument }: { urgent?: boolean; instrument?: string } = {},
  ): Promise<T> => {
    // 一个 pacer 只管一把 Key，不用再分用户
    const use = { user: '', instrument }
    let verdict = meter.spend(route, use)
    while (!verdict.ok && !urgent) {
      await sleep(verdict.waitMs)
      verdict = meter.spend(route, use)
    }
    try {
      return await run()
    } catch (error) {
      if (verdict.ok && options.isLimited(error)) options.onMismatch?.(route)
      throw error
    }
  }
}

/** 连接那一行上的提醒。 */
export function rateMismatch(route: string): Message {
  const note = /*i18n*/ {
    id: 'service.rate.mismatch',
    message:
      '交易所说请求太频繁，但按我们的规则表还没到上限（{route}）：规则可能变了，或者同一个网络、同一把 Key 上还有别的程序在用',
    values: { route },
  }
  return note
}
