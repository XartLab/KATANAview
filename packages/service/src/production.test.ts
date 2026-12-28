// SPDX-License-Identifier: AGPL-3.0-only
// 正式入口的装配（#3124）：同一个数据目录开了第二个服务进程时，A 股的两份存档都收到「不写」。不连外网。
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createProductionSources } from './production.ts'
import { createVaultFromInit } from './secrets/vault.ts'
import { openWarehouse } from './warehouse/warehouse.ts'
import type { WriteLock } from './warehouse/write-lock.ts'

const given = vi.hoisted(() => ({
  series: [] as (WriteLock | undefined)[],
  archive: [] as (WriteLock | undefined)[],
}))
vi.mock('./exchanges/ashare/day-series.ts', async (original) => {
  const real = await original<typeof import('./exchanges/ashare/day-series.ts')>()
  return {
    ...real,
    createSeriesStore: (options: Parameters<typeof real.createSeriesStore>[0]) => {
      given.series.push(options.writer)
      return real.createSeriesStore(options)
    },
  }
})
vi.mock('./exchanges/ashare/index.ts', async (original) => {
  const real = await original<typeof import('./exchanges/ashare/index.ts')>()
  return {
    ...real,
    ashareAdapter: (options: Parameters<typeof real.ashareAdapter>[0]) => {
      given.archive.push(options?.writer)
      return real.ashareAdapter(options)
    },
  }
})

let folder: string | undefined
afterEach(async () => {
  if (folder) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

describe('正式入口', () => {
  it('数据目录已经被别的进程拿着写：每日存档与日序列存档都是只读', async () => {
    folder = await mkdtemp(join(tmpdir(), 'production-'))
    const holder = await openWarehouse({ dir: join(folder, 'warehouse') })
    expect(holder.readOnly).toBe(false)
    const production = createProductionSources({
      vault: createVaultFromInit(undefined),
      dataDir: folder,
      log: () => {},
      cnWatch: false,
    })
    try {
      expect([given.series.length, given.archive.length]).toEqual([1, 1])
      // 写的那一步等头一次抢锁有结果再说，所以这里不用先等仓库开好
      for (const writer of [...given.series, ...given.archive])
        expect(await writer!.write(async () => '写了')).toBeUndefined()
    } finally {
      await production.closePipeline.close()
      production.tasks.close()
      production.closeMonitor()
      await production.closePacks()
      production.sources.hub.close?.()
      production.sources.close()
      production.network.close()
      await production.flushDerivatives()
      await holder.close()
    }
  })
})
