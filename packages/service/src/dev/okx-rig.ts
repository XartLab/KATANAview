// SPDX-License-Identifier: AGPL-3.0-only
// OKX 适配器测试共用的夹具（放在 dev/ 里：它要引假 OKX）：起一个假 OKX，造真的 okx-api 实现的 OkxRest / OkxStream 连它，再造适配器。
import { textOf, type Text } from '@katanaview/market/wire/message'
import { type ServedSource } from '@katanaview/market/wire/source'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { FAKE_NOW } from './fake-okx-data.ts'
import { startFakeOkx, type FakeOkx } from './fake-okx.ts'
import { createOkxAdapter, type OkxAdapter } from '../exchanges/okx/adapter.ts'
import { createOkxRest } from '../exchanges/okx/rest.ts'
import { createOkxStream } from '../exchanges/okx/stream.ts'

export const clock: ServiceClock = { now: () => FAKE_NOW, every: () => () => {} }

export const BTC = 'BTCUSDT.OKX'
export const BTC_PERP = 'BTCUSDT-PERP.OKX'
export const BTC_INVERSE_PERP = 'BTCUSD-PERP.OKX'

export type Rig = {
  fake: FakeOkx
  adapter: OkxAdapter
  source: ServedSource
  logs: { message: string; error?: unknown }[]
  close(): Promise<void>
}

export async function createRig(options: { reconnectMs?: number } = {}): Promise<Rig> {
  const fake = await startFakeOkx()
  const logs: Rig['logs'] = []
  const adapter = createOkxAdapter({
    rest: createOkxRest({ baseUrl: fake.url, rateLimit: false }),
    stream: createOkxStream({ wsUrl: fake.wsUrl, reconnectMs: options.reconnectMs ?? 20, log: () => {} }),
    depthBackoff: () => 0,
    log: (message, error) => logs.push({ message, error }),
  })
  return {
    fake,
    adapter,
    source: adapter.open(clock),
    logs,
    async close() {
      adapter.close()
      await fake.close()
    },
  }
}

/** 轮询等条件成立（假服务和 okx-api 都是异步的）。 */
export async function until(condition: () => boolean, what: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`等不到：${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

export const signal = () => new AbortController().signal

/** 订阅收集器：条目与状态变化。 */
export function collect<T>() {
  const items: T[] = []
  const statuses: { live: boolean; message?: string }[] = []
  return {
    items,
    statuses,
    push: (value: T | readonly T[]) => {
      if (Array.isArray(value)) items.push(...(value as T[]))
      else items.push(value as T)
    },
    // 状态文字统一成中文源文：测试断言的是文字内容，不是描述符的形状。
    status: (live: boolean, message?: Text) =>
      statuses.push(message === undefined ? { live } : { live, message: textOf(message) }),
    last: () => statuses[statuses.length - 1],
  }
}
