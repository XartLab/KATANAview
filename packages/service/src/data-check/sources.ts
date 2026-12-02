// SPDX-License-Identifier: AGPL-3.0-only
import type { ServedSource } from '@katanaview/market/wire/source'
import { ashareAdapter, ASHARE_SOURCE_ID, type AshareEndpoints } from '../exchanges/ashare/index.ts'
import {
  BINANCE_SOURCE_ID,
  binanceAdapter,
  type BinanceEndpoints,
  type BinanceTuning,
} from '../exchanges/binance/index.ts'
import { createLiveSources } from '../exchanges/okx/live.ts'
import { OKX_SOURCE_ID } from '../exchanges/okx/mapping.ts'
import type { OkxRestOptions } from '../exchanges/okx/rest.ts'
import type { OkxStreamOptions } from '../exchanges/okx/stream.ts'
import { systemClock } from '../sources.ts'

// 体检要问的数据源（决策记录 0046）：造出正式运行用的那几个连接器，只用它们的行情那一半（K 线与品种目录），不连账户、不订阅。
// 指向哪里由环境变量定，写法同开发入口（dev/run.ts）：
// - KATANA_BINANCE：不设或 real 连真币安；off 不问币安；JSON {"endpoints": …, "tuning": …} 连这些地址（假币安）。
// - KATANA_ASHARE：不设或 real 连真上游；off 不问；JSON {"endpoints": …} 连这些地址（假上游）。
// - KATANA_OKX：不设或 live 连 OKX 官方；off 不问；JSON {"rest": {"baseUrl": …}, "stream": {"wsUrl": …}} 连这些地址（假 OKX）。
//   开发入口的 KATANA_OKX=fake 要在进程里起假 OKX，体检是正式依赖图里的命令，不引 dev/，所以这里只认地址。

export type SourceHandle = {
  id: string
  source: ServedSource
  close(): Promise<void>
}
/** 没造出来的源：写原因（环境变量关了、配置读不懂），体检把它写成「未核对」。 */
export type SourceSlot = SourceHandle | { id: string; unavailable: string }

export const isHandle = (slot: SourceSlot): slot is SourceHandle => 'source' in slot

type Mode<T> = { mode: 'off' } | { mode: 'real' } | { mode: 'custom'; value: T }

function modeOf<T>(name: string, text: string | undefined, real: string): Mode<T> | string {
  const value = text?.trim()
  if (value === 'off') return { mode: 'off' }
  if (!value || value === real) return { mode: 'real' }
  try {
    return { mode: 'custom', value: JSON.parse(value) as T }
  } catch (error) {
    return `${name} 不是 off、${real} 或合法的 JSON：${error instanceof Error ? error.message : String(error)}`
  }
}

export function sourcesFromEnv(
  env: NodeJS.ProcessEnv,
  now: () => number = () => Date.now(),
): Record<string, SourceSlot> {
  const slots: Record<string, SourceSlot> = {}
  const resolve = <T>(id: string, name: string, real: string, make: (mode: Mode<T>) => SourceHandle) => {
    const mode = modeOf<T>(name, env[name], real)
    if (typeof mode === 'string') slots[id] = { id, unavailable: mode }
    else if (mode.mode === 'off') slots[id] = { id, unavailable: `${name}=off，这个源没有问` }
    else slots[id] = make(mode)
  }

  resolve<{ endpoints: BinanceEndpoints; tuning?: BinanceTuning }>(
    BINANCE_SOURCE_ID,
    'KATANA_BINANCE',
    'real',
    (mode) => {
      const adapter =
        mode.mode === 'custom'
          ? binanceAdapter({ endpoints: mode.value.endpoints, tuning: mode.value.tuning })
          : binanceAdapter()
      return { id: BINANCE_SOURCE_ID, source: adapter.open(systemClock), close: async () => {} }
    },
  )

  resolve<{ endpoints: AshareEndpoints }>(ASHARE_SOURCE_ID, 'KATANA_ASHARE', 'real', (mode) => {
    // 不给数据目录：品种目录（通达信盘后包）每次体检重新下一次，不往用户的数据目录写任何东西。
    const adapter = ashareAdapter(mode.mode === 'custom' ? { endpoints: mode.value.endpoints, now } : { now })
    return { id: ASHARE_SOURCE_ID, source: adapter.open(systemClock), close: async () => {} }
  })

  resolve<{ rest?: OkxRestOptions; stream?: OkxStreamOptions }>(OKX_SOURCE_ID, 'KATANA_OKX', 'live', (mode) => {
    const live = createLiveSources(mode.mode === 'custom' ? { rest: mode.value.rest, stream: mode.value.stream } : {})
    return { id: OKX_SOURCE_ID, source: live.adapter.open(systemClock), close: async () => live.close() }
  })

  return slots
}
