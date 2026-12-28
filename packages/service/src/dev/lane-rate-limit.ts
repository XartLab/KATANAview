// SPDX-License-Identifier: AGPL-3.0-only
// 测试车道上的限频夹具（#3002，只在开发 / 测试入口里有）：模拟行情自己不过限频（它在进程里合成，不连上游），「限速排队」一列没有可压的口。
// 这里给每条车道一个真的请求口（exchanges/http.ts 的 createProvider，同 A 股公开数据那一套），上游换成本进程里的假回应：
//   POST /__test/lanes/<lane>/rate-limit {requests, gapMs, latencyMs, fail?, coolMs?}
// 一次往这个口里压 requests 个请求（不等它们回来就回 200）；fail 让假上游回 429 / 403 / 502 或一直不回（超时），连续 3 次失败进冷却。
// 这个口登记在车道的数据状态里，来源记 sim、数据集记日线与分钟线，「数据」面板里车道预置的那一行（来源 sim 的日线）就对上它。
// 用墙钟与真的等待（不是车道的手拨时钟）：浏览器测试要看着排队排空。

import type { Principal } from '../access.ts'
import { createProvider, type Provider } from '../exchanges/http.ts'
import type { LimiterSnapshot } from '../exchanges/rate-meter.ts'
import { SIM_SOURCE_ID } from './sim-source.ts'

export type RateLimitFixture = {
  requests: number
  gapMs: number
  latencyMs: number
  fail?: 'rate_limited' | 'refused' | 'upstream' | 'timeout'
  coolMs?: number
}

const STATUS = { rate_limited: 429, refused: 403, upstream: 502 } as const

/** Node 定时器最长的延时（毫秒）；再大会被当成 1 毫秒（https://nodejs.org/api/timers.html 的 setTimeout）。 */
const TIMER_MAX_MS = 2 ** 31 - 1
/** 不是超时夹具时，请求超时比上游耗时多留这么久；耗时加上它也要在定时器范围里。 */
const TIMEOUT_SLACK_MS = 5000

/** 只认有意义的值：整数；请求至少 1 个，间隔与冷却至少 1 毫秒，耗时不为负，毫秒数都在定时器认得的范围里。 */
export function parseRateLimitFixture(body: Record<string, unknown> | null): RateLimitFixture | null {
  if (body === null) return null
  const { requests, gapMs, latencyMs, fail, coolMs } = body
  const within = (value: unknown, min: number, max: number) =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
  if (!within(requests, 1, Number.MAX_SAFE_INTEGER)) return null
  if (!within(gapMs, 1, TIMER_MAX_MS) || !within(latencyMs, 0, TIMER_MAX_MS - TIMEOUT_SLACK_MS)) return null
  if (fail !== undefined && fail !== 'timeout' && !(typeof fail === 'string' && fail in STATUS)) return null
  if (coolMs !== undefined && !within(coolMs, 1, TIMER_MAX_MS)) return null
  return {
    requests: requests as number,
    gapMs: gapMs as number,
    latencyMs: latencyMs as number,
    ...(fail === undefined ? {} : { fail: fail as RateLimitFixture['fail'] }),
    ...(coolMs === undefined ? {} : { coolMs: coolMs as number }),
  }
}

export type LaneRateLimits = {
  push(principal: Principal, fixture: RateLimitFixture): void
  snapshots(principal: Principal): LimiterSnapshot[]
  remove(principal: Principal): void
}

export function createLaneRateLimits(): LaneRateLimits {
  const providers = new Map<Principal, Provider>()
  return {
    push(principal, fixture) {
      // 每次压都换一个新口（间隔、冷却按这一次的夹具）；旧口里还没发完的照旧发完，只是不再登记。
      const provider = createProvider({
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 请求口的名字（失败原因与面板的上游名），夹具
        name: '模拟行情（车道限频夹具）',
        gapMs: fixture.gapMs,
        // 超时那一种：等满 latencyMs 就算超时；其余给上游耗时再多 5 秒，不会撞上超时。
        timeoutMs: fixture.fail === 'timeout' ? Math.max(1, fixture.latencyMs) : fixture.latencyMs + TIMEOUT_SLACK_MS,
        ...(fixture.coolMs === undefined ? {} : { coolMs: fixture.coolMs }),
        fetch: (_url, init) =>
          new Promise<Response>((resolve, reject) => {
            const signal = init?.signal
            if (fixture.fail === 'timeout') {
              signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
              return
            }
            const status = fixture.fail ? STATUS[fixture.fail] : 200
            setTimeout(() => resolve(new Response(status === 200 ? '{}' : '', { status })), fixture.latencyMs)
          }),
      })
      providers.set(principal, provider)
      for (let index = 0; index < fixture.requests; index += 1)
        void provider.request(`fixture://rate-limit/${index}`, () => null).catch(() => {})
    },
    snapshots(principal) {
      const provider = providers.get(principal)
      if (!provider) return []
      return [
        {
          id: `${SIM_SOURCE_ID}:rate-limit-fixture`,
          source: SIM_SOURCE_ID,
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
          upstream: '模拟行情（车道限频夹具）',
          datasets: ['ohlcv-1d', 'ohlcv-1m'],
          ...provider.rate(),
        },
      ]
    },
    remove(principal) {
      providers.delete(principal)
    },
  }
}
