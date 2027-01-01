// SPDX-License-Identifier: AGPL-3.0-only
// 正式入口的装配（#3124）：同一个数据目录开了第二个服务进程时，A 股的两份存档都收到「不写」；关服务时等在途的存档写完、放掉写入锁（#2374）。不连外网。
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { intradayRow, type IntradayStore } from './exchanges/ashare/intraday-series.ts'
import { createProductionSources } from './production.ts'
import { createVaultFromInit } from './secrets/vault.ts'
import { openWarehouse } from './warehouse/warehouse.ts'
import type { WriteLock } from './warehouse/write-lock.ts'

const given = vi.hoisted(() => ({
  series: [] as (WriteLock | undefined)[],
  archive: [] as (WriteLock | undefined)[],
  boardIntraday: [] as (WriteLock | undefined)[],
  derivatives: [] as (WriteLock | undefined)[],
  minutes: [] as IntradayStore[],
}))
/** before：替换存档文件之前先等它；entered：有写停在那里。 */
const disk = vi.hoisted(() => ({ before: undefined as Promise<void> | undefined, entered: false }))
/** 衍生品存档关不下来：close 先等它。 */
const stuck = vi.hoisted(() => ({ derivatives: undefined as Promise<void> | undefined }))
vi.mock('./exchanges/derivatives-store.ts', async (original) => {
  const real = await original<typeof import('./exchanges/derivatives-store.ts')>()
  return {
    ...real,
    createDerivativesStore: (...args: Parameters<typeof real.createDerivativesStore>) => {
      given.derivatives.push(args[3])
      const store = real.createDerivativesStore(...args)
      return { ...store, close: async () => (await stuck.derivatives, await store.close()) }
    },
  }
})
vi.mock('./exchanges/ashare/replace-file.ts', async (original) => {
  const real = await original<typeof import('./exchanges/ashare/replace-file.ts')>()
  return {
    ...real,
    replaceFile: async (...args: Parameters<typeof real.replaceFile>) => {
      if (disk.before) disk.entered = true
      await disk.before
      await real.replaceFile(...args)
    },
  }
})
vi.mock('./exchanges/ashare/intraday-series.ts', async (original) => {
  const real = await original<typeof import('./exchanges/ashare/intraday-series.ts')>()
  return {
    ...real,
    createIntradayStore: (options: Parameters<typeof real.createIntradayStore>[0]) => {
      const store = real.createIntradayStore(options)
      given.minutes.push(store)
      return store
    },
  }
})
vi.mock('./exchanges/ashare/board-intraday.ts', async (original) => {
  const real = await original<typeof import('./exchanges/ashare/board-intraday.ts')>()
  return {
    ...real,
    createBoardIntradayStore: (options: Parameters<typeof real.createBoardIntradayStore>[0]) => {
      given.boardIntraday.push(options.writer)
      return real.createBoardIntradayStore(options)
    },
  }
})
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
  vi.useRealTimers()
  Object.assign(given, { series: [], archive: [], boardIntraday: [], derivatives: [], minutes: [] })
  Object.assign(disk, { before: undefined, entered: false })
  if (folder) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

const DAY = '2026-10-22'
const NOON = Date.parse(`${DAY}T14:00:00+08:00`)
const row = intradayRow({
  date: DAY,
  time: Date.parse(`${DAY}T13:59:00+08:00`),
  snapshot: [],
  sentiment: 'x',
  prevLimitUp: 'x',
  prevBroken: 'x',
})

/** 起一份正式的装配，停在一次分钟写盘中间；rest 照 child.ts、web.ts 收掉其余的。 */
async function writing(root: string, logs: string[] = []) {
  let open = () => {}
  disk.before = new Promise<void>((resolve) => (open = resolve))
  const production = createProductionSources({
    vault: createVaultFromInit(undefined),
    dataDir: root,
    log: (message) => logs.push(message),
    cnWatch: false,
    closePipelineAtStart: false,
  })
  const put = given.minutes[0].put(DAY, row)
  await vi.waitFor(() => expect(disk.entered).toBe(true))
  return {
    production,
    put,
    open,
    rest: async () => {
      await production.closePipeline.close()
      production.tasks.close()
      await production.closeMonitor()
      await production.closePacks()
      production.sources.hub.close?.()
      production.network.close()
    },
  }
}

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
      expect(given.series).toHaveLength(1)
      expect(given.archive).toHaveLength(1)
      expect(given.boardIntraday).toHaveLength(1)
      expect(given.derivatives).toHaveLength(1)
      // 写的那一步等头一次抢锁有结果再说，所以这里不用先等仓库开好
      for (const writer of [...given.series, ...given.archive, ...given.boardIntraday, ...given.derivatives])
        expect(await writer!.write(async () => '写了')).toBeUndefined()
    } finally {
      await production.closePipeline.close()
      production.tasks.close()
      await production.closeMonitor()
      await production.closePacks()
      production.sources.hub.close?.()
      production.sources.close()
      production.mcp.close()
      production.network.close()
      await production.flushDerivatives()
      await holder.close()
    }
  })

  it('关服务时有一分钟正写到一半：写完才算关好，那一行在文件里，写入锁当场放掉', async () => {
    folder = await mkdtemp(join(tmpdir(), 'production-'))
    vi.useFakeTimers({ toFake: ['Date'], now: NOON })
    const run = await writing(folder)
    try {
      let closed = false
      run.production.sources.close()
      run.production.mcp.close()
      const closing = run.production.flushDerivatives().then(() => (closed = true))
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(closed).toBe(false)
      run.open()
      await closing
      const file = join(folder, 'ashare', 'intraday-series', `${DAY}.json`)
      const { rows } = JSON.parse(await readFile(file, 'utf8')) as { rows: { row: { clock: string } }[] }
      expect(rows.map((entry) => entry.row.clock)).toEqual(['13:59'])
      expect(await run.put).toBe(true)
      const next = await openWarehouse({ dir: join(folder, 'warehouse') })
      expect(next.readOnly).toBe(false)
      await next.close()
    } finally {
      run.open()
      await run.rest()
    }
  })

  it('衍生品存档关不下来：仓库照样先收好，写入锁当场放掉', async () => {
    folder = await mkdtemp(join(tmpdir(), 'production-'))
    vi.useFakeTimers({ toFake: ['Date'], now: NOON })
    const run = await writing(folder)
    let release = () => {}
    stuck.derivatives = new Promise<void>((resolve) => (release = resolve))
    try {
      run.open()
      run.production.sources.close()
      run.production.mcp.close()
      const closing = run.production.flushDerivatives()
      await vi.waitFor(async () => {
        const next = await openWarehouse({ dir: join(folder!, 'warehouse') })
        const taken = !next.readOnly
        await next.close()
        expect(taken).toBe(true)
      })
      release()
      await closing
    } finally {
      release()
      stuck.derivatives = undefined
      await run.rest()
    }
  })

  it('写盘一直没动静：等到上限就不再等，记一条日志', async () => {
    folder = await mkdtemp(join(tmpdir(), 'production-'))
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOON })
    const logs: string[] = []
    const run = await writing(folder, logs)
    try {
      let closed = false
      run.production.sources.close()
      run.production.mcp.close()
      const closing = run.production.flushDerivatives().then(() => (closed = true))
      await vi.advanceTimersByTimeAsync(3_999)
      expect(closed).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await closing
      expect(logs.filter((message) => message.includes('不再等'))).toHaveLength(1)
    } finally {
      run.open()
      await run.put
      await run.rest()
    }
  })
})
